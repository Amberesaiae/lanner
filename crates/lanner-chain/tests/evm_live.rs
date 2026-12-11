//! Live, read-only RPC checks against Aevum testnet. Network-bound, so ignored by default:
//!   cargo test --features evm --test evm_live -- --ignored
#![cfg(feature = "evm")]

use lanner_chain::evm::{EvmReader, AEVUM_TESTNET, AEVUM_TESTNET_RPC};

#[tokio::test]
#[ignore = "network"]
async fn reads_chain_id_and_head_from_aevum_testnet() {
    let r = EvmReader::connect(AEVUM_TESTNET_RPC, AEVUM_TESTNET)
        .await
        .unwrap();
    assert_eq!(r.chain_id, 44005);
    let a = r.block_number().await.unwrap();
    assert!(a > 0);
    eprintln!("aevum testnet head: {a}");
}

#[tokio::test]
#[ignore = "network"]
async fn refuses_a_node_on_the_wrong_chain() {
    let e = EvmReader::connect(AEVUM_TESTNET_RPC, 1)
        .await
        .err()
        .unwrap();
    assert!(format!("{e:?}").contains("wrong chain: 44005"), "{e:?}");
}
