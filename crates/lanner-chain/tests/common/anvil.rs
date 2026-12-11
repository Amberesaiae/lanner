//! The conformance harness on a real EVM: a fresh Anvil (Shanghai, like Aevum) per test, with the
//! contracts in `contracts/` built by forge and deployed from Anvil's dev key 9. Needs Foundry
//! (`anvil`, `forge`) on PATH or in ~/.foundry/bin.
#![allow(dead_code)]

use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;

use alloy::network::{EthereumWallet, TransactionBuilder};
use alloy::node_bindings::{Anvil, AnvilInstance};
use alloy::primitives::{self as p, Bytes, U256};
use alloy::providers::{DynProvider, Provider, ProviderBuilder};
use alloy::rpc::types::TransactionRequest;
use alloy::signers::local::PrivateKeySigner;
use lanner_chain::evm::{Contracts, EvmChain, EvmConfig};
use lanner_chain::*;

use super::{Harness, Who, WHO};

pub fn foundry_bin(name: &str) -> PathBuf {
    let home = PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".foundry/bin").join(name);
    if home.exists() {
        home
    } else {
        PathBuf::from(name)
    }
}

fn contracts_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../contracts")
}

/// `forge build` once per test binary (forge caches), then read one artifact's creation code.
pub fn bytecode(file: &str, name: &str) -> Vec<u8> {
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
    let j: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    p::hex::decode(j["bytecode"]["object"].as_str().unwrap()).unwrap()
}

pub struct AnvilHarness {
    pub anvil: AnvilInstance,
    pub chain: EvmChain,
    pub deployer: DynProvider,
    pub contracts: Contracts,
    keys: Vec<PrivateKeySigner>,
}

pub fn spawn_anvil() -> AnvilInstance {
    Anvil::at(foundry_bin("anvil"))
        .args(["--hardfork", "shanghai"])
        .spawn()
}

pub fn dev_key(anvil: &AnvilInstance, i: usize) -> PrivateKeySigner {
    PrivateKeySigner::from(anvil.keys()[i].clone())
}

/// Deploy `code ++ args` as `deployer`, returning the address.
pub async fn deploy(deployer: &DynProvider, mut code: Vec<u8>, args: &[u8]) -> Address {
    code.extend_from_slice(args);
    let tx = TransactionRequest::default().with_deploy_code(Bytes::from(code));
    let r = deployer.send_transaction(tx).await.unwrap().get_receipt().await.unwrap();
    assert!(r.status());
    Address(r.contract_address.unwrap().into_array())
}

pub fn config(anvil: &AnvilInstance, contracts: Contracts) -> EvmConfig {
    EvmConfig {
        rpc_url: anvil.endpoint(),
        chain_id: anvil.chain_id(),
        contracts,
        deploy_block: 0,
        // Small on purpose: every history and payment lookup crosses window edges.
        max_log_range: 3,
        receipt_timeout: Duration::from_secs(20),
        poll_interval: Duration::from_millis(20),
        max_gas_price: None,
    }
}

pub fn word(a: Address) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[12..].copy_from_slice(&a.0);
    w
}

impl AnvilHarness {
    pub async fn fresh() -> Self {
        let anvil = spawn_anvil();
        let deployer_key = dev_key(&anvil, 9);
        let deployer = ProviderBuilder::new()
            .wallet(EthereumWallet::from(deployer_key))
            .connect_http(anvil.endpoint_url())
            .erased();
        let token = deploy(&deployer, bytecode("MockERC20.sol", "MockERC20"), &[]).await;
        let registry = deploy(&deployer, bytecode("PayeeRegistry.sol", "PayeeRegistry"), &[]).await;
        let router_args = [word(token), word(registry)].concat();
        let router = deploy(&deployer, bytecode("SpritePayRouter.sol", "SpritePayRouter"), &router_args).await;
        let identity = deploy(&deployer, bytecode("IdentityRegistry.sol", "IdentityRegistry"), &[]).await;
        let contracts = Contracts {
            token,
            router,
            payee_registry: registry,
            identity_registry: Some(identity),
        };
        let keys: Vec<_> = (0..WHO.len()).map(|i| dev_key(&anvil, i)).collect();
        let chain = EvmChain::connect(config(&anvil, contracts), keys.clone()).await.unwrap();
        AnvilHarness { anvil, chain, deployer, contracts, keys }
    }

    async fn rpc(&self, method: &'static str, params: serde_json::Value) {
        let _: serde_json::Value = self.deployer.raw_request(method.into(), params).await.unwrap();
    }
}

impl Harness for AnvilHarness {
    type C = EvmChain;
    fn as_(&self, who: Who) -> EvmChain {
        self.chain.act_as(self.addr(who))
    }
    fn addr(&self, who: Who) -> Address {
        let i = WHO.iter().position(|x| *x == who).unwrap();
        Address(self.keys[i].address().into_array())
    }
    async fn mint(&self, to: Address, amount: Amount) {
        let mut data = p::keccak256("mint(address,uint256)")[..4].to_vec();
        data.extend_from_slice(&word(to));
        data.extend_from_slice(&U256::from(amount.0).to_be_bytes::<32>());
        let tx = TransactionRequest::default()
            .with_to(p::Address::from(self.contracts.token.0))
            .with_input(Bytes::from(data));
        let r = self.deployer.send_transaction(tx).await.unwrap().get_receipt().await.unwrap();
        assert!(r.status());
    }
    async fn fund_native(&self, to: Address, amount: Amount) {
        self.rpc("anvil_setBalance", serde_json::json!([to.to_lower_hex(), format!("0x{:x}", amount.0)])).await;
    }
    async fn advance(&self, ms: Millis) {
        self.rpc("evm_increaseTime", serde_json::json!([ms / 1000])).await;
        self.rpc("evm_mine", serde_json::json!([])).await;
    }
}
