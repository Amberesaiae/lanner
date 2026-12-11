//! The four routes of `worker/src/index.ts`, byte-identical JSON for the same inputs.
//! Check order, error strings, and key order are part of the contract: the audit hash covers them.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, RawQuery, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::from_fn_with_state;
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use axum::Router;
use lanner_policy::{DecideInput, RouterError, RouterInput};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};
use tower_http::catch_panic::CatchPanicLayer;

use crate::audit::{AuditLog, SqliteStore};
use crate::config::Config;
use crate::intake::IntakeRoute;
use crate::http::{self, json_response, ApiError, OriginPolicy, RateLimiter, NOT_FOUND};
use crate::Clock;

struct Ctx {
    audit: AuditLog,
    clock: Clock,
    intake: Option<IntakeRoute>,
}

type SharedCtx = State<Arc<Ctx>>;

pub fn app(cfg: &Config, store: Arc<SqliteStore>, clock: Clock) -> Router {
    app_with_intake(cfg, store, clock, None)
}

/// [`app`] plus `POST /api/intake` when `intake` is given (404 otherwise).
pub fn app_with_intake(
    cfg: &Config,
    store: Arc<SqliteStore>,
    clock: Clock,
    intake: Option<IntakeRoute>,
) -> Router {
    let intake_on = intake.is_some();
    let ctx = Arc::new(Ctx {
        audit: AuditLog::new(store, clock.clone()),
        clock: clock.clone(),
        intake,
    });
    let limiter = Arc::new(RateLimiter::new(
        cfg.rate_limit,
        cfg.rate_window_ms,
        cfg.trust_proxy,
        clock.clone(),
    ));

    // Layers run outermost first: same-origin, rate limit, body cap, then the handler.
    let mut guarded = Router::new()
        .route("/api/decide", post(decide))
        .route("/api/router-guard", post(router_guard))
        .route("/api/audit", get(audit));
    if intake_on {
        guarded = guarded.route("/api/intake", post(intake_route));
    }
    let guarded = guarded
        .layer(from_fn_with_state(cfg.body_limit, http::body_cap))
        .layer(from_fn_with_state(limiter, http::rate_limit))
        .layer(from_fn_with_state(
            OriginPolicy {
                trust_proxy: cfg.trust_proxy,
            },
            http::same_origin,
        ))
        .layer(DefaultBodyLimit::disable());

    Router::new()
        .route("/api/healthz", any(healthz))
        .merge(guarded)
        .method_not_allowed_fallback(not_found)
        .fallback(not_found)
        .layer(CatchPanicLayer::custom(http::on_panic))
        .layer(from_fn_with_state(clock, http::log))
        .with_state(ctx)
}

async fn intake_route(State(c): SharedCtx, headers: HeaderMap, body: Bytes) -> Response {
    let route = c.intake.as_ref().expect("route is mounted only with intake");
    route.handle(&headers, &body, (c.clock)()).await
}

async fn not_found() -> Response {
    NOT_FOUND.into_response()
}

async fn healthz(State(c): SharedCtx) -> Response {
    json_response(
        StatusCode::OK,
        &json!({ "ok": true, "service": "lanner", "time": http::iso((c.clock)()) }),
    )
}

/// Worker order: parse JSON ("invalid JSON"), run the policy ("invalid input"), audit, reply.
async fn run_policy<I>(
    c: &Ctx,
    kind: &str,
    body: &Bytes,
    f: impl FnOnce(&I) -> Value,
) -> Response
where
    I: DeserializeOwned,
{
    let input: Value = match serde_json::from_slice(body) {
        Ok(v) => v,
        Err(_) => return ApiError(StatusCode::BAD_REQUEST, "invalid JSON").into_response(),
    };
    let output = match serde_json::from_value::<I>(input.clone()) {
        Ok(typed) => f(&typed),
        Err(_) => return ApiError(StatusCode::BAD_REQUEST, "invalid input").into_response(),
    };
    c.audit.record(kind, &input, &output).await;
    json_response(StatusCode::OK, &output)
}

