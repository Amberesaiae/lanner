//! Parity against the real Worker. `parity/run-worker.mjs` runs the unmodified `worker/src/index.ts`
//! (original `policy.ts`) in local workerd with a local D1 and records every response and the audit table.
//! This test replays the same requests through the Axum server with the clock pinned to the Worker's
//! `at` for each audited request, then diffs response bodies and the whole hash chain.
//! Needs `node` and `parity/node_modules` (see parity/package.json). Local only.

use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use lanner_server::audit::SqliteStore;
use lanner_store::AuditLog as _;
use lanner_server::config::Config;
use lanner_server::routes::app;
use serde_json::Value;
use tower::ServiceExt;

fn run_worker() -> Value {
    let dir = format!("{}/parity", env!("CARGO_MANIFEST_DIR"));
    let out = Command::new("node")
        .arg("run-worker.mjs")
        .current_dir(&dir)
        .output()
        .expect("node must be installed to run the parity test");
    assert!(
        out.status.success(),
        "run-worker.mjs failed:\n{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    println!("{}", String::from_utf8_lossy(&out.stdout).trim());
    serde_json::from_str(&std::fs::read_to_string(format!("{dir}/gen/worker-trace.json")).unwrap())
        .unwrap()
}

fn strip(v: &mut Value, field: &str) {
    match v {
        Value::Object(m) => {
            m.remove(field);
            m.values_mut().for_each(|x| strip(x, field));
        }
        Value::Array(a) => a.iter_mut().for_each(|x| strip(x, field)),
        _ => {}
    }
}

#[tokio::test]
async fn axum_matches_the_worker_on_every_fixture_and_the_audit_chain() {
    let worker = run_worker();
    let trace = worker["trace"].as_array().unwrap();
    let worker_rows = worker["rows"].as_array().unwrap();

    let store = Arc::new(SqliteStore::open_in_memory().unwrap());
    let clock_cell = Arc::new(AtomicU64::new(0));
    let cell = clock_cell.clone();
    let cfg = Config::from_pairs([
        ("LANNER_BIND".into(), "127.0.0.1:0".into()),
        ("LANNER_RATE_LIMIT".into(), "1000000".into()),
    ])
    .unwrap();
    let app = app(
        &cfg,
        store.clone(),
        Arc::new(move || cell.load(Ordering::SeqCst)),
    );

    let (mut compared, mut fixtures, mut audited, mut diverged) = (0, 0, 0usize, Vec::new());
    for e in trace {
        let name = e["name"].as_str().unwrap();
        if e["audited"].as_bool().unwrap() && !e["divergent"].as_bool().unwrap_or(false) {
            let at: u64 =
                serde_json::from_str::<Value>(worker_rows[audited]["body"].as_str().unwrap())
                    .unwrap()["at"]
                    .as_u64()
                    .unwrap();
            clock_cell.store(at, Ordering::SeqCst);
            audited += 1;
        } else {
            clock_cell.store(
                worker_rows
                    .last()
                    .map_or(0, |r| r["created_at"].as_u64().unwrap()),
                Ordering::SeqCst,
            );
        }
        let body = e["body"]
            .as_str()
            .map_or_else(Body::empty, |b| Body::from(b.to_string()));
        let req = Request::builder()
            .method(Method::from_bytes(e["method"].as_str().unwrap().as_bytes()).unwrap())
            .uri(e["path"].as_str().unwrap())
            .body(body)
            .unwrap();
        let res = app.clone().oneshot(req).await.unwrap();
        let status = res.status().as_u16() as u64;
        let text = String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec())
            .unwrap();
        let (w_status, w_text) = (e["status"].as_u64().unwrap(), e["text"].as_str().unwrap());

        if e["divergent"].as_bool().unwrap_or(false) {
            // Rust is stricter on purpose: the Worker's policy.ts accepts these (see report).
            assert_eq!(
                (status, text.as_str()),
                (400, r#"{"error":"invalid input"}"#),
                "{name}"
            );
            // Since the Worker runs the Rust policy as WASM it rejects these too: the gap is closed, not changed.
            if (w_status, w_text) == (status, text.as_str()) {
                continue;
            }
            assert_eq!(w_status, 200, "{name}: worker behavior changed");
            diverged.push(format!(
                "{name}: worker {w_status} {w_text} | axum {status} {text}"
            ));
            continue;
        }
        if w_status == 500 {
            // The Worker crashed (D1 rejects a fractional LIMIT). Axum answers a clean 500 JSON.
            assert_eq!(status, 500, "{name}");
            compared += 1;
            continue;
        }
        assert_eq!(status, w_status, "{name}: status");
        let volatile: Vec<&str> = e["volatile"]
            .as_array()
            .map_or(vec![], |v| v.iter().map(|s| s.as_str().unwrap()).collect());
        if volatile.is_empty() {
            assert_eq!(text, w_text, "{name}: body");
        } else {
            let (mut a, mut b): (Value, Value) = (
                serde_json::from_str(&text).unwrap(),
                serde_json::from_str(w_text).unwrap(),
            );
            for f in &volatile {
                strip(&mut a, f);
                strip(&mut b, f);
            }
            assert_eq!(a, b, "{name}: body minus {volatile:?}");
        }
        if name.starts_with("decide: ") || name.starts_with("router-guard: ") {
            fixtures += 1;
        }
        compared += 1;
    }

    // The whole chain: id, kind, body, hash, prev_hash identical; created_at within the Worker's own second.
    let mine = {
        let mut r = store.recent(u32::MAX).unwrap();
        r.reverse();
        r


    };
    assert_eq!(mine.len(), audited, "row count");
    for (m, w) in mine.iter().zip(worker_rows) {
        let m = lanner_server::audit::row_json(m);
        for k in ["id", "kind", "body", "hash", "prev_hash"] {
            assert_eq!(m[k], w[k], "row {} field {k}", w["id"]);
        }
        let d = m["created_at"]
            .as_u64()
            .unwrap()
            .abs_diff(w["created_at"].as_u64().unwrap());
        assert!(d <= 1000, "row {} created_at differs by {d} ms", w["id"]);
    }
    assert_eq!(mine[0].prev_hash, "genesis");
    assert!(fixtures >= 348, "only {fixtures} fixture requests compared");
    println!("parity: {compared} requests compared ({fixtures} fixtures), {} audit rows identical (id, kind, body, hash, prev_hash)", mine.len());
    for d in &diverged {
        println!("deliberate divergence: {d}");
    }
    // worker/src/index.ts imports the TS policy (./policy.js); it accepts four malformed inputs Axum rejects.
    // If the Worker switches to the WASM policy these disappear; nothing else may diverge.
    assert!(diverged.len() == 0 || diverged.len() == 4, "worker and axum diverge: {diverged:?}");
    let _ = StatusCode::OK;
}
