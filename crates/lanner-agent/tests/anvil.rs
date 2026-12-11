//! The agent signer and a full cycle on a real EVM: a fresh Anvil (Shanghai, like Aevum) per test,
//! contracts from `contracts/` built by forge and deployed by Anvil dev key 9. Dev keys only.

use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;

use alloy::network::{EthereumWallet, TransactionBuilder};
use alloy::node_bindings::{Anvil, AnvilInstance};
use alloy::primitives::{self as p, Bytes, U256};
use alloy::providers::{DynProvider, Provider, ProviderBuilder};
use alloy::rpc::types::TransactionRequest;
use alloy::signers::local::PrivateKeySigner;
use lanner_agent::once::{dry_run, run_once, OnceConfig};
use lanner_agent::cycle::{run_cycle, ChainView, CycleDeps, CycleHooks};
use lanner_agent::signer::{AgentSigner, KeySource, PayPermit, PayRefused};
use lanner_chain::evm::{Contracts, EvmChain, EvmConfig};
use lanner_chain::{Address, Amount, ChainError, ChainRead, ChainWrite, Intent, InvoiceRef, PayArgs, Revert};
use lanner_types::{Invoice, InvoiceStatus, PaidBy, Snapshot, V2};
use serde_json::json;
use zeroize::Zeroizing;

const U: u128 = 1_000_000;
const fn amt(n: u128) -> Amount {
    Amount(n * U)
}
const DAY: u64 = 86_400_000;

fn foundry_bin(name: &str) -> PathBuf {
    let home = PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".foundry/bin").join(name);
    if home.exists() { home } else { PathBuf::from(name) }
}

fn contracts_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../contracts")
}

fn bytecode(file: &str, name: &str) -> Vec<u8> {
    static BUILT: OnceLock<()> = OnceLock::new();
    BUILT.get_or_init(|| {
        let ok = std::process::Command::new(foundry_bin("forge"))
            .args(["build", "--skip", "test", "--skip", "script", "--root"])
            .arg(contracts_dir())
            .stdout(std::process::Stdio::null())
            .status()
            .expect("forge (Foundry) must be installed")
            .success();
        assert!(ok, "forge build failed");
    });
    let path = contracts_dir().join(format!("out/{file}/{name}.json"));
    let j: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    p::hex::decode(j["bytecode"]["object"].as_str().unwrap()).unwrap()
}

async fn deploy(deployer: &DynProvider, mut code: Vec<u8>, args: &[u8]) -> Address {
    code.extend_from_slice(args);
    let tx = TransactionRequest::default().with_deploy_code(Bytes::from(code));
    let r = deployer.send_transaction(tx).await.unwrap().get_receipt().await.unwrap();
    assert!(r.status());
    Address(r.contract_address.unwrap().into_array())
}

fn word(a: Address) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[12..].copy_from_slice(&a.0);
    w
}

// Dev account roles.
const OWNER: usize = 0;
const AGENT: usize = 1;
const PAYEE: usize = 2;
const WALLET1: usize = 3;
const WALLET2: usize = 4;

struct World {
    /// Held so the node lives as long as the test.
    #[allow(dead_code)]
    anvil: AnvilInstance,
    deployer: DynProvider,
    cfg: EvmConfig,
    keys: Vec<PrivateKeySigner>,
}

impl World {
    async fn fresh() -> Self {
        let anvil = Anvil::at(foundry_bin("anvil")).args(["--hardfork", "shanghai"]).spawn();
        let dev = |i: usize| PrivateKeySigner::from(anvil.keys()[i].clone());
        let deployer = ProviderBuilder::new().wallet(EthereumWallet::from(dev(9))).connect_http(anvil.endpoint_url()).erased();
        let token = deploy(&deployer, bytecode("MockERC20.sol", "MockERC20"), &[]).await;
        let registry = deploy(&deployer, bytecode("PayeeRegistry.sol", "PayeeRegistry"), &[]).await;
        let router = deploy(&deployer, bytecode("SpritePayRouter.sol", "SpritePayRouter"), &[word(token), word(registry)].concat()).await;
        let identity = deploy(&deployer, bytecode("IdentityRegistry.sol", "IdentityRegistry"), &[]).await;
        let cfg = EvmConfig {
            rpc_url: anvil.endpoint(),
            chain_id: anvil.chain_id(),
            contracts: Contracts { token, router, payee_registry: registry, identity_registry: Some(identity) },
            deploy_block: 0,
            max_log_range: 1_000,
            receipt_timeout: Duration::from_secs(20),
            poll_interval: Duration::from_millis(20),
            max_gas_price: None,
        };
        let keys = (0..9).map(dev).collect();
        World { anvil, deployer, cfg, keys }
    }

