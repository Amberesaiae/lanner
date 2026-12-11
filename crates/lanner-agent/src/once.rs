//! One agent pass over a snapshot, outside any database: what `lanner agent run-once` runs.
//!
//! [`run_once`] is the worker's inner loop without leases: passes repeat while something changed, up to
//! `max_passes`, and every write goes through the same [`run_cycle`]. [`dry_run`] reads the chain,
//! re-judges, and dry-runs each payment the agent would make, sending nothing and needing no key.

use lanner_chain::{ChainError, ChainRead, ChainResult, ChainWrite, Intent, PayArgs, Revert, TxResult};
use lanner_domain::engine::{reconcile, EngineContext};
use lanner_types::{Address, Amount, Invoice, Millis, Snapshot};
use serde_json::Value;

use crate::cycle::{read_view, run_cycle, ChainView, CycleDeps, CycleError, CycleHooks};

#[derive(Debug, Clone, Copy)]
pub struct OnceConfig {
    pub recent_change_ms: Millis,
    /// Below this the agent can't pay its fees. `None` when gas doesn't apply.
    pub gas_min: Option<Amount>,
    /// Worker default: 5.
    pub max_passes: u32,
    /// Read every payee's wallet-change log, not only recent changes (the TS default).
    pub fetch_history: bool,
}

/// Applies each change to an in-memory snapshot and keeps the log.
struct Memory {
    snapshot: Snapshot,
    logs: Vec<(String, Value)>,
}

impl CycleHooks for Memory {
    fn save_all(&mut self, invoices: &[Invoice]) -> Result<(), String> {
        self.snapshot.invoices = invoices.to_vec();
        Ok(())
    }
    fn update(&mut self, id: &str, f: &dyn Fn(&Invoice) -> Invoice) -> Result<(), String> {
        for i in self.snapshot.invoices.iter_mut().filter(|i| i.id == id) {
            *i = f(i);
        }
        Ok(())
    }
    fn log(&mut self, event: &str, data: Value) {
        self.logs.push((event.to_owned(), data));
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OnceReport {
    /// The snapshot after the last pass.
    pub snapshot: Snapshot,
    pub paid: u32,
    pub passes: u32,
    /// `agent.*` events in order.
    pub logs: Vec<(String, Value)>,
}

pub async fn run_once<R: ChainRead, W: ChainWrite>(chain: &R, agent: &W, cfg: OnceConfig, snapshot: Snapshot) -> Result<OnceReport, CycleError> {
    let deps = CycleDeps { chain, agent: Some(agent), recent_change_ms: cfg.recent_change_ms, gas_min: cfg.gas_min, fetch_history: cfg.fetch_history };
    let mut mem = Memory { snapshot, logs: vec![] };
    let (mut paid, mut passes) = (0, 0);
    while passes < cfg.max_passes {
        passes += 1;
        let snap = mem.snapshot.clone();
        let out = run_cycle(&deps, &snap, &mut mem).await?;
        paid += out.paid;
        if !out.again {
            break;
        }
    }
    Ok(OnceReport { snapshot: mem.snapshot, paid, passes, logs: mem.logs })
}

/// A payment the agent would make now, and what its dry run said.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WouldPay {
    pub invoice: String,
    pub amount: Amount,
    /// The wallet the rules judged.
    pub judged: Address,
    /// The dry run: the wallet the money would reach, or the revert / transport error.
    pub dry_run: Result<Address, ChainError>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DryReport {
    pub view: Option<ChainView>,
    /// The invoices as the rules now judge them. Nothing is saved.
    pub invoices: Vec<Invoice>,
    pub would_pay: Vec<WouldPay>,
}

/// Same reads and judgement as a live pass, no writes. `agent` is only the address the dry runs are made as;
/// a business whose `agent_address` is not `agent` is judged as unpayable by this runner, like a live pass.
pub async fn dry_run<R: ChainRead>(chain: &R, agent: Address, cfg: OnceConfig, snapshot: &Snapshot) -> Result<DryReport, CycleError> {
    let observer = Observer(agent);
    let deps = CycleDeps { chain, agent: Some(&observer), recent_change_ms: cfg.recent_change_ms, gas_min: cfg.gas_min, fetch_history: cfg.fetch_history };
    let Some(v) = read_view(&deps, snapshot).await? else { return Ok(DryReport { view: None, invoices: snapshot.invoices.clone(), would_pay: vec![] }) };
    let gas_ok = match (v.agent_gas, cfg.gas_min) {
        (Some(gas), Some(min)) => gas >= min,
        _ => true,
    };
    let res = reconcile(
        &snapshot.invoices,
        &EngineContext {
            now: v.chain_now,
            recent_change_ms: cfg.recent_change_ms,
            intent: v.intent,
            paused: v.paused,
            spent_today: v.spent_today,
            balance: v.balance,
            allowance: v.allowance,
            payees: v.payees.clone(),
            agent_can_pay: v.agent_here && gas_ok,
        },
    );
    let mut would_pay = Vec::new();
    for inv in &res.pay {
        let payee = inv.payee.expect("payable invoices have a payee");
        let judged = v.payees[&payee].chain.payout_wallet.expect("payable payees are registered");
        let invoice = lanner_domain::invoice::to_invoice_ref(&inv.id).map_err(|_| CycleError::InvoiceId(inv.id.clone()))?;
        let args = PayArgs {
            owner: snapshot.owner.expect("a view implies an owner"),
            invoice,
            payee,
            amount: inv.amount,
        };
        let dry_run = chain.simulate_pay(observer.0, args).await;
        would_pay.push(WouldPay { invoice: inv.id.clone(), amount: inv.amount, judged, dry_run });
    }
    Ok(DryReport { view: Some(v), invoices: res.invoices, would_pay })
}

/// A writer that is only an address: it makes `agent_here` true and refuses every write.
struct Observer(Address);

impl ChainWrite for Observer {
    fn account(&self) -> Address {
        self.0
    }
    async fn approve(&self, _: Amount) -> ChainResult<TxResult> {
        refuse()
    }
    async fn set_intent(&self, _: Intent) -> ChainResult<TxResult> {
        refuse()
    }
    async fn clear_intent(&self) -> ChainResult<TxResult> {
        refuse()
    }
    async fn pause(&self) -> ChainResult<TxResult> {
        refuse()
    }
    async fn unpause(&self) -> ChainResult<TxResult> {
        refuse()
    }
    async fn approve_payee(&self, _: Address) -> ChainResult<TxResult> {
        refuse()
    }
    async fn revoke_payee(&self, _: Address) -> ChainResult<TxResult> {
        refuse()
    }
    async fn pay(&self, _: PayArgs) -> ChainResult<TxResult> {
        refuse()
    }
    async fn send_native(&self, _: Address, _: Amount) -> ChainResult<TxResult> {
        refuse()
    }
    async fn register_payee(&self, _: Address) -> ChainResult<TxResult> {
        refuse()
    }
    async fn rotate_wallet(&self, _: Address, _: Address) -> ChainResult<TxResult> {
        refuse()
    }
    async fn request_recovery(&self, _: Address, _: Address) -> ChainResult<TxResult> {
        refuse()
    }
    async fn veto_recovery(&self, _: Address) -> ChainResult<TxResult> {
        refuse()
    }
    async fn finalize_recovery(&self, _: Address) -> ChainResult<TxResult> {
        refuse()
    }
    async fn register_agent(&self, _: &str) -> ChainResult<(TxResult, u64)> {
        refuse()
    }
}

fn refuse<T>() -> ChainResult<T> {
    Err(ChainError::Revert(Revert::NotAuthorized))
}
