//! Contract-wallet sign-in: a SIWE message for a MockSmartWallet (contracts/test/mocks), signed by
//! the wallet's EOA owner, checked through ERC-1271 on a real Anvil chain.

mod common;

use std::path::PathBuf;
use std::time::Duration;

use alloy::network::{EthereumWallet, TransactionBuilder};
use alloy::node_bindings::Anvil;
use alloy::primitives::Bytes;
use alloy::providers::{Provider, ProviderBuilder};
use alloy::rpc::types::TransactionRequest;
use alloy::signers::local::PrivateKeySigner;
use common::*;
use lanner_auth::siwe::checksum_address;
use lanner_auth::*;
use lanner_chain::evm::{Contracts, EvmChain, EvmConfig};
use lanner_chain::Address;

const ANVIL_KEY_0: &str = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

fn foundry(name: &str) -> PathBuf {
    let p = PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".foundry/bin").join(name);
    if p.exists() { p } else { PathBuf::from(name) }
}

fn smart_wallet_code(owner: [u8; 20]) -> Vec<u8> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../contracts");
    let ok = std::process::Command::new(foundry("forge"))
        .args(["build", "--skip", "test", "--skip", "script", "--root"])
        .arg(&root)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .expect("forge (Foundry) must be installed")
        .success();
    assert!(ok, "forge build failed");
    let j: serde_json::Value =
        serde_json::from_slice(&std::fs::read(root.join("out/MockSmartWallet.sol/MockSmartWallet.json")).unwrap()).unwrap();
    let hex = j["bytecode"]["object"].as_str().unwrap().trim_start_matches("0x");
    let mut code: Vec<u8> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect();
    code.extend_from_slice(&[0u8; 12]);
    code.extend_from_slice(&owner);
    code
}

fn keys() -> SessionKeys { SessionKeys::new(vec![b"0123456789abcdef0123456789abcdef".to_vec()]).unwrap() }

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_contract_wallet_signs_in_through_erc1271() {
    let anvil = Anvil::at(foundry("anvil")).args(["--hardfork", "shanghai"]).spawn();
    let owner = TestKey::from_hex(ANVIL_KEY_0);
    let owner_bytes: [u8; 20] = lanner_auth::siwe::parse_address(&owner.address()).unwrap();
    let deployer = ProviderBuilder::new()
        .wallet(EthereumWallet::from(ANVIL_KEY_0.parse::<PrivateKeySigner>().unwrap()))
        .connect_http(anvil.endpoint_url());
    let tx = TransactionRequest::default().with_deploy_code(Bytes::from(smart_wallet_code(owner_bytes)));
    let r = deployer.send_transaction(tx).await.unwrap().get_receipt().await.unwrap();
    let wallet = r.contract_address.unwrap().into_array();

    let z = Address::ZERO;
    let chain = EvmChain::connect(
        EvmConfig {
            rpc_url: anvil.endpoint(),
            chain_id: anvil.chain_id(),
            contracts: Contracts { token: z, router: z, payee_registry: z, identity_registry: None },
            deploy_block: 0,
            max_log_range: 1000,
            receipt_timeout: Duration::from_secs(10),
            poll_interval: Duration::from_millis(20),
            max_gas_price: None,
        },
        vec![],
    )
    .await
    .unwrap();

    let opts = VerifyOptions { domain: DOMAIN, chain_id: CHAIN };
    let wallet_addr = checksum_address(&wallet);
    let signed = |nonce: &str, by: &TestKey| {
        let text = Msg { address: &wallet_addr, domain: DOMAIN, chain: CHAIN, nonce, issued_at: T0, expires_at: None, not_before: None, statement: Some("Sign in to Lanner.") }.text();
        let sig = by.sign(&text);
        (text, sig)
    };
    let nonces = MemNonceStore::new();

    // The wallet's owner signed: the contract says yes, and the session is the wallet's address.
    let (text, sig) = signed(&nonces.issue(T0, NONCE_TTL_MS), &owner);
    let (s, _) = verify_login_with_wallets(&nonces, &text, &sig, &opts, &keys(), T0, &chain).await.unwrap();
    assert_eq!(s.address, wallet_addr.to_ascii_lowercase());
    // The EOA-only path still refuses it.
    let (text, sig) = signed(&nonces.issue(T0, NONCE_TTL_MS), &owner);
    assert_eq!(verify_login(&nonces, &text, &sig, &opts, &keys(), T0).unwrap_err().status(), 401);

    // Someone else signed: the contract says no.
    let (text, sig) = signed(&nonces.issue(T0, NONCE_TTL_MS), &TestKey::random());
    let e = verify_login_with_wallets(&nonces, &text, &sig, &opts, &keys(), T0, &chain).await.unwrap_err();
    assert_eq!(e, AuthError::Unauthorized("The signature does not match."));

    // A replayed nonce fails before the chain is asked.
    let nonce = nonces.issue(T0, NONCE_TTL_MS);
    let (text, sig) = signed(&nonce, &owner);
    verify_login_with_wallets(&nonces, &text, &sig, &opts, &keys(), T0, &chain).await.unwrap();
    let e = verify_login_with_wallets(&nonces, &text, &sig, &opts, &keys(), T0, &chain).await.unwrap_err();
    assert_eq!(e, AuthError::Unauthorized("This sign-in request expired or was already used."));
}

/// A chain that can't be reached never lets anyone in.
struct Down;
impl ContractWallets for Down {
    async fn is_valid_signature(&self, _: [u8; 20], _: [u8; 32], _: &[u8]) -> Result<bool, String> {
        Err("rpc down".into())
    }
}

#[tokio::test]
async fn an_unreachable_chain_is_a_refusal() {
    let nonces = MemNonceStore::new();
    let nonce = nonces.issue(T0, NONCE_TTL_MS);
    let addr = &checksum_address(&[0xaa; 20]);
    let text = Msg { address: addr, domain: DOMAIN, chain: CHAIN, nonce: &nonce, issued_at: T0, expires_at: None, not_before: None, statement: None }.text();
    let sig = TestKey::random().sign(&text);
    let opts = VerifyOptions { domain: DOMAIN, chain_id: CHAIN };
    let e = verify_login_with_wallets(&nonces, &text, &sig, &opts, &keys(), T0, &Down).await.unwrap_err();
    assert_eq!(e.status(), 401);
}
