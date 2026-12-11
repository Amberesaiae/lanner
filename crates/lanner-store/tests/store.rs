//! The same behaviour is asserted against both backends.

use lanner_store::*;
use serde_json::{json, Value};

const OWNER: &str = "0x00000000000000000000000000000000000000a1";
const OTHER: &str = "0x00000000000000000000000000000000000000b2";
const PAYEE: &str = "0xAbCdEf0123456789aBcDeF0123456789abcdef01";

fn owner() -> Owner { Owner::parse(OWNER).unwrap() }

fn inv(id: &str, status: &str, amount: &str) -> Invoice {
    serde_json::from_value(json!({
        "id": id, "status": status, "payee": PAYEE, "payeeName": "Acme", "memo": "m",
        "amount": {"$big": amount}, "dueAt": 1700000000000u64,
    })).unwrap()
}

fn snap(invoices: Vec<Invoice>) -> Snapshot {
    Snapshot { version: 2, owner: Some(OWNER.into()), business_name: Some("Shop".into()), agent_address: None, invoices }
}

trait Both: Store + AuditLog {}
impl<T: Store + AuditLog> Both for T {}

fn backends() -> Vec<(&'static str, Box<dyn Both>)> {
    vec![("mem", Box::new(MemStore::new())), ("sqlite", Box::new(SqliteStore::open_in_memory().unwrap()))]
}

#[test]
fn unknown_owner_loads_empty_at_version_zero() {
    for (name, s) in backends() {
        let (snap, v) = s.load(&owner()).unwrap();
        assert_eq!(v, Version(0), "{name}");
        assert!(snap.invoices.is_empty(), "{name}");
        assert_eq!(snap.version, 2);
    }
}

#[test]
fn save_then_load_round_trips_and_bumps_version() {
    for (name, s) in backends() {
        let saved = snap(vec![inv("INV-1", "ready", "500"), inv("INV-2", "held", "7")]);
        assert_eq!(s.save(&owner(), &saved, Version(0)).unwrap(), Version(1), "{name}");
        let (got, v) = s.load(&owner()).unwrap();
        assert_eq!(v, Version(1));
        assert_eq!(got.business_name.as_deref(), Some("Shop"));
        let mut ids: Vec<_> = got.invoices.iter().map(|i| i.id.clone()).collect();
        ids.sort();
        assert_eq!(ids, ["INV-1", "INV-2"], "{name}");
        // payee is indexed lower-case; every field of the invoice JSON comes back untouched
        let i1 = got.invoices.iter().find(|i| i.id == "INV-1").unwrap();
        assert_eq!(i1.payee.as_deref(), Some(PAYEE.to_ascii_lowercase().as_str()));
        assert_eq!(i1.get("payee"), Some(&json!(PAYEE)));
        assert_eq!(i1.get("amount"), Some(&json!({"$big": "500"})));
        assert_eq!(i1.get("dueAt"), Some(&json!(1700000000000u64)));
    }
}

#[test]
fn second_writer_with_a_stale_version_conflicts_and_changes_nothing() {
    for (name, s) in backends() {
        s.save(&owner(), &snap(vec![inv("A", "ready", "1")]), Version(0)).unwrap();
        // two tabs both loaded version 1
        s.save(&owner(), &snap(vec![inv("A", "ready", "1"), inv("B", "ready", "2")]), Version(1)).unwrap();
        let err = s.save(&owner(), &snap(vec![inv("C", "ready", "3")]), Version(1)).unwrap_err();
        assert_eq!(err, StoreError::Conflict { what: "version", expected: 1, actual: 2 }, "{name}");
        let (got, v) = s.load(&owner()).unwrap();
        assert_eq!(v, Version(2));
        assert_eq!(got.invoices.len(), 2, "{name}: loser's write must not land");
        assert!(got.invoices.iter().all(|i| i.id != "C"));
    }
}

#[test]
fn first_save_with_nonzero_expected_version_conflicts() {
    for (name, s) in backends() {
        let err = s.save(&owner(), &snap(vec![]), Version(3)).unwrap_err();
        assert_eq!(err, StoreError::Conflict { what: "version", expected: 3, actual: 0 }, "{name}");
    }
}

