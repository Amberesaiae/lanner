//! `POST /api/intake` (`handleIntake` in `worker/src/intake.ts`).
//!
//! Check order is the Worker's: origin (the `same_origin` layer, before this runs), session, rate limit
//! per signed-in address, "no model keys" 503, then the body and the model call in `lanner-intake`.
//! Every failure is the same `{ "error": … }` JSON the Vercel route sends.

use axum::http::{header, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::response::Response;
use lanner_auth::session::{read_cookie, Session, SessionKeys, COOKIE};
use lanner_intake::{Intake, IntakeError};
use serde_json::json;

use crate::http::{json_response, ApiError, RateLimiter, TOO_MANY};
use crate::Clock;

/// What the route needs. Build once at boot.
pub struct IntakeRoute {
    pub intake: Intake,
    pub session_keys: SessionKeys,
    /// Requests per signed-in address per minute (`INTAKE_PER_MIN`, TS default 10).
    pub limiter: RateLimiter,
}

pub const DEFAULT_PER_MIN: u32 = 10;

/// `INTAKE_PER_MIN`: a positive integer, default 10.
pub fn per_min(raw: Option<&str>) -> Result<u32, String> {
    match raw {
        None => Ok(DEFAULT_PER_MIN),
        Some(v) => v.parse::<u32>().ok().filter(|n| *n > 0).ok_or_else(|| format!("INTAKE_PER_MIN={v:?} is invalid: expected a positive integer")),
    }
}

/// The route from the environment: `None` when `SESSION_SECRET` is unset (no sign-in, so no intake).
/// A secret under 32 bytes, or a bad `INTAKE_PER_MIN`, is an error that names the variable.
pub fn from_env(clock: Clock) -> Result<Option<IntakeRoute>, String> {
    let Ok(secret) = std::env::var("SESSION_SECRET") else { return Ok(None) };
    let keys = SessionKeys::new(vec![secret.into_bytes()]).map_err(|_| "SESSION_SECRET must be at least 32 characters".to_string())?;
    let limit = per_min(std::env::var("INTAKE_PER_MIN").ok().as_deref())?;
    Ok(Some(IntakeRoute::new(Intake::new(&lanner_intake::IntakeEnv::from_env()), keys, limit, clock)))
}

impl IntakeRoute {
    pub fn new(intake: Intake, session_keys: SessionKeys, per_min: u32, clock: Clock) -> Self {
        Self { intake, session_keys, limiter: RateLimiter::new(per_min, 60_000, false, clock) }
    }

    pub async fn handle(&self, headers: &HeaderMap, body: &[u8], now_ms: u64) -> Response {
        let cookie = headers.get(header::COOKIE).and_then(|v| v.to_str().ok());
        let token = read_cookie(cookie, COOKIE);
        let Some(session) = token.and_then(|t| Session::verify(t, &self.session_keys, now_ms)) else {
            return ApiError(StatusCode::UNAUTHORIZED, "Sign in first.").into_response();
        };
        if !self.limiter.allow(&format!("intake:{}", session.address)) {
            return TOO_MANY.into_response();
        }
        let length = headers.get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok());
        match self.intake.handle(length, body).await {
            Ok(draft) => json_response(StatusCode::OK, &serde_json::to_value(draft).expect("draft serializes")),
            Err(e) => error_response(e),
        }
    }
}

fn error_response(e: IntakeError) -> Response {
    json_response(StatusCode::from_u16(e.status).expect("intake statuses are valid"), &json!({ "error": e.message }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn per_min_defaults_and_rejects() {
        assert_eq!(per_min(None), Ok(10));
        assert_eq!(per_min(Some("3")), Ok(3));
        for bad in ["0", "-1", "x", "", "1.5"] {
            assert!(per_min(Some(bad)).unwrap_err().starts_with("INTAKE_PER_MIN="), "{bad}");
        }
    }
}
