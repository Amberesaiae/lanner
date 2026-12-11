//! `WorkerDb` on the real SQLite store: what the worker reads back is what it saved.

use lanner_agent::db::SqliteWorkerDb;
use lanner_agent::worker::WorkerDb;
use lanner_store::{AuditLog, SqliteStore};
use lanner_types::{Address, Snapshot};
use serde_json::{json, Value};

const OWNER: &str = "0x00000000000000000000000000000000000000a1";
const AGENT: &str = "0x00000000000000000000000000000000000000c3";

fn a(s: &str) -> Address { s.parse().unwrap() }

fn snap(amount: &str) -> Snapshot {
    serde_json::from_value(json!({
        "version": 2, "owner": OWNER, "businessName": "Shop", "agentAddress": AGENT,
        "invoices": [{ "id": "INV-1", "payee": "0x00000000000000000000000000000000000000b2", "payeeName": "Ada", "memo": "Logo",
                       "amount": amount, "dueAt": 1, "createdAt": 0, "claimedWallet": null, "status": "ready" }],
    }))
    .unwrap()
}

fn db() -> SqliteWorkerDb {
    SqliteWorkerDb { store: SqliteStore::open_in_memory().unwrap(), now: || 1_000 }
}

#[test]
fn a_saved_snapshot_loads_back_identically_with_big_amounts_on_disk() {
    let db = db();
    assert_eq!(db.load(a(OWNER)).unwrap().1, 0);
    let s = snap("340282366920938463463374607431768211455");
    assert_eq!(db.save(a(OWNER), &s, 0, "agent:x").unwrap(), 1);
    assert_eq!(db.load(a(OWNER)).unwrap(), (s, 1));
    let raw = db.store.recent(1).unwrap().remove(0);
    let body: Value = serde_json::from_str(&raw.body).unwrap();
    assert_eq!((raw.kind.as_str(), body["input"]["actor"].clone(), body["at"].clone()), ("save", json!("agent:x"), json!(1_000)));
}

#[test]
fn a_stale_save_gets_the_browser_conflict_message() {
    let db = db();
    db.save(a(OWNER), &snap("5"), 0, "owner").unwrap();
    assert_eq!(db.save(a(OWNER), &snap("6"), 0, "agent:x").unwrap_err(), "Your data changed somewhere else. Reload to continue.");
    assert_eq!(db.load(a(OWNER)).unwrap().0, snap("5"));
}

#[test]
fn businesses_leases_and_audit_go_through_the_store() {
    let db = db();
    db.save(a(OWNER), &snap("5"), 0, "owner").unwrap();
    assert_eq!(db.businesses_for_agent(a(AGENT)).unwrap(), vec![a(OWNER)]);
    assert!(db.lease(a(OWNER), "w1", 60_000).unwrap());
    assert!(!db.lease(a(OWNER), "w2", 60_000).unwrap());
    db.release(a(OWNER), "w1").unwrap();
    assert!(db.lease(a(OWNER), "w2", 60_000).unwrap());
    db.record_audit(a(OWNER), "agent:x", "agent.paid", json!({ "invoice": "INV-1" })).unwrap();
    assert_eq!(db.store.recent(1).unwrap()[0].kind, "agent.paid");
    assert_eq!(db.store.verify().unwrap(), Ok(2));
}
