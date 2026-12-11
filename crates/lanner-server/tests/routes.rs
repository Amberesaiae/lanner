//! Route behavior through the full tower stack (`ServiceExt::oneshot`, no sockets).

use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use lanner_server::audit::{sha256_hex, SqliteStore};
use lanner_server::config::Config;
use lanner_server::routes::app;
use serde_json::Value;
use tower::ServiceExt;

const T0: u64 = 1_700_000_000_000;

fn cfg(extra: &[(&str, &str)]) -> Config {
    let mut p = vec![("LANNER_BIND".to_string(), "127.0.0.1:0".to_string())];
    p.extend(extra.iter().map(|(k, v)| (k.to_string(), v.to_string())));
    Config::from_pairs(p).unwrap()
}

/// Frozen clock: layers read it too, so a ticking clock would make `at` depend on layer count.
fn server(extra: &[(&str, &str)]) -> Router {
    app(&cfg(extra), Arc::new(SqliteStore::open_in_memory().unwrap()), Arc::new(|| T0))
}

async fn call(app: &Router, req: Request<Body>) -> (StatusCode, String) {
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8(bytes.to_vec()).unwrap())
}

fn post(path: &str, body: impl Into<Body>) -> Request<Body> {
    Request::post(path).body(body.into()).unwrap()
}

