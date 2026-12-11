//! SQLite backend. D1 is SQLite, so the audit SQL is the Worker's, statement for statement.

use crate::audit::{self, link_hash, AuditRow, GENESIS};
use crate::{AuditLog, ChainBreak, Invoice, Owner, Result, Rev, Snapshot, Store, StoreError, Version};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::Value;
use std::path::Path;
use std::sync::Mutex;

const MIGRATIONS: [&str; 3] = [
    include_str!("../migrations/0001_audit.sql"),
    include_str!("../migrations/0002_audit_append_only.sql"),
    include_str!("../migrations/0003_business.sql"),
];

pub struct SqliteStore(Mutex<Connection>);

impl From<rusqlite::Error> for StoreError {
    fn from(e: rusqlite::Error) -> Self { StoreError::Backend(e.to_string()) }
}

impl SqliteStore {
    pub fn open(path: impl AsRef<Path>) -> Result<SqliteStore> { Self::init(Connection::open(path)?) }
    pub fn open_in_memory() -> Result<SqliteStore> { Self::init(Connection::open_in_memory()?) }

    /// Every migration is `IF NOT EXISTS`, so opening a database the Worker already wrote is safe.
    fn init(c: Connection) -> Result<SqliteStore> {
        c.pragma_update(None, "foreign_keys", true)?;
        for m in MIGRATIONS {
            c.execute_batch(m)?;
        }
        Ok(SqliteStore(Mutex::new(c)))
    }

    /// Run raw SQL, as a DBA (or an attacker) could. Tests use it to tamper.
    pub fn execute_raw(&self, sql: &str) -> Result<()> { Ok(self.0.lock().unwrap().execute_batch(sql)?) }
}

fn row_to_audit(r: &rusqlite::Row<'_>) -> rusqlite::Result<AuditRow> {
    Ok(AuditRow { id: r.get(0)?, created_at: r.get(1)?, kind: r.get(2)?, body: r.get(3)?, hash: r.get(4)?, prev_hash: r.get(5)? })
}

impl AuditLog for SqliteStore {
    fn append(&self, kind: &str, input: &Value, output: &Value, at_ms: u64) -> Result<AuditRow> {
        let mut c = self.0.lock().unwrap();
        // The Worker reads the head and inserts in two statements, so two concurrent requests can fork the chain. One write transaction cannot.
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let prev: Option<String> = tx.query_row("select hash from audit_log order by id desc limit 1", [], |r| r.get(0)).optional()?;
        let prev_hash = prev.unwrap_or_else(|| GENESIS.to_string());
        let body = audit::body(kind, input, output, at_ms);
        let hash = link_hash(&prev_hash, &body);
        tx.execute("insert into audit_log (prev_hash, hash, kind, body) values (?1, ?2, ?3, ?4)", params![prev_hash, hash, kind, body])?;
        let row = tx.query_row(
            "select id, created_at, kind, body, hash, prev_hash from audit_log where id = last_insert_rowid()",
            [],
            row_to_audit,
        )?;
        tx.commit()?;
        Ok(row)
    }

    fn recent(&self, limit: u32) -> Result<Vec<AuditRow>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare("select id, created_at, kind, body, hash, prev_hash from audit_log order by id desc limit ?1")?;
        let rows = st.query_map([limit], row_to_audit)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    fn verify(&self) -> Result<std::result::Result<u64, ChainBreak>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare("select id, created_at, kind, body, hash, prev_hash from audit_log order by id asc")?;
        let rows = st.query_map([], row_to_audit)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(audit::verify_chain(&rows))
    }
}

fn version_of(tx: &rusqlite::Transaction<'_>, owner: &Owner) -> rusqlite::Result<Option<u64>> {
    tx.query_row("select version from businesses where owner = ?1", [owner.as_str()], |r| r.get(0)).optional()
}