#[test]
fn removed_invoices_are_deleted_and_owners_are_isolated() {
    for (name, s) in backends() {
        s.save(&owner(), &snap(vec![inv("A", "ready", "1"), inv("B", "ready", "1")]), Version(0)).unwrap();
        s.save(&owner(), &snap(vec![inv("B", "ready", "1")]), Version(1)).unwrap();
        assert_eq!(s.load(&owner()).unwrap().0.invoices.len(), 1, "{name}");
        let other = Owner::parse(OTHER).unwrap();
        assert!(s.load(&other).unwrap().0.invoices.is_empty());
        assert_eq!(s.load_invoice(&other, "B").unwrap_err(), StoreError::NotFound("B".into()));
    }
}

#[test]
fn update_invoice_is_row_level_and_guarded_by_rev() {
    for (name, s) in backends() {
        s.save(&owner(), &snap(vec![inv("A", "ready", "1"), inv("B", "ready", "2")]), Version(0)).unwrap();
        let (a, rev_a) = s.load_invoice(&owner(), "A").unwrap();
        let (_, rev_b) = s.load_invoice(&owner(), "B").unwrap();
        assert_eq!((rev_a, rev_b), (Rev(1), Rev(1)));

        // the agent marks A paid
        let paid = a.with("status", json!("paid")).unwrap();
        assert_eq!(s.update_invoice(&owner(), &paid, rev_a).unwrap(), Rev(2), "{name}");
        // B is untouched
        assert_eq!(s.load_invoice(&owner(), "B").unwrap().1, Rev(1));
        // a second agent still holding rev 1 loses
        let err = s.update_invoice(&owner(), &a.with("status", json!("held")).unwrap(), rev_a).unwrap_err();
        assert_eq!(err, StoreError::Conflict { what: "rev", expected: 1, actual: 2 }, "{name}");
        assert_eq!(s.load_invoice(&owner(), "A").unwrap().0.status, "paid");
    }
}

#[test]
fn row_update_bumps_the_version_so_a_stale_browser_save_cannot_undo_it() {
    for (name, s) in backends() {
        s.save(&owner(), &snap(vec![inv("A", "ready", "1")]), Version(0)).unwrap();
        let (stale_browser, v) = s.load(&owner()).unwrap();
        let (a, rev) = s.load_invoice(&owner(), "A").unwrap();
        s.update_invoice(&owner(), &a.with("status", json!("paid")).unwrap(), rev).unwrap();
        let err = s.save(&owner(), &stale_browser, v).unwrap_err();
        assert!(matches!(err, StoreError::Conflict { what: "version", .. }), "{name}: {err:?}");
        assert_eq!(s.load(&owner()).unwrap().0.invoices[0].status, "paid");
    }
}

#[test]
fn update_of_a_missing_invoice_is_not_found() {
    for (name, s) in backends() {
        s.save(&owner(), &snap(vec![inv("A", "ready", "1")]), Version(0)).unwrap();
        assert_eq!(s.update_invoice(&owner(), &inv("Z", "ready", "1"), Rev(1)).unwrap_err(), StoreError::NotFound("Z".into()), "{name}");
    }
}

#[test]
fn an_unchanged_invoice_keeps_its_rev_across_saves() {
    for (name, s) in backends() {
        s.save(&owner(), &snap(vec![inv("A", "ready", "1"), inv("B", "ready", "1")]), Version(0)).unwrap();
        s.save(&owner(), &snap(vec![inv("A", "ready", "1"), inv("B", "paid", "1")]), Version(1)).unwrap();
        assert_eq!(s.load_invoice(&owner(), "A").unwrap().1, Rev(1), "{name}");
        assert_eq!(s.load_invoice(&owner(), "B").unwrap().1, Rev(2), "{name}");
    }
}

