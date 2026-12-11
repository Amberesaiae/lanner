//! SQLite backend. D1 is SQLite, so the audit SQL is the Worker's, statement for statement.

use crate::audit::{self, link_hash, AuditRow, GENESIS};
use crate::{AuditLog, ChainBreak, Invoice, Owner, Result, Rev, Snapshot, Store, StoreError, Version};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Mutex;

const MIGRATIONS: [&str; 5] = [
    include_str!("../migrations/0001_audit.sql"),
    include_str!("../migrations/0002_audit_append_only.sql"),
    include_str!("../migrations/0003_business.sql"),
    include_str!("../migrations/0004_agent.sql"),
    include_str!("../migrations/0005_pending_payments.sql"),
];

/// Most ids/changes a `save` audit row lists per kind, as `CAP` in `frontend/server/store.ts`.
const DIFF_CAP: usize = 50;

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
        let row = append_tx(&tx, kind, input, output, at_ms)?;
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

fn append_tx(tx: &rusqlite::Transaction<'_>, kind: &str, input: &Value, output: &Value, at_ms: u64) -> Result<AuditRow> {
    let prev: Option<String> = tx.query_row("select hash from audit_log order by id desc limit 1", [], |r| r.get(0)).optional()?;
    let prev_hash = prev.unwrap_or_else(|| GENESIS.to_string());
    let body = audit::body(kind, input, output, at_ms);
    let hash = link_hash(&prev_hash, &body);
    tx.execute("insert into audit_log (created_at, prev_hash, hash, kind, body) values (?5, ?1, ?2, ?3, ?4)", params![prev_hash, hash, kind, body, (at_ms / 1000 * 1000) as i64])?;
    Ok(tx.query_row("select id, created_at, kind, body, hash, prev_hash from audit_log where id = last_insert_rowid()", [], row_to_audit)?)
}

/// `diffSummary` from `frontend/server/store.ts`: what a save added, removed and moved between statuses.
fn diff_summary(before: &[(String, String)], s: &Snapshot, version: u64) -> Value {
    let was: std::collections::HashMap<&str, &str> = before.iter().map(|(i, st)| (i.as_str(), st.as_str())).collect();
    let (mut added, mut changed) = (vec![], vec![]);
    for i in &s.invoices {
        match was.get(i.id.as_str()) {
            None => added.push(json!(i.id)),
            Some(from) if *from != i.status => changed.push(json!({ "id": i.id, "from": from, "to": i.status })),
            Some(_) => {}
        }
    }
    let now: std::collections::HashSet<&str> = s.invoices.iter().map(|i| i.id.as_str()).collect();
    let removed: Vec<Value> = before.iter().filter(|(i, _)| !now.contains(i.as_str())).map(|(i, _)| json!(i)).collect();
    let truncated = added.len() > DIFF_CAP || removed.len() > DIFF_CAP || changed.len() > DIFF_CAP;
    let cap = |v: Vec<Value>| v.into_iter().take(DIFF_CAP).collect::<Vec<_>>();
    json!({ "version": version, "invoices": s.invoices.len(), "added": cap(added), "removed": cap(removed), "changed": cap(changed), "truncated": truncated })
}

/// The `input` of a business audit row: whose business, and who acted.
fn audit_input(owner: &Owner, actor: &str) -> Value {
    json!({ "owner": owner.as_str(), "actor": actor })
}

