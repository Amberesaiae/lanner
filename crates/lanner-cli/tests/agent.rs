//! `lanner agent run-once` against a real Anvil chain with the real contracts. Dev keys only
//! (Anvil's public mnemonic accounts), so nothing here is a secret.
//! Needs Foundry (`anvil`, `cast`) on PATH, in ~/.foundry/bin, or via ANVIL / CAST.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};

const K0: &str = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const A0: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"; // owner
const K1: &str = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const A1: &str = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"; // payee
const A2: &str = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"; // payee's wallet
const K4: &str = "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a";
const A4: &str = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65"; // agent

fn tool(name: &str) -> PathBuf {
    if let Ok(p) = std::env::var(name.to_uppercase()) {
        return p.into();
    }
    let home = Path::new(&std::env::var("HOME").unwrap_or_default()).join(".foundry/bin").join(name);
    if home.exists() { home } else { PathBuf::from(name) }
}

struct Anvil(Child);
impl Drop for Anvil {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn contracts() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts")
}

fn bytecode(name: &str) -> String {
    let a: Value = serde_json::from_str(&std::fs::read_to_string(contracts().join(format!("out/{name}.sol/{name}.json"))).unwrap()).unwrap();
    a["bytecode"]["object"].as_str().unwrap().to_owned()
}

struct Net {
    _anvil: Anvil,
    rpc: String,
    token: String,
    dir: PathBuf,
    deployment: PathBuf,
}

fn cast(rpc: &str, args: &[&str]) -> Value {
    let o = Command::new(tool("cast")).arg(args[0]).args(["--rpc-url", rpc, "--json"]).args(&args[1..]).output().expect("cast (Foundry) is required");
    assert!(o.status.success(), "cast {args:?}: {}", String::from_utf8_lossy(&o.stderr));
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    // Newer cast wraps some commands' output in {schema_version, data}.
    match v.get("schema_version") {
        Some(_) => v["data"].clone(),
        None => v,
    }
}

fn send(rpc: &str, key: &str, args: &[&str]) -> Value {
    let mut a = vec!["send", "--private-key", key];
    a.extend_from_slice(args);
    let r = cast(rpc, &a);
    assert_eq!(r["status"], "0x1", "{args:?} reverted");
    r
}

fn create(rpc: &str, name: &str, ctor: &[&str]) -> String {
    let code = bytecode(name);
    let mut a = vec!["--create", code.as_str()];
    a.extend_from_slice(ctor);
    send(rpc, K0, &a)["contractAddress"].as_str().unwrap().to_owned()
}


/// Spawn Anvil on an OS-assigned port and read the port it actually bound.
/// (Binding a probe listener, dropping it, then handing the port to Anvil races
/// parallel tests: another Anvil can take the port, answer the readiness probe,
/// then exit — the flake behind CI runs #7/#14/#18/#22.)
fn spawn_anvil(extra: &[&str]) -> (Anvil, String) {
    use std::io::{BufRead, BufReader};
    let mut child = Command::new(tool("anvil"))
        .args(["--port", "0"])
        .args(extra)
        .stdout(Stdio::piped())
        .spawn()
        .expect("anvil (Foundry) is required");
    let stdout = child.stdout.take().unwrap();
    let mut reader = BufReader::new(stdout);
    let mut rpc = None;
    let mut line = String::new();
    for _ in 0..200 {
        line.clear();
        if reader.read_line(&mut line).unwrap_or(0) == 0 { break; }
        if let Some(addr) = line.trim().strip_prefix("Listening on ") {
            rpc = Some(format!("http://{}", addr.trim()));
            break;
        }
    }
    // Drain stdout so Anvil never blocks on a full pipe.
    std::thread::spawn(move || { for _ in reader.lines() {} });
    let rpc = rpc.expect("anvil did not report a listening address");
    (Anvil(child), rpc)
}

