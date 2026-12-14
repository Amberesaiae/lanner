//! `lanner mandate` against a real Anvil chain with the real contracts. Anvil's public dev keys only.
//! Needs Foundry (`anvil`, `cast`) on PATH, in ~/.foundry/bin, or via ANVIL / CAST.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

const K0: &str = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const A0: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"; // owner
const A1: &str = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"; // someone with no intent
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

fn bytecode(name: &str) -> String {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../contracts/out/{name}.sol/{name}.json"));
    let a: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    a["bytecode"]["object"].as_str().unwrap().to_owned()
}

fn cast(rpc: &str, args: &[&str]) -> Value {
    let o = Command::new(tool("cast")).arg(args[0]).args(["--rpc-url", rpc, "--json"]).args(&args[1..]).output().expect("cast (Foundry) is required");
    assert!(o.status.success(), "cast {args:?}: {}", String::from_utf8_lossy(&o.stderr));
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    match v.get("schema_version") { Some(_) => v["data"].clone(), None => v }
}

fn send(rpc: &str, args: &[&str]) -> Value {
    let mut a = vec!["send", "--private-key", K0];
    a.extend_from_slice(args);
    let r = cast(rpc, &a);
    assert_eq!(r["status"], "0x1", "{args:?} reverted");
    r
}

fn create(rpc: &str, name: &str, ctor: &[&str]) -> String {
    let code = bytecode(name);
    let mut a = vec!["--create", code.as_str()];
    a.extend_from_slice(ctor);
    send(rpc, &a)["contractAddress"].as_str().unwrap().to_owned()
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

fn mandate(dep: &Path, owner: &str) -> (Option<i32>, Value) {
    let o = Command::new(env!("CARGO_BIN_EXE_lanner")).args(["mandate", "--owner", owner, "--deployment", dep.to_str().unwrap()]).output().unwrap();
    let v = serde_json::from_slice(&o.stdout).unwrap_or(Value::Null);
    (o.status.code(), v)
}

#[test]
fn mandate_reflects_the_on_chain_intent() {
    let (_g, rpc) = spawn_anvil(&["--hardfork", "shanghai"]);
    let r = rpc.as_str();
    let token = create(r, "MockERC20", &[]);
    let registry = create(r, "PayeeRegistry", &[]);
    let router = create(r, "LannerRouter", &["constructor(address,address)", &token, &registry]);
    send(r, &[&router, "setIntent(address,uint256,uint256,uint256)", A4, "450000000", "1000000000", "4102444800"]);

    let dir = std::env::temp_dir().join(format!("lanner-cli-mandate-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let dep = dir.join("deployment.json");
    std::fs::write(&dep, json!({
        "chainId": 31337, "network": { "rpcUrl": rpc }, "deployBlock": 0,
        "token": { "address": token }, "contracts": { "router": router, "payeeRegistry": registry }
    }).to_string()).unwrap();

    let (code, v) = mandate(&dep, A0);
    assert_eq!(code, Some(0), "{v}");
    assert_eq!(v["type"], "IntentMandate");
    assert_eq!(v["status"], "active");
    assert_eq!(v["user"], A0);
    assert_eq!(v["agent"], A4);
    assert_eq!(v["amountLimits"]["perTransaction"]["value"], "450.000000");
    assert_eq!(v["amountLimits"]["perDay"]["value"], "1000.000000");
    assert_eq!(v["amountLimits"]["spentToday"]["baseUnits"], "0");
    assert_eq!(v["intentExpiry"], "2100-01-01T00:00:00Z");
    assert_eq!(v["chainId"], 31337);
    assert_eq!(v["contract"].as_str().unwrap().to_lowercase(), router.to_lowercase());
    assert!(v["evidence"]["blockNumber"].as_u64().unwrap() >= 4);

    send(r, &[&router, "pause()"]);
    assert_eq!(mandate(&dep, A0).1["status"], "paused");

    let (code, none) = mandate(&dep, A1);
    assert_eq!(code, Some(0));
    assert_eq!(none["status"], "none");
}
