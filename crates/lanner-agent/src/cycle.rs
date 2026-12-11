//! Port of `cycle.ts` (6c6c05c): `readView` and `runCycle`, same order, same holds, same log events.
//!
//! The chain port speaks `lanner-types`, so chain values flow straight into the domain.

use std::collections::{HashMap, HashSet};

use lanner_chain::{ChainError, ChainRead, ChainWrite, PayArgs};
use lanner_domain::engine::{hold_from_revert, reconcile, EngineContext, PayeeView};
use lanner_domain::invoice::{to_invoice_ref, IdTooLong};
use lanner_types::{
    Address, Amount, Hex, Hold, HoldReason, Intent, Invoice, InvoiceRef, InvoiceStatus, Millis, Paid, PaidBy, PayeeChain, RevertCode, Snapshot, WalletEvent,
    WalletEventKind,
};
use serde_json::{json, Value};

/// Everything read from the chain for one business. Refreshed, never edited.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChainView {
    pub chain_now: Millis,
    pub balance: Amount,
    pub allowance: Amount,
    pub intent: Option<Intent>,
    pub paused: bool,
    pub spent_today: Amount,
    pub agent_id: Option<u64>,
    /// The agent wallet's gas, when this runner pays its own fees on a real chain.
    pub agent_gas: Option<Amount>,
    /// True when this runner holds the key for the agent the owner authorised.
    pub agent_here: bool,
    pub recovery_delay_ms: Millis,
    pub payees: HashMap<Address, PayeeView>,
}

pub struct CycleDeps<'a, R, W> {
    /// Reads (any account).
    pub chain: &'a R,
    /// The agent's own writer, or `None` when no agent key is held here.
    pub agent: Option<&'a W>,
    pub recent_change_ms: Millis,
    /// Below this the agent can't pay its fees. `None` when gas doesn't apply (simulation).
    pub gas_min: Option<Amount>,
    /// Read every payee's wallet-change log. When false, logs are read only for payees changed
    /// within `recent_change_ms`; the rules only need `PayeeChain.last_changed_at`. TS default: true.
    pub fetch_history: bool,
}

