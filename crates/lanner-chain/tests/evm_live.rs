//! Live, read-only RPC checks against the chain in a deployment record. Network-bound, so ignored:
//!   LANNER_DEPLOYMENT=/path/to/deployments/44005.json cargo test -p lanner-chain --test evm_live -- --ignored

use lanner_chain::evm::{EvmChain, EvmConfig};

const SAMPLE: &str = r#"{
  "chainId": 44005,
  "network": { "rpcUrl": "https://rpc.example" },
  "deployBlock": 7,
  "token": { "address": "0x00000000000000000000000000000000000000aa" },
  "contracts": {
    "payeeRegistry": "0x00000000000000000000000000000000000000bb",
    "router": "0x00000000000000000000000000000000000000cc"
  }
}"#;

fn live() -> EvmConfig {
    let path = std::env::var("LANNER_DEPLOYMENT").expect("set LANNER_DEPLOYMENT to a deployments/<chainId>.json");
    EvmConfig::from_deployment(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn reads_a_deployment_record() {
    let c = EvmConfig::from_deployment(SAMPLE).unwrap();
    assert_eq!((c.chain_id, c.rpc_url.as_str(), c.deploy_block), (44005, "https://rpc.example", 7));
    assert_eq!(c.contracts.router.to_string(), "0x00000000000000000000000000000000000000cc");
    assert_eq!(c.contracts.identity_registry, None);
    let e = EvmConfig::from_deployment(&SAMPLE.replace("\"chainId\": 44005,", "")).unwrap_err();
    assert!(format!("{e:?}").contains("/chainId"), "{e:?}");
}

#[tokio::test]
async fn refuses_plain_http_to_a_remote_node() {
    let cfg = EvmConfig { rpc_url: "http://rpc.example".into(), ..EvmConfig::from_deployment(SAMPLE).unwrap() };
    let e = EvmChain::connect(cfg, vec![]).await.err().unwrap();
    assert!(format!("{e:?}").contains("must be https"), "{e:?}");
}

#[tokio::test]
#[ignore = "network"]
async fn reads_chain_id_and_head() {
    let cfg = live();
    let want = cfg.chain_id;
    let r = EvmChain::connect(cfg, vec![]).await.unwrap();
    assert_eq!(r.chain_id(), want);
    assert!(r.block_number().await.unwrap() > 0);
}

#[tokio::test]
#[ignore = "network"]
async fn refuses_a_node_on_the_wrong_chain() {
    let e = EvmChain::connect(EvmConfig { chain_id: 1, ..live() }, vec![]).await.err().unwrap();
    assert!(format!("{e:?}").contains("wrong chain"), "{e:?}");
}