    fn addr(&self, i: usize) -> Address {
        Address(self.keys[i].address().into_array())
    }

    /// A chain with every dev key in its ring, acting as `who`: how the tests play owner and payee.
    async fn as_(&self, who: usize) -> EvmChain {
        EvmChain::connect(self.cfg.clone(), self.keys.clone()).await.unwrap().act_as(self.addr(who))
    }

    /// The agent, through the real signer, from the key a deployment would give it (a hex string here).
    async fn agent(&self) -> AgentSigner {
        let hex = Zeroizing::new(format!("0x{}", p::hex::encode(self.keys[AGENT].to_bytes())));
        AgentSigner::connect(self.cfg.clone(), KeySource::Hex(hex)).await.unwrap()
    }

    async fn mint(&self, to: Address, amount: u128) {
        let mut data = p::keccak256("mint(address,uint256)")[..4].to_vec();
        data.extend_from_slice(&word(to));
        data.extend_from_slice(&U256::from(amount).to_be_bytes::<32>());
        let tx = TransactionRequest::default().with_to(p::Address::from(self.cfg.contracts.token.0)).with_input(Bytes::from(data));
        assert!(self.deployer.send_transaction(tx).await.unwrap().get_receipt().await.unwrap().status());
    }

    async fn set_native(&self, to: Address, wei: u128) {
        let _: serde_json::Value = self.deployer.raw_request("anvil_setBalance".into(), json!([to.to_string(), format!("0x{wei:x}")])).await.unwrap();
    }

    /// Owner funded and authorising the agent (5 per invoice, 20 a day), payee registered to wallet 1 and approved.
    async fn setup(&self) {
        let owner = self.as_(OWNER).await;
        self.mint(self.addr(OWNER), 1_000 * U).await;
        owner.approve(lanner_chain::Amount(500 * U)).await.unwrap();
        let now = owner.now().await.unwrap();
        owner.set_intent(Intent { agent: self.addr(AGENT), max_per_invoice: lanner_chain::Amount(5 * U), max_per_day: lanner_chain::Amount(20 * U), expiry: now + 30 * DAY }).await.unwrap();
        self.as_(PAYEE).await.register_payee(self.addr(WALLET1)).await.unwrap();
        owner.approve_payee(self.addr(PAYEE)).await.unwrap();
    }

    fn pay_args(&self, id: &str, amount: Amount) -> PayArgs {
        PayArgs { owner: self.addr(OWNER), invoice: InvoiceRef::from_id(id).unwrap(), payee: self.addr(PAYEE), amount }
    }
}

#[tokio::test]
async fn pays_a_permitted_payment_to_the_judged_wallet() {
    let w = World::fresh().await;
    w.setup().await;
    let agent = w.agent().await;
    assert_eq!(agent.account(), w.addr(AGENT));
    let reader = w.as_(OWNER).await;
    let tx = agent.pay_permitted(PayPermit::new(w.pay_args("INV-1", amt(2)), w.addr(WALLET1))).await.unwrap();
    assert_eq!(reader.balance_of(w.addr(WALLET1)).await.unwrap(), lanner_chain::Amount(2 * U));
    let r = reader.receipt(tx.hash).await.unwrap().unwrap();
    assert_eq!((r.wallet, r.paid_by, r.amount), (w.addr(WALLET1), w.addr(AGENT), lanner_chain::Amount(2 * U)));
    assert!(reader.is_paid(w.addr(OWNER), InvoiceRef::from_id("INV-1").unwrap()).await.unwrap());
}

