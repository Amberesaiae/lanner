//! Local / Docker server for the Lanner policy API.
//! Same four routes as the Cloudflare Worker (`worker/src/index.ts`), backed by `lanner-policy`.
//! Axum cannot run on Workers, so this binary is where the Rust engine serves HTTP.

pub mod audit;
pub mod config;
pub mod http;
pub mod intake;
pub mod routes;

use std::sync::Arc;

/// Milliseconds since the Unix epoch. Injected so tests and parity runs control `at`.
pub type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

pub fn system_clock() -> Clock {
    Arc::new(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as u64)
    })
}
