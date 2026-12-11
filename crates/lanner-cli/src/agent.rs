//! `lanner agent run-once`: one agent pass over a snapshot file, against a configured chain.

use lanner_agent::once::{dry_run, run_once, OnceConfig};
use lanner_agent::signer::{AgentSigner, KeySource};
use lanner_chain::evm::{EvmChain, EvmConfig};
use lanner_chain::{Amount, ChainWrite};
use lanner_types::Snapshot;
use serde_json::{json, Value};

use crate::{read, read_json, usage, Args, Fail, Out};

const DEFAULT_RECENT_CHANGE_MS: u64 = 72 * 3_600_000;
const DEFAULT_MAX_PASSES: u32 = 5;
const KEY_ENV: &str = "AGENT_PRIVATE_KEY";

pub fn agent(a: &Args) -> Out {
    match a.pos.get(1).map(String::as_str) {
        Some("run-once") => run_once_cmd(a),
        _ => Err(usage("agent needs run-once")),
    }
}

fn number<T: std::str::FromStr>(a: &Args, name: &str, default: T) -> Result<T, Fail> {
    match a.get(name, None) {
        None => Ok(default),
        Some(v) => v.parse().map_err(|_| usage(format!("--{name}: not a whole number: {v}"))),
    }
}

/// `--key-file` wins over `AGENT_PRIVATE_KEY`. The key is never taken from argv.
fn key_source<'a>(a: &'a Args, key_file: &'a Option<String>) -> Result<Option<KeySource<'a>>, Fail> {
    if a.has("key") {
        return Err(usage("a key never goes on the command line: use --key-file or AGENT_PRIVATE_KEY"));
    }
    Ok(match key_file {
        Some(f) => Some(KeySource::File(std::path::Path::new(f))),
        None if std::env::var_os(KEY_ENV).is_some_and(|v| !v.is_empty()) => Some(KeySource::Env(KEY_ENV)),
        None => None,
    })
}

fn run_once_cmd(a: &Args) -> Out {
    let snapshot: Snapshot = serde_json::from_value(read_json(&a.need("snapshot", None)?)?).map_err(|e| usage(format!("snapshot: {e}")))?;
    let mut cfg = EvmConfig::from_deployment(&read(&a.need("deployment", Some("LANNER_DEPLOYMENT"))?)?).map_err(|e| usage(format!("{e:?}")))?;
    if let Some(url) = a.get("rpc", Some("RPC_URL")) {
        cfg.rpc_url = url;
    }
    let once = OnceConfig {
        recent_change_ms: number(a, "recent-change-ms", DEFAULT_RECENT_CHANGE_MS)?,
        gas_min: a.get("gas-min", None).map(|v| v.parse().map(Amount).map_err(|_| usage(format!("--gas-min: not a whole number: {v}")))).transpose()?,
        max_passes: number(a, "max-passes", DEFAULT_MAX_PASSES)?,
        fetch_history: !a.has("recent-history-only"),
    };
    let key_file = a.get("key-file", None);
    let key = key_source(a, &key_file)?;
    let dry = a.has("dry-run");
    if !dry && key.is_none() {
        return Err(usage(format!("no agent key: pass --key-file or set {KEY_ENV} (or use --dry-run)")));
    }
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| usage(e.to_string()))?;
    let report = rt.block_on(async {
        // Any chain failure is a failed run, not a usage error.
        let chain_fail = |e: lanner_chain::ChainError| Fail::Check(format!("{e:?}"));
        if dry {
            // The dry runs are made as the key's address when given, else as the business's recorded agent.
            let r = match key {
                Some(k) => {
                    let s = AgentSigner::connect(cfg, k).await.map_err(chain_fail)?;
                    dry_run(s.reader(), s.account(), once, &snapshot).await
                }
                None => {
                    let who = snapshot.agent_address.ok_or_else(|| usage("--dry-run without a key needs an agentAddress in the snapshot"))?;
                    dry_run(&EvmChain::connect(cfg, vec![]).await.map_err(chain_fail)?, who, once, &snapshot).await
                }
            }
            .map_err(|e| Fail::Check(format!("{e:?}")))?;
            let would_pay: Vec<Value> = r
                .would_pay
                .iter()
                .map(|w| {
                    let outcome = match &w.dry_run {
                        Ok(to) => json!({ "ok": true, "wallet": to }),
                        Err(e) => json!({ "ok": false, "error": format!("{e:?}") }),
                    };
                    json!({ "invoice": w.invoice, "amount": w.amount, "judgedWallet": w.judged, "dryRun": outcome })
                })
                .collect();
            Ok::<_, Fail>(json!({ "dryRun": true, "wouldPay": would_pay, "invoices": r.invoices }))
        } else {
            let mut signer = AgentSigner::connect(cfg, key.expect("checked above")).await.map_err(chain_fail)?;
            // With --db, every payment is tracked in pending_payments, and rows an earlier run left
            // pending are resolved first.
            if let Some(path) = a.get("db", Some("LANNER_DB")) {
                let store = lanner_store::SqliteStore::open(&path).map_err(|e| Fail::Check(format!("cannot open {path}: {e}")))?;
                signer = signer.with_pending_log(std::sync::Arc::new(store));
                signer.resolve_pending().await.map_err(|e| Fail::Check(format!("{e:?}")))?;
            }
            let r = run_once(signer.reader(), &signer, once, snapshot).await.map_err(|e| Fail::Check(format!("{e:?}")))?;
            let logs: Vec<Value> = r.logs.iter().map(|(event, data)| json!({ "event": event, "data": data })).collect();
            Ok(json!({ "dryRun": false, "paid": r.paid, "passes": r.passes, "logs": logs, "snapshot": r.snapshot }))
        }
    })?;
    if let (Some(path), Some(snap)) = (a.get("out", None), report.get("snapshot")) {
        let text = serde_json::to_string_pretty(snap).map_err(|e| usage(e.to_string()))?;
        std::fs::write(&path, text + "\n").map_err(|e| usage(format!("cannot write {path}: {e}")))?;
    }
    println!("{}", serde_json::to_string_pretty(&report).unwrap_or_default());
    Ok(())
}
