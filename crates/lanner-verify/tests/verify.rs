use lanner_store::{AuditLog, MemStore};
use lanner_types::{Address, Amount};
use lanner_verify::audit::{verify_export, AuditError};
use lanner_verify::contracts::*;
use lanner_verify::receipt::*;
use serde_json::json;
use std::path::{Path, PathBuf};

fn contracts_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts")
}

fn router_artifact() -> Artifact {
    Artifact::load(&contracts_root().join("out"), "SpritePayRouter").unwrap()
}

// ---------- contracts ----------

#[test]
fn artifact_loads_source_key_compiler_and_immutables() {
    let a = router_artifact();
    assert_eq!(a.source, "src/SpritePayRouter.sol");
    assert!(a.compiler_version().unwrap().starts_with("0.8."));
    assert_eq!(a.immutables.len(), 6, "token and registry, three reads each");
}

#[test]
fn own_build_is_a_full_match_even_with_immutables_filled() {
    let a = router_artifact();
    let mut deployed = a.deployed.clone();
    for &(s, l) in &a.immutables {
        deployed[s..s + l].fill(0xab);
    }
    assert_eq!(match_code(&deployed, &a), Match::Full);
}

#[test]
fn different_metadata_is_partial_and_different_code_is_mismatch() {
    let a = router_artifact();
    let (code, _) = split_metadata(&a.deployed);
    let mut meta_changed = a.deployed.clone();
    meta_changed[code.len() + 10] ^= 1;
    assert_eq!(match_code(&meta_changed, &a), Match::Partial);
    let mut code_changed = a.deployed.clone();
    code_changed[1] ^= 1;
    assert_eq!(match_code(&code_changed, &a), Match::Mismatch);
    assert_eq!(match_code(&a.deployed[..a.deployed.len() - 1], &a), Match::Mismatch);
    assert_eq!(match_code(&[], &a), Match::NoCode);
}

#[test]
fn split_metadata_uses_the_trailing_length() {
    let code = [0x60, 0x00, 0xa2, 0x64, 0x00, 0x02];
    assert_eq!(split_metadata(&code), (&code[..2], &code[2..]));
    assert_eq!(split_metadata(&[0xff, 0xff]).1, &[] as &[u8]);
}

#[test]
fn standard_json_rebuilds_the_compiled_input() {
    let a = router_artifact();
    let v = standard_json(&a, &contracts_root()).unwrap();
    assert_eq!(v["language"], "Solidity");
    assert!(v["sources"]["src/SpritePayRouter.sol"]["content"].as_str().unwrap().contains("contract SpritePayRouter"));
    assert!(v["sources"]["src/PayeeRegistry.sol"].is_object(), "imports are included");
    assert_eq!(v["settings"]["evmVersion"], "paris");
    assert_eq!(v["settings"]["optimizer"]["runs"], 200);
    assert!(v["settings"].get("compilationTarget").is_none());
}

#[test]
fn standard_json_refuses_a_source_that_changed_since_compile() {
    let tmp = std::env::temp_dir().join(format!("lanner-verify-sj-{}", std::process::id()));
    let src = tmp.join("src");
    std::fs::create_dir_all(&src).unwrap();
    for f in std::fs::read_dir(contracts_root().join("src")).unwrap() {
        let f = f.unwrap();
        std::fs::copy(f.path(), src.join(f.file_name())).unwrap();
    }
    let p = src.join("PayeeRegistry.sol");
    let text = std::fs::read_to_string(&p).unwrap();
    std::fs::write(&p, text + "\n// edited\n").unwrap();
    let err = standard_json(&router_artifact(), &tmp).unwrap_err();
    assert!(err.contains("src/PayeeRegistry.sol changed"), "{err}");
    std::fs::remove_dir_all(tmp).unwrap();
}

#[test]
fn forge_commands_match_deploy_lib_verify_commands() {
    let d = Deployed {
        chain_id: 44005,
        token: "0x456569838f1d43009A91ebA4263147Afd7233483".parse().unwrap(),
        payee_registry: "0x1e7866fb781f85e66196cc354d58dc4165ca93ed".parse().unwrap(),
        router: "0x5cd6c7332ef056675b4de053ea419bc9311dc15d".parse().unwrap(),
        identity_registry: "0xc3c723dd4873a60f52c33c4179dd9906097d95a8".parse().unwrap(),
    };
    // Expected strings are what deploy-lib.mjs prints for these inputs (addresses as viem returns them, checksummed).
    let base = "forge verify-contract --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api";
    assert_eq!(
        forge_commands(&d, "https://explorer-test.qday.info/api"),
        vec![
            format!("{base} 0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed src/PayeeRegistry.sol:PayeeRegistry"),
            format!("{base} 0x5CD6c7332Ef056675b4de053eA419bC9311dC15d src/SpritePayRouter.sol:SpritePayRouter --constructor-args $(cast abi-encode \"constructor(address,address)\" 0x456569838f1d43009A91ebA4263147Afd7233483 0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed)"),
            format!("{base} 0xC3c723dD4873A60f52c33C4179dD9906097D95a8 src/IdentityRegistry.sol:IdentityRegistry"),
        ]
    );
    assert!(forge_commands(&d, "").is_empty());
}

