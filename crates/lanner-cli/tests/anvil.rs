//! End to end on a local Anvil chain: deploy the real artifacts, make a real router payment,
//! then check it with `lanner verify-receipt` and `lanner verify-contracts`.
//! Needs Foundry (`anvil`, `cast`) on PATH, in ~/.foundry/bin, or via ANVIL / CAST.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

// Anvil's built-in, publicly documented dev accounts (mnemonic "test test ... junk"). Not secrets.
const K0: &str = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const A0: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const K1: &str = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const A1: &str = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const A2: &str = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const A3: &str = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";

fn tool(name: &str) -> PathBuf {
    if let Ok(p) = std::env::var(name.to_uppercase()) {
        return p.into();
    }
    let home = Path::new(&std::env::var("HOME").unwrap_or_default()).join(".foundry/bin").join(name);
    if home.exists() {
        return home;
    }
    PathBuf::from(name)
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

fn cast(rpc: &str, args: &[&str]) -> Value {
    let o = Command::new(tool("cast")).arg(args[0]).args(["--rpc-url", rpc, "--json"]).args(&args[1..]).output().expect("cast (Foundry) is required for this test");
    assert!(o.status.success(), "cast {args:?}: {}", String::from_utf8_lossy(&o.stderr));
    serde_json::from_slice(&o.stdout).unwrap()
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

fn lanner(args: &[&str]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_lanner")).args(args).output().unwrap()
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

#[test]
fn a_real_router_payment_verifies_end_to_end() {
    let (_guard, rpc) = spawn_anvil(&[]);
    let rpc = rpc.as_str();

    let token = create(rpc, "MockERC20", &[]);
    let registry = create(rpc, "PayeeRegistry", &[]);
    let router = create(rpc, "LannerRouter", &["constructor(address,address)", &token, &registry]);
    let identity = create(rpc, "IdentityRegistry", &[]);

    send(rpc, K1, &[&registry, "register(address)", A2]);
    send(rpc, K0, &[&token, "mint(address,uint256)", A0, "10000000"]);
    send(rpc, K0, &[&token, "approve(address,uint256)", &router, "10000000"]);
    send(rpc, K0, &[&router, "setIntent(address,uint256,uint256,uint256)", A3, "5000000", "10000000", "4102444800"]);
    let invoice = format!("0x{}{}", hex::encode("INV-1001"), "00".repeat(24));
    let paid = send(rpc, K0, &[&router, "pay(address,bytes32,address,uint256)", A0, &invoice, A1, "2500000"]);
    let tx = paid["transactionHash"].as_str().unwrap();

    let c = contracts();
    let c = c.to_str().unwrap();
    let o = lanner(&["verify-receipt", tx, "--rpc", rpc, "--router", &router, "--token", &token, "--contracts", c]);
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!(v["verified"], true);
    assert_eq!(v["invoiceId"], "INV-1001");
    assert_eq!(v["routerCodeMatch"], "full");
    assert_eq!(v["receipt"]["amount"], "2500000");
    assert_eq!(v["receipt"]["wallet"], A2);
    assert_eq!(v["receipt"]["payee"], A1);
    assert_eq!(v["receipt"]["owner"], A0);
    assert_eq!(v["receipt"]["paidBy"], A0);
    assert_eq!(v["registry"].as_str().unwrap().to_lowercase(), registry.to_lowercase());

    // A transaction that is not a router payment fails the check (exit 1).
    let mint = send(rpc, K0, &[&token, "mint(address,uint256)", A0, "1"]);
    let o = lanner(&["verify-receipt", mint["transactionHash"].as_str().unwrap(), "--rpc", rpc, "--router", &router, "--token", &token, "--contracts", c]);
    assert_eq!(o.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&o.stderr).contains("not a Lanner payment"));

    // Our build matches what we just deployed.
    let o = lanner(&["verify-contracts", "--rpc", rpc, "--registry", &registry, "--router", &router, "--identity", &identity, "--contracts", c]);
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let rows: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert!(rows.as_array().unwrap().iter().all(|r| r["match"] == "full"), "{rows}");

    // The token address is not a router: no code match and exit 1.
    let o = lanner(&["verify-contracts", "--rpc", rpc, "--registry", &registry, "--router", &token, "--identity", &identity, "--contracts", c]);
    assert_eq!(o.status.code(), Some(1));
}
