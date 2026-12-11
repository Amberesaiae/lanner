//! `POST /api/intake` through the full tower stack, against a mocked Groq/Gemini on 127.0.0.1.
//! Mirrors the route-level cases of `worker/test/intake.test.ts`. No live keys.

use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::routing::post;
use axum::Router;
use http_body_util::BodyExt;
use lanner_auth::session::{Session, SessionKeys};
use lanner_intake::{Intake, IntakeEnv};
use lanner_server::audit::SqliteStore;
use lanner_server::config::Config;
use lanner_server::intake::IntakeRoute;
use lanner_server::routes::{app, app_with_intake};
use serde_json::{json, Value};
use tower::ServiceExt;

const T0: u64 = 1_700_000_000_000;
const SECRET: &str = "z0123456789012345678901234567890123456789";
const EMAIL: &str = "Invoice INV-1 total 10 USDC please pay Ada";

fn draft() -> Value {
    json!({ "payeeName": "Ada", "amount": "10", "wallet": null, "invoiceNumber": "INV-1", "memo": "x", "dueDate": null, "flags": [] })
}

/// What the mock model does next; `calls` counts requests that reached it.
#[derive(Clone)]
struct Mock {
    status: u16,
    body: Value,
    calls: Arc<Mutex<u32>>,
}

async fn start_mock(m: Mock) -> String {
    async fn handler(axum::extract::State(m): axum::extract::State<Mock>) -> (StatusCode, axum::Json<Value>) {
        *m.calls.lock().unwrap() += 1;
        (StatusCode::from_u16(m.status).unwrap(), axum::Json(m.body.clone()))
    }
    let app = Router::new().route("/openai/v1/chat/completions", post(handler)).with_state(m);
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    base
}

fn groq_ok(d: &Value) -> Value {
    json!({ "choices": [{ "finish_reason": "stop", "message": { "role": "assistant", "content": d.to_string() } }] })
}

fn keys() -> SessionKeys {
    SessionKeys::new(vec![SECRET.as_bytes().to_vec()]).unwrap()
}

fn cookie(n: u8, exp: u64) -> String {
    let address = format!("0x{}", format!("{n:02x}").repeat(20));
    format!("sp_session={}", Session { address, chain_id: 44005, exp }.sign(&keys()))
}

fn live_cookie(n: u8) -> String {
    cookie(n, T0 / 1000 + 600)
}

struct Server {
    app: Router,
    calls: Arc<Mutex<u32>>,
}

async fn server(model: Value, status: u16, env: IntakeEnv, per_min: u32) -> Server {
    let calls = Arc::new(Mutex::new(0));
    let base = start_mock(Mock { status, body: model, calls: calls.clone() }).await;
    let env = IntakeEnv { groq_url: env.groq_api_key.is_some().then(|| format!("{base}/openai/v1/chat/completions")), ..env };
    let intake = Intake::new(&env);
    let clock: lanner_server::Clock = Arc::new(|| T0);
    let route = IntakeRoute::new(intake, keys(), per_min, clock.clone());
    let cfg = Config::from_pairs([("LANNER_BIND".to_string(), "127.0.0.1:0".to_string()), ("LANNER_RATE_LIMIT".to_string(), "100000".to_string())]).unwrap();
    Server { app: app_with_intake(&cfg, Arc::new(SqliteStore::open_in_memory().unwrap()), clock, Some(route)), calls }
}

fn groq_env() -> IntakeEnv {
    IntakeEnv { groq_api_key: Some("test-not-real".into()), ..Default::default() }
}

async fn ok_server() -> Server {
    server(groq_ok(&draft()), 200, groq_env(), 1000).await
}

fn req(headers: &[(&str, &str)], body: impl Into<Body>) -> Request<Body> {
    let mut r = Request::post("/api/intake").header("content-type", "application/json").header("host", "localhost");
    for (k, v) in headers {
        r = r.header(*k, *v);
    }
    r.body(body.into()).unwrap()
}

async fn call(s: &Server, r: Request<Body>) -> (StatusCode, String) {
    let res = s.app.clone().oneshot(r).await.unwrap();
    let status = res.status();
    (status, String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap())
}

fn text(t: &str) -> String {
    json!({ "text": t }).to_string()
}

#[tokio::test]
async fn happy_path_returns_the_draft_with_the_security_headers() {
    let s = ok_server().await;
    let res = s.app.clone().oneshot(req(&[("cookie", &live_cookie(1))], text(EMAIL))).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(res.headers()["content-type"], "application/json");
    assert_eq!(res.headers()["cache-control"], "no-store");
    assert_eq!(res.headers()["x-content-type-options"], "nosniff");
    let body: Value = serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(body, draft());
    assert_eq!(*s.calls.lock().unwrap(), 1);
}