#[test]
fn address_args_are_abi_encoded_words() {
    let a = Address([0x11; 20]);
    let enc = encode_address_args(&[a, a]);
    assert_eq!(enc.len(), 128);
    assert_eq!(&enc[..24], "000000000000000000000000");
    assert_eq!(&enc[24..64], "1111111111111111111111111111111111111111");
}

#[test]
fn blockscout_submit_sends_the_v2_multipart_form() {
    use std::io::{Read, Write};
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let (mut s, _) = l.accept().unwrap();
        let mut buf = Vec::new();
        let mut chunk = [0u8; 65536];
        loop {
            let n = s.read(&mut chunk).unwrap();
            buf.extend_from_slice(&chunk[..n]);
            let text = String::from_utf8_lossy(&buf);
            if let Some(h) = text.find("\r\n\r\n") {
                let len: usize = text[..h].lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length: ").map(|v| v.trim().parse().unwrap())).unwrap();
                if buf.len() >= h + 4 + len {
                    break;
                }
            }
        }
        s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 30\r\n\r\n{\"message\":\"Smart-contract ve\"}").unwrap();
        String::from_utf8(buf).unwrap()
    });
    let a = router_artifact();
    let input = standard_json(&a, &contracts_root()).unwrap();
    let addr = Address([0x5c; 20]);
    let body = submit_blockscout(&url, &addr, &a, &input, "abcd").unwrap();
    assert!(body.contains("Smart-contract"));
    let req = server.join().unwrap();
    assert!(req.starts_with(&format!("POST /api/v2/smart-contracts/{}/verification/via/standard-input", addr.to_lower_hex())));
    assert!(req.contains("multipart/form-data; boundary="));
    assert!(req.contains(&format!("name=\"compiler_version\"\r\n\r\nv{}\r\n", a.compiler_version().unwrap())));
    assert!(req.contains("name=\"contract_name\"\r\n\r\nsrc/SpritePayRouter.sol:SpritePayRouter\r\n"));
    assert!(req.contains("name=\"license_type\"\r\n\r\nmit\r\n"));
    assert!(req.contains("name=\"constructor_args\"\r\n\r\nabcd\r\n"));
    assert!(req.contains("name=\"files[0]\"; filename=\"input.json\""));
}

// ---------- receipt ----------

const ROUTER: Address = Address([0x10; 20]);
const TOKEN: Address = Address([0x20; 20]);
const PAYEE: Address = Address([0x30; 20]);
const WALLET: Address = Address([0x40; 20]);
const OWNER: Address = Address([0x50; 20]);
const AGENT: Address = Address([0x60; 20]);

fn word_addr(a: Address) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[12..].copy_from_slice(&a.0);
    w
}

fn word_u(v: u128) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[16..].copy_from_slice(&v.to_be_bytes());
    w
}

fn invoice_word(id: &str) -> [u8; 32] {
    lanner_domain::invoice::to_invoice_ref(id).unwrap().0
}

fn paid_log(wallet: Address, amount: u128) -> Log {
    Log {
        address: ROUTER,
        topics: vec![paid_topic(), invoice_word("INV-1001"), word_addr(PAYEE)],
        data: [word_addr(wallet), word_u(amount), word_addr(AGENT)].concat(),
    }
}

fn transfer_log(to: Address, amount: u128) -> Log {
    Log { address: TOKEN, topics: vec![transfer_topic(), word_addr(OWNER), word_addr(to)], data: word_u(amount).to_vec() }
}

fn rcpt(logs: Vec<Log>) -> TxReceipt {
    TxReceipt { tx_hash: format!("0x{}", "ab".repeat(32)).parse().unwrap(), block_number: 7, success: true, logs }
}

const DEP: Deployment = Deployment { router: ROUTER, token: TOKEN };

#[test]
fn a_real_payment_verifies_and_matches_the_ts_receipt_shape() {
    // Router emits Paid before the token's Transfer, as SpritePayRouter.pay does.
    let r = rcpt(vec![paid_log(WALLET, 2_500_000), transfer_log(WALLET, 2_500_000)]);
    let v = verify_receipt(&r, &DEP, Some(WALLET), 1_765_400_000_000).unwrap();
    assert_eq!(v.invoice_id, "INV-1001");
    assert_eq!(v.block_number, 7);
    let j = serde_json::to_value(v.receipt).unwrap();
    assert_eq!(
        j,
        json!({
            "txHash": format!("0x{}", "ab".repeat(32)),
            "invoiceRef": format!("0x{}", hex::encode(invoice_word("INV-1001"))),
            "payee": PAYEE.to_string(), "wallet": WALLET.to_string(), "amount": "2500000",
            "paidBy": AGENT.to_string(), "owner": OWNER.to_string(), "at": 1_765_400_000_000u64,
        })
    );
}