async fn decide(State(c): SharedCtx, body: Bytes) -> Response {
    run_policy(&c, "decide", &body, |i: &DecideInput| {
        to_value(&lanner_policy::decide(i))
    })
    .await
}

/// `policy.ts::routerGuard` shape, `ok` first.
#[derive(Serialize)]
#[serde(untagged)]
enum Guard {
    Ok { ok: bool },
    Err { ok: bool, error: RouterError },
}

async fn router_guard(State(c): SharedCtx, body: Bytes) -> Response {
    run_policy(&c, "router-guard", &body, |i: &RouterInput| {
        to_value(&match lanner_policy::router_guard(i) {
            Ok(()) => Guard::Ok { ok: true },
            Err(error) => Guard::Err { ok: false, error },
        })
    })
    .await
}

fn to_value<T: Serialize>(t: &T) -> Value {
    serde_json::to_value(t).expect("policy output serializes")
}

/// `Math.min(Math.max(Number(q ?? 20) || 20, 1), 100)`, then SQLite `LIMIT ?1`.
pub fn audit_limit(raw: Option<&str>) -> Result<u32, ApiError> {
    let n = match raw {
        None => 20.0,
        Some(s) => js_number(s),
    };
    let n = if n.is_nan() || n == 0.0 { 20.0 } else { n };
    let n = n.clamp(1.0, 100.0);
    if n.fract() != 0.0 {
        // D1 rejects a fractional LIMIT; the Worker lets that throw.
        return Err(http::INTERNAL);
    }
    Ok(n as u32)
}

/// ECMAScript `Number(string)` for the inputs a query string can carry.
fn js_number(s: &str) -> f64 {
    let t = s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    if t.is_empty() {
        return 0.0;
    }
    let radix = |p: &str, r| {
        t.get(..2)
            .filter(|x| x.eq_ignore_ascii_case(p))
            .and_then(|_| u64::from_str_radix(&t[2..], r).ok())
            .map(|n| n as f64)
    };
    if let Some(n) = radix("0x", 16)
        .or_else(|| radix("0o", 8))
        .or_else(|| radix("0b", 2))
    {
        return n;
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let decimal = t
        .bytes()
        .all(|b| b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.' | b'e' | b'E'));
    if decimal {
        t.parse().unwrap_or(f64::NAN)
    } else {
        f64::NAN
    }
}

async fn audit(State(c): SharedCtx, RawQuery(raw): RawQuery) -> Response {
    let raw = raw.unwrap_or_default();
    let limit = form_urlencoded::parse(raw.as_bytes())
        .find(|(k, _)| k == "limit")
        .map(|(_, v)| v.into_owned());
    let limit = match audit_limit(limit.as_deref()) {
        Ok(l) => l,
        Err(e) => return e.into_response(),
    };
    match c.audit.recent(limit).await {
        Ok(rows) => json_response(
            StatusCode::OK,
            &json!({ "rows": rows.iter().map(crate::audit::row_json).collect::<Vec<_>>() }),
        ),
        Err(_) => http::INTERNAL.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limit_follows_the_worker() {
        let l = |s| audit_limit(s).unwrap();
        assert_eq!(
            (l(None), l(Some("")), l(Some("0")), l(Some("abc"))),
            (20, 20, 20, 20)
        );
        assert_eq!(
            (l(Some("-5")), l(Some("1")), l(Some("100")), l(Some("500"))),
            (1, 1, 100, 100)
        );
        assert_eq!(
            (
                l(Some(" 7 ")),
                l(Some("1e1")),
                l(Some("0x10")),
                l(Some("Infinity"))
            ),
            (7, 10, 16, 100)
        );
        assert_eq!(l(Some("-Infinity")), 1);
        assert!(audit_limit(Some("2.5")).is_err());
    }
}
