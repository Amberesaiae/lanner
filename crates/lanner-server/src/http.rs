//! Tower layers mirroring `frontend/server/http.ts`: JSON errors, same-origin, per-client rate limit,
//! body cap, plus one JSON log line per request (never bodies, never secrets).

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Mutex;

use axum::body::{to_bytes, Body};
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use crate::Clock;

/// Every non-2xx body is `{"error": "<message>"}`.
#[derive(Debug, Clone, Copy)]
pub struct ApiError(pub StatusCode, pub &'static str);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        json_response(self.0, &json!({ "error": self.1 }))
    }
}

pub const NOT_FOUND: ApiError = ApiError(StatusCode::NOT_FOUND, "not found");
pub const TOO_LARGE: ApiError = ApiError(StatusCode::PAYLOAD_TOO_LARGE, "Request too large.");
pub const TOO_MANY: ApiError = ApiError(
    StatusCode::TOO_MANY_REQUESTS,
    "Too many requests. Try again shortly.",
);
pub const CROSS_SITE: ApiError = ApiError(StatusCode::FORBIDDEN, "Cross-site request refused.");
pub const INTERNAL: ApiError = ApiError(
    StatusCode::INTERNAL_SERVER_ERROR,
    "Something went wrong. Nothing was changed.",
);

pub fn json_response(status: StatusCode, body: &Value) -> Response {
    let mut res = Response::new(Body::from(body.to_string()));
    *res.status_mut() = status;
    let h = res.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    res
}

/// `new Date(ms).toISOString()`
pub fn iso(ms: u64) -> String {
    let t = OffsetDateTime::from_unix_timestamp_nanos(ms as i128 * 1_000_000)
        .unwrap_or(OffsetDateTime::UNIX_EPOCH);
    let s = t.format(&Rfc3339).expect("rfc3339");
    // Rfc3339 prints sub-second digits only when non-zero and as many as needed; JS always prints 3.
    let base = &s[..19];
    format!("{base}.{:03}Z", t.millisecond())
}

// ---- same-origin ----

#[derive(Clone, Copy)]
pub struct OriginPolicy {
    pub trust_proxy: bool,
}

/// Unsafe methods carrying an `Origin` must match the origin the request was made to.
pub async fn same_origin(State(p): State<OriginPolicy>, req: Request, next: Next) -> Response {
    if !matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS) {
        if let Some(origin) = req.headers().get(header::ORIGIN) {
            let h = req.headers();
            let scheme = p
                .trust_proxy
                .then(|| h.get("x-forwarded-proto").and_then(|v| v.to_str().ok()))
                .flatten()
                .unwrap_or("http");
            let host = h
                .get(header::HOST)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            if origin.to_str().ok() != Some(&format!("{scheme}://{host}")) {
                return CROSS_SITE.into_response();
            }
        }
    }
    next.run(req).await
}

// ---- rate limit ----

pub struct RateLimiter {
    limit: u32,
    window_ms: u64,
    trust_proxy: bool,
    clock: Clock,
    buckets: Mutex<HashMap<String, (u32, u64)>>,
}

impl RateLimiter {
    pub fn new(limit: u32, window_ms: u64, trust_proxy: bool, clock: Clock) -> Self {
        Self {
            limit,
            window_ms,
            trust_proxy,
            clock,
            buckets: Mutex::new(HashMap::new()),
        }
    }

    /// `http.ts::rateLimit`: fixed window per key; `true` means allowed.
    pub fn allow(&self, key: &str) -> bool {
        let now = (self.clock)();
        let mut b = self.buckets.lock().unwrap();
        let ok = match b.get_mut(key) {
            Some((n, reset)) if *reset >= now => {
                *n += 1;
                *n <= self.limit
            }
            _ => {
                b.insert(key.to_string(), (1, now + self.window_ms));
                true
            }
        };
        if b.len() > 10_000 {
            b.retain(|_, (_, reset)| *reset >= now);
        }
        ok
    }

    fn client_key(&self, req: &Request) -> String {
        let forwarded = self
            .trust_proxy
            .then(|| {
                req.headers()
                    .get("x-forwarded-for")
                    .and_then(|v| v.to_str().ok())
            })
            .flatten()
            .and_then(|v| v.split(',').next())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        match forwarded {
            Some(ip) => ip.to_string(),
            None => req
                .extensions()
                .get::<ConnectInfo<SocketAddr>>()
                .map_or_else(|| "unknown".into(), |c| c.0.ip().to_string()),
        }
    }
}

pub async fn rate_limit(
    State(rl): State<std::sync::Arc<RateLimiter>>,
    req: Request,
    next: Next,
) -> Response {
    if !rl.allow(&rl.client_key(&req)) {
        return TOO_MANY.into_response();
    }
    next.run(req).await
}

// ---- body cap ----

/// Rejects oversized bodies with 413 and hands the handler a fully buffered body.
pub async fn body_cap(State(max): State<usize>, req: Request, next: Next) -> Response {
    let declared = req
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok());
    if declared.is_some_and(|n| n > max) {
        return TOO_LARGE.into_response();
    }
    let (parts, body) = req.into_parts();
    match to_bytes(body, max).await {
        Ok(bytes) => {
            next.run(Request::from_parts(parts, Body::from(bytes)))
                .await
        }
        Err(e)
            if std::error::Error::source(&e)
                .is_some_and(|s| s.is::<http_body_util::LengthLimitError>()) =>
        {
            TOO_LARGE.into_response()
        }
        Err(_) => ApiError(StatusCode::BAD_REQUEST, "Expected JSON.").into_response(),
    }
}

// ---- log ----

pub async fn log(State(clock): State<Clock>, req: Request, next: Next) -> Response {
    let started = clock();
    let method = req.method().to_string();
    let path = req.uri().path().to_string();
    let res = next.run(req).await;
    println!(
        "{}",
        json!({ "at": iso(clock()), "event": "http", "method": method, "path": path, "status": res.status().as_u16(), "ms": clock().saturating_sub(started) })
    );
    res
}

pub fn on_panic(_: Box<dyn std::any::Any + Send + 'static>) -> Response {
    INTERNAL.into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    };

    #[test]
    fn iso_matches_js() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_700_000_000_123), "2023-11-14T22:13:20.123Z");
        assert_eq!(iso(1_700_000_000_000), "2023-11-14T22:13:20.000Z");
    }

    #[test]
    fn rate_limiter_is_a_fixed_window() {
        let t = Arc::new(AtomicU64::new(1000));
        let t2 = t.clone();
        let rl = RateLimiter::new(2, 100, false, Arc::new(move || t2.load(Ordering::SeqCst)));
        assert!(rl.allow("a") && rl.allow("a") && !rl.allow("a"));
        assert!(rl.allow("b"));
        t.store(1101, Ordering::SeqCst);
        assert!(rl.allow("a"));
    }
}
