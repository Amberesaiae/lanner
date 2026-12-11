//! Parity with the real Worker. `tests/ref/run-worker.mjs` runs the unmodified `worker/src/index.ts`
//! (its real `audit` function) over a D1 shim on node:sqlite. Rust must then
//!   1. verify the chain the Worker wrote,
//!   2. recompute every row (body, prev_hash, hash) from the raw request text and the Worker's output.

use lanner_store::*;
use serde_json::Value;
use std::path::PathBuf;
use std::process::{Command, Stdio};

fn refdir() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/ref") }

fn node(args: &[&str], stdin: Option<&str>) -> String {
    use std::io::Write;
    let mut c = Command::new("node")
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("node is required for the parity tests");
    c.stdin.take().unwrap().write_all(stdin.unwrap_or("").as_bytes()).unwrap();
    let out = c.wait_with_output().unwrap();
    assert!(out.status.success(), "node failed:\n{}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8(out.stdout).unwrap()
}

const ROUTER: &str = r#"{"now":1000,"caller":"owner","intent":{"maxPerInvoice":"100","maxPerDay":"1000","expiry":9999},"paused":false,"amount":"5","payeeRegistered":true,"payeeApproved":true,"invoicePaid":false,"spentToday":"0"}"#;
const DECIDE: &str = r#"{"now":2000000,"recentChangeMs":86400000,"paused":false,"intent":{"maxPerInvoice":"1000","maxPerDay":"5000","expiry":9999999},"registered":true,"payoutWallet":"0xaa","recovery":false,"claimedWallet":"0xAA","history":[{"kind":"registered","at":1}],"paidBefore":true,"amount":"10","spentToday":"0","balance":"100","allowance":"100"}"#;

/// Request texts. `extra` is spliced in verbatim so JS (not the test) decides how it parses.
fn cases() -> Vec<(&'static str, String)> {
    let extras = [
        "1", "1.0", "1.5", "-0", "0.1", "4.35", "1e21", "1e-7", "1E+2", "0.000001", "0.0000001", "123456789012345680000",
        "100000000000000000000", "1e300", "1.7976931348623157e308", "5e-324", "9007199254740991", "9007199254740993",
        "18446744073709551615", "-9007199254740993", "12345678901234567890123",
        r#"{"b":1,"1":2,"a":{"10":1,"2":2,"01":3},"4294967295":4,"4294967294":5}"#,
        r#""é \u2028 😀 \u007f \u0000 \"q\" \\ \b\f\n\r\t \u001f /""#,
        r#""\ud83d\ude00""#,
        r#"[1,[2,{"k":null}],true,false,"s",1.25e2]"#,
        "{}", "[]", "null", r#""""#,
    ];
    let mut v = vec![];
    for e in extras {
        let splice = |base: &str| format!("{},\"extra\":{}}}", &base[..base.len() - 1], e);
        v.push(("router-guard", splice(ROUTER)));
        v.push(("decide", splice(DECIDE)));
    }
    // plain, no extras; different outcomes
    v.push(("router-guard", ROUTER.replace("\"owner\"", "\"other\"")));
    v.push(("decide", DECIDE.replace("\"paidBefore\":true", "\"paidBefore\":false")));
    v
}

#[test]
fn rows_written_by_the_real_worker_verify_and_recompute_identically() {
    let dir = tempfile::tempdir().unwrap();
    let cases = cases();
    let json: Vec<Value> = cases.iter().map(|(r, b)| serde_json::json!({"route": r, "body": b})).collect();
    let cases_path = dir.path().join("cases.json");
    let db_path = dir.path().join("worker.sqlite");
    std::fs::write(&cases_path, serde_json::to_string(&json).unwrap()).unwrap();
    node(&[refdir().join("run-worker.mjs").to_str().unwrap(), cases_path.to_str().unwrap(), db_path.to_str().unwrap()], None);

    // 1. open the Worker's own database file
    let worker_db = SqliteStore::open(&db_path).unwrap();
    assert_eq!(worker_db.verify().unwrap(), Ok(cases.len() as u64), "Rust verifies the chain the Worker wrote");
    let mut ts_rows = worker_db.recent(1000).unwrap();
    ts_rows.reverse();
    assert_eq!(ts_rows.len(), cases.len());

    // 2. replay every request through Rust on both backends
    let mem = MemStore::new();
    let lite = SqliteStore::open_in_memory().unwrap();
    for ((route, raw), ts) in cases.iter().zip(&ts_rows) {
        let body: Value = serde_json::from_str(&ts.body).unwrap();
        assert_eq!(body["kind"], *route);
        let input: Value = serde_json::from_str(raw).unwrap(); // the request text, parsed by Rust
        let at = body["at"].as_u64().unwrap();
        for (name, s) in [("mem", &mem as &dyn AuditLog), ("sqlite", &lite)] {
            let r = s.append(route, &input, &body["output"], at).unwrap();
            assert_eq!(r.body, ts.body, "{name} body for {route} {raw}");
            assert_eq!(r.prev_hash, ts.prev_hash, "{name} id {}", ts.id);
            assert_eq!(r.hash, ts.hash, "{name} id {}", ts.id);
            assert_eq!(r.id, ts.id);
        }
    }
    assert_eq!(lite.verify().unwrap(), Ok(cases.len() as u64));
    // 3. D1's created_at is a ms epoch like the worker's default
    assert!(ts_rows[0].created_at > 1_600_000_000_000, "{}", ts_rows[0].created_at);
}

#[test]
fn a_chain_extended_in_rust_after_the_worker_still_verifies() {
    let dir = tempfile::tempdir().unwrap();
    let cases_path = dir.path().join("cases.json");
    let db_path = dir.path().join("worker.sqlite");
    let cases = serde_json::json!([{"route": "router-guard", "body": ROUTER}, {"route": "decide", "body": DECIDE}]);
    std::fs::write(&cases_path, cases.to_string()).unwrap();
    node(&[refdir().join("run-worker.mjs").to_str().unwrap(), cases_path.to_str().unwrap(), db_path.to_str().unwrap()], None);
    let s = SqliteStore::open(&db_path).unwrap();
    let head = s.recent(1).unwrap().remove(0);
    let next = s.append("decide", &serde_json::json!({"n": 1}), &serde_json::json!({"pay": true}), 1).unwrap();
    assert_eq!(next.prev_hash, head.hash);
    assert_eq!(s.verify().unwrap(), Ok(3));
}

#[test]
fn js_json_equals_json_stringify_for_numbers_keys_and_strings() {
    // deterministic spread of f64s: every magnitude, shortest-round-trip digit counts, subnormals, boundaries
    let mut lines: Vec<String> = vec![];
    let mut x: u64 = 0x9E3779B97F4A7C15;
    for i in 0..4000 {
        x ^= x << 13; x ^= x >> 7; x ^= x << 17;
        let f = f64::from_bits(x);
        if !f.is_finite() { continue; }
        lines.push(format!("{f:e}"));
        if i % 4 == 0 { lines.push(format!("{}", (x % 100_000_000) as f64 / 10_f64.powi((x % 12) as i32))); }
        if i % 7 == 0 { lines.push(format!("{}", x >> (x % 60))); }
    }
    for e in -9..=23 { lines.push(format!("1e{e}")); lines.push(format!("9.5e{e}")); lines.push(format!("123456789e{e}")); }
    lines.push(r#"{"z":1,"y":[{"3":0,"2":0,"x":0}],"10":1,"9":2,"-1":3,"1.5":4,"":5}"#.into());
    let expected = node(&[refdir().join("stringify.mjs").to_str().unwrap()], Some(&lines.join("\n")));
    let expected: Vec<&str> = expected.lines().collect();
    assert_eq!(expected.len(), lines.len());
    for (raw, want) in lines.iter().zip(expected) {
        let got = js_json(&serde_json::from_str::<Value>(raw).unwrap());
        assert_eq!(got, want, "input {raw}");
    }
    eprintln!("{} cases matched JSON.stringify", lines.len());
}
