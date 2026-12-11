//! `lanner`: a thin front end over the Lanner crates. The only place (with the server) that reads env.
//! Exit codes: 0 ok / verified, 1 check failed, 2 usage or input error.

mod agent;
mod mandate;

use lanner_pq::{check_facts, check_signature, PayeeFacts, Proof, Seed, SigningKey, Statement};
use lanner_types::{Address, Hex, Invoice};
use lanner_verify::contracts::{self, Artifact, Match};
use lanner_verify::receipt::{verify_receipt, Deployment};
use lanner_verify::rpc::Rpc;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

const USAGE: &str = "usage:
  lanner evaluate --file case.json [--router]
  lanner reconcile --snapshot invoices.json --view context.json
  lanner verify-receipt <txHash> [--rpc URL] [--router A] [--token A] [--contracts DIR]
  lanner verify-contracts [--rpc URL] [--registry A] [--router A] [--identity A] [--contracts DIR] [--submit --explorer URL --token A]
  lanner verify-audit --file audit.json
  lanner agent run-once --snapshot snap.json --deployment deployments/44005.json [--key-file F | AGENT_PRIVATE_KEY]
                        [--rpc URL] [--recent-change-ms N] [--gas-min WEI] [--max-passes N] [--recent-history-only] [--dry-run] [--out snap.json]
  lanner mandate --owner A [--rpc URL] [--deployment deployments/44005.json]   (AP2-shaped view of the on-chain intent)
  lanner pq keygen --out seed.hex
  lanner pq sign --seed seed.hex --chain-id N --payee A --wallet A --nonce N --issued-at MS [--out proof.json]
  lanner pq verify --proof proof.json [--rpc URL --registry A]
Flags fall back to env: RPC_URL, ROUTER_ADDRESS, TOKEN_ADDRESS, PAYEE_REGISTRY_ADDRESS, IDENTITY_REGISTRY_ADDRESS,
EXPLORER_URL, LANNER_CONTRACTS (default ./contracts), LANNER_DEPLOYMENT. The agent key is read from --key-file or AGENT_PRIVATE_KEY, never argv.";

/// A usage/input problem (exit 2) or a failed check (exit 1).
enum Fail {
    Usage(String),
    Check(String),
}

type Out = Result<(), Fail>;

fn usage(m: impl Into<String>) -> Fail {
    Fail::Usage(m.into())
}

struct Args {
    pos: Vec<String>,
    flags: Vec<(String, Option<String>)>,
}

impl Args {
    fn parse(raw: &[String]) -> Args {
        let (mut pos, mut flags) = (Vec::new(), Vec::new());
        let mut it = raw.iter().peekable();
        while let Some(a) = it.next() {
            if let Some(name) = a.strip_prefix("--") {
                let v = it.next_if(|n| !n.starts_with("--")).cloned();
                flags.push((name.to_owned(), v));
            } else {
                pos.push(a.clone());
            }
        }
        Args { pos, flags }
    }

    fn has(&self, name: &str) -> bool {
        self.flags.iter().any(|(n, _)| n == name)
    }

    /// Flag value, else the env var (if any).
    fn get(&self, name: &str, env: Option<&str>) -> Option<String> {
        self.flags
            .iter()
            .find(|(n, _)| n == name)
            .and_then(|(_, v)| v.clone())
            .or_else(|| env.and_then(|e| std::env::var(e).ok()).filter(|v| !v.is_empty()))
    }

    fn need(&self, name: &str, env: Option<&str>) -> Result<String, Fail> {
        self.get(name, env).ok_or_else(|| usage(format!("missing --{name}{}", env.map(|e| format!(" (or {e})")).unwrap_or_default())))
    }

    fn addr(&self, name: &str, env: Option<&str>) -> Result<Address, Fail> {
        let v = self.need(name, env)?;
        v.parse().map_err(|_| usage(format!("--{name}: not an address: {v}")))
    }

