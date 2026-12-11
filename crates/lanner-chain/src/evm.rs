//! The port over the deployed contracts on an EVM chain (Aevum testnet, or Anvil in tests), built on alloy.
//! Port of `frontend/src/adapters/chain/viem.ts`.
//!
//! Writes follow plan §4.3. Each one is dry-run with `eth_call` first, so a refusal comes back as the
//! contract's own [`Revert`] and costs no gas. The transaction is legacy (type 0, EIP-155), priced at
//! `eth_gasPrice` × 1.2 (capped by [`EvmConfig::max_gas_price`]), with `eth_estimateGas` × 1.25 gas,
//! signed locally and sent raw. Nonces are kept per account in this process and re-read from the
//! `pending` count after any failed send. The call returns once the receipt is in.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use alloy::consensus::{SignableTransaction, TxEnvelope, TxLegacy};
use alloy::eips::{BlockId, BlockNumberOrTag, Encodable2718};
use alloy::network::TxSignerSync;
use alloy::primitives::{self as p, Bytes, TxKind, B256, U256};
use alloy::providers::{DynProvider, Provider, ProviderBuilder};
use alloy::rpc::types::{Filter, Log, TransactionReceipt, TransactionRequest};
use alloy::signers::local::PrivateKeySigner;
use alloy::signers::SignerSync;
use alloy::sol;
use alloy::sol_types::{eip712_domain, SolCall, SolEvent, SolStruct};
use alloy::transports::{RpcError, TransportErrorKind};

use crate::port::{ChainRead, ChainWrite};
use crate::types::*;

/// Default `eth_getLogs` window. Aevum refuses wider ranges; most RPCs accept at least this.
pub const DEFAULT_MAX_LOG_RANGE: u64 = 1_000;

sol! {
    #[sol(rpc)]
    interface IERC20 {
        function balanceOf(address owner) external view returns (uint256);
        function allowance(address owner, address spender) external view returns (uint256);
        function approve(address spender, uint256 amount) external returns (bool);
        event Transfer(address indexed from, address indexed to, uint256 amount);
    }

    #[sol(rpc)]
    interface IRouter {
        event Paid(bytes32 indexed invoiceId, address indexed payee, address wallet, uint256 amount, address paidBy);
        function setIntent(address agent, uint256 maxPerInvoice, uint256 maxPerDay, uint256 expiry) external;
        function clearIntent() external;
        function intentOf(address owner) external view returns (address agent, uint256 maxPerInvoice, uint256 maxPerDay, uint256 expiry, bool exists);
        function pause() external;
        function unpause() external;
        function isPaused(address owner) external view returns (bool);
        function approvePayee(address payee) external;
        function revokePayee(address payee) external;
        function isApprovedPayee(address owner, address payee) external view returns (bool);
        function pay(address owner, bytes32 invoiceId, address payee, uint256 amount) external;
        function isPaid(address owner, bytes32 invoiceId) external view returns (bool);
        function spentToday(address owner) external view returns (uint256);
    }

    #[sol(rpc)]
    interface IPayeeRegistry {
        event Registered(address indexed payee, address payoutWallet);
        event Rotated(address indexed payee, address oldWallet, address newWallet);
        event RecoveryFinalized(address indexed payee, address newWallet);
        function RECOVERY_DELAY() external view returns (uint256);
        function register(address payoutWallet) external;
        function rotate(address newWallet, bytes signature) external;
        function requestRecovery(address payee, address newWallet) external;
        function vetoRecovery(address payee) external;
        function finalizeRecovery(address payee) external;
        function payoutWalletOf(address payee) external view returns (address);
        function isRegistered(address payee) external view returns (bool);
        function walletLastChangedAt(address payee) external view returns (uint256);
        function rotationNonce(address payee) external view returns (uint256);
        function pendingRecovery(address payee) external view returns (address newWallet, uint256 executableAt, bool pending);
    }

    #[sol(rpc)]
    interface IIdentityRegistry {
        event AgentRegistered(uint256 indexed agentId, address indexed wallet, string metadataURI);
        function register(string uri) external returns (uint256 agentId);
        function agentIdOf(address wallet) external view returns (uint256);
    }

    /// ERC-1271.
    #[sol(rpc)]
    interface IERC1271 {
        function isValidSignature(bytes32 hash, bytes signature) external view returns (bytes4);
    }

    /// The EIP-712 message `PayeeRegistry.rotate` checks.
    struct Rotate { address payee; address newWallet; uint256 nonce; }
}