#[test]
fn invalid_data_is_rejected_with_the_ts_messages() {
    let s = MemStore::new();
    let bad = |snapshot: Snapshot| s.save(&owner(), &snapshot, Version(0)).unwrap_err();
    let mut x = snap(vec![]);
    x.version = 3;
    assert_eq!(bad(x), StoreError::Invalid("Unknown data format.".into()));
    let mut x = snap(vec![]);
    x.owner = Some(OTHER.into());
    assert_eq!(bad(x), StoreError::Invalid("You can only save your own business.".into()));
    let mut x = snap(vec![]);
    x.business_name = Some("x".repeat(81));
    assert_eq!(bad(x), StoreError::Invalid("Business name is too long.".into()));
    let mut x = snap(vec![]);
    x.agent_address = Some("0x12".into());
    assert_eq!(bad(x), StoreError::Invalid("Agent address is invalid.".into()));
    assert_eq!(bad(snap(vec![inv("A", "ready", "1"), inv("A", "ready", "1")])), StoreError::Invalid("Invoice id A is invalid or repeated.".into()));
    // per-invoice rules
    let parse = |v: Value| serde_json::from_value::<Invoice>(v).unwrap_err().to_string();
    let ok = json!({"id":"A","status":"ready","payeeName":"n","memo":"m","amount":{"$big":"1"}});
    let with = |k: &str, v: Value| { let mut o = ok.clone(); o[k] = v; o };
    assert!(parse(with("id", json!("has space"))).contains("Invoice id"));
    assert!(parse(with("id", json!("x".repeat(33)))).contains("Invoice id"));
    assert!(parse(with("status", json!("done"))).contains("unknown status"));
    assert!(parse(with("amount", json!({"$big":"0"}))).contains("invalid amount"));
    assert!(parse(with("amount", json!({"$big":"-5"}))).contains("invalid amount"));
    assert!(parse(with("amount", json!("5"))).contains("invalid amount"));
    assert!(parse(with("payee", json!("0x12"))).contains("invalid payee"));
    assert!(parse(with("memo", json!("m".repeat(201)))).contains("too long"));
    assert!(parse(with("payeeName", json!("n".repeat(121)))).contains("too long"));
    assert!(serde_json::from_value::<Invoice>(ok).is_ok());
}

#[test]
fn text_limits_count_utf16_units_like_js() {
    // 😀 is 2 UTF-16 units in JS: 100 of them is length 200 (ok), 101 is 202 (too long)
    let mk = |n: usize| json!({"id":"A","status":"ready","payeeName":"n","memo":"😀".repeat(n),"amount":{"$big":"1"}});
    assert!(serde_json::from_value::<Invoice>(mk(100)).is_ok());
    assert!(serde_json::from_value::<Invoice>(mk(101)).is_err());
}

// ---- audit log ----

fn append_three(s: &dyn Both) -> Vec<AuditRow> {
    vec![
        s.append("decide", &json!({"a": 1}), &json!({"pay": true}), 1000).unwrap(),
        s.append("router-guard", &json!({"b": [1, 2]}), &json!({"ok": false, "error": "OwnerPaused"}), 2000).unwrap(),
        s.append("decide", &json!({"c": "é"}), &json!({"pay": false, "reason": "funds"}), 3000).unwrap(),
    ]
}

#[test]
fn audit_chain_links_from_genesis_and_verifies() {
    for (name, s) in backends() {
        assert_eq!(s.verify().unwrap(), Ok(0), "{name}: empty chain is valid");
        let rows = append_three(s.as_ref());
        assert_eq!(rows[0].prev_hash, "genesis", "{name}");
        assert_eq!(rows[1].prev_hash, rows[0].hash);
        assert_eq!(rows[2].prev_hash, rows[1].hash);
        assert_eq!(rows[0].body, r#"{"kind":"decide","input":{"a":1},"output":{"pay":true},"at":1000}"#);
        assert_eq!(s.verify().unwrap(), Ok(3));
        let recent = s.recent(2).unwrap();
        assert_eq!(recent.iter().map(|r| r.id).collect::<Vec<_>>(), [3, 2], "{name}: newest first");
    }
}

#[test]
fn mem_tampering_is_detected_at_the_edited_row() {
    let s = MemStore::new();
    append_three(&s);
    s.tamper_audit(|rows| rows[1].body = rows[1].body.replace("OwnerPaused", "Fine"));
    assert_eq!(s.verify().unwrap(), Err(ChainBreak::HashMismatch { id: 2 }));
}

#[test]
fn mem_deleting_a_middle_row_is_detected() {
    let s = MemStore::new();
    append_three(&s);
    s.tamper_audit(|rows| { rows.remove(1); });
    assert_eq!(s.verify().unwrap(), Err(ChainBreak::PrevMismatch { id: 3 }));
}

#[test]
fn mem_rewriting_a_row_and_its_hash_still_breaks_the_next_link() {
    let s = MemStore::new();
    append_three(&s);
    // An attacker who recomputes row 1's hash cannot fix row 2's prev_hash without recomputing the whole tail.
    s.tamper_audit(|r| {
        r[0].body = r#"{"kind":"decide","input":{"a":2},"output":{"pay":true},"at":1000}"#.into();
        r[0].hash = sha256_hex(&format!("genesis{}", r[0].body));
    });
    assert_eq!(s.verify().unwrap(), Err(ChainBreak::PrevMismatch { id: 2 }));
}

/// Independent of the crate's own hashing: shell out to sha256sum.
fn sha256_hex(s: &str) -> String {
    use std::io::Write;
    let mut c = std::process::Command::new("sha256sum").stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).spawn().unwrap();
    c.stdin.take().unwrap().write_all(s.as_bytes()).unwrap();
    String::from_utf8(c.wait_with_output().unwrap().stdout).unwrap().split_whitespace().next().unwrap().to_string()
}