#[tokio::test]
async fn a_moved_destination_sends_nothing() {
    let w = World::fresh().await;
    w.setup().await;
    let agent = w.agent().await;
    let permit = PayPermit::new(w.pay_args("INV-1", amt(2)), w.addr(WALLET1));
    // The payee rotates to wallet 2 after the rules judged wallet 1.
    w.as_(PAYEE).await.rotate_wallet(w.addr(WALLET2), w.addr(WALLET1)).await.unwrap();
    let before = agent.reader().native_balance_of(w.addr(AGENT)).await.unwrap();
    let e = agent.pay_permitted(permit).await.unwrap_err();
    assert_eq!(e, PayRefused::DestinationMoved { judged: w.addr(WALLET1), now: w.addr(WALLET2) });
    let r = w.as_(OWNER).await;
    assert_eq!(r.balance_of(w.addr(WALLET1)).await.unwrap().0 + r.balance_of(w.addr(WALLET2)).await.unwrap().0, 0);
    assert_eq!(agent.reader().native_balance_of(w.addr(AGENT)).await.unwrap(), before, "no gas spent: nothing was sent");
}

#[tokio::test]
async fn reverts_come_back_named_and_cost_no_gas() {
    let w = World::fresh().await;
    w.setup().await;
    let agent = w.agent().await;
    let before = agent.reader().native_balance_of(w.addr(AGENT)).await.unwrap();
    let e = agent.pay_permitted(PayPermit::new(w.pay_args("INV-1", amt(6)), w.addr(WALLET1))).await.unwrap_err();
    assert_eq!(e, PayRefused::Chain(ChainError::Revert(Revert::ExceedsPerInvoiceCap { amount: lanner_chain::Amount(6 * U), cap: lanner_chain::Amount(5 * U) })));
    assert_eq!(agent.reader().native_balance_of(w.addr(AGENT)).await.unwrap(), before);
    // The same invoice cannot be paid twice.
    agent.pay_permitted(PayPermit::new(w.pay_args("INV-2", amt(1)), w.addr(WALLET1))).await.unwrap();
    let e = agent.pay_permitted(PayPermit::new(w.pay_args("INV-2", amt(1)), w.addr(WALLET1))).await.unwrap_err();
    assert_eq!(e, PayRefused::Chain(ChainError::Revert(Revert::InvoiceAlreadyPaid)));
}

#[tokio::test]
async fn the_agent_key_signs_no_owner_payee_or_funding_call() {
    let w = World::fresh().await;
    w.setup().await;
    let agent = w.agent().await;
    let nonce = |_: ()| async { w.deployer.get_transaction_count(p::Address::from(w.addr(AGENT).0)).await.unwrap() };
    let n0 = nonce(()).await;
    let no = Err(ChainError::Revert(Revert::NotAuthorized));
    assert_eq!(agent.approve(lanner_chain::Amount(1)).await.map(|_| ()), no);
    assert_eq!(agent.set_intent(Intent { agent: w.addr(AGENT), max_per_invoice: lanner_chain::Amount(1), max_per_day: lanner_chain::Amount(1), expiry: 1 }).await.map(|_| ()), no);
    assert_eq!(agent.clear_intent().await.map(|_| ()), no);
    assert_eq!(agent.pause().await.map(|_| ()), no);
    assert_eq!(agent.unpause().await.map(|_| ()), no);
    assert_eq!(agent.approve_payee(w.addr(PAYEE)).await.map(|_| ()), no);
    assert_eq!(agent.revoke_payee(w.addr(PAYEE)).await.map(|_| ()), no);
    assert_eq!(agent.send_native(w.addr(PAYEE), lanner_chain::Amount(1)).await.map(|_| ()), no);
    assert_eq!(agent.register_payee(w.addr(AGENT)).await.map(|_| ()), no);
    assert_eq!(agent.rotate_wallet(w.addr(AGENT), w.addr(AGENT)).await.map(|_| ()), no);
    assert_eq!(agent.request_recovery(w.addr(PAYEE), w.addr(AGENT)).await.map(|_| ()), no);
    assert_eq!(agent.veto_recovery(w.addr(PAYEE)).await.map(|_| ()), no);
    assert_eq!(agent.finalize_recovery(w.addr(PAYEE)).await.map(|_| ()), no);
    assert_eq!(nonce(()).await, n0, "nothing was signed or sent");
    // Its own identity is the one other write it keeps.
    let (_, id) = agent.register_agent("ipfs://agent").await.unwrap();
    assert_eq!(agent.reader().agent_id_of(w.addr(AGENT)).await.unwrap(), Some(id));
}