/// The deployed contracts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Contracts {
    pub token: Address,
    pub router: Address,
    pub payee_registry: Address,
    /// Optional: without it, `agent_id_of` is `None` and `register_agent` fails.
    pub identity_registry: Option<Address>,
}

#[derive(Debug, Clone)]
pub struct EvmConfig {
    /// `https://…`. Plain `http://` is accepted only for a loopback host (a local Anvil).
    pub rpc_url: String,
    /// Refuse to run against any other chain.
    pub chain_id: u64,
    pub contracts: Contracts,
    /// First block worth scanning for logs (the registry's deploy block).
    pub deploy_block: u64,
    /// Widest `eth_getLogs` range per request.
    pub max_log_range: u64,
    /// How long a write waits for its receipt.
    pub receipt_timeout: Duration,
    /// How often a write polls for its receipt.
    pub poll_interval: Duration,
    /// Upper bound on the gas price a write offers, in wei.
    pub max_gas_price: Option<u128>,
}

impl EvmConfig {
    /// Read a deployment record (`deployments/<chainId>.json`, the file the TS side and the deploy
    /// script share): chain id, RPC URL, deploy block and contract addresses all come from it.
    /// 1,000-block log windows, 120 s receipt timeout, 1 s polling, no gas price cap.
    pub fn from_deployment(json: &str) -> ChainResult<Self> {
        let d: serde_json::Value = serde_json::from_str(json).map_err(|e| rpc(format!("deployment file: {e}")))?;
        let s = |ptr: &str| {
            d.pointer(ptr)
                .and_then(|v| v.as_str())
                .ok_or_else(|| rpc(format!("deployment file: missing {ptr}")))
        };
        let u = |ptr: &str| {
            d.pointer(ptr)
                .and_then(|v| v.as_u64())
                .ok_or_else(|| rpc(format!("deployment file: missing {ptr}")))
        };
        let addr = |ptr: &str| s(ptr).and_then(|x| x.parse::<Address>().map_err(|_| rpc(format!("deployment file: bad address at {ptr}"))));
        Ok(Self {
            rpc_url: s("/network/rpcUrl")?.to_string(),
            chain_id: u("/chainId")?,
            contracts: Contracts {
                token: addr("/token/address")?,
                router: addr("/contracts/router")?,
                payee_registry: addr("/contracts/payeeRegistry")?,
                identity_registry: match d.pointer("/contracts/identityRegistry") {
                    None => None,
                    Some(_) => Some(addr("/contracts/identityRegistry")?),
                },
            },
            deploy_block: u("/deployBlock")?,
            max_log_range: DEFAULT_MAX_LOG_RANGE,
            receipt_timeout: Duration::from_secs(120),
            poll_interval: Duration::from_secs(1),
            max_gas_price: None,
        })
    }
}

struct Shared {
    provider: DynProvider,
    cfg: EvmConfig,
    keys: HashMap<Address, PrivateKeySigner>,
    /// Next nonce per account. Held across sign + send so two writes never share one.
    nonces: tokio::sync::Mutex<HashMap<Address, u64>>,
    /// Wallet history per payee, and the next block to scan for it.
    history: Mutex<HashMap<Address, (u64, Vec<WalletEvent>)>>,
}

/// [`ChainRead`] + [`ChainWrite`] over the contracts in [`EvmConfig::contracts`], writing as
/// [`ChainWrite::account`]. Clones share one connection, key ring and nonce book.
#[derive(Clone)]
pub struct EvmChain {
    shared: Arc<Shared>,
    account: Address,
}

impl std::fmt::Debug for EvmChain {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EvmChain")
            .field("chain_id", &self.shared.cfg.chain_id)
            .field("account", &self.account)
            .finish_non_exhaustive()
    }
}

/// Parse a `0x` hex private key. The error never echoes the input.
/// A transaction the node accepted but that has no receipt yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SentTx {
    pub hash: TxHash,
    /// The account nonce it was signed with.
    pub nonce: u64,
    from: Address,
    to: Address,
    input: Vec<u8>,
    value: U256,
}

pub fn parse_key(hex: &str) -> Result<PrivateKeySigner, ChainError> {
    hex.trim()
        .parse()
        .map_err(|_| ChainError::Rpc("invalid private key".into()))
}

fn rpc(e: impl std::fmt::Display) -> ChainError {
    ChainError::Rpc(e.to_string())
}
fn a(x: Address) -> p::Address {
    p::Address::from(x.0)
}
fn ours(x: p::Address) -> Address {
    Address(x.into_array())
}
fn amount(x: U256) -> ChainResult<Amount> {
    u128::try_from(x).map(Amount).map_err(|_| rpc(format!("amount {x} exceeds u128")))
}
fn secs_to_ms(x: U256) -> ChainResult<Millis> {
    u64::try_from(x)
        .ok()
        .and_then(|s| s.checked_mul(1000))
        .ok_or_else(|| rpc(format!("timestamp {x} out of range")))
}