#[test]
fn hash_matches_an_independent_sha256() {
    let s = MemStore::new();
    let r = s.append("decide", &json!({"a": 1}), &json!({"pay": true}), 1000).unwrap();
    assert_eq!(r.hash, sha256_hex(&format!("genesis{}", r.body)));
}

#[test]
fn sqlite_audit_log_is_append_only_by_trigger() {
    let s = SqliteStore::open_in_memory().unwrap();
    append_three(&s);
    let e = s.execute_raw("update audit_log set body = 'x' where id = 2").unwrap_err();
    assert!(e.to_string().contains("append-only"), "{e}");
    let e = s.execute_raw("delete from audit_log where id = 3").unwrap_err();
    assert!(e.to_string().contains("append-only"), "{e}");
    assert_eq!(s.verify().unwrap(), Ok(3));
}

#[test]
fn sqlite_tampering_by_a_db_admin_is_detected() {
    // drop the triggers: this models someone with schema rights, which is what a D1 API token gives
    let fresh = || { let s = SqliteStore::open_in_memory().unwrap(); append_three(&s); s };

    let s = fresh();
    s.execute_raw("drop trigger audit_log_no_update").unwrap();
    s.execute_raw("update audit_log set body = replace(body, 'funds', 'ok') where id = 3").unwrap();
    assert_eq!(s.verify().unwrap(), Err(ChainBreak::HashMismatch { id: 3 }));

    let s = fresh();
    s.execute_raw("drop trigger audit_log_no_delete").unwrap();
    s.execute_raw("delete from audit_log where id = 2").unwrap();
    assert_eq!(s.verify().unwrap(), Err(ChainBreak::PrevMismatch { id: 3 }));

    let s = fresh();
    s.execute_raw("drop trigger audit_log_no_update").unwrap();
    s.execute_raw("update audit_log set prev_hash = 'genesis' where id = 2").unwrap();
    assert_eq!(s.verify().unwrap(), Err(ChainBreak::PrevMismatch { id: 2 }));
}

#[test]
fn sqlite_file_persists_data_and_chain_across_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("l.sqlite");
    {
        let s = SqliteStore::open(&path).unwrap();
        s.save(&owner(), &snap(vec![inv("A", "ready", "1")]), Version(0)).unwrap();
        append_three(&s);
    }
    let s = SqliteStore::open(&path).unwrap();
    assert_eq!(s.load(&owner()).unwrap().1, Version(1));
    assert_eq!(s.verify().unwrap(), Ok(3));
    let r = s.append("decide", &json!({}), &json!({}), 4000).unwrap();
    assert_eq!(r.id, 4);
    assert_eq!(s.verify().unwrap(), Ok(4));
}

#[test]
fn concurrent_appends_never_fork_the_chain() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("c.sqlite");
    // one connection per thread, like separate Worker isolates
    let stores: Vec<_> = (0..8).map(|_| SqliteStore::open(&path).unwrap()).collect();
    std::thread::scope(|sc| {
        for (t, s) in stores.iter().enumerate() {
            sc.spawn(move || for i in 0..25 { append_retry(s, t, i); });
        }
    });
    assert_eq!(stores[0].verify().unwrap(), Ok(200));
}

fn append_retry(s: &SqliteStore, t: usize, i: usize) {
    // SQLITE_BUSY from a competing writer is a retry, never a fork
    for _ in 0..200 {
        match s.append("decide", &json!({"t": t, "i": i}), &json!({}), 1) {
            Ok(_) => return,
            Err(StoreError::Backend(m)) if m.contains("locked") || m.contains("busy") => std::thread::sleep(std::time::Duration::from_millis(5)),
            Err(e) => panic!("{e}"),
        }
    }
    panic!("gave up");
}