/// Where the pass persists and reports. Errors from `save_all` / `update` stop the pass.
pub trait CycleHooks {
    /// A new chain view, before anything is paid.
    fn on_view(&mut self, _v: &ChainView) {}
    /// Persist the whole invoice list (after the engine re-judged it).
    fn save_all(&mut self, invoices: &[Invoice]) -> Result<(), String>;
    /// Persist one invoice change (after a payment or a hold).
    fn update(&mut self, id: &str, f: &dyn Fn(&Invoice) -> Invoice) -> Result<(), String>;
    /// Structured log line.
    fn log(&mut self, _event: &str, _data: Value) {}
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CycleError {
    /// A chain read or write failed for a reason other than a revert.
    Chain(ChainError),
    /// A hook refused to persist.
    Save(String),
    /// An invoice id over 32 bytes has no on-chain key.
    InvoiceId(String),
}

impl From<ChainError> for CycleError {
    fn from(e: ChainError) -> Self {
        CycleError::Chain(e)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CycleOutcome {
    pub view: Option<ChainView>,
    /// Something changed and another pass should follow.
    pub again: bool,
    pub paid: u32,
}

fn invoice_ref(inv: &Invoice) -> Result<InvoiceRef, CycleError> {
    to_invoice_ref(&inv.id).map_err(|IdTooLong| CycleError::InvoiceId(inv.id.clone()))
}

/// Logs for one payee. A failing log query must never stop payments: fall back to `last_changed_at`.
async fn payee_history<R: ChainRead, W>(d: &CycleDeps<'_, R, W>, addr: Address, c: &PayeeChain, now: Millis) -> Vec<WalletEvent> {
    let old = c.last_changed_at.is_some_and(|at| now.saturating_sub(at) > d.recent_change_ms);
    if !d.fetch_history && old {
        return vec![];
    }
    match d.chain.wallet_history(addr).await {
        Ok(h) => h,
        // Conservative (no log, so a zero tx hash): treat the last change as a wallet move, so a recent one is held for a person rather than paid blind.
        Err(_) => match (c.last_changed_at, c.payout_wallet) {
            (Some(at), Some(wallet)) => vec![WalletEvent { kind: WalletEventKind::Rotated, wallet, previous: None, at, tx_hash: lanner_types::TxHash([0; 32]) }],
            _ => vec![],
        },
    }
}

pub async fn read_view<R: ChainRead, W: ChainWrite>(d: &CycleDeps<'_, R, W>, s: &Snapshot) -> Result<Option<ChainView>, CycleError> {
    let Some(owner) = s.owner else { return Ok(None) };
    let (c, o) = (d.chain, owner);
    let chain_now = c.now().await?;
    let balance = c.balance_of(o).await?;
    let allowance = c.allowance_of(o).await?;
    let intent = c.intent_of(o).await?;
    let paused = c.is_paused(o).await?;
    let spent_today = c.spent_today(o).await?;
    let recovery_delay_ms = c.recovery_delay_ms().await?;
    let agent_id = match s.agent_address {
        Some(a) => c.agent_id_of(a).await?,
        None => None,
    };
    let agent_here = matches!((d.agent, s.agent_address), (Some(w), Some(a)) if w.account() == a);
    let agent_gas = match (agent_here, d.gas_min, s.agent_address) {
        (true, Some(_), Some(a)) => Some(c.native_balance_of(a).await?),
        _ => None,
    };
    let mut seen = HashSet::new();
    let mut payees = HashMap::new();
    for addr in s.invoices.iter().filter_map(|i| i.payee) {
        if !seen.insert(addr) {
            continue;
        }
        let chain = c.payee(addr).await?;
        let approved = c.is_approved_payee(o, addr).await?;
        let history = if chain.registered { payee_history(d, addr, &chain, chain_now).await } else { vec![] };
        payees.insert(addr, PayeeView { chain, history, approved: Some(approved) });
    }
    Ok(Some(ChainView { chain_now, balance, allowance, intent, paused, spent_today, agent_id, agent_gas, agent_here, recovery_delay_ms, payees }))
}

/// One pass of the payables agent, shared by the browser and the server worker.
pub async fn run_cycle<R: ChainRead, W: ChainWrite>(d: &CycleDeps<'_, R, W>, s: &Snapshot, h: &mut impl CycleHooks) -> Result<CycleOutcome, CycleError> {
    let Some(v) = read_view(d, s).await? else { return Ok(CycleOutcome { view: None, again: false, paid: 0 }) };
    h.on_view(&v);
    let owner = s.owner.expect("read_view returned a view, so there is an owner");
    let o = owner;

    // Anything paid on-chain that we haven't recorded (another tab, device or worker).
    let mut invoices = s.invoices.clone();
    let mut synced = false;
    for inv in s.invoices.iter().filter(|i| !matches!(i.status, InvoiceStatus::Paid | InvoiceStatus::Rejected) && i.payee.is_some()) {
        let r = invoice_ref(inv)?;
        if !d.chain.is_paid(o, r).await? {
            continue;
        }
        if let Some(rc) = d.chain.find_payment(r, Some(o)).await? {
            let paid = Paid {
                tx_hash: rc.tx_hash.into(),
                at: rc.at,
                by: if rc.paid_by == o { PaidBy::Owner } else { PaidBy::Agent },
                wallet: rc.wallet,
            };
            for i in invoices.iter_mut().filter(|i| i.id == inv.id) {
                *i = Invoice { status: InvoiceStatus::Paid, hold: None, paid: Some(paid.clone()), ..i.clone() };
            }
            synced = true;
        }
    }

    let gas_ok = match (v.agent_gas, d.gas_min) {
        (Some(gas), Some(min)) => gas >= min,
        _ => true,
    };
    let res = reconcile(
        &invoices,
        &EngineContext {
            now: v.chain_now,
            recent_change_ms: d.recent_change_ms,
            intent: v.intent,
            paused: v.paused,
            spent_today: v.spent_today,
            balance: v.balance,
            allowance: v.allowance,
            payees: v.payees.clone(),
            agent_can_pay: v.agent_here && gas_ok,
        },
    );
    if res.changed || synced {
        h.save_all(&res.invoices).map_err(CycleError::Save)?;
    }

    let (mut again, mut paid) = (false, 0);
    for inv in &res.pay {
        let agent = d.agent.expect("reconcile pays only when agent_here");
        let payee = inv.payee.expect("payable invoices have a payee");
        let judged = v.payees[&payee].chain.payout_wallet.expect("payable payees are registered");
        let args = PayArgs { owner: o, invoice: invoice_ref(inv)?, payee, amount: inv.amount };
        let attempt = async {
            let wallet = d.chain.simulate_pay(agent.account(), args).await?;
            if wallet != judged {
                return Ok(Err(wallet));
            }
            let tx = agent.pay(args).await?;
            let r = d.chain.receipt(tx.hash).await?;
            Ok::<_, ChainError>(Ok((tx, r)))
        };
        match attempt.await {
            Ok(Err(now)) => {
                h.log("agent.hold.destination-moved", json!({ "invoice": inv.id, "judged": judged.to_lower_hex(), "now": now.to_lower_hex() }));
                let at = v.chain_now;
                h.update(&inv.id, &|i| Invoice { status: InvoiceStatus::Held, hold: Some(Hold { reason: HoldReason::RecentChange, at }), ..i.clone() })
                    .map_err(CycleError::Save)?;
                again = true;
                continue;
            }
            Ok(Ok((tx, r))) => {
                let wallet = r.map_or(judged, |r| r.wallet);
                let tx_hash: Hex = tx.hash.into();
                h.log("agent.paid", json!({ "invoice": inv.id, "tx": tx_hash.as_str(), "wallet": wallet.to_lower_hex(), "amount": inv.amount.0.to_string() }));
                let p = Paid { tx_hash, at: tx.at, by: PaidBy::Agent, wallet };
                h.update(&inv.id, &|i| Invoice { status: InvoiceStatus::Paid, hold: None, paid: Some(p.clone()), ..i.clone() }).map_err(CycleError::Save)?;
                paid += 1;
            }
            Err(ChainError::Revert(rev)) => {
                let code = RevertCode::from(rev);
                h.log("agent.hold.revert", json!({ "invoice": inv.id, "code": code.name() }));
                let hold = Hold { reason: hold_from_revert(&code), at: v.chain_now };
                h.update(&inv.id, &|i| Invoice { status: InvoiceStatus::Held, hold: Some(hold.clone()), ..i.clone() }).map_err(CycleError::Save)?;
            }
            Err(e) => return Err(e.into()),
        }
        again = true; // spend changed: look again
    }
    Ok(CycleOutcome { view: Some(v), again, paid })
}