fn check_url(url: &str) -> ChainResult<reqwest_url::Url> {
    let u: reqwest_url::Url = url.parse().map_err(|_| rpc("invalid RPC URL"))?;
    let loopback = matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]" | "::1"));
    match u.scheme() {
        "https" => Ok(u),
        "http" if loopback => Ok(u),
        _ => Err(rpc("RPC URL must be https (http only for a local node)")),
    }
}
mod reqwest_url {
    pub use alloy::transports::http::reqwest::Url;
}

/// A contract revert payload, as the app reads it: `lanner_abi::revert_code` names it, and the three
/// reverts that carry arguments get them from the typed decode. `None` for anything unknown.
pub fn decode_revert(data: &[u8]) -> Option<Revert> {
    use lanner_abi::{Decoded, PayeeRegistry::PayeeRegistryErrors as G, SpritePayRouter::SpritePayRouterErrors as R};
    let code = lanner_abi::revert_code(data)?;
    if let Some(r) = Revert::bare(&code) {
        return Some(r);
    }
    match lanner_abi::decode_revert(data) {
        Decoded::Router(R::ExceedsPerInvoiceCap(x)) => {
            Some(Revert::ExceedsPerInvoiceCap { amount: amount(x.amount).ok()?, cap: amount(x.cap).ok()? })
        }
        Decoded::Router(R::ExceedsDailyCap(x)) => {
            Some(Revert::ExceedsDailyCap { amount: amount(x.amount).ok()?, remaining: amount(x.remaining).ok()? })
        }
        Decoded::Registry(G::RecoveryTooEarly(x)) => {
            Some(Revert::RecoveryTooEarly { executable_at: secs_to_ms(x.executableAt).ok()? })
        }
        _ => None,
    }
}

/// An RPC failure: the contract's revert when the node returned one, else the transport error.
fn chain_err(e: RpcError<TransportErrorKind>) -> ChainError {
    if let Some(data) = e.as_error_resp().and_then(|r| r.as_revert_data()) {
        return match decode_revert(&data) {
            Some(r) => ChainError::Revert(r),
            None => rpc(format!("unknown revert 0x{}", p::hex::encode(&data))),
        };
    }
    let msg = e.to_string();
    if msg.to_lowercase().contains("insufficient funds") {
        return ChainError::Revert(Revert::InsufficientBalance);
    }
    rpc(msg)
}
fn call_err(e: alloy::contract::Error) -> ChainError {
    match e {
        alloy::contract::Error::TransportError(t) => chain_err(t),
        other => rpc(other),
    }
}

impl EvmChain {
    /// Connect, check `eth_chainId` against [`EvmConfig::chain_id`] (a different chain is refused),
    /// and act as the first key (or as nobody, read-only, with no keys).
    pub async fn connect(cfg: EvmConfig, keys: Vec<PrivateKeySigner>) -> ChainResult<Self> {
        let url = check_url(&cfg.rpc_url)?;
        let provider = ProviderBuilder::new().connect_http(url).erased();
        let chain_id = provider.get_chain_id().await.map_err(chain_err)?;
        if chain_id != cfg.chain_id {
            return Err(rpc(format!(
                "wrong chain: {chain_id}, expected {}",
                cfg.chain_id
            )));
        }
        let account = keys.first().map_or(Address::ZERO, |k| ours(k.address()));
        let keys = keys.into_iter().map(|k| (ours(k.address()), k)).collect();
        Ok(Self {
            shared: Arc::new(Shared {
                provider,
                cfg,
                keys,
                nonces: Default::default(),
                history: Default::default(),
            }),
            account,
        })
    }

    /// The same connection, writing as `account`. Its key must be in the key ring to write.
    pub fn act_as(&self, account: Address) -> Self {
        Self {
            shared: self.shared.clone(),
            account,
        }
    }

    pub fn chain_id(&self) -> u64 {
        self.shared.cfg.chain_id
    }

    pub async fn block_number(&self) -> ChainResult<u64> {
        self.p().get_block_number().await.map_err(chain_err)
    }

