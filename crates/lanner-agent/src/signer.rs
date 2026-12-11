//! The agent's key and its only write path (`server/agent/signer.ts`, `LocalSigner` in the plan).
//!
//! [`AgentSigner`] holds exactly one key and signs exactly two things: `pay`, and `register_agent`
//! for its own identity. Every owner, payee and funding call is refused before anything is signed, so
//! a bug elsewhere in the worker cannot turn the agent key into an owner key. Reads go through
//! [`AgentSigner::reader`], which carries no extra authority.
//!
//! The key comes from an environment variable, a file (`/dev/fd/N` works) or a caller-held string.
//! The hex text is zeroised after parsing, and nothing here prints it: errors say "invalid private key".
//!
//! Not here: a KMS signer (the plan keeps that behind a feature), and `payTo(expectedWallet)`, which
//! needs Router v2. v1 has no such function, so [`PayPermit`] enforces the same rule client-side.

use std::sync::Arc;

use lanner_chain::evm::{parse_key, EvmChain, EvmConfig, SentTx};
use lanner_store::{Owner, PendingPayment, PendingStatus, SqliteStore};
use lanner_chain::{Address, Amount, ChainError, ChainRead, ChainResult, ChainWrite, Intent, PayArgs, Revert, TxResult};
use zeroize::Zeroizing;

/// Where the agent's private key is read from.
pub enum KeySource<'a> {
    /// An environment variable holding `0x` + 64 hex digits.
    Env(&'a str),
    /// A file whose content is the key. `/dev/fd/3` reads an inherited descriptor.
    File(&'a std::path::Path),
    /// A key the caller already holds. Zeroised on drop.
    Hex(Zeroizing<String>),
}

impl KeySource<'_> {
    fn read(self) -> ChainResult<Zeroizing<String>> {
        match self {
            KeySource::Env(var) => std::env::var(var).map(Zeroizing::new).map_err(|_| ChainError::Rpc(format!("{var} is not set"))),
            KeySource::File(path) => std::fs::read_to_string(path).map(Zeroizing::new).map_err(|e| ChainError::Rpc(format!("cannot read agent key file: {}", e.kind()))),
            KeySource::Hex(h) => Ok(h),
        }
    }
}

/// A payment the rules judged. `judged` is the wallet the registry paid at judging time;
/// [`AgentSigner::pay_permitted`] refuses to send if the dry run lands anywhere else.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PayPermit {
    pub args: PayArgs,
    pub judged: Address,
}

impl PayPermit {
    pub fn new(args: PayArgs, judged: Address) -> Self {
        Self { args, judged }
    }
}

/// Why a permitted payment did not go out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PayRefused {
    /// The registered wallet changed between judging and sending. Nothing was sent.
    DestinationMoved { judged: Address, now: Address },
    /// The dry run or the send failed (a revert, or the network).
    Chain(ChainError),
    /// An earlier send for this invoice has no receipt yet. Nothing was sent.
    StillPending { tx_hash: String },
    /// The payment was sent, but its pending row could not be written or resolved.
    Store(String),
}

impl From<ChainError> for PayRefused {
    fn from(e: ChainError) -> Self {
        PayRefused::Chain(e)
    }
}

#[derive(Clone)]
pub struct AgentSigner {
    chain: EvmChain,
    pending: Option<PendingLog>,
}

/// Where pending-payment rows go, and the clock stamped on them.
#[derive(Clone)]
struct PendingLog {
    store: Arc<SqliteStore>,
    now: fn() -> u64,
}

fn system_now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

impl std::fmt::Debug for AgentSigner {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AgentSigner").field("account", &self.chain.account()).finish_non_exhaustive()
    }
}

impl AgentSigner {
    /// Read the key, connect (the node's chain id must match `cfg`), and act as that key.
    pub async fn connect(cfg: EvmConfig, key: KeySource<'_>) -> ChainResult<Self> {
        let hex = key.read()?;
        let key = parse_key(&hex)?;
        drop(hex);
        Ok(Self { chain: EvmChain::connect(cfg, vec![key]).await?, pending: None })
    }

    /// Track every payment this signer sends in `store`'s `pending_payments`: a row goes in once the
    /// node accepts the transaction, and is marked confirmed or failed once the receipt is in.
    pub fn with_pending_log(mut self, store: Arc<SqliteStore>) -> Self {
        self.pending = Some(PendingLog { store, now: system_now });
        self
    }

    /// Rows still waiting for a receipt, oldest first.
    pub fn unresolved_payments(&self) -> Result<Vec<PendingPayment>, PayRefused> {
        match &self.pending {
            Some(p) => p.store.unresolved_payments().map_err(|e| PayRefused::Store(e.to_string())),
            None => Ok(vec![]),
        }
    }

