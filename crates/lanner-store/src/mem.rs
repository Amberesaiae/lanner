use crate::audit::{self, link_hash, AuditRow, GENESIS};
use crate::{AuditLog, ChainBreak, Invoice, Owner, Result, Rev, Snapshot, Store, StoreError, Version};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;

struct Row {
    invoice: Invoice,
    rev: u64,
    updated_seq: u64,
}
#[derive(Default)]
struct Business {
    name: Option<String>,
    agent: Option<String>,
    version: u64,
    invoices: HashMap<String, Row>,
}
#[derive(Default)]
struct Inner {
    businesses: HashMap<Owner, Business>,
    audit: Vec<AuditRow>,
}

/// In-memory backend: the reference the SQLite backend is tested against.
#[derive(Default)]
pub struct MemStore(Mutex<Inner>);

impl MemStore {
    pub fn new() -> MemStore { MemStore::default() }
    /// Test hook for tamper detection: edit rows in place, as an attacker with write access could.
    pub fn tamper_audit(&self, f: impl FnOnce(&mut Vec<AuditRow>)) { f(&mut self.0.lock().unwrap().audit) }
}

impl Store for MemStore {
    fn load(&self, owner: &Owner) -> Result<(Snapshot, Version)> {
        let g = self.0.lock().unwrap();
        let Some(b) = g.businesses.get(owner) else { return Ok((Snapshot::empty(Some(owner)), Version(0))) };
        let mut rows: Vec<&Row> = b.invoices.values().collect();
        rows.sort_by(|a, b| b.updated_seq.cmp(&a.updated_seq).then_with(|| a.invoice.id.cmp(&b.invoice.id)));
        let snap = Snapshot {
            version: 2,
            owner: Some(owner.to_string()),
            business_name: b.name.clone(),
            agent_address: b.agent.clone(),
            invoices: rows.into_iter().map(|r| r.invoice.clone()).collect(),
        };
        Ok((snap, Version(b.version)))
    }

    fn save(&self, owner: &Owner, s: &Snapshot, expected: Version) -> Result<Version> {
        s.validate(owner)?;
        let mut g = self.0.lock().unwrap();
        let cur = g.businesses.get(owner).map_or(0, |b| b.version);
        if cur != expected.0 {
            return Err(StoreError::Conflict { what: "version", expected: expected.0, actual: cur });
        }
        let b = g.businesses.entry(owner.clone()).or_default();
        let next = cur + 1;
        b.version = next;
        b.name = s.business_name.clone();
        b.agent = s.agent_address.as_ref().map(|a| a.to_ascii_lowercase());
        b.invoices.retain(|id, _| s.invoices.iter().any(|i| &i.id == id));
        for i in &s.invoices {
            match b.invoices.get_mut(&i.id) {
                Some(r) if r.invoice.to_json() == i.to_json() => {}
                Some(r) => *r = Row { invoice: i.clone(), rev: r.rev + 1, updated_seq: next },
                None => { b.invoices.insert(i.id.clone(), Row { invoice: i.clone(), rev: 1, updated_seq: next }); }
            }
        }
        Ok(Version(next))
    }

    fn load_invoice(&self, owner: &Owner, id: &str) -> Result<(Invoice, Rev)> {
        let g = self.0.lock().unwrap();
        let r = g.businesses.get(owner).and_then(|b| b.invoices.get(id)).ok_or_else(|| StoreError::NotFound(id.into()))?;
        Ok((r.invoice.clone(), Rev(r.rev)))
    }

    fn update_invoice(&self, owner: &Owner, inv: &Invoice, expected: Rev) -> Result<Rev> {
        let mut g = self.0.lock().unwrap();
        let b = g.businesses.get_mut(owner).ok_or_else(|| StoreError::NotFound(inv.id.clone()))?;
        let next = b.version + 1;
        let r = b.invoices.get_mut(&inv.id).ok_or_else(|| StoreError::NotFound(inv.id.clone()))?;
        if r.rev != expected.0 {
            return Err(StoreError::Conflict { what: "rev", expected: expected.0, actual: r.rev });
        }
        *r = Row { invoice: inv.clone(), rev: r.rev + 1, updated_seq: next };
        let rev = r.rev;
        b.version = next;
        Ok(Rev(rev))
    }
}

impl AuditLog for MemStore {
    fn append(&self, kind: &str, input: &Value, output: &Value, at_ms: u64) -> Result<AuditRow> {
        let mut g = self.0.lock().unwrap();
        let prev_hash = g.audit.last().map_or(GENESIS.to_string(), |r| r.hash.clone());
        let body = audit::body(kind, input, output, at_ms);
        let row = AuditRow {
            id: g.audit.last().map_or(1, |r| r.id + 1),
            created_at: at_ms as i64,
            kind: kind.into(),
            hash: link_hash(&prev_hash, &body),
            prev_hash,
            body,
        };
        g.audit.push(row.clone());
        Ok(row)
    }

    fn recent(&self, limit: u32) -> Result<Vec<AuditRow>> {
        Ok(self.0.lock().unwrap().audit.iter().rev().take(limit as usize).cloned().collect())
    }

    fn verify(&self) -> Result<std::result::Result<u64, ChainBreak>> {
        Ok(audit::verify_chain(self.0.lock().unwrap().audit.iter()))
    }
}