/// The server agent's tables and the business-scoped audit rows (`frontend/server/store.ts` and
/// `server/agent/worker.ts`). `now_ms` is always the caller's clock, so tests can move time.
impl SqliteStore {
    /// `saveBusiness`: [`Store::save`] plus a `save` audit row carrying the diff, in one transaction.
    pub fn save_audited(&self, owner: &Owner, s: &Snapshot, expected: Version, actor: &str, now_ms: u64) -> Result<Version> {
        s.validate(owner)?;
        let mut c = self.0.lock().unwrap();
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let before = {
            let mut st = tx.prepare("select id, status from invoices where owner = ?1")?;
            let rows = st.query_map([owner.as_str()], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<(String, String)>>>()?;
            rows
        };
        let next = save_tx(&tx, owner, s, expected)?;
        append_tx(&tx, "save", &audit_input(owner, actor), &diff_summary(&before, s, next.0), now_ms)?;
        tx.commit()?;
        Ok(next)
    }

    /// `recordAudit`: one business-scoped row on the shared hash chain (`kind` = the action).
    pub fn record_audit(&self, owner: &Owner, actor: &str, action: &str, data: &Value, now_ms: u64) -> Result<AuditRow> {
        self.append(action, &audit_input(owner, actor), data, now_ms)
    }

    /// `businessesForAgent`: owners whose authorised agent is `agent` (any case).
    pub fn businesses_for_agent(&self, agent: &str) -> Result<Vec<Owner>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare("select owner from businesses where agent_address = ?1 order by owner")?;
        let rows = st.query_map([agent.to_ascii_lowercase()], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        rows.iter().map(|o| Owner::parse(o)).collect()
    }

    /// Take (or renew) a lease on one business for `ms`. False when another holder's lease is live.
    pub fn lease(&self, owner: &Owner, holder: &str, ms: u64, now_ms: u64) -> Result<bool> {
        let c = self.0.lock().unwrap();
        let got: Option<String> = c
            .query_row(
                "insert into agent_leases (owner, holder, until) values (?1, ?2, ?3)
                 on conflict (owner) do update set holder = excluded.holder, until = excluded.until
                   where agent_leases.until < ?4 or agent_leases.holder = excluded.holder
                 returning owner",
                params![owner.as_str(), holder, now_ms + ms, now_ms],
                |r| r.get(0),
            )
            .optional()?;
        Ok(got.is_some())
    }

    /// Drop a lease, only if `holder` still holds it.
    pub fn release(&self, owner: &Owner, holder: &str) -> Result<()> {
        self.0.lock().unwrap().execute("delete from agent_leases where owner = ?1 and holder = ?2", params![owner.as_str(), holder])?;
        Ok(())
    }

    /// `startRun`: record the start of one scheduled occurrence. False when it already ran or is
    /// running; a run that failed (or was reaped as stuck) starts again.
    pub fn start_run(&self, execution_id: &str, now_ms: u64) -> Result<bool> {
        let c = self.0.lock().unwrap();
        let got: Option<i64> = c
            .query_row(
                "insert into agent_runs (execution_id, started_at) values (?1, ?2)
                 on conflict (execution_id) do update set started_at = excluded.started_at, finished_at = null, error = null
                   where agent_runs.error is not null
                 returning id",
                params![execution_id, now_ms],
                |r| r.get(0),
            )
            .optional()?;
        Ok(got.is_some())
    }

    /// Close a run with its counts, or with the error that ended it (which makes it retryable).
    pub fn finish_run(&self, execution_id: &str, businesses: u32, paid: u32, error: Option<&str>, now_ms: u64) -> Result<()> {
        let n = self.0.lock().unwrap().execute(
            "update agent_runs set finished_at = ?2, businesses = ?3, paid = ?4, error = ?5 where execution_id = ?1 and finished_at is null",
            params![execution_id, now_ms, businesses, paid, error],
        )?;
        if n == 0 {
            return Err(StoreError::NotFound(format!("open run {execution_id}")));
        }
        Ok(())
    }

    /// `reapStuckRuns`: fail runs that started over `older_than_ms` ago and never finished, so they
    /// show up and a redelivery can retry them. Returns their execution ids.
    pub fn reap_stuck_runs(&self, older_than_ms: u64, now_ms: u64) -> Result<Vec<Option<String>>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(
            "update agent_runs set finished_at = ?1, error = 'stuck: no finish recorded'
             where finished_at is null and started_at < ?2 returning execution_id",
        )?;
        let rows = st.query_map(params![now_ms, now_ms.saturating_sub(older_than_ms)], |r| r.get(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }
}

/// The body of a whole-snapshot save; the caller validates and commits.
fn save_tx(tx: &rusqlite::Transaction<'_>, owner: &Owner, s: &Snapshot, expected: Version) -> Result<Version> {
        let cur = version_of(tx, owner)?.unwrap_or(0);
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
    Ok(Version(next))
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
        let next = save_tx(&tx, owner, s, expected)?;
        tx.commit()?;
        Ok(next)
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

/// One `pending_payments` row.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PendingPayment {
    pub owner: Owner,
    /// The invoice ref, lower-case `0x` hex.
    pub invoice_ref: String,
    pub tx_hash: String,
    pub nonce: u64,
    pub sent_at: u64,
    pub resolved_at: Option<u64>,
    pub status: PendingStatus,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PendingStatus {
    Pending,
    Confirmed,
    Failed,
}

impl PendingStatus {
    fn parse(s: &str) -> PendingStatus {
        match s {
            "confirmed" => PendingStatus::Confirmed,
            "failed" => PendingStatus::Failed,
            _ => PendingStatus::Pending,
        }
    }
}

fn row_to_pending(r: &rusqlite::Row<'_>) -> rusqlite::Result<PendingPayment> {
    let owner: String = r.get(0)?;
    let status: String = r.get(6)?;
    Ok(PendingPayment {
        owner: Owner::parse(&owner).map_err(|_| rusqlite::Error::InvalidQuery)?,
        invoice_ref: r.get(1)?,
        tx_hash: r.get(2)?,
        nonce: r.get::<_, i64>(3)? as u64,
        sent_at: r.get::<_, i64>(4)? as u64,
        resolved_at: r.get::<_, Option<i64>>(5)?.map(|t| t as u64),
        status: PendingStatus::parse(&status),
    })
}

const PENDING_COLS: &str = "owner, ref, tx_hash, nonce, sent_at, resolved_at, status";

impl SqliteStore {
    /// Record a broadcast payment before its receipt. Refused while an earlier send for the same
    /// (owner, ref) is still pending, so a second send is never recorded over an unresolved one.
    pub fn add_pending(&self, owner: &Owner, invoice_ref: &str, tx_hash: &str, nonce: u64, sent_at: u64) -> Result<()> {
        let n = self.0.lock().unwrap().execute(
            "insert into pending_payments (owner, ref, tx_hash, nonce, sent_at) values (?1, ?2, ?3, ?4, ?5)
             on conflict (owner, ref) do update set tx_hash = excluded.tx_hash, nonce = excluded.nonce,
               sent_at = excluded.sent_at, resolved_at = null, status = 'pending'
             where pending_payments.status <> 'pending'",
            params![owner.as_str(), invoice_ref, tx_hash, nonce, sent_at],
        )?;
        if n == 0 {
            return Err(StoreError::Conflict { what: "pending payment", expected: 0, actual: 1 });
        }
        Ok(())
    }

    /// Mark a pending row confirmed or failed. Only a pending row changes.
    pub fn resolve_pending(&self, owner: &Owner, invoice_ref: &str, confirmed: bool, now_ms: u64) -> Result<()> {
        let status = if confirmed { "confirmed" } else { "failed" };
        let n = self.0.lock().unwrap().execute(
            "update pending_payments set status = ?3, resolved_at = ?4 where owner = ?1 and ref = ?2 and status = 'pending'",
            params![owner.as_str(), invoice_ref, status, now_ms],
        )?;
        if n == 0 {
            return Err(StoreError::NotFound(format!("pending payment {invoice_ref}")));
        }
        Ok(())
    }

    pub fn pending_payment(&self, owner: &Owner, invoice_ref: &str) -> Result<Option<PendingPayment>> {
        let c = self.0.lock().unwrap();
        Ok(c.query_row(
            &format!("select {PENDING_COLS} from pending_payments where owner = ?1 and ref = ?2"),
            params![owner.as_str(), invoice_ref],
            row_to_pending,
        )
        .optional()?)
    }

    /// Every unresolved row, oldest first: what the next pass resolves before sending anything.
    pub fn unresolved_payments(&self) -> Result<Vec<PendingPayment>> {
        let c = self.0.lock().unwrap();
        let mut st = c.prepare(&format!("select {PENDING_COLS} from pending_payments where status = 'pending' order by sent_at, owner, ref"))?;
        let rows = st.query_map([], row_to_pending)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }
}
