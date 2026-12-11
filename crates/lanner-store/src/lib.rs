//! Lanner storage.
//!
//! * [`Store`]: a business's off-chain data with optimistic concurrency
//!   (whole-snapshot `save` guarded by [`Version`], row-level `update_invoice` guarded by [`Rev`]).
//! * [`AuditLog`]: the Worker's append-only hash chain, byte-for-byte
//!   (`hash = sha256(prev_hash + body)`, `body = JSON.stringify({kind, input, output, at})`).
//! * Backends: [`MemStore`] and [`SqliteStore`] (SQLite is what D1 is).
//!
//! * Server-agent bookkeeping on [`SqliteStore`]: leases, `agent_runs` (`start_run`, `reap_stuck_runs`),
//!   and business audit rows on the same hash chain (`save_audited`, `record_audit`).
//!
//! [`Snapshot`] and [`Invoice`] here are the TS storage form (amounts as `{"$big": "..."}`), validated
//! with the TS messages. `lanner_agent::db` maps them onto `lanner-types` for the worker.

mod audit;
mod mem;
mod model;
mod sqlite;

pub use audit::{js_json, link_hash, verify_chain, AuditRow, ChainBreak, GENESIS};
pub use mem::MemStore;
pub use model::{Invoice, Owner, Rev, Snapshot, Version};
pub use sqlite::{PendingPayment, PendingStatus, SqliteStore};

use serde_json::Value;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum StoreError {
    /// Someone else wrote first. `what` is `"version"` (whole business) or `"rev"` (one invoice).
    #[error("{what} conflict: expected {expected}, found {actual}")]
    Conflict { what: &'static str, expected: u64, actual: u64 },
    #[error("invoice {0} not found")]
    NotFound(String),
    #[error("invalid data: {0}")]
    Invalid(String),
    #[error("storage error: {0}")]
    Backend(String),
}

pub type Result<T> = std::result::Result<T, StoreError>;

pub trait Store {
    /// An owner with no data yet loads as an empty snapshot at `Version(0)`.
    fn load(&self, owner: &Owner) -> Result<(Snapshot, Version)>;
    /// Replace the business's data iff `expected` is the stored version. Returns the new version.
    fn save(&self, owner: &Owner, snapshot: &Snapshot, expected: Version) -> Result<Version>;
    fn load_invoice(&self, owner: &Owner, id: &str) -> Result<(Invoice, Rev)>;
    /// Replace one invoice iff `expected` is its stored rev. Also bumps the business
    /// version, so a browser holding an older snapshot gets a conflict instead of overwriting it.
    fn update_invoice(&self, owner: &Owner, invoice: &Invoice, expected: Rev) -> Result<Rev>;
}

pub trait AuditLog {
    /// Chain a new row onto the head. `at_ms` is the caller's clock (`Date.now()` in the Worker).
    fn append(&self, kind: &str, input: &Value, output: &Value, at_ms: u64) -> Result<AuditRow>;
    /// Newest first, like `GET /api/audit`.
    fn recent(&self, limit: u32) -> Result<Vec<AuditRow>>;
    /// Walk the whole chain. `Ok(n)` is the row count; `Err` is the first break.
    fn verify(&self) -> Result<std::result::Result<u64, ChainBreak>>;
}