    fn num(&self, name: &str) -> Result<u64, Fail> {
        let v = self.need(name, None)?;
        v.parse().map_err(|_| usage(format!("--{name}: not a whole number: {v}")))
    }

    fn contracts_dir(&self) -> PathBuf {
        PathBuf::from(self.get("contracts", Some("LANNER_CONTRACTS")).unwrap_or_else(|| "contracts".into()))
    }
}

fn read(path: &str) -> Result<String, Fail> {
    std::fs::read_to_string(path).map_err(|e| usage(format!("cannot read {path}: {e}")))
}

fn read_json(path: &str) -> Result<Value, Fail> {
    serde_json::from_str(&read(path)?).map_err(|e| usage(format!("{path}: invalid JSON: {e}")))
}

fn print(v: &Value) {
    println!("{}", serde_json::to_string_pretty(v).unwrap_or_default());
}

fn rpc_err(e: impl std::fmt::Display) -> Fail {
    usage(e.to_string())
}

/// Same behaviour as the `lanner-policy evaluate` binary.
fn evaluate(a: &Args) -> Out {
    let v = read_json(&a.need("file", None)?)?;
    let router = a.has("router");
    let (items, single) = match v {
        Value::Array(items) => (items, false),
        o => (vec![o], true),
    };
    let mut out = Vec::new();
    for it in items {
        let r = if router {
            serde_json::from_value::<lanner_policy::RouterInput>(it).map(|i| match lanner_policy::router_guard(&i) {
                Ok(()) => json!({"ok": true}),
                Err(e) => json!({"ok": false, "error": e}),
            })
        } else {
            serde_json::from_value::<lanner_policy::DecideInput>(it)
                .map(|i| serde_json::to_value(lanner_policy::decide(&i)).unwrap_or(Value::Null))
        };
        out.push(r.map_err(|e| usage(format!("invalid input: {e}")))?);
    }
    println!("{}", if single { out.remove(0) } else { Value::Array(out) });
    Ok(())
}

fn reconcile(a: &Args) -> Out {
    let invoices: Vec<Invoice> = serde_json::from_value(read_json(&a.need("snapshot", None)?)?).map_err(|e| usage(format!("snapshot: {e}")))?;
    let ctx: lanner_domain::engine::EngineContext =
        serde_json::from_value(read_json(&a.need("view", None)?)?).map_err(|e| usage(format!("view: {e}")))?;
    let r = lanner_domain::engine::reconcile(&invoices, &ctx);
    print(&serde_json::to_value(&r).map_err(|e| usage(e.to_string()))?);
    Ok(())
}

fn match_name(m: Match) -> &'static str {
    match m {
        Match::Full => "full",
        Match::Partial => "partial",
        Match::Mismatch => "mismatch",
        Match::NoCode => "no-code",
    }
}

fn verify_receipt_cmd(a: &Args) -> Out {
    let tx: Hex = a.pos.get(1).ok_or_else(|| usage("verify-receipt needs a transaction hash"))?.parse().map_err(|_| usage("not a tx hash"))?;
    let rpc = Rpc::new(a.need("rpc", Some("RPC_URL"))?);
    let d = Deployment { router: a.addr("router", Some("ROUTER_ADDRESS"))?, token: a.addr("token", Some("TOKEN_ADDRESS"))? };
    let r = rpc.receipt(&tx).map_err(rpc_err)?.ok_or_else(|| Fail::Check(format!("no receipt for {tx}")))?;
    // The registry the router itself consulted in that block, not one we were told about.
    let registry = rpc.router_registry_at(&d.router, r.block_number).map_err(rpc_err)?.ok_or_else(|| Fail::Check("router has no registry".into()))?;
    let paid = lanner_verify::receipt::find_paid(&r, &d.router).map_err(|e| Fail::Check(e.to_string()))?;
    let held = rpc.payout_wallet_at(&registry, &paid.payee, r.block_number).map_err(rpc_err)?;
    let at = rpc.block_timestamp_ms(r.block_number).map_err(rpc_err)?;
    let v = verify_receipt(&r, &d, held, at).map_err(|e| Fail::Check(e.to_string()))?;
    let art = Artifact::load(&a.contracts_dir().join("out"), "SpritePayRouter").map_err(usage)?;
    let router_match = contracts::match_code(&rpc.code(&d.router).map_err(rpc_err)?, &art);
    print(&json!({
        "verified": router_match != Match::Mismatch && router_match != Match::NoCode,
        "invoiceId": v.invoice_id, "block": v.block_number, "registry": registry.to_string(),
        "routerCodeMatch": match_name(router_match), "receipt": v.receipt,
    }));
    match router_match {
        Match::Full | Match::Partial => Ok(()),
        m => Err(Fail::Check(format!("router code at {} is a {} against our build", d.router, match_name(m)))),
    }
}

