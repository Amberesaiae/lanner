//! Port of `server/agent/worker.ts` `runAgentOnce`: every business that authorised THIS agent's
//! address gets the same cycle the browser runs. Safe to run concurrently and repeatedly: leases stop
//! overlap, and the router refuses a second payment for the same invoice.

use lanner_chain::{ChainRead, ChainWrite};
use lanner_types::{Address, Invoice, Millis, Snapshot};
use serde_json::{json, Value};

use crate::cycle::{run_cycle, CycleDeps, CycleHooks};

/// The storage the worker needs. `lease` is the TS upsert: take or extend the lease on `owner` when
/// it is free, expired, or already ours, for `ms` from now; `true` when we hold it afterwards.
pub trait WorkerDb {
    fn businesses_for_agent(&self, agent: Address) -> Result<Vec<Address>, String>;
    /// The business and its version (0 when it has never been saved).
    fn load(&self, owner: Address) -> Result<(Snapshot, u64), String>;
    /// Replace the business if `expected` matches; returns the new version.
    fn save(&self, owner: Address, s: &Snapshot, expected: u64, actor: &str) -> Result<u64, String>;
    fn record_audit(&self, owner: Address, actor: &str, action: &str, data: Value) -> Result<(), String>;
    fn lease(&self, owner: Address, holder: &str, ms: Millis) -> Result<bool, String>;
    fn release(&self, owner: Address, holder: &str) -> Result<(), String>;
}

pub struct WorkerDeps<'a, D, R, W> {
    pub db: &'a D,
    pub chain: &'a R,
    pub agent: &'a W,
    pub recent_change_ms: Millis,
    pub gas_min: Option<lanner_types::Amount>,
    /// Identifies this run in leases and logs.
    pub holder: &'a str,
    /// TS default 120 s.
    pub lease_ms: Millis,
    /// TS default 5.
    pub max_passes_per_business: u32,
    pub log: &'a (dyn Fn(&str, &Value) + Sync),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct RunSummary {
    pub businesses: u32,
    pub paid: u32,
    pub skipped: u32,
    pub failed: u32,
}

struct Persist<'a, D: WorkerDb> {
    db: &'a D,
    owner: Address,
    holder: &'a str,
    lease_ms: Millis,
    actor: String,
    snapshot: Snapshot,
    version: u64,
    log: &'a (dyn Fn(&str, &Value) + Sync),
}

impl<D: WorkerDb> Persist<'_, D> {
    /// Extend the lease before each unit of work; if it was lost, stop rather than race another runner.
    fn renew(&self) -> Result<(), String> {
        match self.db.lease(self.owner, self.holder, self.lease_ms)? {
            true => Ok(()),
            false => Err("agent lease lost".into()),
        }
    }
    fn save(&mut self, next: Snapshot) -> Result<(), String> {
        self.renew()?;
        self.version = self.db.save(self.owner, &next, self.version, &self.actor)?;
        self.snapshot = next;
        Ok(())
    }
}

impl<D: WorkerDb> CycleHooks for Persist<'_, D> {
    fn save_all(&mut self, invoices: &[Invoice]) -> Result<(), String> {
        self.save(Snapshot { invoices: invoices.to_vec(), ..self.snapshot.clone() })
    }
    fn update(&mut self, id: &str, f: &dyn Fn(&Invoice) -> Invoice) -> Result<(), String> {
        let invoices = self.snapshot.invoices.iter().map(|i| if i.id == id { f(i) } else { i.clone() }).collect();
        self.save(Snapshot { invoices, ..self.snapshot.clone() })
    }
    fn log(&mut self, event: &str, data: Value) {
        let mut line = json!({ "owner": self.owner.to_lower_hex() });
        if let (Some(l), Some(d)) = (line.as_object_mut(), data.as_object()) {
            l.extend(d.clone());
        }
        (self.log)(event, &line);
        // Audit failures never stop a payment (TS: `.catch(() => undefined)`).
        let _ = if event == "agent.paid" {
            self.db.record_audit(self.owner, &self.actor, "payment", data)
        } else if event.starts_with("agent.hold") {
            let mut d = json!({ "event": event });
            if let (Some(m), Some(src)) = (d.as_object_mut(), data.as_object()) {
                m.extend(src.clone());
            }
            self.db.record_audit(self.owner, &self.actor, "hold", d)
        } else {
            Ok(())
        };
    }
}

/// One scheduled run. Errors from a business are counted and logged, never thrown.
pub async fn run_agent_once<D: WorkerDb, R: ChainRead, W: ChainWrite>(d: &WorkerDeps<'_, D, R, W>) -> Result<RunSummary, String> {
    let me = Address(d.agent.account().0);
    let owners = d.db.businesses_for_agent(me)?;
    let mut sum = RunSummary { businesses: owners.len() as u32, ..Default::default() };
    for owner in owners {
        if !d.db.lease(owner, d.holder, d.lease_ms)? {
            sum.skipped += 1;
            continue;
        }
        let result = async {
            let (snapshot, version) = d.db.load(owner)?;
            let mut p = Persist { db: d.db, owner, holder: d.holder, lease_ms: d.lease_ms, actor: format!("agent:{}", me.to_lower_hex()), snapshot, version, log: d.log };
            let deps = CycleDeps { chain: d.chain, agent: Some(d.agent), recent_change_ms: d.recent_change_ms, gas_min: d.gas_min, fetch_history: false };
            let mut paid = 0;
            for _ in 0..d.max_passes_per_business {
                p.renew()?;
                let snap = p.snapshot.clone();
                let r = run_cycle(&deps, &snap, &mut p).await.map_err(|e| format!("{e:?}"))?;
                paid += r.paid;
                if !r.again {
                    break;
                }
            }
            Ok::<_, String>(paid)
        }
        .await;
        match result {
            Ok(paid) => sum.paid += paid,
            Err(e) => {
                sum.failed += 1;
                (d.log)("agent.business.error", &json!({ "owner": owner.to_lower_hex(), "error": e }));
            }
        }
        let _ = d.db.release(owner, d.holder);
    }
    (d.log)("agent.run", &json!({ "holder": d.holder, "agent": me.to_lower_hex(), "businesses": sum.businesses, "paid": sum.paid, "skipped": sum.skipped, "failed": sum.failed }));
    Ok(sum)
}
