//! `EvmChain::is_valid_signature_1271` against MockSmartWallet (contracts/test/mocks) on Anvil.

mod common;

use alloy::primitives::{keccak256, B256};
use alloy::signers::SignerSync;
use common::anvil::{bytecode, dev_key, word, AnvilHarness};
use common::Harness;
use common::Who::*;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn accepts_only_what_the_contract_wallet_accepts() {
    let h = AnvilHarness::fresh().await;
    let owner_key = dev_key(&h.anvil, 0);
    let wallet = common::anvil::deploy(
        &h.deployer,
        bytecode("MockSmartWallet.sol", "MockSmartWallet"),
        &word(h.addr(Owner)),
    )
    .await;
    let hash = keccak256("sign in to lanner");
    let good = owner_key.sign_hash_sync(&hash).unwrap().as_bytes().to_vec();
    let other = dev_key(&h.anvil, 1).sign_hash_sync(&hash).unwrap().as_bytes().to_vec();
    let c = &h.chain;
    assert!(c.is_valid_signature_1271(wallet, hash.0, &good).await.unwrap());
    assert!(!c.is_valid_signature_1271(wallet, hash.0, &other).await.unwrap());
    assert!(!c.is_valid_signature_1271(wallet, B256::ZERO.0, &good).await.unwrap());
    assert!(!c.is_valid_signature_1271(wallet, hash.0, &good[..64]).await.unwrap());
    // An EOA has no code: never valid through ERC-1271.
    assert!(!c.is_valid_signature_1271(h.addr(Owner), hash.0, &good).await.unwrap());
}
