//! `cycle.test.ts` plus the pass's paying, syncing and holding behaviour, on the in-memory ledger.

use std::sync::{
    atomic::{AtomicU32, Ordering},
    Arc, Mutex,
};

use lanner_agent::cycle::*;
use lanner_chain::{ledger::Ledger, ledger::LedgerChain, ChainError, ChainRead, ChainResult, InvoiceRef, PayArgs, Revert};
use lanner_types::{Address, Amount, HoldReason, Invoice, InvoiceStatus, PaidBy, Snapshot, V2};
use serde_json::{json, Value};

const U: u128 = 1_000_000;
const DAY: u64 = 86_400_000;
const RECENT: u64 = 72 * 3_600_000;

fn addr(n: u8) -> Address {
    Address([n; 20])
}
fn ta(a: Address) -> Address {
    Address(a.0)
}

const OWNER: u8 = 1;
const PAYEE: u8 = 2;
const WALLET: u8 = 3;
const AGENT: u8 = 4;

fn invoice(id: &str, payee: Address, amount: u128) -> Invoice {
    serde_json::from_value(json!({
        "id": id, "payee": format!("0x{}", hex(&payee.0)), "payeeName": "A", "memo": "", "amount": amount.to_string(),
        "dueAt": 1, "createdAt": 1, "claimedWallet": null, "status": "ready"
    }))
    .unwrap()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn snapshot(agent: Option<Address>, invoices: Vec<Invoice>) -> Snapshot {
    Snapshot { version: V2, owner: Some(ta(addr(OWNER))), business_name: None, agent_address: agent.map(ta), invoices }
}

/// The owner authorised AGENT for 100 a day, funded 10, the payee registered long ago and approved.
fn funded() -> LedgerChain {
    let base = LedgerChain::new(Arc::new(Mutex::new(Ledger::new(1_000 * DAY))), addr(OWNER));
    {
        let mut l = base.ledger();
        l.mint(addr(OWNER), lanner_chain::Amount(10 * U));
        l.approve(addr(OWNER), lanner_chain::Amount(10 * U));
        l.register(addr(PAYEE), addr(WALLET)).unwrap();
        l.set_intent(addr(OWNER), lanner_chain::Intent { agent: addr(AGENT), max_per_invoice: lanner_chain::Amount(5 * U), max_per_day: lanner_chain::Amount(100 * U), expiry: 2_000 * DAY }).unwrap();
        l.approve_payee(addr(OWNER), addr(PAYEE)).unwrap();
        l.mint_native(addr(AGENT), lanner_chain::Amount(1_000));
        l.advance(10 * DAY);
    }
    base
}

#[derive(Default)]
struct Rec {
    invoices: Vec<Invoice>,
    saves: u32,
    updates: Vec<String>,
    logs: Vec<(String, Value)>,
    views: u32,
}

impl CycleHooks for Rec {
    fn on_view(&mut self, _v: &ChainView) {
        self.views += 1;
    }
    fn save_all(&mut self, invoices: &[Invoice]) -> Result<(), String> {
        self.saves += 1;
        self.invoices = invoices.to_vec();
        Ok(())
    }
    fn update(&mut self, id: &str, f: &dyn Fn(&Invoice) -> Invoice) -> Result<(), String> {
        self.updates.push(id.into());
        for i in self.invoices.iter_mut().filter(|i| i.id == id) {
            *i = f(i);
        }
        Ok(())
    }
    fn log(&mut self, event: &str, data: Value) {
        self.logs.push((event.into(), data));
    }
}

fn rec(s: &Snapshot) -> Rec {
    Rec { invoices: s.invoices.clone(), ..Default::default() }
}

fn deps<'a, R: ChainRead>(chain: &'a R, agent: Option<&'a LedgerChain>) -> CycleDeps<'a, R, LedgerChain> {
    CycleDeps { chain, agent, recent_change_ms: RECENT, gas_min: None, fetch_history: true }
}

/// A reader that delegates to the ledger, with hooks to break or count single reads.
struct Wrapped {
    inner: LedgerChain,
    history_fails: bool,
    history_reads: AtomicU32,
    simulate: Option<ChainResult<Address>>,
}

impl Wrapped {
    fn new(inner: LedgerChain) -> Self {
        Self { inner, history_fails: false, history_reads: AtomicU32::new(0), simulate: None }
    }
}

impl ChainRead for Wrapped {
    async fn now(&self) -> ChainResult<u64> {
        self.inner.now().await
    }
    async fn balance_of(&self, a: Address) -> ChainResult<lanner_types::Amount> {
        self.inner.balance_of(a).await
    }
    async fn native_balance_of(&self, a: Address) -> ChainResult<lanner_types::Amount> {
        self.inner.native_balance_of(a).await
    }
    async fn allowance_of(&self, o: Address) -> ChainResult<lanner_types::Amount> {
        self.inner.allowance_of(o).await
    }
    async fn intent_of(&self, o: Address) -> ChainResult<Option<lanner_chain::Intent>> {
        self.inner.intent_of(o).await
    }
    async fn is_paused(&self, o: Address) -> ChainResult<bool> {
        self.inner.is_paused(o).await
    }
    async fn spent_today(&self, o: Address) -> ChainResult<lanner_types::Amount> {
        self.inner.spent_today(o).await
    }
    async fn is_paid(&self, o: Address, i: InvoiceRef) -> ChainResult<bool> {
        self.inner.is_paid(o, i).await
    }
    async fn is_approved_payee(&self, o: Address, p: Address) -> ChainResult<bool> {
        self.inner.is_approved_payee(o, p).await
    }
    async fn payee(&self, i: Address) -> ChainResult<lanner_chain::PayeeChain> {
        self.inner.payee(i).await
    }
    async fn wallet_history(&self, i: Address) -> ChainResult<Vec<lanner_chain::WalletEvent>> {
        self.history_reads.fetch_add(1, Ordering::SeqCst);
        if self.history_fails {
            return Err(ChainError::Rpc("range too large".into()));
        }
        self.inner.wallet_history(i).await
    }
    async fn agent_id_of(&self, w: Address) -> ChainResult<Option<u64>> {
        self.inner.agent_id_of(w).await
    }
    async fn recovery_delay_ms(&self) -> ChainResult<u64> {
        self.inner.recovery_delay_ms().await
    }
    async fn receipt(&self, tx: lanner_chain::TxHash) -> ChainResult<Option<lanner_chain::PaymentReceipt>> {
        self.inner.receipt(tx).await
    }
    async fn find_payment(&self, i: InvoiceRef, o: Option<Address>) -> ChainResult<Option<lanner_chain::PaymentReceipt>> {
        self.inner.find_payment(i, o).await
    }
    async fn simulate_pay(&self, from: Address, p: PayArgs) -> ChainResult<Address> {
        match self.simulate.clone() {
            Some(r) => r,
            None => self.inner.simulate_pay(from, p).await,
        }
    }
}

fn block<T>(f: impl std::future::Future<Output = T>) -> T {
    pollster::block_on(f)
}

// ── cycle.test.ts: readView history (B4) ──

#[test]
fn a_failing_log_query_does_not_stop_the_read_the_last_change_still_counts() {
    let base = LedgerChain::new(Arc::new(Mutex::new(Ledger::new(1_000 * DAY))), addr(OWNER));
    base.ledger().mint(addr(OWNER), lanner_chain::Amount(10 * U));
    base.ledger().register(addr(PAYEE), addr(WALLET)).unwrap();
    let mut chain = Wrapped::new(base);
    chain.history_fails = true;
    let s = snapshot(None, vec![invoice("I", addr(PAYEE), U)]);
    let v = block(read_view(&deps(&chain, None), &s)).unwrap().unwrap();
    let p = &v.payees[&ta(addr(PAYEE))];
    assert_eq!(p.history.len(), 1);
    assert_eq!(Some(p.history[0].at), p.chain.last_changed_at);
    assert_eq!(p.history[0].wallet, ta(addr(WALLET)));
}

#[test]
fn skips_the_log_read_for_a_payee_unchanged_beyond_the_window_when_history_is_not_needed() {
    let base = LedgerChain::new(Arc::new(Mutex::new(Ledger::new(1_000 * DAY))), addr(OWNER));
    base.ledger().register(addr(PAYEE), addr(WALLET)).unwrap();
    base.ledger().advance(10 * DAY);
    let chain = Wrapped::new(base);
    let s = snapshot(None, vec![invoice("I", addr(PAYEE), 1)]);
    block(read_view(&CycleDeps { fetch_history: false, ..deps(&chain, None) }, &s)).unwrap();
    assert_eq!(chain.history_reads.load(Ordering::SeqCst), 0);
    block(read_view(&deps(&chain, None), &s)).unwrap();
    assert_eq!(chain.history_reads.load(Ordering::SeqCst), 1);
}

#[test]
fn a_recently_changed_payee_still_has_its_log_read_without_full_history() {
    let base = LedgerChain::new(Arc::new(Mutex::new(Ledger::new(1_000 * DAY))), addr(OWNER));
    base.ledger().register(addr(PAYEE), addr(WALLET)).unwrap();
    let chain = Wrapped::new(base);
    let s = snapshot(None, vec![invoice("I", addr(PAYEE), 1)]);
    let v = block(read_view(&CycleDeps { fetch_history: false, ..deps(&chain, None) }, &s)).unwrap().unwrap();
    assert_eq!(chain.history_reads.load(Ordering::SeqCst), 1);
    assert_eq!(v.payees[&ta(addr(PAYEE))].history.len(), 1);
}

#[test]
fn no_owner_means_no_view_and_nothing_done() {
    let chain = funded();
    let mut s = snapshot(None, vec![invoice("I", addr(PAYEE), U)]);
    s.owner = None;
    let mut h = rec(&s);
    let out = block(run_cycle(&deps(&chain, Some(&chain.act_as(addr(AGENT)))), &s, &mut h)).unwrap();
    assert_eq!(out, CycleOutcome { view: None, again: false, paid: 0 });
    assert_eq!((h.saves, h.views), (0, 0));
}

// ── runCycle ──

#[test]
fn pays_a_routine_invoice_to_the_registered_wallet_and_records_it() {
    let chain = funded();
    let agent = chain.act_as(addr(AGENT));
    let s = snapshot(Some(addr(AGENT)), vec![invoice("INV-1", addr(PAYEE), 2 * U)]);
    let mut h = rec(&s);
    let out = block(run_cycle(&deps(&chain, Some(&agent)), &s, &mut h)).unwrap();
    assert_eq!((out.paid, out.again), (1, true));
    assert!(out.view.as_ref().unwrap().agent_here);
    assert_eq!(chain.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(2 * U));
    let inv = &h.invoices[0];
    assert_eq!(inv.status, InvoiceStatus::Paid);
    let paid = inv.paid.as_ref().unwrap();
    assert_eq!((paid.by, paid.wallet), (PaidBy::Agent, ta(addr(WALLET))));
    let (event, data) = &h.logs[0];
    assert_eq!(event, "agent.paid");
    assert_eq!(data["amount"], (2 * U).to_string());
    assert_eq!(data["tx"], paid.tx_hash.as_str());
    // The next pass on the saved state has nothing to do.
    let s2 = Snapshot { invoices: h.invoices.clone(), ..s };
    let out2 = block(run_cycle(&deps(&chain, Some(&agent)), &s2, &mut rec(&s2))).unwrap();
    assert_eq!((out2.paid, out2.again), (0, false));
}

#[test]
fn without_the_agent_key_here_nothing_is_paid() {
    let chain = funded();
    let s = snapshot(Some(addr(AGENT)), vec![invoice("INV-1", addr(PAYEE), 2 * U)]);
    let other = chain.act_as(addr(9));
    for agent in [None, Some(&other)] {
        let out = block(run_cycle(&deps(&chain, agent), &s, &mut rec(&s))).unwrap();
        assert_eq!(out.paid, 0);
        assert!(!out.view.unwrap().agent_here);
    }
    assert_eq!(chain.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(0));
}

#[test]
fn below_the_gas_floor_the_agent_holds_instead_of_paying() {
    let chain = funded();
    let agent = chain.act_as(addr(AGENT));
    let s = snapshot(Some(addr(AGENT)), vec![invoice("INV-1", addr(PAYEE), 2 * U)]);
    let mut h = rec(&s);
    let out = block(run_cycle(&CycleDeps { gas_min: Some(Amount(1_001)), ..deps(&chain, Some(&agent)) }, &s, &mut h)).unwrap();
    assert_eq!(out.paid, 0);
    assert_eq!(out.view.unwrap().agent_gas, Some(Amount(1_000)));
    // The invoice stays ready for a person; `agent-inactive` is a notice, not a hold.
    assert_eq!((h.invoices[0].status, h.updates.len()), (InvoiceStatus::Ready, 0));
    assert_eq!(chain.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(0));
    let out = block(run_cycle(&CycleDeps { gas_min: Some(Amount(1_000)), ..deps(&chain, Some(&agent)) }, &s, &mut rec(&s))).unwrap();
    assert_eq!(out.paid, 1, "exactly at the floor still pays");
}

#[test]
fn a_payment_made_elsewhere_is_recorded_as_paid_by_the_owner() {
    let chain = funded();
    let inv = invoice("INV-9", addr(PAYEE), U);
    let r = InvoiceRef({
        let mut b = [0u8; 32];
        b[..5].copy_from_slice(b"INV-9");
        b
    });
    chain.ledger().pay(addr(OWNER), PayArgs { owner: addr(OWNER), invoice: r, payee: addr(PAYEE), amount: lanner_chain::Amount(U) }).unwrap();
    let s = snapshot(Some(addr(AGENT)), vec![inv]);
    let mut h = rec(&s);
    let out = block(run_cycle(&deps(&chain, Some(&chain.act_as(addr(AGENT)))), &s, &mut h)).unwrap();
    assert_eq!(out.paid, 0, "never paid twice");
    assert_eq!(h.saves, 1);
    let paid = h.invoices[0].paid.as_ref().unwrap();
    assert_eq!((h.invoices[0].status, paid.by, paid.wallet), (InvoiceStatus::Paid, PaidBy::Owner, ta(addr(WALLET))));
    assert_eq!(chain.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(U));
}

#[test]
fn a_dry_run_landing_on_another_wallet_holds_as_recent_change_and_sends_nothing() {
    let base = funded();
    let agent = base.act_as(addr(AGENT));
    let mut chain = Wrapped::new(base.clone());
    chain.simulate = Some(Ok(addr(7)));
    let s = snapshot(Some(addr(AGENT)), vec![invoice("INV-1", addr(PAYEE), 2 * U)]);
    let mut h = rec(&s);
    let out = block(run_cycle(&deps(&chain, Some(&agent)), &s, &mut h)).unwrap();
    assert_eq!((out.paid, out.again), (0, true));
    assert_eq!(h.invoices[0].status, InvoiceStatus::Held);
    assert_eq!(h.invoices[0].hold.as_ref().unwrap().reason, HoldReason::RecentChange);
    assert_eq!(h.logs[0].0, "agent.hold.destination-moved");
    assert_eq!(h.logs[0].1["now"], format!("0x{}", hex(&[7; 20])));
    assert_eq!(base.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(0));
}

#[test]
fn a_revert_becomes_the_matching_hold() {
    for (rev, reason) in [
        (Revert::OwnerPaused, HoldReason::AgentInactive),
        (Revert::ExceedsDailyCap { amount: lanner_chain::Amount(1), remaining: lanner_chain::Amount(0) }, HoldReason::DailyCap),
        (Revert::InsufficientAllowance, HoldReason::Funds),
        (Revert::PayeeNotApproved, HoldReason::NewPayee),
    ] {
        let base = funded();
        let agent = base.act_as(addr(AGENT));
        let mut chain = Wrapped::new(base);
        chain.simulate = Some(Err(ChainError::Revert(rev)));
        let s = snapshot(Some(addr(AGENT)), vec![invoice("INV-1", addr(PAYEE), 2 * U)]);
        let mut h = rec(&s);
        let out = block(run_cycle(&deps(&chain, Some(&agent)), &s, &mut h)).unwrap();
        assert_eq!((out.paid, out.again), (0, true));
        assert_eq!(h.invoices[0].hold.as_ref().unwrap().reason, reason, "{rev:?}");
        assert_eq!(h.logs[0], ("agent.hold.revert".to_string(), json!({ "invoice": "INV-1", "code": rev.name() })));
    }
}

#[test]
fn a_non_revert_chain_error_stops_the_pass_and_sends_nothing() {
    let base = funded();
    let agent = base.act_as(addr(AGENT));
    let mut chain = Wrapped::new(base.clone());
    chain.simulate = Some(Err(ChainError::Rpc("connection reset".into())));
    let s = snapshot(Some(addr(AGENT)), vec![invoice("INV-1", addr(PAYEE), 2 * U)]);
    let err = block(run_cycle(&deps(&chain, Some(&agent)), &s, &mut rec(&s))).unwrap_err();
    assert_eq!(err, CycleError::Chain(ChainError::Rpc("connection reset".into())));
    assert_eq!(base.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(0));
}

#[test]
fn an_invoice_id_with_no_on_chain_key_stops_the_pass() {
    let chain = funded();
    let agent = chain.act_as(addr(AGENT));
    let s = snapshot(Some(addr(AGENT)), vec![invoice(&"x".repeat(33), addr(PAYEE), U)]);
    let err = block(run_cycle(&deps(&chain, Some(&agent)), &s, &mut rec(&s))).unwrap_err();
    assert_eq!(err, CycleError::InvoiceId("x".repeat(33)));
}

#[test]
fn a_failed_save_stops_the_pass_before_paying() {
    struct Refuse;
    impl CycleHooks for Refuse {
        fn save_all(&mut self, _: &[Invoice]) -> Result<(), String> {
            Err("version clash".into())
        }
        fn update(&mut self, _: &str, _: &dyn Fn(&Invoice) -> Invoice) -> Result<(), String> {
            Err("version clash".into())
        }
    }
    let chain = funded();
    let agent = chain.act_as(addr(AGENT));
    let mut s = snapshot(Some(addr(AGENT)), vec![invoice("INV-1", addr(PAYEE), 2 * U)]);
    s.invoices[0].status = InvoiceStatus::AwaitingPayee; // forces a save before the pay loop
    let err = block(run_cycle(&deps(&chain, Some(&agent)), &s, &mut Refuse)).unwrap_err();
    assert_eq!(err, CycleError::Save("version clash".into()));
    assert_eq!(chain.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(0));
}
