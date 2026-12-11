//! `server/agent/worker.test.ts` on the in-memory ledger and an in-memory `WorkerDb`.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use lanner_agent::worker::*;
use lanner_chain::{ledger::Ledger, ledger::LedgerChain, ChainRead, ChainResult, InvoiceRef, PayArgs};
use lanner_types::{Address, HoldReason, Invoice, InvoiceStatus, PaidBy, Snapshot, V2};
use serde_json::{json, Value};

const U: u128 = 1_000_000;
const DAY: u64 = 86_400_000;

fn addr(n: u8) -> Address {
    Address([n; 20])
}
fn ta(a: Address) -> Address {
    Address(a.0)
}
const OWNER: u8 = 1;
const AGENT: u8 = 2;
const PAYEE: u8 = 3;
const WALLET: u8 = 4;

#[derive(Default)]
struct MemDb {
    businesses: Mutex<HashMap<Address, (Snapshot, u64)>>,
    leases: Mutex<HashMap<Address, (String, u64)>>,
    audit: Mutex<Vec<(String, String, Value)>>,
    clock: Mutex<u64>,
}

impl WorkerDb for MemDb {
    fn businesses_for_agent(&self, agent: Address) -> Result<Vec<Address>, String> {
        Ok(self.businesses.lock().unwrap().iter().filter(|(_, (s, _))| s.agent_address == Some(agent)).map(|(o, _)| *o).collect())
    }
    fn load(&self, owner: Address) -> Result<(Snapshot, u64), String> {
        Ok(self.businesses.lock().unwrap().get(&owner).cloned().unwrap_or((
            Snapshot { version: V2, owner: Some(owner), business_name: None, agent_address: None, invoices: vec![] },
            0,
        )))
    }
    fn save(&self, owner: Address, s: &Snapshot, expected: u64, _actor: &str) -> Result<u64, String> {
        let mut b = self.businesses.lock().unwrap();
        let cur = b.get(&owner).map_or(0, |(_, v)| *v);
        if cur != expected {
            return Err("Your data changed somewhere else. Reload to continue.".into());
        }
        b.insert(owner, (s.clone(), cur + 1));
        Ok(cur + 1)
    }
    fn record_audit(&self, _owner: Address, actor: &str, action: &str, data: Value) -> Result<(), String> {
        self.audit.lock().unwrap().push((actor.into(), action.into(), data));
        Ok(())
    }
    fn lease(&self, owner: Address, holder: &str, ms: u64) -> Result<bool, String> {
        let now = *self.clock.lock().unwrap();
        let mut l = self.leases.lock().unwrap();
        match l.get(&owner) {
            Some((h, until)) if *until >= now && h != holder => Ok(false),
            _ => {
                l.insert(owner, (holder.into(), now + ms));
                Ok(true)
            }
        }
    }
    fn release(&self, owner: Address, holder: &str) -> Result<(), String> {
        let mut l = self.leases.lock().unwrap();
        if l.get(&owner).is_some_and(|(h, _)| h == holder) {
            l.remove(&owner);
        }
        Ok(())
    }
}

struct World {
    chain: LedgerChain,
    agent: LedgerChain,
}

fn world() -> World {
    let chain = LedgerChain::new(Arc::new(Mutex::new(Ledger::new(1_000 * DAY))), addr(OWNER));
    {
        let mut l = chain.ledger();
        l.mint(addr(OWNER), lanner_chain::Amount(10_000 * U));
        l.approve(addr(OWNER), lanner_chain::Amount(5_000 * U));
        let now = l.now();
        l.set_intent(addr(OWNER), lanner_chain::Intent { agent: addr(AGENT), max_per_invoice: lanner_chain::Amount(500 * U), max_per_day: lanner_chain::Amount(1_000 * U), expiry: now + 30 * DAY }).unwrap();
        l.register(addr(PAYEE), addr(WALLET)).unwrap();
        l.advance(10 * DAY); // registration is old news
    }
    let agent = chain.act_as(addr(AGENT));
    World { chain, agent }
}