#[tokio::test]
async fn a_wrong_chain_is_refused() {
    let w = World::fresh().await;
    let hex = Zeroizing::new(format!("0x{}", p::hex::encode(w.keys[AGENT].to_bytes())));
    let e = AgentSigner::connect(EvmConfig { chain_id: w.cfg.chain_id + 1, ..w.cfg.clone() }, KeySource::Hex(hex)).await.unwrap_err();
    assert!(matches!(e, ChainError::Rpc(m) if m.contains("wrong chain")));
}

#[tokio::test]
async fn key_sources_load_and_bad_keys_never_echo() {
    let w = World::fresh().await;
    let good = format!("0x{}", p::hex::encode(w.keys[AGENT].to_bytes()));
    // A file (the shape of /dev/fd/N), with the trailing newline an editor leaves.
    let dir = std::env::temp_dir().join(format!("lanner-agent-key-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("agent.key");
    std::fs::write(&file, format!("{good}\n")).unwrap();
    let s = AgentSigner::connect(w.cfg.clone(), KeySource::File(&file)).await.unwrap();
    assert_eq!(s.account(), w.addr(AGENT));
    std::fs::remove_dir_all(&dir).unwrap();
    // An environment variable.
    std::env::set_var("LANNER_TEST_AGENT_KEY", &good);
    let s = AgentSigner::connect(w.cfg.clone(), KeySource::Env("LANNER_TEST_AGENT_KEY")).await.unwrap();
    assert_eq!(s.account(), w.addr(AGENT));
    std::env::remove_var("LANNER_TEST_AGENT_KEY");
    // Failures name the problem, never the key.
    let bad = "0xnot-a-key-1234567890";
    let e = AgentSigner::connect(w.cfg.clone(), KeySource::Hex(Zeroizing::new(bad.into()))).await.unwrap_err();
    assert_eq!(e, ChainError::Rpc("invalid private key".into()));
    let e = AgentSigner::connect(w.cfg.clone(), KeySource::Env("LANNER_TEST_UNSET_VAR")).await.unwrap_err();
    assert_eq!(e, ChainError::Rpc("LANNER_TEST_UNSET_VAR is not set".into()));
    let e = AgentSigner::connect(w.cfg.clone(), KeySource::File(std::path::Path::new("/nonexistent/key"))).await.unwrap_err();
    assert!(matches!(&e, ChainError::Rpc(m) if m.starts_with("cannot read agent key file")), "{e:?}");
    // Debug shows the address, not the key.
    let dbg = format!("{s:?}");
    assert!(dbg.contains("AgentSigner") && !dbg.contains(&good[2..]), "{dbg}");
}

// ── a whole cycle: reader and writer over a real chain ──

#[derive(Default)]
struct Rec {
    invoices: Vec<Invoice>,
    logs: Vec<String>,
}

impl CycleHooks for Rec {
    fn on_view(&mut self, _: &ChainView) {}
    fn save_all(&mut self, invoices: &[Invoice]) -> Result<(), String> {
        self.invoices = invoices.to_vec();
        Ok(())
    }
    fn update(&mut self, id: &str, f: &dyn Fn(&Invoice) -> Invoice) -> Result<(), String> {
        for i in self.invoices.iter_mut().filter(|i| i.id == id) {
            *i = f(i);
        }
        Ok(())
    }
    fn log(&mut self, event: &str, _: serde_json::Value) {
        self.logs.push(event.into());
    }
}

fn invoice(w: &World, id: &str, amount: u128) -> Invoice {
    let t = |a: Address| format!("0x{}", p::hex::encode(a.0));
    serde_json::from_value(json!({
        "id": id, "payee": t(w.addr(PAYEE)), "payeeName": "Ada", "memo": "", "amount": amount.to_string(),
        "dueAt": 1, "createdAt": 1, "claimedWallet": null, "status": "awaiting-payee"
    }))
    .unwrap()
}

fn snapshot(w: &World, invoices: Vec<Invoice>) -> Snapshot {
    Snapshot {
        version: V2,
        owner: Some(w.addr(OWNER)),
        business_name: None,
        agent_address: Some(w.addr(AGENT)),
        invoices,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_full_cycle_pays_through_the_signer_and_a_second_pass_does_nothing() {
    let w = World::fresh().await;
    w.setup().await;
    // The owner has paid this payee before, which is what lets the agent pay them.
    w.as_(OWNER).await.pay(w.pay_args("INV-0", amt(1))).await.unwrap();
    let agent = w.agent().await;
    let s = snapshot(&w, vec![invoice(&w, "INV-1", 2 * U)]);
    let mut h = Rec { invoices: s.invoices.clone(), ..Default::default() };
    // Wait out the recent-change window: the payee registered a moment ago, so 1 ms is "old".
    tokio::time::sleep(Duration::from_millis(1_100)).await;
    let deps = CycleDeps { chain: agent.reader(), agent: Some(&agent), recent_change_ms: 1, gas_min: None, fetch_history: true };
    let out = run_cycle(&deps, &s, &mut h).await.unwrap();
    assert_eq!((out.paid, out.again), (1, true));
    assert_eq!(h.logs, ["agent.paid"]);
    let paid = h.invoices[0].paid.as_ref().unwrap();
    assert_eq!((h.invoices[0].status, paid.by), (InvoiceStatus::Paid, PaidBy::Agent));
    assert_eq!(paid.wallet, w.addr(WALLET1));
    assert_eq!(w.as_(OWNER).await.balance_of(w.addr(WALLET1)).await.unwrap(), lanner_chain::Amount(3 * U));
    // Second pass on the saved state: nothing to pay.
    let s2 = Snapshot { invoices: h.invoices.clone(), ..s };
    let out = run_cycle(&deps, &s2, &mut Rec { invoices: s2.invoices.clone(), ..Default::default() }).await.unwrap();
    assert_eq!((out.paid, out.again), (0, false));
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_below_the_gas_floor_pays_nothing() {
    let w = World::fresh().await;
    w.setup().await;
    w.as_(OWNER).await.pay(w.pay_args("INV-0", amt(1))).await.unwrap();
    w.set_native(w.addr(AGENT), 1_000).await;
    let agent = w.agent().await;
    let s = snapshot(&w, vec![invoice(&w, "INV-1", 2 * U)]);
    tokio::time::sleep(Duration::from_millis(1_100)).await;
    let deps = CycleDeps { chain: agent.reader(), agent: Some(&agent), recent_change_ms: 1, gas_min: Some(Amount(2_000_000_000_000_000)), fetch_history: false };
    let out = run_cycle(&deps, &s, &mut Rec { invoices: s.invoices.clone(), ..Default::default() }).await.unwrap();
    assert_eq!(out.paid, 0);
    assert_eq!(w.as_(OWNER).await.balance_of(w.addr(WALLET1)).await.unwrap(), lanner_chain::Amount(U), "only the owner's own earlier payment");
}

// ── run_once / dry_run: what `lanner agent run-once` runs ──

fn once_cfg() -> OnceConfig {
    OnceConfig { recent_change_ms: 1, gas_min: None, max_passes: 5, fetch_history: true }
}

#[tokio::test(flavor = "multi_thread")]
async fn run_once_pays_every_routine_invoice_and_returns_the_updated_snapshot() {
    let w = World::fresh().await;
    w.setup().await;
    w.as_(OWNER).await.pay(w.pay_args("INV-0", amt(1))).await.unwrap();
    let agent = w.agent().await;
    let s = snapshot(&w, vec![invoice(&w, "INV-1", 2 * U), invoice(&w, "INV-2", 3 * U), invoice(&w, "INV-3", 6 * U)]);
    tokio::time::sleep(Duration::from_millis(1_100)).await;
    let r = run_once(agent.reader(), &agent, once_cfg(), s).await.unwrap();
    assert_eq!(r.paid, 2);
    let by_id = |id: &str| r.snapshot.invoices.iter().find(|i| i.id == id).unwrap().clone();
    assert_eq!((by_id("INV-1").status, by_id("INV-2").status), (InvoiceStatus::Paid, InvoiceStatus::Paid));
    // Over the 5-per-invoice cap: held for a person, never sent.
    assert_eq!(by_id("INV-3").status, InvoiceStatus::Held);
    assert_eq!(w.as_(OWNER).await.balance_of(w.addr(WALLET1)).await.unwrap(), amt(6));
    assert_eq!(r.logs.iter().filter(|(e, _)| e == "agent.paid").count(), 2);
    // Running again on the result pays nothing more.
    let again = run_once(agent.reader(), &agent, once_cfg(), r.snapshot).await.unwrap();
    assert_eq!(again.paid, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn dry_run_reports_what_would_be_paid_and_sends_nothing_with_no_key() {
    let w = World::fresh().await;
    w.setup().await;
    w.as_(OWNER).await.pay(w.pay_args("INV-0", amt(1))).await.unwrap();
    let reader = w.as_(OWNER).await;
    let s = snapshot(&w, vec![invoice(&w, "INV-1", 2 * U), invoice(&w, "INV-3", 6 * U)]);
    tokio::time::sleep(Duration::from_millis(1_100)).await;
    let before = reader.native_balance_of(w.addr(AGENT)).await.unwrap();
    let r = dry_run(&reader, w.addr(AGENT), once_cfg(), &s).await.unwrap();
    assert_eq!(r.would_pay.len(), 1);
    let p = &r.would_pay[0];
    assert_eq!((p.invoice.as_str(), p.amount, p.judged, p.dry_run.clone()), ("INV-1", amt(2), w.addr(WALLET1), Ok(w.addr(WALLET1))));
    assert_eq!(r.invoices.iter().find(|i| i.id == "INV-3").unwrap().status, InvoiceStatus::Held);
    assert_eq!(reader.balance_of(w.addr(WALLET1)).await.unwrap(), amt(1), "only the owner's earlier payment");
    assert_eq!(reader.native_balance_of(w.addr(AGENT)).await.unwrap(), before);
    // A different runner address is not the business's agent: nothing is payable.
    let r = dry_run(&reader, w.addr(7), once_cfg(), &s).await.unwrap();
    assert!(r.would_pay.is_empty() && !r.view.unwrap().agent_here);
}

#[tokio::test(flavor = "multi_thread")]
async fn dry_run_and_run_once_pay_nothing_while_the_owner_is_paused() {
    let w = World::fresh().await;
    w.setup().await;
    w.as_(OWNER).await.pay(w.pay_args("INV-0", amt(1))).await.unwrap();
    w.as_(OWNER).await.pause().await.unwrap();
    let agent = w.agent().await;
    let s = snapshot(&w, vec![invoice(&w, "INV-1", 2 * U)]);
    tokio::time::sleep(Duration::from_millis(1_100)).await;
    let d = dry_run(agent.reader(), w.addr(AGENT), once_cfg(), &s).await.unwrap();
    assert!(d.would_pay.is_empty() && d.view.unwrap().paused);
    let r = run_once(agent.reader(), &agent, once_cfg(), s).await.unwrap();
    assert_eq!(r.paid, 0);
    assert_eq!(w.as_(OWNER).await.balance_of(w.addr(WALLET1)).await.unwrap(), amt(1));
}

async fn automine(w: &World, on: bool) {
    let _: serde_json::Value = w.deployer.raw_request("evm_setAutomine".into(), (on,)).await.unwrap();
}

async fn mine(w: &World) {
    let _: serde_json::Value = w.deployer.raw_request("evm_mine".into(), ()).await.unwrap();
}

/// Poll until the agent's pending row for `id` exists.
async fn wait_for_row(store: &lanner_store::SqliteStore, owner: Address, id: &str) -> lanner_store::PendingPayment {
    let owner = lanner_store::Owner::parse(&owner.to_lower_hex()).unwrap();
    let r = InvoiceRef::from_id(id).unwrap().to_string();
    for _ in 0..500 {
        if let Some(row) = store.pending_payment(&owner, &r).unwrap() {
            return row;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("no pending row for {id}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_payment_is_pending_between_broadcast_and_receipt_then_confirmed() {
    use lanner_store::PendingStatus;
    let w = World::fresh().await;
    w.setup().await;
    let store = std::sync::Arc::new(lanner_store::SqliteStore::open_in_memory().unwrap());
    let agent = std::sync::Arc::new(w.agent().await.with_pending_log(store.clone()));
    automine(&w, false).await;

    let a = agent.clone();
    let permit = PayPermit::new(w.pay_args("INV-1", amt(2)), w.addr(WALLET1));
    let paying = tokio::spawn(async move { a.pay_permitted(permit).await });
    let row = wait_for_row(&store, w.addr(OWNER), "INV-1").await;
    assert_eq!((row.status, row.resolved_at), (PendingStatus::Pending, None));
    assert_eq!(agent.unresolved_payments().unwrap(), vec![row.clone()]);
    // Still pending: a second send for the same invoice is refused before broadcast.
    let e = agent.pay_permitted(permit).await.unwrap_err();
    assert_eq!(e, PayRefused::StillPending { tx_hash: row.tx_hash.clone() });
    assert!(!paying.is_finished(), "the signer is waiting for the receipt");

    mine(&w).await;
    let tx = paying.await.unwrap().unwrap();
    assert_eq!(tx.hash.to_string(), row.tx_hash);
    let done = store.pending_payment(&lanner_store::Owner::parse(&w.addr(OWNER).to_lower_hex()).unwrap(), &row.invoice_ref).unwrap().unwrap();
    assert_eq!(done.status, PendingStatus::Confirmed);
    assert!(done.resolved_at.is_some());
    assert!(agent.unresolved_payments().unwrap().is_empty());
    assert_eq!(w.as_(OWNER).await.balance_of(w.addr(WALLET1)).await.unwrap(), amt(2));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_payment_that_reverts_when_mined_is_marked_failed() {
    use lanner_store::PendingStatus;
    let w = World::fresh().await;
    w.setup().await;
    let store = std::sync::Arc::new(lanner_store::SqliteStore::open_in_memory().unwrap());
    let agent = std::sync::Arc::new(w.agent().await.with_pending_log(store.clone()));
    automine(&w, false).await;

    let a = agent.clone();
    let args = w.pay_args("INV-1", amt(2));
    let paying = tokio::spawn(async move { a.pay(args).await });
    let row = wait_for_row(&store, w.addr(OWNER), "INV-1").await;
    assert_eq!(row.status, PendingStatus::Pending);
    // The owner pauses after the dry run passed and before the block: the mined payment reverts.
    // Sent without waiting for its receipt (nothing mines yet), ordered before the payment.
    let owner = ProviderBuilder::new().wallet(EthereumWallet::from(w.keys[OWNER].clone())).connect_http(w.deployer.get_chain_id().await.map(|_| w.cfg.rpc_url.parse().unwrap()).unwrap()).erased();
    // Priced well above the agent's transaction, so the block runs the pause first.
    let pause = TransactionRequest::default()
        .with_to(p::Address::from(w.cfg.contracts.router.0))
        .with_input(Bytes::from(p::keccak256("pause()")[..4].to_vec()))
        .with_gas_price(1_000_000_000_000);
    let _ = owner.send_transaction(pause).await.unwrap();
    mine(&w).await;
    let e = paying.await.unwrap().unwrap_err();
    // The replay on the parent block predates the pause, so the revert comes back unnamed.
    assert!(matches!(&e, ChainError::Rpc(m) if m.ends_with("reverted")), "{e:?}");
    let done = store.pending_payment(&lanner_store::Owner::parse(&w.addr(OWNER).to_lower_hex()).unwrap(), &row.invoice_ref).unwrap().unwrap();
    assert_eq!(done.status, PendingStatus::Failed);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_receipt_timeout_leaves_the_row_pending_and_a_later_pass_resolves_it() {
    use lanner_store::PendingStatus;
    let mut w = World::fresh().await;
    w.setup().await;
    w.cfg.receipt_timeout = Duration::from_millis(300);
    let store = std::sync::Arc::new(lanner_store::SqliteStore::open_in_memory().unwrap());
    let agent = w.agent().await.with_pending_log(store.clone());
    automine(&w, false).await;
    let e = agent.pay_permitted(PayPermit::new(w.pay_args("INV-1", amt(2)), w.addr(WALLET1))).await.unwrap_err();
    assert!(matches!(&e, PayRefused::Chain(ChainError::Rpc(m)) if m.starts_with("no receipt for")), "{e:?}");
    let row = wait_for_row(&store, w.addr(OWNER), "INV-1").await;
    assert_eq!(row.status, PendingStatus::Pending);
    assert_eq!(agent.resolve_pending().await.unwrap(), 0, "not mined yet");
    // The next pass must not send it again while it is pending.
    let e = agent.pay_permitted(PayPermit::new(w.pay_args("INV-1", amt(2)), w.addr(WALLET1))).await.unwrap_err();
    assert_eq!(e, PayRefused::StillPending { tx_hash: row.tx_hash.clone() });
    mine(&w).await;
    assert_eq!(agent.resolve_pending().await.unwrap(), 1);
    let done = store.pending_payment(&row.owner, &row.invoice_ref).unwrap().unwrap();
    assert_eq!(done.status, PendingStatus::Confirmed);
}
