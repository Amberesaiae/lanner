//! Hash-chained audit log, byte-compatible with `worker/src/index.ts::audit`:
//! `hash = sha256_hex(prev_hash + body)`, `body = JSON.stringify({kind, input, output, at})`,
//! first row's `prev_hash` is `"genesis"`.

use std::future::Future;
use std::sync::Mutex;

use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::Clock;

pub const GENESIS: &str = "genesis";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewRow {
    pub created_at: u64,
    pub kind: String,
    pub body: String,
    pub hash: String,
    pub prev_hash: String,
}

/// Row as `GET /api/audit` returns it: D1 column order `id, created_at, kind, body, hash, prev_hash`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuditRow {
    pub id: u64,
    pub row: NewRow,
}

impl AuditRow {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "created_at": self.row.created_at,
            "kind": self.row.kind,
            "body": self.row.body,
            "hash": self.row.hash,
            "prev_hash": self.row.prev_hash,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoreError(pub String);

/// The only thing the server knows about storage. `lanner-store` (Postgres) implements this later.
pub trait AuditStore: Send + Sync + 'static {
    fn last_hash(&self) -> impl Future<Output = Result<Option<String>, StoreError>> + Send;
    fn append(&self, row: NewRow) -> impl Future<Output = Result<AuditRow, StoreError>> + Send;
    /// Newest first.
    fn recent(&self, limit: u32) -> impl Future<Output = Result<Vec<AuditRow>, StoreError>> + Send;
}

#[derive(Default)]
pub struct MemoryAuditStore {
    rows: Mutex<Vec<AuditRow>>,
}

impl AuditStore for MemoryAuditStore {
    async fn last_hash(&self) -> Result<Option<String>, StoreError> {
        Ok(self.rows.lock().unwrap().last().map(|r| r.row.hash.clone()))
    }
    async fn append(&self, row: NewRow) -> Result<AuditRow, StoreError> {
        let mut rows = self.rows.lock().unwrap();
        let stored = AuditRow {
            id: rows.len() as u64 + 1,
            row,
        };
        rows.push(stored.clone());
        Ok(stored)
    }
    async fn recent(&self, limit: u32) -> Result<Vec<AuditRow>, StoreError> {
        Ok(self
            .rows
            .lock()
            .unwrap()
            .iter()
            .rev()
            .take(limit as usize)
            .cloned()
            .collect())
    }
}

/// Serializes appends so two concurrent requests never share a `prev_hash`.
pub struct AuditLog<S> {
    store: S,
    clock: Clock,
    chain: tokio::sync::Mutex<()>,
}

impl<S: AuditStore> AuditLog<S> {
    pub fn new(store: S, clock: Clock) -> Self {
        Self {
            store,
            clock,
            chain: tokio::sync::Mutex::new(()),
        }
    }

    /// Like the Worker: a failed write is logged, never surfaced to the caller.
    pub async fn record(&self, kind: &str, input: &Value, output: &Value) {
        if let Err(e) = self.try_record(kind, input, output).await {
            eprintln!("{}", json!({ "event": "audit.error", "error": e.0 }));
        }
    }

    async fn try_record(
        &self,
        kind: &str,
        input: &Value,
        output: &Value,
    ) -> Result<AuditRow, StoreError> {
        let _chain = self.chain.lock().await;
        let prev_hash = self
            .store
            .last_hash()
            .await?
            .unwrap_or_else(|| GENESIS.to_string());
        let at = (self.clock)();
        let body =
            js_stringify(&json!({ "kind": kind, "input": input, "output": output, "at": at }));
        let hash = sha256_hex(&(prev_hash.clone() + &body));
        // D1's `created_at` default is `unixepoch() * 1000`: whole seconds.
        self.store
            .append(NewRow {
                created_at: at / 1000 * 1000,
                kind: kind.into(),
                body,
                hash,
                prev_hash,
            })
            .await
    }

    pub async fn recent(&self, limit: u32) -> Result<Vec<AuditRow>, StoreError> {
        self.store.recent(limit).await
    }
}

pub fn sha256_hex(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// `JSON.stringify(value)` as V8 prints it: integer-like keys first in ascending order, then the
/// rest in insertion order; numbers via the ECMAScript Number-to-string algorithm.
pub fn js_stringify(v: &Value) -> String {
    let mut out = String::new();
    write_js(v, &mut out);
    out
}

fn write_js(v: &Value, out: &mut String) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => {
            let f = n.as_f64().unwrap_or(0.0);
            out.push_str(ryu_js::Buffer::new().format_finite(if f == 0.0 { 0.0 } else { f }));
        }
        Value::String(s) => out.push_str(&serde_json::to_string(s).expect("string serializes")),
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_js(x, out);
            }
            out.push(']');
        }
        Value::Object(m) => {
            out.push('{');
            for (i, (k, x)) in js_key_order(m).into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(k).expect("key serializes"));
                out.push(':');
                write_js(x, out);
            }
            out.push('}');
        }
    }
}

fn array_index(k: &str) -> Option<u32> {
    let canonical =
        k == "0" || (!k.starts_with('0') && k.bytes().all(|b| b.is_ascii_digit()) && !k.is_empty());
    canonical
        .then(|| k.parse::<u32>().ok())
        .flatten()
        .filter(|n| *n != u32::MAX)
}

fn js_key_order(m: &Map<String, Value>) -> Vec<(&String, &Value)> {
    let mut indexed: Vec<(u32, &String, &Value)> = Vec::new();
    let mut named: Vec<(&String, &Value)> = Vec::new();
    for (k, v) in m {
        match array_index(k) {
            Some(i) => indexed.push((i, k, v)),
            None => named.push((k, v)),
        }
    }
    indexed.sort_by_key(|(i, _, _)| *i);
    indexed
        .into_iter()
        .map(|(_, k, v)| (k, v))
        .chain(named)
        .collect()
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
    fn index_keys() {
        assert_eq!(array_index("0"), Some(0));
        assert_eq!(array_index("007"), None);
        assert_eq!(array_index("4294967295"), None);
        assert_eq!(array_index("4294967294"), Some(4294967294));
        assert_eq!(array_index("-1"), None);
        assert_eq!(array_index(""), None);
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
            MemoryAuditStore::default(),
            Arc::new(move || t2.fetch_add(1000, std::sync::atomic::Ordering::SeqCst)),
        );
        log.record("decide", &json!({"a": 1}), &json!({"pay": true}))
            .await;
        log.record("router-guard", &json!({"b": 2}), &json!({"ok": true}))
            .await;
        let rows = log.recent(10).await.unwrap();
        assert_eq!(rows.iter().map(|r| r.id).collect::<Vec<_>>(), [2, 1]);
        assert_eq!(rows[1].row.prev_hash, GENESIS);
        assert_eq!(
            rows[1].row.body,
            r#"{"kind":"decide","input":{"a":1},"output":{"pay":true},"at":1700000000123}"#
        );
        assert_eq!(
            rows[1].row.hash,
            sha256_hex(&format!("genesis{}", rows[1].row.body))
        );
        assert_eq!(rows[0].row.prev_hash, rows[1].row.hash);
        assert_eq!(rows[1].row.created_at, 1_700_000_000_000);
        assert_eq!(log.recent(1).await.unwrap().len(), 1);
    }
}