impl Store for SqliteStore {
    fn load(&self, owner: &Owner) -> Result<(Snapshot, Version)> {
        let c = self.0.lock().unwrap();
        let b: Option<(Option<String>, Option<String>, u64)> = c
            .query_row("select name, agent_address, version from businesses where owner = ?1", [owner.as_str()], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .optional()?;
        let Some((name, agent, version)) = b else { return Ok((Snapshot::empty(Some(owner)), Version(0))) };
        let mut st = c.prepare("select data from invoices where owner = ?1 order by updated_seq desc, id asc")?;
        let texts = st.query_map([owner.as_str()], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let invoices = texts.iter().map(|t| Invoice::from_json(t)).collect::<Result<Vec<_>>>()?;
        Ok((Snapshot { version: 2, owner: Some(owner.to_string()), business_name: name, agent_address: agent, invoices }, Version(version)))
    }

    fn save(&self, owner: &Owner, s: &Snapshot, expected: Version) -> Result<Version> {
        s.validate(owner)?;
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let cur = version_of(&tx, owner)?.unwrap_or(0);
        if cur != expected.0 {
            return Err(StoreError::Conflict { what: "version", expected: expected.0, actual: cur });
        }
        let next = cur + 1;
        tx.execute("insert into businesses (owner) values (?1) on conflict do nothing", [owner.as_str()])?;
        tx.execute(
            "update businesses set name = ?2, agent_address = ?3, version = ?4, updated_at = unixepoch() * 1000 where owner = ?1",
            params![owner.as_str(), s.business_name, s.agent_address.as_ref().map(|a| a.to_ascii_lowercase()), next],
        )?;
        let keep = serde_json::to_string(&s.invoices.iter().map(|i| i.id.as_str()).collect::<Vec<_>>()).expect("ids");
        tx.execute("delete from invoices where owner = ?1 and id not in (select value from json_each(?2))", params![owner.as_str(), keep])?;
        for i in &s.invoices {
            tx.execute(
                "insert into invoices (owner, id, status, payee, data, updated_seq) values (?1, ?2, ?3, ?4, ?5, ?6)
                 on conflict (owner, id) do update set status = excluded.status, payee = excluded.payee, data = excluded.data,
                   rev = invoices.rev + 1, updated_seq = excluded.updated_seq
                 where invoices.data is not excluded.data",
                params![owner.as_str(), i.id, i.status, i.payee, i.to_json(), next],
            )?;
        }
        tx.commit()?;
        Ok(Version(next))
    }

    fn load_invoice(&self, owner: &Owner, id: &str) -> Result<(Invoice, Rev)> {
        let c = self.0.lock().unwrap();
        let r: Option<(String, u64)> = c
            .query_row("select data, rev from invoices where owner = ?1 and id = ?2", params![owner.as_str(), id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        let (data, rev) = r.ok_or_else(|| StoreError::NotFound(id.into()))?;
        Ok((Invoice::from_json(&data)?, Rev(rev)))
    }

    fn update_invoice(&self, owner: &Owner, inv: &Invoice, expected: Rev) -> Result<Rev> {
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version = version_of(&tx, owner)?.ok_or_else(|| StoreError::NotFound(inv.id.clone()))?;
        let next = version + 1;
        let changed = tx.execute(
            "update invoices set status = ?3, payee = ?4, data = ?5, rev = rev + 1, updated_seq = ?6 where owner = ?1 and id = ?2 and rev = ?7",
            params![owner.as_str(), inv.id, inv.status, inv.payee, inv.to_json(), next, expected.0],
        )?;
        if changed == 0 {
            let actual: Option<u64> =
                tx.query_row("select rev from invoices where owner = ?1 and id = ?2", params![owner.as_str(), inv.id], |r| r.get(0)).optional()?;
            return Err(match actual {
                Some(actual) => StoreError::Conflict { what: "rev", expected: expected.0, actual },
                None => StoreError::NotFound(inv.id.clone()),
            });
        }
        tx.execute("update businesses set version = ?2, updated_at = unixepoch() * 1000 where owner = ?1", params![owner.as_str(), next])?;
        tx.commit()?;
        Ok(Rev(expected.0 + 1))
    }
}
