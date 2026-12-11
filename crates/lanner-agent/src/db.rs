//! [`WorkerDb`] on the SQLite store. The store keeps the TS storage codec (`amount` as
//! `{"$big": "..."}`); this is the one place that maps it onto `lanner-types`.

use crate::worker::WorkerDb;
use lanner_store::{Owner, SqliteStore, Store, StoreError, Version};
use lanner_types::{Address, Millis, Snapshot};
use serde_json::{json, Value};

pub struct SqliteWorkerDb {
    pub store: SqliteStore,
    /// Unix milliseconds; leases and audit rows use it.
    pub now: fn() -> Millis,
}

fn system_now() -> Millis {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as Millis)
}

impl SqliteWorkerDb {
    pub fn new(store: SqliteStore) -> SqliteWorkerDb {
        SqliteWorkerDb { store, now: system_now }
    }
}

fn owner(a: Address) -> Owner {
    Owner::parse(&a.to_lower_hex()).expect("an address is a valid owner")
}

/// The save conflict message the browser and the TS worker show.
fn msg(e: StoreError) -> String {
    match e {
        StoreError::Conflict { what: "version", .. } => "Your data changed somewhere else. Reload to continue.".into(),
        StoreError::Invalid(m) => m,
        e => e.to_string(),
    }
}

/// Rewrite each invoice's `amount` between the wire form (decimal string) and the storage form (`$big`).
fn map_amounts(mut v: Value, f: impl Fn(Value) -> Option<Value>) -> Result<Value, String> {
    for inv in v["invoices"].as_array_mut().into_iter().flatten() {
        let a = inv["amount"].take();
        inv["amount"] = f(a).ok_or("an invoice amount is malformed")?;
    }
    Ok(v)
}

fn to_store(s: &Snapshot) -> Result<lanner_store::Snapshot, String> {
    let v = map_amounts(serde_json::to_value(s).map_err(|e| e.to_string())?, |a| a.as_str().map(|d| json!({ "$big": d })))?;
    serde_json::from_value(v).map_err(|e| e.to_string())
}

fn from_store(s: &lanner_store::Snapshot) -> Result<Snapshot, String> {
    let v = map_amounts(serde_json::to_value(s).map_err(|e| e.to_string())?, |a| a.get("$big").filter(|d| d.is_string()).cloned())?;
    serde_json::from_value(v).map_err(|e| e.to_string())
}

impl WorkerDb for SqliteWorkerDb {
    fn businesses_for_agent(&self, agent: Address) -> Result<Vec<Address>, String> {
        let owners = self.store.businesses_for_agent(&agent.to_lower_hex()).map_err(msg)?;
        owners.iter().map(|o| o.as_str().parse::<Address>().map_err(|e| e.to_string())).collect()
    }
    fn load(&self, a: Address) -> Result<(Snapshot, u64), String> {
        let (s, v) = self.store.load(&owner(a)).map_err(msg)?;
        Ok((from_store(&s)?, v.0))
    }
    fn save(&self, a: Address, s: &Snapshot, expected: u64, actor: &str) -> Result<u64, String> {
        self.store.save_audited(&owner(a), &to_store(s)?, Version(expected), actor, (self.now)()).map(|v| v.0).map_err(msg)
    }
    fn record_audit(&self, a: Address, actor: &str, action: &str, data: Value) -> Result<(), String> {
        self.store.record_audit(&owner(a), actor, action, &data, (self.now)()).map(|_| ()).map_err(msg)
    }
    fn lease(&self, a: Address, holder: &str, ms: Millis) -> Result<bool, String> {
        self.store.lease(&owner(a), holder, ms, (self.now)()).map_err(msg)
    }
    fn release(&self, a: Address, holder: &str) -> Result<(), String> {
        self.store.release(&owner(a), holder).map_err(msg)
    }
}