    fn p(&self) -> &DynProvider {
        &self.shared.provider
    }
    fn c(&self) -> &Contracts {
        &self.shared.cfg.contracts
    }
    fn router(&self) -> IRouter::IRouterInstance<&DynProvider> {
        IRouter::new(a(self.c().router), self.p())
    }
    fn registry(&self) -> IPayeeRegistry::IPayeeRegistryInstance<&DynProvider> {
        IPayeeRegistry::new(a(self.c().payee_registry), self.p())
    }
    fn token(&self) -> IERC20::IERC20Instance<&DynProvider> {
        IERC20::new(a(self.c().token), self.p())
    }
    fn key(&self, who: Address) -> ChainResult<&PrivateKeySigner> {
        self.shared
            .keys
            .get(&who)
            .ok_or_else(|| rpc(format!("no key for {who}")))
    }

    async fn block_ms(&self, n: u64) -> ChainResult<Millis> {
        let b = self
            .p()
            .get_block_by_number(BlockNumberOrTag::Number(n))
            .await
            .map_err(chain_err)?
            .ok_or_else(|| rpc(format!("block {n} not found")))?;
        secs_to_ms(U256::from(b.header.timestamp))
    }

    async fn gas_price(&self) -> ChainResult<u128> {
        let quoted = self.p().get_gas_price().await.map_err(chain_err)?;
        let price = quoted.saturating_mul(12) / 10;
        Ok(self.shared.cfg.max_gas_price.map_or(price, |cap| price.min(cap)))
    }

    /// Dry-run, sign and broadcast: the transaction is in the node's pool, no receipt yet.
    async fn broadcast(&self, to: Address, input: Vec<u8>, value: U256) -> ChainResult<SentTx> {
        let from = self.account;
        let key = self.key(from)?;
        let req = TransactionRequest::default()
            .from(a(from))
            .to(a(to))
            .input(Bytes::from(input.clone()).into())
            .value(value);
        // The dry run turns a refusal into the contract's own error before any gas is spent.
        self.p()
            .call(req.clone())
            .block(BlockId::pending())
            .await
            .map_err(chain_err)?;
        let gas_limit = self.p().estimate_gas(req.clone()).await.map_err(chain_err)? * 125 / 100;
        let gas_price = self.gas_price().await?;

        let (hash, sent_nonce) = {
            let mut nonces = self.shared.nonces.lock().await;
            let nonce = match nonces.get(&from) {
                Some(n) => *n,
                None => self
                    .p()
                    .get_transaction_count(a(from))
                    .pending()
                    .await
                    .map_err(chain_err)?,
            };
            let mut tx = TxLegacy {
                chain_id: Some(self.shared.cfg.chain_id),
                nonce,
                gas_price,
                gas_limit,
                to: TxKind::Call(a(to)),
                value,
                input: input.clone().into(),
            };
            let sig = key.sign_transaction_sync(&mut tx).map_err(rpc)?;
            let raw = TxEnvelope::Legacy(tx.into_signed(sig)).encoded_2718();
            match self.p().send_raw_transaction(&raw).await {
                Ok(pending) => {
                    nonces.insert(from, nonce + 1);
                    (*pending.tx_hash(), nonce)
                }
                Err(e) => {
                    // Whatever happened to that nonce, the node's pending count is the truth now.
                    nonces.remove(&from);
                    return Err(chain_err(e));
                }
            }
        };
        Ok(SentTx { hash: TxHash(hash.0), nonce: sent_nonce, from, to, input, value })
    }

    /// Wait for a broadcast transaction's receipt and turn it into a [`TxResult`].
    /// A mined revert is replayed on the parent block to name the reason.
    async fn confirm(&self, sent: &SentTx) -> ChainResult<(TxResult, TransactionReceipt)> {
        let hash = B256::from(sent.hash.0);
        let req = TransactionRequest::default()
            .from(a(sent.from))
            .to(a(sent.to))
            .input(Bytes::from(sent.input.clone()).into())
            .value(sent.value);
        let receipt = self.wait(hash).await?;
        let block = receipt
            .block_number
            .ok_or_else(|| rpc("receipt without a block number"))?;
        if !receipt.status() {
            // Mined but reverted (state moved between the dry run and the block): replay it on the
            // parent block to name the reason.
            let why = self
                .p()
                .call(req)
                .block(BlockId::number(block.saturating_sub(1)))
                .await;
            return Err(match why {
                Err(e) => match chain_err(e) {
                    ChainError::Revert(r) => ChainError::Revert(r),
                    ChainError::Rpc(_) => rpc(format!("transaction {hash} reverted")),
                },
                Ok(_) => rpc(format!("transaction {hash} reverted")),
            });
        }

        let at = self.block_ms(block).await?;
        Ok((
            TxResult {
                hash: TxHash(hash.0),
                at,
            },
            receipt,
        ))
    }

