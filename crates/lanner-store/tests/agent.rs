//! The server agent's tables and business audit rows, ported from frontend/server (hardening.test.ts, store.ts).

use lanner_store::*;
use serde_json::{json, Value};

const OWNER: &str = "0x00000000000000000000000000000000000000a1";
const AGENT: &str = "0x00000000000000000000000000000000000000Cc";

fn owner() -> Owner { Owner::parse(OWNER).unwrap() }

fn inv(id: &str, status: &str) -> Invoice {
    serde_json::from_value(json!({ "id": id, "status": status, "payeeName": "Acme", "memo": "m", "amount": {"$big": "5"}, "dueAt": 1u64 })).unwrap()
}

fn snap(agent: Option<&str>, invoices: Vec<Invoice>) -> Snapshot {
    Snapshot { version: 2, owner: Some(OWNER.into()), business_name: None, agent_address: agent.map(String::from), invoices }
}

fn last(db: &SqliteStore) -> (String, Value) {
    let r = db.recent(1).unwrap().remove(0);
    let body: Value = serde_json::from_str(&r.body).unwrap();
    (r.kind, body)
}

#[test]
fn a_run_starts_once_and_a_stuck_one_is_reaped_then_retried() {
    let db = SqliteStore::open_in_memory().unwrap();
    assert!(db.start_run("e1", 0).unwrap());
    assert!(!db.start_run("e1", 10).unwrap(), "still running: duplicate");
    assert!(db.reap_stuck_runs(60_000, 59_999).unwrap().is_empty(), "not old enough yet");
    assert_eq!(db.reap_stuck_runs(60_000, 3_600_000).unwrap(), vec![Some("e1".to_string())]);
    assert!(db.start_run("e1", 3_600_001).unwrap(), "a reaped run is retried");
    db.finish_run("e1", 2, 1, None, 3_600_002).unwrap();
    assert!(!db.start_run("e1", 3_600_003).unwrap(), "a finished run never runs again");
    assert!(db.reap_stuck_runs(0, 9_000_000_000_000).unwrap().is_empty());
    assert_eq!(db.finish_run("e1", 0, 0, None, 1), Err(StoreError::NotFound("open run e1".into())));
    db.start_run("e2", 0).unwrap();
    db.finish_run("e2", 0, 0, Some("rpc down"), 5).unwrap();
    assert!(db.start_run("e2", 6).unwrap(), "a failed run is retried");
}

#[test]
fn a_lease_excludes_other_holders_until_it_lapses() {
    let db = SqliteStore::open_in_memory().unwrap();
    assert!(db.lease(&owner(), "a", 1_000, 0).unwrap());
    assert!(!db.lease(&owner(), "b", 1_000, 500).unwrap());
    assert!(db.lease(&owner(), "a", 1_000, 900).unwrap(), "the holder renews");
    assert!(!db.lease(&owner(), "b", 1_000, 1_900).unwrap());
    assert!(db.lease(&owner(), "b", 1_000, 1_901).unwrap(), "a lapsed lease is taken over");
    db.release(&owner(), "a").unwrap();
    assert!(!db.lease(&owner(), "a", 1_000, 1_902).unwrap(), "only the holder releases");
    db.release(&owner(), "b").unwrap();
    assert!(db.lease(&owner(), "a", 1_000, 1_903).unwrap());
}

#[test]
fn businesses_are_found_by_agent_in_any_case() {
    let db = SqliteStore::open_in_memory().unwrap();
    db.save(&owner(), &snap(Some(AGENT), vec![]), Version(0)).unwrap();
    assert_eq!(db.businesses_for_agent(&AGENT.to_uppercase().replace("0X", "0x")).unwrap(), vec![owner()]);
    assert!(db.businesses_for_agent("0x00000000000000000000000000000000000000dd").unwrap().is_empty());
}

#[test]
fn an_audited_save_writes_the_diff_on_the_chain_or_nothing() {
    let db = SqliteStore::open_in_memory().unwrap();
    db.save_audited(&owner(), &snap(None, vec![inv("A", "ready"), inv("B", "ready")]), Version(0), "owner", 7).unwrap();
    let (kind, body) = last(&db);
    assert_eq!(kind, "save");
    assert_eq!(body["input"], json!({ "owner": OWNER, "actor": "owner" }));
    assert_eq!(body["output"], json!({ "version": 1, "invoices": 2, "added": ["A", "B"], "removed": [], "changed": [], "truncated": false }));
    assert_eq!(body["at"], 7);
    db.save_audited(&owner(), &snap(None, vec![inv("A", "paid")]), Version(1), "agent:x", 8).unwrap();
    assert_eq!(last(&db).1["output"], json!({ "version": 2, "invoices": 1, "added": [], "removed": ["B"], "changed": [{ "id": "A", "from": "ready", "to": "paid" }], "truncated": false }));
    // A stale save changes nothing and logs nothing.
    let e = db.save_audited(&owner(), &snap(None, vec![]), Version(1), "owner", 9).unwrap_err();
    assert_eq!(e, StoreError::Conflict { what: "version", expected: 1, actual: 2 });
    assert_eq!(db.recent(10).unwrap().len(), 2);
    assert_eq!(db.verify().unwrap(), Ok(2));
}

#[test]
fn the_diff_lists_at_most_fifty_of_each_and_says_so() {
    let db = SqliteStore::open_in_memory().unwrap();
    let many: Vec<Invoice> = (0..51).map(|i| inv(&format!("I{i}"), "ready")).collect();
    db.save_audited(&owner(), &snap(None, many), Version(0), "owner", 1).unwrap();
    let out = last(&db).1["output"].clone();
    assert_eq!((out["added"].as_array().unwrap().len(), out["truncated"].clone(), out["invoices"].clone()), (50, json!(true), json!(51)));
}

#[test]
fn record_audit_chains_a_business_row_that_verifies_by_link_hash() {
    let db = SqliteStore::open_in_memory().unwrap();
    let row = db.record_audit(&owner(), "agent:x", "agent.paid", &json!({ "invoice": "A" }), 42).unwrap();
    assert_eq!(row.prev_hash, GENESIS);
    assert_eq!(row.hash, link_hash(GENESIS, &row.body));
    assert_eq!(row.kind, "agent.paid");
    let body: Value = serde_json::from_str(&row.body).unwrap();
    assert_eq!(body["output"], json!({ "invoice": "A" }));
    assert_eq!(db.verify().unwrap(), Ok(1));
}