#[tokio::test]
async fn bad_missing_or_expired_session_is_401_and_never_reaches_the_model() {
    let s = ok_server().await;
    let forged = live_cookie(1).replace('A', "B");
    let wrong_key = {
        let k = SessionKeys::new(vec![b"y0123456789012345678901234567890123456789".to_vec()]).unwrap();
        format!("sp_session={}", Session { address: format!("0x{}", "11".repeat(20)), chain_id: 1, exp: T0 / 1000 + 600 }.sign(&k))
    };
    let expired = cookie(2, T0 / 1000 - 1);
    let upper = format!("sp_session={}", Session { address: format!("0x{}", "AB".repeat(20)), chain_id: 1, exp: T0 / 1000 + 600 }.sign(&keys()));
    for c in [None, Some("sp_session=abc.def".to_string()), Some(forged), Some(wrong_key), Some(expired), Some(upper), Some("other=1".to_string())] {
        let headers: Vec<(&str, &str)> = c.as_deref().map(|c| ("cookie", c)).into_iter().collect();
        let (st, body) = call(&s, req(&headers, text(EMAIL))).await;
        assert_eq!((st, body.as_str()), (StatusCode::UNAUTHORIZED, r#"{"error":"Sign in first."}"#));
    }
    assert_eq!(*s.calls.lock().unwrap(), 0);
}

#[tokio::test]
async fn cross_site_is_403_before_the_session_is_read_same_origin_is_fine() {
    let s = ok_server().await;
    let c = live_cookie(1);
    let (st, body) = call(&s, req(&[("cookie", &c), ("origin", "http://evil")], text(EMAIL))).await;
    assert_eq!((st, body.as_str()), (StatusCode::FORBIDDEN, r#"{"error":"Cross-site request refused."}"#));
    let (st, _) = call(&s, req(&[("origin", "http://evil")], text(EMAIL))).await;
    assert_eq!(st, StatusCode::FORBIDDEN, "origin comes before session");
    let (st, _) = call(&s, req(&[("cookie", &c), ("origin", "http://localhost")], text(EMAIL))).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(*s.calls.lock().unwrap(), 1);
}

#[tokio::test]
async fn rate_limits_per_signed_in_address() {
    let s = server(groq_ok(&draft()), 200, groq_env(), 2).await;
    let c = live_cookie(1);
    let mut codes = vec![];
    for _ in 0..3 {
        codes.push(call(&s, req(&[("cookie", &c)], text(EMAIL))).await.0.as_u16());
    }
    assert_eq!(codes, [200, 200, 429]);
    let (st, body) = call(&s, req(&[("cookie", &c)], text(EMAIL))).await;
    assert_eq!((st, body.as_str()), (StatusCode::TOO_MANY_REQUESTS, r#"{"error":"Too many requests. Try again shortly."}"#));
    // Another address has its own bucket.
    assert_eq!(call(&s, req(&[("cookie", &live_cookie(2))], text(EMAIL))).await.0, StatusCode::OK);
    assert_eq!(*s.calls.lock().unwrap(), 3);
}

#[tokio::test]
async fn no_model_keys_is_503_after_the_session_check() {
    let s = server(groq_ok(&draft()), 200, IntakeEnv::default(), 1000).await;
    let (st, body) = call(&s, req(&[("cookie", &live_cookie(1))], text(EMAIL))).await;
    assert_eq!((st, body.as_str()), (StatusCode::SERVICE_UNAVAILABLE, r#"{"error":"Email reading by model is not configured on this deployment."}"#));
    assert_eq!(call(&s, req(&[], text(EMAIL))).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(*s.calls.lock().unwrap(), 0);
}

#[tokio::test]
async fn body_and_text_limits() {
    let s = ok_server().await;
    let c = live_cookie(1);
    let h = [("cookie", c.as_str())];
    let big = call(&s, req(&h, text(&"x".repeat(100_000)))).await;
    assert_eq!((big.0, big.1.as_str()), (StatusCode::PAYLOAD_TOO_LARGE, r#"{"error":"Request too large."}"#));
    let long = call(&s, req(&h, text(&"y".repeat(20_001)))).await;
    assert_eq!((long.0, long.1.as_str()), (StatusCode::PAYLOAD_TOO_LARGE, r#"{"error":"Emails over 20000 characters are not accepted."}"#));
    assert_eq!(call(&s, req(&h, text("hi"))).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(call(&s, req(&h, json!({ "text": 42 }).to_string())).await.0, StatusCode::BAD_REQUEST);
    let (st, body) = call(&s, req(&h, "{")).await;
    assert_eq!((st, body.as_str()), (StatusCode::BAD_REQUEST, r#"{"error":"Expected JSON."}"#));
    let (st, body) = call(&s, req(&h, "null")).await;
    assert_eq!((st, body.as_str()), (StatusCode::INTERNAL_SERVER_ERROR, r#"{"error":"Something went wrong. Nothing was changed."}"#));
    assert_eq!(*s.calls.lock().unwrap(), 0);
}

#[tokio::test]
async fn model_failures_map_to_the_vercel_statuses() {
    let c = live_cookie(1);
    for (status, body, want) in [
        (429, json!({}), 429),
        (503, json!({}), 502),
        (200, json!({ "choices": [{ "message": { "content": null, "refusal": "no" } }] }), 422),
        (200, groq_ok(&json!({ "payeeName": "a" })), 500),
    ] {
        let s = server(body, status, groq_env(), 1000).await;
        let (st, body) = call(&s, req(&[("cookie", &c)], text(EMAIL))).await;
        assert_eq!(st.as_u16(), want, "{body}");
        assert!(body.starts_with(r#"{"error":""#));
    }
}

#[tokio::test]
async fn the_route_is_absent_without_intake_and_is_post_only() {
    let cfg = Config::from_pairs([("LANNER_BIND".to_string(), "127.0.0.1:0".to_string())]).unwrap();
    let plain = Server { app: app(&cfg, Arc::new(SqliteStore::open_in_memory().unwrap()), Arc::new(|| T0)), calls: Arc::default() };
    assert_eq!(call(&plain, req(&[], text(EMAIL))).await.0, StatusCode::NOT_FOUND);
    let s = ok_server().await;
    let get = Request::get("/api/intake").body(Body::empty()).unwrap();
    assert_eq!(call(&s, get).await.0, StatusCode::NOT_FOUND);
}
