//! Hash-chained audit log, byte-compatible with `worker/src/index.ts::audit`:
//! `hash = sha256_hex(prev_hash + body)`, `body = JSON.stringify({kind, input, output, at})`,
//! first row's `prev_hash` is `"genesis"`.

use std::sync::Arc;

use serde_json::{json, Value};

use lanner_store::AuditLog as _;
pub use lanner_store::{js_json as js_stringify, link_hash, AuditRow, SqliteStore, GENESIS};

use crate::Clock;

/// Row as `GET /api/audit` returns it: D1 column order `id, created_at, kind, body, hash, prev_hash`.
pub fn row_json(r: &AuditRow) -> Value {
    json!({
        "id": r.id,
        "created_at": r.created_at,
        "kind": r.kind,
        "body": r.body,
        "hash": r.hash,
        "prev_hash": r.prev_hash,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoreError(pub String);

impl From<lanner_store::StoreError> for StoreError {
    fn from(e: lanner_store::StoreError) -> Self {
        StoreError(e.to_string())
    }
}

/// The server's audit log: `lanner-store`'s hash-chained `AuditLog` on a shared [`SqliteStore`],
/// which also holds businesses, leases, runs and pending payments.
#[derive(Clone)]
pub struct AuditLog {
    store: Arc<SqliteStore>,
    clock: Clock,
}

impl AuditLog {
    pub fn new(store: Arc<SqliteStore>, clock: Clock) -> Self {
        Self { store, clock }
    }

    /// The database behind the log, for business rows ([`SqliteStore::record_audit`]).
    pub fn store(&self) -> &SqliteStore {
        &self.store
    }

    /// Like the Worker: a failed write is logged, never surfaced to the caller.
    pub async fn record(&self, kind: &str, input: &Value, output: &Value) {
        if let Err(e) = self.store.append(kind, input, output, (self.clock)()) {
            eprintln!("{}", json!({ "event": "audit.error", "error": e.to_string() }));
        }
    }

    pub async fn recent(&self, limit: u32) -> Result<Vec<AuditRow>, StoreError> {
        Ok(self.store.recent(limit)?)
    }
}

pub fn sha256_hex(text: &str) -> String {
    link_hash("", text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn stringify_matches_v8() {
        let v: Value = serde_json::from_str(r#"{"b":1,"10":2,"a":[1.5,1e21,-0,100000000000000000000,0.1],"2":"x\u0001\"/é","dup":1,"dup":2}"#).unwrap();
        assert_eq!(
            js_stringify(&v),
            r#"{"2":"x\u0001\"/é","10":2,"b":1,"a":[1.5,1e+21,0,100000000000000000000,0.1],"dup":2}"#
        );
    }

    #[test]
    fn sha256_known_vector() {
        assert_eq!(
            sha256_hex("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[tokio::test]
    async fn chain_links_and_orders_newest_first() {
        let t = Arc::new(std::sync::atomic::AtomicU64::new(1_700_000_000_123));
        let t2 = t.clone();
        let log = AuditLog::new(
            Arc::new(SqliteStore::open_in_memory().unwrap()),
            Arc::new(move || t2.fetch_add(1000, std::sync::atomic::Ordering::SeqCst)),
        );
        log.record("decide", &json!({"a": 1}), &json!({"pay": true}))
            .await;
        log.record("router-guard", &json!({"b": 2}), &json!({"ok": true}))
            .await;
        let rows = log.recent(10).await.unwrap();
        assert_eq!(rows.iter().map(|r| r.id).collect::<Vec<_>>(), [2, 1]);
        assert_eq!(rows[1].prev_hash, GENESIS);
        assert_eq!(
            rows[1].body,
            r#"{"kind":"decide","input":{"a":1},"output":{"pay":true},"at":1700000000123}"#
        );
        assert_eq!(
            rows[1].hash,
            sha256_hex(&format!("genesis{}", rows[1].body))
        );
        assert_eq!(rows[0].prev_hash, rows[1].hash);
        assert_eq!(log.recent(1).await.unwrap().len(), 1);
    }
}