fn inv(id: &str, x: Value) -> Invoice {
    let mut v = json!({ "id": id, "payee": ta(addr(PAYEE)).to_lower_hex(), "payeeName": "Ada", "memo": "Logo", "amount": (100 * U).to_string(),
        "dueAt": 1, "createdAt": 1, "claimedWallet": null, "status": "awaiting-payee" });
    for (k, val) in x.as_object().unwrap() {
        v[k] = val.clone();
    }
    serde_json::from_value(v).unwrap()
}

fn paid_before(id: &str) -> Invoice {
    inv(id, json!({ "status": "paid", "paid": { "txHash": "0x1", "at": 1, "by": "owner", "wallet": ta(addr(WALLET)).to_lower_hex() } }))
}

fn snap(invoices: Vec<Invoice>) -> Snapshot {
    Snapshot { version: V2, owner: Some(ta(addr(OWNER))), business_name: Some("Kofi".into()), agent_address: Some(ta(addr(AGENT))), invoices }
}

fn owner_pays_once(w: &World) {
    let mut r = [0u8; 32];
    r[0] = 1;
    w.chain.ledger().pay(addr(OWNER), PayArgs { owner: addr(OWNER), invoice: InvoiceRef(r), payee: addr(PAYEE), amount: lanner_chain::Amount(U) }).unwrap();
}

fn run<R: ChainRead>(db: &MemDb, chain: &R, agent: &LedgerChain, holder: &str, recent: u64, log: &(dyn Fn(&str, &Value) + Sync)) -> RunSummary {
    pollster::block_on(run_agent_once(&WorkerDeps {
        db,
        chain,
        agent,
        recent_change_ms: recent,
        gas_min: None,
        holder,
        lease_ms: 120_000,
        max_passes_per_business: 5,
        log,
    }))
    .unwrap()
}

fn quiet(_: &str, _: &Value) {}

#[test]
fn pays_a_routine_invoice_to_the_registered_wallet_and_records_it_in_the_database() {
    let w = world();
    let db = MemDb::default();
    // The owner paid this payee once themself: that is what lets the agent pay them (F-2).
    owner_pays_once(&w);
    db.save(ta(addr(OWNER)), &snap(vec![paid_before("INV-1"), inv("INV-2", json!({}))]), 0, "owner").unwrap();
    let r = run(&db, &w.chain, &w.agent, "run-1", 72 * 3_600_000, &quiet);
    assert_eq!((r.businesses, r.paid, r.failed), (1, 1, 0));
    assert_eq!(w.chain.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(101 * U));
    let (s, _) = db.load(ta(addr(OWNER))).unwrap();
    let after = s.invoices.iter().find(|i| i.id == "INV-2").unwrap();
    assert_eq!(after.status, InvoiceStatus::Paid);
    let p = after.paid.as_ref().unwrap();
    assert_eq!((p.by, p.wallet), (PaidBy::Agent, ta(addr(WALLET))));
}

#[test]
fn holds_first_payments_and_anything_over_the_cap_for_a_person_never_pays_twice() {
    let w = world();
    let db = MemDb::default();
    db.save(ta(addr(OWNER)), &snap(vec![inv("INV-1", json!({})), inv("INV-9", json!({ "amount": (900 * U).to_string() }))]), 0, "owner").unwrap();
    assert_eq!(run(&db, &w.chain, &w.agent, "a", 1, &quiet).paid, 0);
    let (s, _) = db.load(ta(addr(OWNER))).unwrap();
    assert_eq!(s.invoices.iter().find(|i| i.id == "INV-1").unwrap().hold.as_ref().map(|h| h.reason), Some(HoldReason::NewPayee));
    assert_eq!(w.chain.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(0));
    assert_eq!(run(&db, &w.chain, &w.agent, "b", 1, &quiet).paid, 0);
}