#[test]
fn paid_from_another_contract_is_not_a_payment() {
    let mut fake = paid_log(WALLET, 1);
    fake.address = Address([0x99; 20]);
    assert_eq!(verify_receipt(&rcpt(vec![fake, transfer_log(WALLET, 1)]), &DEP, Some(WALLET), 0), Err(ReceiptError::NotAPayment));
}

#[test]
fn reverted_transactions_fail() {
    let mut r = rcpt(vec![paid_log(WALLET, 1), transfer_log(WALLET, 1)]);
    r.success = false;
    assert_eq!(verify_receipt(&r, &DEP, Some(WALLET), 0), Err(ReceiptError::Reverted));
}

#[test]
fn amount_mismatch_is_caught() {
    let r = rcpt(vec![paid_log(WALLET, 5), transfer_log(WALLET, 4)]);
    assert_eq!(verify_receipt(&r, &DEP, Some(WALLET), 0), Err(ReceiptError::AmountMismatch { paid: Amount(5), transferred: Amount(4) }));
}

#[test]
fn transfer_elsewhere_or_from_another_token_is_caught() {
    let r = rcpt(vec![paid_log(WALLET, 5), transfer_log(Address([0x77; 20]), 5)]);
    assert_eq!(verify_receipt(&r, &DEP, Some(WALLET), 0), Err(ReceiptError::NoMatchingTransfer));
    let mut other_token = transfer_log(WALLET, 5);
    other_token.address = Address([0x88; 20]);
    assert_eq!(verify_receipt(&rcpt(vec![paid_log(WALLET, 5), other_token]), &DEP, Some(WALLET), 0), Err(ReceiptError::NoMatchingTransfer));
}

#[test]
fn wallet_not_held_by_the_registry_in_that_block_is_caught() {
    let r = rcpt(vec![paid_log(WALLET, 5), transfer_log(WALLET, 5)]);
    let other = Address([0x41; 20]);
    assert_eq!(verify_receipt(&r, &DEP, Some(other), 0), Err(ReceiptError::NotRegisteredWallet { paid_to: WALLET, registry: Some(other) }));
    assert_eq!(verify_receipt(&r, &DEP, None, 0), Err(ReceiptError::NotRegisteredWallet { paid_to: WALLET, registry: None }));
}

#[test]
fn invoice_ref_that_does_not_round_trip_is_caught() {
    let mut p = paid_log(WALLET, 5);
    p.topics[1] = [0xff; 32]; // not UTF-8: decodes to U+FFFD, which re-encodes differently
    assert_eq!(verify_receipt(&rcpt(vec![p, transfer_log(WALLET, 5)]), &DEP, Some(WALLET), 0), Err(ReceiptError::BadInvoiceRef));
}

#[test]
fn malformed_paid_is_caught() {
    let mut p = paid_log(WALLET, 5);
    p.data.pop();
    assert_eq!(verify_receipt(&rcpt(vec![p]), &DEP, Some(WALLET), 0), Err(ReceiptError::MalformedPaid));
}

#[test]
fn event_topics_are_the_solidity_signatures() {
    assert_eq!(hex::encode(transfer_topic()), "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef");
}

// ---------- audit ----------

fn export(store: &MemStore) -> serde_json::Value {
    let rows = store.recent(100).unwrap();
    json!({ "rows": rows.iter().map(|r| json!({
        "id": r.id, "created_at": r.created_at, "kind": r.kind, "body": r.body, "hash": r.hash, "prev_hash": r.prev_hash
    })).collect::<Vec<_>>() })
}

fn store_with_rows() -> MemStore {
    let s = MemStore::new();
    s.append("evaluate", &json!({"a": 1}), &json!({"ok": true}), 1_000).unwrap();
    s.append("login", &json!({"addr": "0x1"}), &json!(null), 2_000).unwrap();
    s.append("evaluate", &json!({"b": [1, 2]}), &json!({"ok": false}), 3_000).unwrap();
    s
}

#[test]
fn an_intact_export_verifies_and_reports_the_head() {
    let s = store_with_rows();
    let head = s.recent(1).unwrap()[0].hash.clone();
    assert_eq!(verify_export(&export(&s).to_string()), Ok((3, Some(head))));
}

#[test]
fn an_edited_body_breaks_the_chain() {
    let mut e = export(&store_with_rows());
    e["rows"][1]["body"] = "{\"kind\":\"login\",\"input\":{\"addr\":\"0x2\"},\"output\":null,\"at\":2000}".into();
    assert!(matches!(verify_export(&e.to_string()), Err(AuditError::Break(lanner_store::ChainBreak::HashMismatch { .. }))));
}

#[test]
fn a_missing_middle_row_breaks_the_chain() {
    let mut e = export(&store_with_rows());
    e["rows"].as_array_mut().unwrap().remove(1);
    assert!(matches!(verify_export(&e.to_string()), Err(AuditError::Break(lanner_store::ChainBreak::PrevMismatch { .. }))));
}

#[test]
fn not_an_export_is_a_parse_error() {
    assert!(matches!(verify_export("[]"), Err(AuditError::Parse(_))));
}