fn fixtures(file: &str) -> Vec<Value> {
    let p = format!(
        "{}/../lanner-policy/fixtures/{file}",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[tokio::test]
async fn every_fixture_returns_its_expected_body() {
    let app = server(&[("LANNER_RATE_LIMIT", "100000")]);
    let mut n = 0;
    for (route, file) in [("decide", "decide.json"), ("router-guard", "router.json")] {
        for c in fixtures(file) {
            let (status, body) =
                call(&app, post(&format!("/api/{route}"), c["input"].to_string())).await;
            assert_eq!(
                (status, body),
                (StatusCode::OK, c["expected"].to_string()),
                "{route}: {}",
                c["name"]
            );
            n += 1;
        }
    }
    assert!(n > 300, "only {n} fixtures ran");
}

#[tokio::test]
async fn healthz_has_the_worker_shape() {
    let (s, b) = call(
        &server(&[]),
        Request::get("/api/healthz").body(Body::empty()).unwrap(),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(
        b,
        r#"{"ok":true,"service":"lanner","time":"2023-11-14T22:13:20.000Z"}"#
    );
}

#[tokio::test]
async fn errors_use_the_worker_strings() {
    let app = server(&[]);
    let bad = |s, b: &str| (s, b.to_string());
    assert_eq!(
        call(&app, post("/api/decide", "{nope")).await,
        bad(StatusCode::BAD_REQUEST, r#"{"error":"invalid JSON"}"#)
    );
    assert_eq!(
        call(&app, post("/api/decide", "")).await,
        bad(StatusCode::BAD_REQUEST, r#"{"error":"invalid JSON"}"#)
    );
    assert_eq!(
        call(&app, post("/api/decide", "null")).await,
        bad(StatusCode::BAD_REQUEST, r#"{"error":"invalid input"}"#)
    );
    assert_eq!(
        call(&app, post("/api/router-guard", r#"{"now":1}"#)).await,
        bad(StatusCode::BAD_REQUEST, r#"{"error":"invalid input"}"#)
    );
    // Method mismatch and unknown paths are 404 JSON, as in the Worker.
    for req in [
        Request::get("/api/decide").body(Body::empty()).unwrap(),
        post("/api/audit", ""),
        post("/api/nope", ""),
        Request::get("/").body(Body::empty()).unwrap(),
    ] {
        assert_eq!(
            call(&app, req).await,
            bad(StatusCode::NOT_FOUND, r#"{"error":"not found"}"#)
        );
    }
}

#[tokio::test]
async fn audit_records_decisions_as_a_hash_chain() {
    let app = server(&[]);
    let a = fixtures("decide.json")[0]["input"].clone();
    let b = fixtures("router.json")[1]["input"].clone();
    call(&app, post("/api/decide", a.to_string())).await;
    call(&app, post("/api/router-guard", b.to_string())).await;
    call(&app, post("/api/decide", "garbage")).await; // rejected requests are not audited

    let (s, body) = call(
        &app,
        Request::get("/api/audit").body(Body::empty()).unwrap(),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let rows = serde_json::from_str::<Value>(&body).unwrap()["rows"]
        .as_array()
        .unwrap()
        .clone();
    assert_eq!(rows.len(), 2);
    let keys: Vec<_> = rows[0].as_object().unwrap().keys().cloned().collect();
    assert_eq!(
        keys,
        ["id", "created_at", "kind", "body", "hash", "prev_hash"]
    );
    let (newest, oldest) = (&rows[0], &rows[1]);
    assert_eq!(
        (newest["id"].as_u64(), newest["kind"].as_str()),
        (Some(2), Some("router-guard"))
    );
    assert_eq!(oldest["prev_hash"], "genesis");
    assert_eq!(newest["prev_hash"], oldest["hash"]);
    let expect_body =
        format!(r#"{{"kind":"decide","input":{a},"output":{{"pay":true}},"at":{T0}}}"#);
    // `a` was written with sorted keys by to_string(); the body must keep the order the client sent.
    assert_eq!(oldest["body"].as_str().unwrap(), expect_body);
    assert_eq!(
        oldest["hash"].as_str().unwrap(),
        sha256_hex(&format!("genesis{expect_body}"))
    );
}

#[tokio::test]
async fn audit_body_keeps_client_key_order() {
    let app = server(&[]);
    // Reverse of the fixture order, with an integer-like key that V8 sorts first.
    let raw = r#"{"spentToday":"0","10":1,"amount":"500","allowance":"10000","balance":"10000","paidBefore":true,"history":[],"claimedWallet":null,"recovery":false,"payoutWallet":"0xa1","registered":true,"intent":{"expiry":1700000001000,"maxPerDay":"5000","maxPerInvoice":"1000"},"paused":false,"recentChangeMs":1,"now":1700000000000}"#;
    assert_eq!(call(&app, post("/api/decide", raw)).await.0, StatusCode::OK);
    let (_, body) = call(
        &app,
        Request::get("/api/audit?limit=1")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    let row_body = serde_json::from_str::<Value>(&body).unwrap()["rows"][0]["body"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        row_body.starts_with(r#"{"kind":"decide","input":{"10":1,"spentToday":"0","amount""#),
        "{row_body}"
    );
}

#[tokio::test]
async fn audit_limit_is_clamped_like_the_worker() {
    let app = server(&[("LANNER_RATE_LIMIT", "1000")]);
    let input = fixtures("decide.json")[0]["input"].to_string();
    for _ in 0..130 {
        call(&app, post("/api/decide", input.clone())).await;
    }
    let count = |q: &'static str| {
        let app = app.clone();
        async move {
            let (s, b) = call(
                &app,
                Request::get(format!("/api/audit{q}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await;
            (
                s,
                serde_json::from_str::<Value>(&b)
                    .map(|v| v["rows"].as_array().map_or(0, Vec::len))
                    .unwrap_or(0),
            )
        }
    };
    assert_eq!(count("").await, (StatusCode::OK, 20));
    assert_eq!(count("?limit=5").await, (StatusCode::OK, 5));
    assert_eq!(count("?limit=0").await, (StatusCode::OK, 20));
    assert_eq!(count("?limit=-3").await, (StatusCode::OK, 1));
    assert_eq!(count("?limit=999").await, (StatusCode::OK, 100));
    assert_eq!(count("?limit=zzz").await, (StatusCode::OK, 20));
}

#[tokio::test]
async fn body_cap_returns_413_json() {
    let app = server(&[("LANNER_BODY_LIMIT_BYTES", "100")]);
    let big = "x".repeat(101);
    let want = (
        StatusCode::PAYLOAD_TOO_LARGE,
        r#"{"error":"Request too large."}"#.to_string(),
    );
    // Declared length over the cap.
    assert_eq!(
        call(
            &app,
            Request::post("/api/decide")
                .header("content-length", "101")
                .body(Body::from(big.clone()))
                .unwrap()
        )
        .await,
        want
    );
    // No declared length (chunked): the cap still holds while reading.
    let stream = Body::from_stream(futures_once(big));
    assert_eq!(call(&app, post("/api/decide", stream)).await, want);
    // At the cap the body is read and judged on its content.
    assert_eq!(
        call(&app, post("/api/decide", "y".repeat(100))).await.0,
        StatusCode::BAD_REQUEST
    );
}

fn futures_once(
    s: String,
) -> impl futures_util::Stream<Item = Result<axum::body::Bytes, std::io::Error>> {
    futures_util::stream::once(async move { Ok(axum::body::Bytes::from(s)) })
}

#[tokio::test]
async fn rate_limit_is_per_client_with_429_json() {
    let app = server(&[("LANNER_RATE_LIMIT", "3"), ("LANNER_TRUST_PROXY", "true")]);
    let from = |ip: &str| {
        Request::post("/api/decide")
            .header("x-forwarded-for", format!("{ip}, 10.0.0.1"))
            .body(Body::from("{}"))
            .unwrap()
    };
    for _ in 0..3 {
        assert_eq!(call(&app, from("1.1.1.1")).await.0, StatusCode::BAD_REQUEST);
    }
    assert_eq!(
        call(&app, from("1.1.1.1")).await,
        (
            StatusCode::TOO_MANY_REQUESTS,
            r#"{"error":"Too many requests. Try again shortly."}"#.to_string()
        )
    );
    assert_eq!(call(&app, from("2.2.2.2")).await.0, StatusCode::BAD_REQUEST);
    // Liveness probes are never limited.
    for _ in 0..10 {
        assert_eq!(
            call(
                &app,
                Request::get("/api/healthz").body(Body::empty()).unwrap()
            )
            .await
            .0,
            StatusCode::OK
        );
    }
}

#[tokio::test]
async fn forwarded_for_is_ignored_unless_trusted() {
    let app = server(&[("LANNER_RATE_LIMIT", "1")]);
    let from = |ip: &str| {
        Request::post("/api/decide")
            .header("x-forwarded-for", ip)
            .body(Body::from("{}"))
            .unwrap()
    };
    assert_eq!(call(&app, from("1.1.1.1")).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(
        call(&app, from("2.2.2.2")).await.0,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test]
async fn same_origin_is_enforced_on_unsafe_methods() {
    let app = server(&[]);
    let with = |origin: Option<&str>| {
        let mut r = Request::post("/api/decide").header("host", "lanner.local");
        if let Some(o) = origin {
            r = r.header("origin", o);
        }
        r.body(Body::from("{}")).unwrap()
    };
    let refused = (
        StatusCode::FORBIDDEN,
        r#"{"error":"Cross-site request refused."}"#.to_string(),
    );
    assert_eq!(call(&app, with(Some("http://evil.example"))).await, refused);
    assert_eq!(
        call(&app, with(Some("https://lanner.local"))).await,
        refused
    ); // scheme differs
    assert_eq!(call(&app, with(Some("null"))).await, refused);
    assert_eq!(
        call(&app, with(Some("http://lanner.local"))).await.0,
        StatusCode::BAD_REQUEST
    ); // allowed, then judged on body
    assert_eq!(call(&app, with(None)).await.0, StatusCode::BAD_REQUEST); // no Origin: curl, server-to-server
                                                                         // Reads are not state-changing.
    let get = Request::get("/api/audit")
        .header("host", "lanner.local")
        .header("origin", "http://evil.example")
        .body(Body::empty())
        .unwrap();
    assert_eq!(call(&app, get).await.0, StatusCode::OK);
}

#[tokio::test]
async fn proxy_scheme_counts_only_when_trusted() {
    let req = || {
        Request::post("/api/decide")
            .header("host", "lanner.local")
            .header("origin", "https://lanner.local")
            .header("x-forwarded-proto", "https")
            .body(Body::from("{}"))
            .unwrap()
    };
    assert_eq!(call(&server(&[]), req()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        call(&server(&[("LANNER_TRUST_PROXY", "true")]), req())
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn responses_carry_security_headers() {
    let res = server(&[])
        .oneshot(Request::get("/api/healthz").body(Body::empty()).unwrap())
        .await
        .unwrap();
    let h = res.headers();
    assert_eq!(h["content-type"], "application/json");
    assert_eq!(h["cache-control"], "no-store");
    assert_eq!(h["x-content-type-options"], "nosniff");
}

/// The audit row is in SQLite itself, survives closing the database, and is chained by lanner-store.
#[tokio::test]
async fn an_audit_row_lands_in_sqlite_and_survives_a_reopen() {
    use lanner_store::AuditLog as _;
    let dir = tempfile_dir();
    let path = format!("{dir}/audit.sqlite");
    let store = Arc::new(SqliteStore::open(&path).unwrap());
    let app = app(&cfg(&[]), store.clone(), Arc::new(|| T0));
    let a = fixtures("decide.json")[0]["input"].clone();
    let (status, _) = call(&app, post("/api/decide", a.to_string())).await;
    assert_eq!(status, StatusCode::OK);
    let business = store
        .record_audit(&lanner_store::Owner::parse("0x00000000000000000000000000000000000000a1").unwrap(), "agent:x", "payment", &serde_json::json!({ "invoice": "A" }), T0)
        .unwrap();
    drop(app);
    drop(store);

    let reopened = SqliteStore::open(&path).unwrap();
    let rows = reopened.recent(10).unwrap();
    assert_eq!(rows.iter().map(|r| r.kind.as_str()).collect::<Vec<_>>(), ["payment", "decide"]);
    assert_eq!(rows[0].hash, business.hash);
    assert_eq!(rows[1].created_at, T0 as i64);
    assert_eq!(reopened.verify().unwrap(), Ok(2));
    std::fs::remove_dir_all(&dir).unwrap();
}

fn tempfile_dir() -> String {
    let dir = std::env::temp_dir().join(format!("lanner-server-audit-{}-{}", std::process::id(), T0));
    std::fs::create_dir_all(&dir).unwrap();
    dir.to_string_lossy().into_owned()
}