impl Net {
    /// A fresh chain: owner funded and authorising the agent (5 per invoice, 20 a day), payee registered
    /// to A2 and approved, and one earlier payment by the owner (the agent only pays known payees).
    fn start(tag: &str) -> Net {
        let (anvil, rpc) = spawn_anvil(&["--hardfork", "shanghai"]);
        let r = rpc.as_str();
        let token = create(r, "MockERC20", &[]);
        let registry = create(r, "PayeeRegistry", &[]);
        let router = create(r, "LannerRouter", &["constructor(address,address)", &token, &registry]);
        let identity = create(r, "IdentityRegistry", &[]);
        send(r, K1, &[&registry, "register(address)", A2]);
        send(r, K0, &[&token, "mint(address,uint256)", A0, "1000000000"]);
        send(r, K0, &[&token, "approve(address,uint256)", &router, "500000000"]);
        send(r, K0, &[&router, "setIntent(address,uint256,uint256,uint256)", A4, "5000000", "20000000", "4102444800"]);
        send(r, K0, &[&router, "approvePayee(address)", A1]);
        let inv0 = format!("0x{}{}", hex::encode("INV-0"), "00".repeat(27));
        send(r, K0, &[&router, "pay(address,bytes32,address,uint256)", A0, &inv0, A1, "1000000"]);

        let dir = std::env::temp_dir().join(format!("lanner-cli-agent-{}-{tag}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let chain_id = cast(r, &["chain-id"]);
        let deployment = dir.join("deployment.json");
        std::fs::write(
            &deployment,
            json!({
                "chainId": chain_id.as_u64().or_else(|| chain_id.as_str().and_then(|s| s.parse().ok())).unwrap(), "network": { "rpcUrl": rpc }, "deployBlock": 0,
                "token": { "address": token },
                "contracts": { "router": router, "payeeRegistry": registry, "identityRegistry": identity }
            })
            .to_string(),
        )
        .unwrap();
        // The payee registered a moment ago; a 1 ms "recent change" window makes that old enough to pay.
        std::thread::sleep(std::time::Duration::from_millis(1_100));
        Net { _anvil: anvil, rpc, token, dir, deployment }
    }

    fn balance(&self, who: &str) -> u128 {
        let v = cast(&self.rpc, &["call", &self.token, "balanceOf(address)(uint256)", who]);
        let s = v.as_array().map(|a| a[0].clone()).unwrap_or(v);
        // Older cast prints "123 [1.23e2]" strings; cast 1.5+ prints plain JSON numbers.
        match s.as_str() {
            Some(t) => t.split_whitespace().next().unwrap().parse().unwrap(),
            None => s.as_u64().map(u128::from).or_else(|| s.to_string().parse().ok()).unwrap(),
        }
    }

    fn snapshot(&self, invoices: &[(&str, u128)]) -> PathBuf {
        let rows: Vec<Value> = invoices
            .iter()
            .map(|(id, amount)| {
                json!({ "id": id, "payee": A1, "payeeName": "Ada", "memo": "", "amount": amount.to_string(),
                        "dueAt": 1, "createdAt": 1, "claimedWallet": null, "status": "awaiting-payee" })
            })
            .collect();
        let p = self.dir.join("snapshot.json");
        std::fs::write(&p, json!({ "version": 2, "owner": A0, "businessName": null, "agentAddress": A4, "invoices": rows }).to_string()).unwrap();
        p
    }

    fn key_file(&self, key: &str) -> PathBuf {
        let p = self.dir.join("agent.key");
        std::fs::write(&p, format!("{key}\n")).unwrap();
        p
    }

    fn lanner(&self, snapshot: &Path, extra: &[&str], env: &[(&str, &str)]) -> Output {
        let mut c = Command::new(env!("CARGO_BIN_EXE_lanner"));
        c.args(["agent", "run-once", "--snapshot"]).arg(snapshot).arg("--deployment").arg(&self.deployment).args(["--recent-change-ms", "1"]).args(extra);
        c.env_remove("AGENT_PRIVATE_KEY").env_remove("RPC_URL").env_remove("LANNER_DEPLOYMENT");
        for (k, v) in env {
            c.env(k, v);
        }
        c.output().unwrap()
    }
}

fn ok_json(o: &Output) -> Value {
    assert!(o.status.success(), "exit {:?}: {}", o.status.code(), String::from_utf8_lossy(&o.stderr));
    serde_json::from_slice(&o.stdout).unwrap()
}

fn status_of(report: &Value, id: &str) -> String {
    let rows = report.get("snapshot").unwrap_or(report)["invoices"].as_array().unwrap().clone();
    rows.iter().find(|i| i["id"] == id).unwrap()["status"].as_str().unwrap().to_owned()
}

#[test]
fn a_live_run_pays_the_routine_invoice_holds_the_big_one_and_a_second_run_pays_nothing() {
    let n = Net::start("live");
    let snap = n.snapshot(&[("INV-1", 2_000_000), ("INV-2", 6_000_000)]);
    let key = n.key_file(K4);
    let out = n.dir.join("after.json");
    let r = ok_json(&n.lanner(&snap, &["--key-file", key.to_str().unwrap(), "--out", out.to_str().unwrap()], &[]));
    assert_eq!((r["dryRun"].clone(), r["paid"].clone()), (json!(false), json!(1)));
    assert_eq!((status_of(&r, "INV-1"), status_of(&r, "INV-2")), ("paid".into(), "held".into()));
    assert_eq!(n.balance(A2), 3_000_000, "the owner's earlier 1 plus the agent's 2");
    assert!(r["logs"].as_array().unwrap().iter().any(|l| l["event"] == "agent.paid"));
    // The saved snapshot is the next run's input; nothing more is paid.
    let saved: Value = serde_json::from_str(&std::fs::read_to_string(&out).unwrap()).unwrap();
    assert_eq!(saved["invoices"][0]["paid"]["by"], "agent");
    let again = ok_json(&n.lanner(&out, &["--key-file", key.to_str().unwrap()], &[]));
    assert_eq!(again["paid"], 0);
    assert_eq!(n.balance(A2), 3_000_000);
}

#[test]
fn the_key_can_come_from_the_environment() {
    let n = Net::start("env");
    let snap = n.snapshot(&[("INV-1", 2_000_000)]);
    let r = ok_json(&n.lanner(&snap, &[], &[("AGENT_PRIVATE_KEY", K4)]));
    assert_eq!(r["paid"], 1);
    assert_eq!(n.balance(A2), 3_000_000);
}

#[test]
fn a_dry_run_reports_the_payment_and_sends_nothing_with_no_key() {
    let n = Net::start("dry");
    let snap = n.snapshot(&[("INV-1", 2_000_000), ("INV-2", 6_000_000)]);
    let r = ok_json(&n.lanner(&snap, &["--dry-run"], &[]));
    assert_eq!(r["dryRun"], true);
    let w = r["wouldPay"].as_array().unwrap();
    assert_eq!(w.len(), 1);
    assert_eq!((w[0]["invoice"].clone(), w[0]["amount"].clone()), (json!("INV-1"), json!("2000000")));
    assert_eq!(w[0]["dryRun"]["ok"], true);
    assert_eq!(w[0]["dryRun"]["wallet"].as_str().unwrap().to_lowercase(), A2.to_lowercase());
    assert_eq!(status_of(&r, "INV-2"), "held");
    assert_eq!(n.balance(A2), 1_000_000, "nothing was sent");
    // With the key it dry-runs as that address and still sends nothing.
    let key = n.key_file(K4);
    let r = ok_json(&n.lanner(&snap, &["--dry-run", "--key-file", key.to_str().unwrap()], &[]));
    assert_eq!(r["wouldPay"].as_array().unwrap().len(), 1);
    assert_eq!(n.balance(A2), 1_000_000);
}

#[test]
fn a_runner_that_is_not_the_agent_pays_nothing() {
    let n = Net::start("other");
    let snap = n.snapshot(&[("INV-1", 2_000_000)]);
    let key = n.key_file(K1); // the payee's key: a funded account, but not the business's agent
    let r = ok_json(&n.lanner(&snap, &["--key-file", key.to_str().unwrap()], &[]));
    assert_eq!(r["paid"], 0);
    assert_eq!(n.balance(A2), 1_000_000);
}

#[test]
fn bad_input_exits_2_and_a_bad_or_misdirected_run_exits_1_without_echoing_the_key() {
    let n = Net::start("bad");
    let snap = n.snapshot(&[("INV-1", 2_000_000)]);
    // No key and no --dry-run.
    let o = n.lanner(&snap, &[], &[]);
    assert_eq!(o.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&o.stderr).contains("no agent key"));
    // A key on the command line is refused, and not repeated back.
    let o = n.lanner(&snap, &["--key", K4], &[]);
    assert_eq!(o.status.code(), Some(2));
    assert!(!String::from_utf8_lossy(&o.stderr).contains(&K4[2..]));
    // A missing snapshot.
    let o = n.lanner(&n.dir.join("nope.json"), &["--dry-run"], &[]);
    assert_eq!(o.status.code(), Some(2));
    // A key file that is not a key: exit 1, and the text is not echoed.
    let junk = n.dir.join("junk.key");
    std::fs::write(&junk, "not-a-key-hunter2\n").unwrap();
    let o = n.lanner(&snap, &["--key-file", junk.to_str().unwrap()], &[]);
    assert_eq!(o.status.code(), Some(1));
    assert!(!String::from_utf8_lossy(&o.stderr).contains("hunter2"));
    // A node on another chain than the deployment names.
    let wrong = n.dir.join("wrong.json");
    let mut d: Value = serde_json::from_str(&std::fs::read_to_string(&n.deployment).unwrap()).unwrap();
    d["chainId"] = json!(44005);
    std::fs::write(&wrong, d.to_string()).unwrap();
    let key = n.key_file(K4);
    let o = Command::new(env!("CARGO_BIN_EXE_lanner"))
        .args(["agent", "run-once", "--snapshot"])
        .arg(&snap)
        .arg("--deployment")
        .arg(&wrong)
        .args(["--key-file", key.to_str().unwrap()])
        .env_remove("RPC_URL")
        .output()
        .unwrap();
    assert_eq!(o.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&o.stderr).contains("wrong chain"));
    assert_eq!(n.balance(A2), 1_000_000);
    // `lanner agent` alone is a usage error.
    assert_eq!(Command::new(env!("CARGO_BIN_EXE_lanner")).arg("agent").output().unwrap().status.code(), Some(2));
}
