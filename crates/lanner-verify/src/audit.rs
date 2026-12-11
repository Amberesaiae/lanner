//! Check an exported audit log (`GET /api/audit` body, `{ "rows": [...] }`, newest first).
//! The hash rule lives in `lanner-store`; this only parses the export and hands it over.

use lanner_store::{verify_chain, AuditRow, ChainBreak};
use serde::Deserialize;

#[derive(Deserialize)]
struct Export {
    rows: Vec<Row>,
}

#[derive(Deserialize)]
struct Row {
    id: i64,
    created_at: i64,
    kind: String,
    body: String,
    hash: String,
    prev_hash: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum AuditError {
    Parse(String),
    Break(ChainBreak),
}

impl std::fmt::Display for AuditError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AuditError::Parse(e) => write!(f, "not an audit export: {e}"),
            AuditError::Break(b) => write!(f, "audit chain broken: {b}"),
        }
    }
}

impl std::error::Error for AuditError {}

/// Verifies the whole chain from `"genesis"`; returns the row count and the head hash.
/// The export must contain every row (a `limit` that cut off the oldest rows fails at the first row).
pub fn verify_export(json: &str) -> Result<(u64, Option<String>), AuditError> {
    let e: Export = serde_json::from_str(json).map_err(|e| AuditError::Parse(e.to_string()))?;
    let mut rows: Vec<AuditRow> = e
        .rows
        .into_iter()
        .map(|r| AuditRow { id: r.id, created_at: r.created_at, kind: r.kind, body: r.body, hash: r.hash, prev_hash: r.prev_hash })
        .collect();
    rows.sort_by_key(|r| r.id);
    let n = verify_chain(&rows).map_err(AuditError::Break)?;
    Ok((n, rows.last().map(|r| r.hash.clone())))
}