fn verify_contracts_cmd(a: &Args) -> Out {
    let rpc = Rpc::new(a.need("rpc", Some("RPC_URL"))?);
    let dir = a.contracts_dir();
    let targets = [
        ("PayeeRegistry", a.addr("registry", Some("PAYEE_REGISTRY_ADDRESS"))?),
        ("SpritePayRouter", a.addr("router", Some("ROUTER_ADDRESS"))?),
        ("IdentityRegistry", a.addr("identity", Some("IDENTITY_REGISTRY_ADDRESS"))?),
    ];
    let mut report = Vec::new();
    let mut all_ok = true;
    for (name, addr) in targets {
        let art = Artifact::load(&dir.join("out"), name).map_err(usage)?;
        let m = contracts::match_code(&rpc.code(&addr).map_err(rpc_err)?, &art);
        all_ok &= matches!(m, Match::Full | Match::Partial);
        let mut row = json!({ "contract": name, "address": addr.to_string(), "match": match_name(m), "compiler": art.compiler_version() });
        if a.has("submit") {
            let explorer = a.need("explorer", Some("EXPLORER_URL"))?;
            let input = contracts::standard_json(&art, &dir).map_err(usage)?;
            let args = if name == "SpritePayRouter" {
                // SpritePayRouter(token, registry).
                contracts::encode_address_args(&[a.addr("token", Some("TOKEN_ADDRESS"))?, targets[0].1])
            } else {
                String::new()
            };
            row["submitted"] = contracts::submit_blockscout(&explorer, &addr, &art, &input, &args).map_err(usage)?.into();
            row["explorerVerified"] = contracts::is_verified(&explorer, &addr).map_err(usage)?.into();
        }
        report.push(row);
    }
    print(&Value::Array(report));
    if all_ok { Ok(()) } else { Err(Fail::Check("at least one contract does not match our build".into())) }
}

fn verify_audit_cmd(a: &Args) -> Out {
    let (n, head) = lanner_verify::audit::verify_export(&read(&a.need("file", None)?)?).map_err(|e| Fail::Check(e.to_string()))?;
    print(&json!({ "verified": true, "rows": n, "head": head }));
    Ok(())
}

fn read_seed(path: &str) -> Result<Seed, Fail> {
    let text = read(path)?;
    let bytes = lanner_verify::parse_hex(text.trim()).ok_or_else(|| usage(format!("{path}: expected 0x + 64 hex digits")))?;
    Ok(Seed(bytes.try_into().map_err(|_| usage(format!("{path}: seed must be 32 bytes")))?))
}

fn write_private(path: &Path, contents: &str) -> Result<(), Fail> {
    use std::io::Write;
    #[cfg(unix)]
    use std::os::unix::fs::OpenOptionsExt;
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    o.mode(0o600);
    let mut f = o.open(path).map_err(|e| usage(format!("cannot create {}: {e}", path.display())))?;
    f.write_all(contents.as_bytes()).map_err(|e| usage(e.to_string()))
}