    /// Dry-run, sign, send and wait: the one write path every [`ChainWrite`] call goes through.
    async fn send(&self, to: Address, input: Vec<u8>, value: U256) -> ChainResult<(TxResult, TransactionReceipt)> {
        let sent = self.broadcast(to, input, value).await?;
        self.confirm(&sent).await
    }

    async fn wait(&self, hash: B256) -> ChainResult<TransactionReceipt> {
        let cfg = &self.shared.cfg;
        let poll = async {
            loop {
                if let Some(r) = self
                    .p()
                    .get_transaction_receipt(hash)
                    .await
                    .map_err(chain_err)?
                {
                    return Ok(r);
                }
                tokio::time::sleep(cfg.poll_interval).await;
            }
        };
        tokio::time::timeout(cfg.receipt_timeout, poll)
            .await
            .map_err(|_| rpc(format!("no receipt for {hash} after {:?}", cfg.receipt_timeout)))?
    }

    async fn write(&self, to: Address, call: impl SolCall) -> ChainResult<TxResult> {
        Ok(self.send(to, call.abi_encode(), U256::ZERO).await?.0)
    }

    /// `eth_getLogs` over `[from, to]` in windows of at most `max_log_range` blocks, in order.
    async fn logs(&self, filter: Filter, from: u64, to: u64) -> ChainResult<Vec<Log>> {
        let size = self.shared.cfg.max_log_range.max(1);
        let mut out = Vec::new();
        let mut lo = from;
        while lo <= to {
            let hi = lo.saturating_add(size - 1).min(to);
            let f = filter.clone().from_block(lo).to_block(hi);
            out.extend(self.p().get_logs(&f).await.map_err(chain_err)?);
            lo = hi + 1;
        }
        Ok(out)
    }

    /// ERC-1271: does the contract at `wallet` accept `signature` over `hash`? An address with no
    /// code, a revert, or any answer but the magic value is `false`.
    /// Broadcast a payment as this account and return as soon as the node accepts it, before any
    /// receipt. The caller records the hash (a pending-payments row), then calls [`EvmChain::confirm_pay`].
    pub async fn send_pay(&self, pay: PayArgs) -> ChainResult<SentTx> {
        let call = IRouter::payCall {
            owner: a(pay.owner),
            invoiceId: B256::from(pay.invoice.0),
            payee: a(pay.payee),
            amount: U256::from(pay.amount.0),
        };
        self.broadcast(self.c().router, call.abi_encode(), U256::ZERO).await
    }

    /// Wait for a payment sent by [`EvmChain::send_pay`]. Same result and errors as [`ChainWrite::pay`].
    pub async fn confirm_pay(&self, sent: &SentTx) -> ChainResult<TxResult> {
        Ok(self.confirm(sent).await?.0)
    }

    /// A receipt already on chain, without waiting: `None` while the transaction is pending or unknown.
    /// For resolving pending rows on a later pass.
    pub async fn mined(&self, hash: TxHash) -> ChainResult<Option<bool>> {
        Ok(self.p().get_transaction_receipt(B256::from(hash.0)).await.map_err(chain_err)?.map(|r| r.status()))
    }

    pub async fn is_valid_signature_1271(
        &self,
        wallet: Address,
        hash: [u8; 32],
        signature: &[u8],
    ) -> ChainResult<bool> {
        let code = self.p().get_code_at(a(wallet)).await.map_err(chain_err)?;
        if code.is_empty() {
            return Ok(false);
        }
        let c = IERC1271::new(a(wallet), self.p());
        match c
            .isValidSignature(B256::from(hash), Bytes::copy_from_slice(signature))
            .call()
            .await
        {
            Ok(magic) => Ok(magic.0 == [0x16, 0x26, 0xba, 0x7e]),
            Err(alloy::contract::Error::TransportError(e)) if e.as_error_resp().is_none() => Err(rpc(e)),
            Err(_) => Ok(false),
        }
    }
}