#[test]
fn only_works_on_businesses_that_authorised_its_own_address() {
    let w = world();
    let db = MemDb::default();
    let s = Snapshot { agent_address: Some(ta(addr(9))), ..snap(vec![inv("INV-2", json!({}))]) };
    db.save(ta(addr(OWNER)), &s, 0, "owner").unwrap();
    assert_eq!(run(&db, &w.chain, &w.agent, "x", 1, &quiet).businesses, 0);
}

#[test]
fn skips_a_business_another_run_holds_a_lease_on() {
    let w = world();
    let db = MemDb::default();
    w.chain.ledger().approve_payee(addr(OWNER), addr(PAYEE)).unwrap();
    db.save(ta(addr(OWNER)), &snap(vec![paid_before("INV-1"), inv("INV-2", json!({}))]), 0, "owner").unwrap();
    db.leases.lock().unwrap().insert(ta(addr(OWNER)), ("other".into(), 60_000));
    let r = run(&db, &w.chain, &w.agent, "me", 1, &quiet);
    assert_eq!((r.skipped, r.paid), (1, 0));
    assert_eq!(w.chain.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(0));
    // An expired lease is taken over.
    *db.clock.lock().unwrap() = 60_001;
    assert_eq!(run(&db, &w.chain, &w.agent, "me", 1, &quiet).paid, 1);
}

#[test]
fn records_the_payment_in_the_audit_log_and_releases_the_lease() {
    let w = world();
    let db = MemDb::default();
    w.chain.ledger().approve_payee(addr(OWNER), addr(PAYEE)).unwrap();
    owner_pays_once(&w);
    db.save(ta(addr(OWNER)), &snap(vec![paid_before("INV-1"), inv("INV-2", json!({}))]), 0, "owner").unwrap();
    let logs = Mutex::new(Vec::<(String, Value)>::new());
    let log = |e: &str, d: &Value| logs.lock().unwrap().push((e.into(), d.clone()));
    assert_eq!(run(&db, &w.chain, &w.agent, "run-9", 72 * 3_600_000, &log).paid, 1);
    let audit = db.audit.lock().unwrap();
    assert!(audit.iter().any(|(actor, action, _)| action == "payment" && *actor == format!("agent:{}", ta(addr(AGENT)).to_lower_hex())));
    assert!(db.leases.lock().unwrap().is_empty(), "released at the end");
    let logs = logs.lock().unwrap();
    let paid = logs.iter().find(|(e, _)| e == "agent.paid").unwrap();
    assert_eq!(paid.1["owner"], ta(addr(OWNER)).to_lower_hex());
    assert_eq!(logs.last().unwrap().0, "agent.run");
    assert_eq!(logs.last().unwrap().1["paid"], 1);
}

/// A reader whose `now` lets a thief take the lease, as the TS test's `steal` does.
struct Thief<'a> {
    inner: &'a LedgerChain,
    db: &'a MemDb,
}

impl ChainRead for Thief<'_> {
    async fn now(&self) -> ChainResult<u64> {
        self.db.leases.lock().unwrap().insert(ta(addr(OWNER)), ("thief".into(), u64::MAX));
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
        self.inner.simulate_pay(from, p).await
    }
}

#[test]
fn stops_a_business_whose_lease_was_taken_over_mid_run_instead_of_racing() {
    let w = world();
    let db = MemDb::default();
    w.chain.ledger().approve_payee(addr(OWNER), addr(PAYEE)).unwrap();
    db.save(ta(addr(OWNER)), &snap(vec![inv("INV-2", json!({}))]), 0, "owner").unwrap();
    let logs = Mutex::new(Vec::<String>::new());
    let log = |e: &str, _: &Value| logs.lock().unwrap().push(e.into());
    let r = run(&db, &Thief { inner: &w.chain, db: &db }, &w.agent, "me", 1, &log);
    assert_eq!(r.failed, 1);
    assert!(logs.lock().unwrap().iter().any(|e| e == "agent.business.error"));
    assert_eq!(w.chain.ledger().balance_of(addr(WALLET)), lanner_chain::Amount(0));
    assert_eq!(db.leases.lock().unwrap()[&ta(addr(OWNER))].0, "thief", "the thief's lease is not released by us");
}
