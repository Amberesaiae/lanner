//! Drives the real `lanner` binary. Policy and reconcile cases are the TypeScript oracle fixtures.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

fn lanner(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_lanner"))
        .args(args)
        .env_remove("RPC_URL")
        .env_remove("ROUTER_ADDRESS")
        .env_remove("TOKEN_ADDRESS")
        .env_remove("PAYEE_REGISTRY_ADDRESS")
        .output()
        .unwrap()
}

fn crates() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..")
}

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("lanner-cli-test-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    let p = d.join(name);
    let _ = std::fs::remove_file(&p);
    p
}

fn fixture(path: &str) -> Vec<Value> {
    serde_json::from_str(&std::fs::read_to_string(crates().join(path)).unwrap()).unwrap()
}

fn stdout_json(o: &Output) -> Value {
    assert!(o.status.success(), "exit {:?}: {}", o.status.code(), String::from_utf8_lossy(&o.stderr));
    serde_json::from_slice(&o.stdout).unwrap()
}

#[test]
fn evaluate_matches_the_typescript_decide_oracle() {
    let cases = fixture("lanner-policy/fixtures/decide.json");
    let inputs: Vec<Value> = cases.iter().map(|c| c["input"].clone()).collect();
    let f = tmp("decide-inputs.json");
    std::fs::write(&f, Value::Array(inputs).to_string()).unwrap();
    let got = stdout_json(&lanner(&["evaluate", "--file", f.to_str().unwrap()]));
    let expected: Vec<Value> = cases.iter().map(|c| c["expected"].clone()).collect();
    assert_eq!(got, Value::Array(expected));
}

#[test]
fn evaluate_router_matches_fixtures_and_single_object_is_unwrapped() {
    let cases = fixture("lanner-policy/fixtures/router.json");
    let f = tmp("router-one.json");
    std::fs::write(&f, cases[0]["input"].to_string()).unwrap();
    assert_eq!(stdout_json(&lanner(&["evaluate", "--file", f.to_str().unwrap(), "--router"])), cases[0]["expected"]);
}

#[test]
fn reconcile_matches_the_typescript_oracle() {
    let cases = fixture("lanner-domain/fixtures/reconcile.json");
    for c in cases.iter().step_by(25) {
        let (s, v) = (tmp("snap.json"), tmp("view.json"));
        std::fs::write(&s, c["invoices"].to_string()).unwrap();
        std::fs::write(&v, c["ctx"].to_string()).unwrap();
        let got = stdout_json(&lanner(&["reconcile", "--snapshot", s.to_str().unwrap(), "--view", v.to_str().unwrap()]));
        assert_eq!(got, c["out"]);
    }
}

#[test]
fn pq_keygen_sign_verify_round_trip_and_tamper_fails() {
    let (seed, proof) = (tmp("seed.hex"), tmp("proof.json"));
    let k = stdout_json(&lanner(&["pq", "keygen", "--out", seed.to_str().unwrap()]));
    assert!(k["pqKeyHash"].as_str().unwrap().starts_with("0x"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&seed).unwrap().permissions().mode() & 0o777, 0o600);
    }
    assert!(!String::from_utf8_lossy(&lanner(&["pq", "keygen", "--out", seed.to_str().unwrap()]).stderr).is_empty(), "never overwrites a seed");
    let o = lanner(&[
        "pq", "sign", "--seed", seed.to_str().unwrap(), "--chain-id", "44005",
        "--payee", "0x1111111111111111111111111111111111111111", "--wallet", "0x2222222222222222222222222222222222222222",
        "--nonce", "0", "--issued-at", "1765400000000", "--out", proof.to_str().unwrap(),
    ]);
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    assert!(String::from_utf8_lossy(&o.stderr).contains("pqKeyHash"));
    assert!(!String::from_utf8_lossy(&o.stdout).contains(std::fs::read_to_string(&seed).unwrap().trim()), "seed never printed");
    assert_eq!(stdout_json(&lanner(&["pq", "verify", "--proof", proof.to_str().unwrap()]))["signature"], "valid");

    let mut p: Value = serde_json::from_str(&std::fs::read_to_string(&proof).unwrap()).unwrap();
    p["statement"]["nonce"] = json!(1);
    std::fs::write(&proof, p.to_string()).unwrap();
    let bad = lanner(&["pq", "verify", "--proof", proof.to_str().unwrap()]);
    assert_eq!(bad.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&bad.stderr).contains("does not verify"));
}

#[test]
fn verify_audit_accepts_an_intact_export_and_rejects_an_edit() {
    use lanner_store_shim::*;
    let rows = chain(&["{\"kind\":\"evaluate\",\"input\":{},\"output\":{},\"at\":1}", "{\"kind\":\"login\",\"input\":{},\"output\":null,\"at\":2}"]);
    let f = tmp("audit.json");
    std::fs::write(&f, json!({ "rows": rows }).to_string()).unwrap();
    let ok = stdout_json(&lanner(&["verify-audit", "--file", f.to_str().unwrap()]));
    assert_eq!(ok["rows"], 2);
    let mut edited = rows.clone();
    edited[0]["body"] = json!("{\"kind\":\"login\",\"input\":{\"x\":1},\"output\":null,\"at\":2}");
    std::fs::write(&f, json!({ "rows": edited }).to_string()).unwrap();
    assert_eq!(lanner(&["verify-audit", "--file", f.to_str().unwrap()]).status.code(), Some(1));
}

/// Builds `GET /api/audit`-shaped rows (newest first) with the Worker's rule: sha256_hex(prev + body).
mod lanner_store_shim {
    use serde_json::{json, Value};
    pub fn chain(bodies: &[&str]) -> Vec<Value> {
        let mut prev = "genesis".to_string();
        let mut rows = Vec::new();
        for (i, b) in bodies.iter().enumerate() {
            let hash = sha256_hex(&format!("{prev}{b}"));
            rows.push(json!({ "id": i + 1, "created_at": 1000 * (i + 1), "kind": "k", "body": b, "hash": hash, "prev_hash": prev }));
            prev = hash;
        }
        rows.reverse();
        rows
    }
    fn sha256_hex(s: &str) -> String {
        let out = std::process::Command::new("sha256sum").stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).spawn().unwrap();
        use std::io::Write;
        out.stdin.as_ref().unwrap().write_all(s.as_bytes()).unwrap();
        let o = out.wait_with_output().unwrap();
        String::from_utf8(o.stdout).unwrap()[..64].to_string()
    }
}

#[test]
fn usage_errors_exit_2_and_name_the_missing_flag() {
    let o = lanner(&[]);
    assert_eq!(o.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&o.stderr).contains("usage:"));
    let o = lanner(&["verify-receipt", &format!("0x{}", "ab".repeat(32))]);
    assert_eq!(o.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&o.stderr).contains("missing --rpc (or RPC_URL)"));
    let o = lanner(&["pq", "sign", "--seed", "/nonexistent"]);
    assert_eq!(o.status.code(), Some(2));
}