impl ChainRead for EvmChain {
    async fn now(&self) -> ChainResult<Millis> {
        let b = self
            .p()
            .get_block_by_number(BlockNumberOrTag::Latest)
            .await
            .map_err(chain_err)?
            .ok_or_else(|| rpc("no latest block"))?;
        secs_to_ms(U256::from(b.header.timestamp))
    }
    async fn balance_of(&self, x: Address) -> ChainResult<Amount> {
        amount(self.token().balanceOf(a(x)).call().await.map_err(call_err)?)
    }
    async fn native_balance_of(&self, x: Address) -> ChainResult<Amount> {
        amount(self.p().get_balance(a(x)).await.map_err(chain_err)?)
    }
    async fn allowance_of(&self, owner: Address) -> ChainResult<Amount> {
        let t = self.token();
        amount(t.allowance(a(owner), a(self.c().router)).call().await.map_err(call_err)?)
    }
    async fn intent_of(&self, owner: Address) -> ChainResult<Option<Intent>> {
        let i = self.router().intentOf(a(owner)).call().await.map_err(call_err)?;
        if !i.exists {
            return Ok(None);
        }
        Ok(Some(Intent {
            agent: ours(i.agent),
            max_per_invoice: amount(i.maxPerInvoice)?,
            max_per_day: amount(i.maxPerDay)?,
            expiry: secs_to_ms(i.expiry)?,
        }))
    }
    async fn is_paused(&self, owner: Address) -> ChainResult<bool> {
        self.router().isPaused(a(owner)).call().await.map_err(call_err)
    }
    async fn spent_today(&self, owner: Address) -> ChainResult<Amount> {
        amount(self.router().spentToday(a(owner)).call().await.map_err(call_err)?)
    }
    async fn is_paid(&self, owner: Address, invoice: InvoiceRef) -> ChainResult<bool> {
        let r = self.router();
        r.isPaid(a(owner), B256::from(invoice.0)).call().await.map_err(call_err)
    }
    async fn is_approved_payee(&self, owner: Address, payee: Address) -> ChainResult<bool> {
        let r = self.router();
        r.isApprovedPayee(a(owner), a(payee)).call().await.map_err(call_err)
    }
    async fn payee(&self, identity: Address) -> ChainResult<PayeeChain> {
        // One block for all five reads, so they describe the same state.
        let n = BlockId::number(self.block_number().await?);
        let r = self.registry();
        let (id, reg) = (a(identity), &r);
        let registered = reg.isRegistered(id).block(n).call().await.map_err(call_err)?;
        let wallet = reg.payoutWalletOf(id).block(n).call().await.map_err(call_err)?;
        let changed = reg.walletLastChangedAt(id).block(n).call().await.map_err(call_err)?;
        let nonce = reg.rotationNonce(id).block(n).call().await.map_err(call_err)?;
        let rec = reg.pendingRecovery(id).block(n).call().await.map_err(call_err)?;
        Ok(PayeeChain {
            registered,
            payout_wallet: registered.then(|| ours(wallet)),
            last_changed_at: if registered { Some(secs_to_ms(changed)?) } else { None },
            nonce: u128::try_from(nonce).map_err(|_| rpc("rotation nonce out of range"))?,
            recovery: if rec.pending {
                Some(RecoveryRequest {
                    new_wallet: ours(rec.newWallet),
                    executable_at: secs_to_ms(rec.executableAt)?,
                })
            } else {
                None
            },
        })
    }
    async fn wallet_history(&self, identity: Address) -> ChainResult<Vec<WalletEvent>> {
        let latest = self.block_number().await?;
        let (from, mut out) = {
            let h = self.shared.history.lock().unwrap();
            match h.get(&identity) {
                Some((next, ev)) => (*next, ev.clone()),
                None => (self.shared.cfg.deploy_block, Vec::new()),
            }
        };
        if from <= latest {
            let filter = Filter::new()
                .address(a(self.c().payee_registry))
                .event_signature(vec![
                    IPayeeRegistry::Registered::SIGNATURE_HASH,
                    IPayeeRegistry::Rotated::SIGNATURE_HASH,
                    IPayeeRegistry::RecoveryFinalized::SIGNATURE_HASH,
                ])
                .topic1(identity_topic(identity));
            let mut logs = self.logs(filter, from, latest).await?;
            logs.sort_by_key(|l| (l.block_number, l.log_index));
            let mut last = out.last().map(|e| e.wallet);
            let mut times: HashMap<u64, Millis> = HashMap::new();
            for l in logs {
                let block = l.block_number.ok_or_else(|| rpc("log without a block"))?;
                let at = match times.get(&block) {
                    Some(t) => *t,
                    None => {
                        let t = self.block_ms(block).await?;
                        times.insert(block, t);
                        t
                    }
                };
                let tx_hash = TxHash(l.transaction_hash.ok_or_else(|| rpc("log without a tx"))?.0);
                let topic = l.topic0().copied();
                let (kind, wallet, previous) = if topic == Some(IPayeeRegistry::Registered::SIGNATURE_HASH) {
                    let e = l.log_decode::<IPayeeRegistry::Registered>().map_err(rpc)?;
                    (WalletEventKind::Registered, ours(e.inner.payoutWallet), None)
                } else if topic == Some(IPayeeRegistry::Rotated::SIGNATURE_HASH) {
                    let e = l.log_decode::<IPayeeRegistry::Rotated>().map_err(rpc)?;
                    (WalletEventKind::Rotated, ours(e.inner.newWallet), Some(ours(e.inner.oldWallet)))
                } else {
                    let e = l.log_decode::<IPayeeRegistry::RecoveryFinalized>().map_err(rpc)?;
                    (WalletEventKind::Recovered, ours(e.inner.newWallet), last)
                };
                out.push(WalletEvent { kind, wallet, previous, at, tx_hash });
                last = Some(wallet);
            }
        }
        self.shared
            .history
            .lock()
            .unwrap()
            .insert(identity, (latest + 1, out.clone()));
        Ok(out)
    }
    async fn agent_id_of(&self, wallet: Address) -> ChainResult<Option<u64>> {
        let Some(reg) = self.c().identity_registry else {
            return Ok(None);
        };
        let id = IIdentityRegistry::new(a(reg), self.p())
            .agentIdOf(a(wallet))
            .call()
            .await
            .map_err(call_err)?;
        let id = u64::try_from(id).map_err(|_| rpc("agent id out of range"))?;
        Ok((id != 0).then_some(id))
    }
    async fn recovery_delay_ms(&self) -> ChainResult<Millis> {
        secs_to_ms(self.registry().RECOVERY_DELAY().call().await.map_err(call_err)?)
    }
    async fn receipt(&self, tx: TxHash) -> ChainResult<Option<PaymentReceipt>> {
        let Some(r) = self
            .p()
            .get_transaction_receipt(B256::from(tx.0))
            .await
            .map_err(chain_err)?
        else {
            return Ok(None);
        };
        let logs = r.inner.logs();
        let paid = logs
            .iter()
            .filter(|l| l.address() == a(self.c().router))
            .find_map(|l| l.log_decode::<IRouter::Paid>().ok());
        let Some(paid) = paid else {
            return Ok(None);
        };
        let owner = logs
            .iter()
            .filter(|l| l.address() == a(self.c().token))
            .find_map(|l| l.log_decode::<IERC20::Transfer>().ok())
            .map(|t| ours(t.inner.from));
        let block = r.block_number.ok_or_else(|| rpc("receipt without a block"))?;
        let e = paid.inner.data;
        Ok(Some(PaymentReceipt {
            tx_hash: tx,
            invoice_ref: InvoiceRef(e.invoiceId.0),
            payee: ours(e.payee),
            wallet: ours(e.wallet),
            amount: amount(e.amount)?,
            paid_by: ours(e.paidBy),
            owner,
            at: self.block_ms(block).await?,
        }))
    }
    async fn find_payment(
        &self,
        invoice: InvoiceRef,
        owner: Option<Address>,
    ) -> ChainResult<Option<PaymentReceipt>> {
        let latest = self.block_number().await?;
        let filter = Filter::new()
            .address(a(self.c().router))
            .event_signature(IRouter::Paid::SIGNATURE_HASH)
            .topic1(B256::from(invoice.0));
        let logs = self.logs(filter, self.shared.cfg.deploy_block, latest).await?;
        for l in logs.iter().rev() {
            let Some(h) = l.transaction_hash else { continue };
            if let Some(r) = self.receipt(TxHash(h.0)).await? {
                if owner.is_none() || r.owner == owner {
                    return Ok(Some(r));
                }
            }
        }
        Ok(None)
    }
    async fn simulate_pay(&self, from: Address, pay: PayArgs) -> ChainResult<Address> {
        // Pin one block so the dry run and the wallet we report describe the same state.
        let n = BlockId::number(self.block_number().await?);
        let call = IRouter::payCall {
            owner: a(pay.owner),
            invoiceId: B256::from(pay.invoice.0),
            payee: a(pay.payee),
            amount: U256::from(pay.amount.0),
        };
        let req = TransactionRequest::default()
            .from(a(from))
            .to(a(self.c().router))
            .input(Bytes::from(call.abi_encode()).into());
        self.p().call(req).block(n).await.map_err(chain_err)?;
        let w = self.registry().payoutWalletOf(a(pay.payee)).block(n).call().await;
        Ok(ours(w.map_err(call_err)?))
    }
}