    /// Resolve rows left pending by an earlier pass (a crash or a receipt timeout): a mined receipt
    /// marks the row confirmed or failed; a row with no receipt stays pending. Returns how many were resolved.
    pub async fn resolve_pending(&self) -> Result<usize, PayRefused> {
        let Some(p) = &self.pending else { return Ok(0) };
        let mut n = 0;
        for row in self.unresolved_payments()? {
            let hash = row.tx_hash.parse().map_err(|_| PayRefused::Store(format!("bad tx hash {}", row.tx_hash)))?;
            if let Some(ok) = self.chain.mined(hash).await? {
                p.store.resolve_pending(&row.owner, &row.invoice_ref, ok, (p.now)()).map_err(|e| PayRefused::Store(e.to_string()))?;
                n += 1;
            }
        }
        Ok(n)
    }

    /// Dry-run as the agent, broadcast, record the pending row, wait for the receipt, resolve the row.
    async fn pay_tracked(&self, pay: PayArgs) -> Result<TxResult, PayRefused> {
        let Some(p) = &self.pending else { return Ok(self.chain.pay(pay).await?) };
        let owner = Owner::parse(&pay.owner.to_lower_hex()).map_err(|e| PayRefused::Store(e.to_string()))?;
        let invoice_ref = pay.invoice.to_string();
        if let Some(row) = p.store.pending_payment(&owner, &invoice_ref).map_err(|e| PayRefused::Store(e.to_string()))? {
            if row.status == PendingStatus::Pending {
                return Err(PayRefused::StillPending { tx_hash: row.tx_hash });
            }
        }
        let sent: SentTx = self.chain.send_pay(pay).await?;
        let recorded = p.store.add_pending(&owner, &invoice_ref, &sent.hash.to_string(), sent.nonce, (p.now)());
        let result = self.chain.confirm_pay(&sent).await;
        // A receipt timeout leaves the row pending: the transaction may still land.
        let timed_out = matches!(&result, Err(ChainError::Rpc(m)) if m.starts_with("no receipt for"));
        if recorded.is_ok() && !timed_out {
            p.store
                .resolve_pending(&owner, &invoice_ref, result.is_ok(), (p.now)())
                .map_err(|e| PayRefused::Store(e.to_string()))?;
        }
        recorded.map_err(|e| PayRefused::Store(e.to_string()))?;
        Ok(result?)
    }

    /// The same connection for reads: balances, intents, receipts, dry runs. The type is hidden, so
    /// this handle cannot write.
    pub fn reader(&self) -> &impl ChainRead {
        &self.chain
    }

    /// Dry-run the payment as the agent; send it only if it lands on the judged wallet.
    /// This is `payTo(expectedWallet)` done client-side: the window between the dry run and
    /// inclusion stays open until Router v2.
    pub async fn pay_permitted(&self, permit: PayPermit) -> Result<TxResult, PayRefused> {
        let now = self.chain.simulate_pay(self.chain.account(), permit.args).await?;
        if now != permit.judged {
            return Err(PayRefused::DestinationMoved { judged: permit.judged, now });
        }
        self.pay_tracked(permit.args).await
    }
}

/// An owner, payee or funding call is not the agent's to make. Refused before signing.
fn refused<T>() -> ChainResult<T> {
    Err(ChainError::Revert(Revert::NotAuthorized))
}

impl ChainWrite for AgentSigner {
    fn account(&self) -> Address {
        self.chain.account()
    }
    async fn pay(&self, pay: PayArgs) -> ChainResult<TxResult> {
        self.pay_tracked(pay).await.map_err(|e| match e {
            PayRefused::Chain(c) => c,
            other => ChainError::Rpc(format!("pending payment: {other:?}")),
        })
    }
    async fn register_agent(&self, metadata_uri: &str) -> ChainResult<(TxResult, u64)> {
        self.chain.register_agent(metadata_uri).await
    }

    async fn approve(&self, _: Amount) -> ChainResult<TxResult> {
        refused()
    }
    async fn set_intent(&self, _: Intent) -> ChainResult<TxResult> {
        refused()
    }
    async fn clear_intent(&self) -> ChainResult<TxResult> {
        refused()
    }
    async fn pause(&self) -> ChainResult<TxResult> {
        refused()
    }
    async fn unpause(&self) -> ChainResult<TxResult> {
        refused()
    }
    async fn approve_payee(&self, _: Address) -> ChainResult<TxResult> {
        refused()
    }
    async fn revoke_payee(&self, _: Address) -> ChainResult<TxResult> {
        refused()
    }
    async fn send_native(&self, _: Address, _: Amount) -> ChainResult<TxResult> {
        refused()
    }
    async fn register_payee(&self, _: Address) -> ChainResult<TxResult> {
        refused()
    }
    async fn rotate_wallet(&self, _: Address, _: Address) -> ChainResult<TxResult> {
        refused()
    }
    async fn request_recovery(&self, _: Address, _: Address) -> ChainResult<TxResult> {
        refused()
    }
    async fn veto_recovery(&self, _: Address) -> ChainResult<TxResult> {
        refused()
    }
    async fn finalize_recovery(&self, _: Address) -> ChainResult<TxResult> {
        refused()
    }
}