fn pq(a: &Args) -> Out {
    match a.pos.get(1).map(String::as_str) {
        Some("keygen") => {
            let out = a.need("out", None)?;
            let mut seed = [0u8; 32];
            getrandom::fill(&mut seed).map_err(|e| usage(format!("no OS randomness: {e}")))?;
            write_private(Path::new(&out), &format!("0x{}\n", hex::encode(seed)))?;
            let (_, pk) = SigningKey::from_seed(&Seed(seed));
            print(&json!({ "seedFile": out, "pqKeyHash": format!("0x{}", hex::encode(pk.key_hash())) }));
            Ok(())
        }
        Some("sign") => {
            let seed = read_seed(&a.need("seed", None)?)?;
            let statement = Statement {
                chain_id: a.num("chain-id")?,
                payee: a.addr("payee", None)?,
                payout_wallet: a.addr("wallet", None)?,
                nonce: a.num("nonce")?,
                issued_at: a.num("issued-at")?,
            };
            let proof = Proof::create(&seed, statement);
            let text = serde_json::to_string_pretty(&proof).map_err(|e| usage(e.to_string()))?;
            match a.get("out", None) {
                Some(p) => std::fs::write(&p, text + "\n").map_err(|e| usage(format!("cannot write {p}: {e}")))?,
                None => println!("{text}"),
            }
            let (k, s) = proof.anchor_hashes();
            eprintln!("anchor: pqKeyHash 0x{} statementHash 0x{}", hex::encode(k), hex::encode(s));
            Ok(())
        }
        Some("verify") => {
            let proof: Proof = serde_json::from_value(read_json(&a.need("proof", None)?)?).map_err(|e| usage(format!("proof: {e}")))?;
            check_signature(&proof).map_err(|e| Fail::Check(e.to_string()))?;
            let mut out = json!({ "signature": "valid", "algorithm": "ML-DSA-65" });
            if let Some(url) = a.get("rpc", Some("RPC_URL")) {
                let rpc = Rpc::new(url);
                let registry = a.addr("registry", Some("PAYEE_REGISTRY_ADDRESS"))?;
                let payee = proof.statement.payee;
                let facts = PayeeFacts {
                    chain_id: rpc.chain_id().map_err(rpc_err)?,
                    payee,
                    payout_wallet: rpc.payout_wallet_latest(&registry, &payee).map_err(rpc_err)?,
                    nonce: rpc.rotation_nonce(&registry, &payee).map_err(rpc_err)?,
                };
                check_facts(&proof.statement, &facts).map_err(|e| Fail::Check(e.to_string()))?;
                out["registry"] = "matches".into();
            }
            print(&out);
            Ok(())
        }
        _ => Err(usage("pq needs keygen, sign or verify")),
    }
}

fn run(raw: &[String]) -> Out {
    let a = Args::parse(raw);
    match a.pos.first().map(String::as_str) {
        Some("evaluate") => evaluate(&a),
        Some("reconcile") => reconcile(&a),
        Some("verify-receipt") => verify_receipt_cmd(&a),
        Some("verify-contracts") => verify_contracts_cmd(&a),
        Some("verify-audit") => verify_audit_cmd(&a),
        Some("agent") => agent::agent(&a),
        Some("mandate") => mandate::mandate(&a),
        Some("pq") => pq(&a),
        _ => Err(usage("")),
    }
}

fn main() -> ExitCode {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    match run(&raw) {
        Ok(()) => ExitCode::SUCCESS,
        Err(Fail::Check(m)) => {
            eprintln!("FAILED: {m}");
            ExitCode::from(1)
        }
        Err(Fail::Usage(m)) => {
            if !m.is_empty() {
                eprintln!("{m}");
            }
            eprintln!("{USAGE}");
            ExitCode::from(2)
        }
    }
}