fn identity_topic(x: Address) -> B256 {
    a(x).into_word()
}

impl ChainWrite for EvmChain {
    fn account(&self) -> Address {
        self.account
    }
    async fn approve(&self, amt: Amount) -> ChainResult<TxResult> {
        let call = IERC20::approveCall { spender: a(self.c().router), amount: U256::from(amt.0) };
        self.write(self.c().token, call).await
    }
    async fn set_intent(&self, i: Intent) -> ChainResult<TxResult> {
        let call = IRouter::setIntentCall {
            agent: a(i.agent),
            maxPerInvoice: U256::from(i.max_per_invoice.0),
            maxPerDay: U256::from(i.max_per_day.0),
            expiry: U256::from(i.expiry / 1000),
        };
        self.write(self.c().router, call).await
    }
    async fn clear_intent(&self) -> ChainResult<TxResult> {
        self.write(self.c().router, IRouter::clearIntentCall {}).await
    }
    async fn pause(&self) -> ChainResult<TxResult> {
        self.write(self.c().router, IRouter::pauseCall {}).await
    }
    async fn unpause(&self) -> ChainResult<TxResult> {
        self.write(self.c().router, IRouter::unpauseCall {}).await
    }
    async fn approve_payee(&self, payee: Address) -> ChainResult<TxResult> {
        self.write(self.c().router, IRouter::approvePayeeCall { payee: a(payee) }).await
    }
    async fn revoke_payee(&self, payee: Address) -> ChainResult<TxResult> {
        self.write(self.c().router, IRouter::revokePayeeCall { payee: a(payee) }).await
    }
    async fn pay(&self, pay: PayArgs) -> ChainResult<TxResult> {
        let call = IRouter::payCall {
            owner: a(pay.owner),
            invoiceId: B256::from(pay.invoice.0),
            payee: a(pay.payee),
            amount: U256::from(pay.amount.0),
        };
        self.write(self.c().router, call).await
    }
    async fn send_native(&self, to: Address, amt: Amount) -> ChainResult<TxResult> {
        if to == Address::ZERO {
            return Err(Revert::ZeroAddress.into());
        }
        // Nodes word "not enough gas" differently; check it here so the caller gets one clear error.
        if self.native_balance_of(self.account).await? < amt {
            return Err(Revert::InsufficientBalance.into());
        }
        Ok(self.send(to, Vec::new(), U256::from(amt.0)).await?.0)
    }
    async fn register_payee(&self, payout: Address) -> ChainResult<TxResult> {
        let call = IPayeeRegistry::registerCall { payoutWallet: a(payout) };
        self.write(self.c().payee_registry, call).await
    }
    async fn rotate_wallet(&self, new_wallet: Address, signer: Address) -> ChainResult<TxResult> {
        let nonce = self.payee(self.account).await?.nonce;
        let domain = eip712_domain! {
            name: "PayeeRegistry",
            version: "1",
            chain_id: self.shared.cfg.chain_id,
            verifying_contract: a(self.c().payee_registry),
        };
        let msg = Rotate { payee: a(self.account), newWallet: a(new_wallet), nonce: U256::from(nonce) };
        let digest = msg.eip712_signing_hash(&domain);
        let sig = self.key(signer)?.sign_hash_sync(&digest).map_err(rpc)?;
        let call = IPayeeRegistry::rotateCall {
            newWallet: a(new_wallet),
            signature: Bytes::from(sig.as_bytes().to_vec()),
        };
        self.write(self.c().payee_registry, call).await
    }
    async fn request_recovery(&self, payee: Address, new_wallet: Address) -> ChainResult<TxResult> {
        let call = IPayeeRegistry::requestRecoveryCall { payee: a(payee), newWallet: a(new_wallet) };
        self.write(self.c().payee_registry, call).await
    }
    async fn veto_recovery(&self, payee: Address) -> ChainResult<TxResult> {
        let call = IPayeeRegistry::vetoRecoveryCall { payee: a(payee) };
        self.write(self.c().payee_registry, call).await
    }
    async fn finalize_recovery(&self, payee: Address) -> ChainResult<TxResult> {
        let call = IPayeeRegistry::finalizeRecoveryCall { payee: a(payee) };
        self.write(self.c().payee_registry, call).await
    }
    async fn register_agent(&self, metadata_uri: &str) -> ChainResult<(TxResult, u64)> {
        let reg = self
            .c()
            .identity_registry
            .ok_or_else(|| rpc("no identity registry configured"))?;
        let call = IIdentityRegistry::registerCall { uri: metadata_uri.into() };
        let (tx, receipt) = self.send(reg, call.abi_encode(), U256::ZERO).await?;
        let id = receipt
            .inner
            .logs()
            .iter()
            .filter(|l| l.address() == a(reg))
            .find_map(|l| l.log_decode::<IIdentityRegistry::AgentRegistered>().ok())
            .ok_or_else(|| rpc("register succeeded without an AgentRegistered event"))?
            .inner
            .agentId;
        Ok((tx, u64::try_from(id).map_err(|_| rpc("agent id out of range"))?))
    }
}
