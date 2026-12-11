//! The bindings match the pinned ABIs, and revert data decodes to the codes the TS app uses.

use alloy_primitives::{keccak256, Address, FixedBytes, U256};
use alloy_sol_types::{SolCall, SolError, SolEvent};
use lanner_abi::*;
use lanner_types::RevertCode;
use serde_json::Value;

fn abi(name: &str) -> Vec<Value> {
    let path = format!("{}/abi/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str::<Value>(&std::fs::read_to_string(path).unwrap()).unwrap().as_array().unwrap().clone()
}

/// `name(type,type)` for an ABI item, tuples expanded, as Solidity hashes it.
fn signature(item: &Value) -> String {
    fn ty(p: &Value) -> String {
        let t = p["type"].as_str().unwrap();
        match t.strip_prefix("tuple") {
            Some(suffix) => format!("({}){suffix}", p["components"].as_array().unwrap().iter().map(ty).collect::<Vec<_>>().join(",")),
            None => t.to_owned(),
        }
    }
    format!("{}({})", item["name"].as_str().unwrap(), item["inputs"].as_array().unwrap().iter().map(ty).collect::<Vec<_>>().join(","))
}

fn selectors(file: &str, kind: &str) -> Vec<[u8; 4]> {
    let mut v: Vec<[u8; 4]> = abi(file).iter().filter(|i| i["type"] == kind).map(|i| keccak256(signature(i))[..4].try_into().unwrap()).collect();
    v.sort();
    v
}

fn sorted(s: &[[u8; 4]]) -> Vec<[u8; 4]> {
    let mut v = s.to_vec();
    v.sort();
    v
}

#[test]
fn every_function_and_error_in_the_pinned_abis_is_bound() {
    use IdentityRegistry::*;
    use PayeeRegistry::*;
    use SpritePayRouter::*;
    assert_eq!(sorted(SpritePayRouterCalls::SELECTORS), selectors("SpritePayRouter", "function"));
    assert_eq!(sorted(SpritePayRouterErrors::SELECTORS), selectors("SpritePayRouter", "error"));
    assert_eq!(sorted(PayeeRegistryCalls::SELECTORS), selectors("PayeeRegistry", "function"));
    assert_eq!(sorted(PayeeRegistryErrors::SELECTORS), selectors("PayeeRegistry", "error"));
    assert_eq!(sorted(IdentityRegistryCalls::SELECTORS), selectors("IdentityRegistry", "function"));
    assert_eq!(sorted(IdentityRegistryErrors::SELECTORS), selectors("IdentityRegistry", "error"));
    assert_eq!(selectors("SpritePayRouter", "function").len(), 14);
    assert_eq!(selectors("PayeeRegistry", "function").len(), 14);
}

#[test]
fn the_calls_and_events_the_app_uses_have_the_signatures_viem_ts_uses() {
    assert_eq!(SpritePayRouter::payCall::SIGNATURE, "pay(address,bytes32,address,uint256)");
    let set_intent = abi("SpritePayRouter").into_iter().find(|i| i["name"] == "setIntent").unwrap();
    assert_eq!(SpritePayRouter::setIntentCall::SIGNATURE, signature(&set_intent));
    assert_eq!(SpritePayRouter::isPaidCall::SIGNATURE, "isPaid(address,bytes32)");
    assert_eq!(PayeeRegistry::payoutWalletOfCall::SIGNATURE, "payoutWalletOf(address)");
    // The four events viem.ts parses with parseAbiItem.
    assert_eq!(PayeeRegistry::Registered::SIGNATURE, "Registered(address,address)");
    assert_eq!(PayeeRegistry::Rotated::SIGNATURE, "Rotated(address,address,address)");
    assert_eq!(PayeeRegistry::RecoveryFinalized::SIGNATURE, "RecoveryFinalized(address,address)");
    assert_eq!(SpritePayRouter::Paid::SIGNATURE, "Paid(bytes32,address,address,uint256,address)");
    assert_eq!(SpritePayRouter::Paid::SIGNATURE_HASH, keccak256("Paid(bytes32,address,address,uint256,address)"));
    assert_eq!(IERC20::Transfer::SIGNATURE_HASH, keccak256("Transfer(address,address,uint256)"));
}

#[test]
fn pay_encodes_like_solidity() {
    let call = SpritePayRouter::payCall {
        owner: Address::repeat_byte(0x11),
        invoiceId: FixedBytes::from_slice(&{
            let mut b = [0u8; 32];
            b[..5].copy_from_slice(b"INV-1");
            b
        }),
        payee: Address::repeat_byte(0x22),
        amount: U256::from(1_250_000u64),
    };
    let data = call.abi_encode();
    assert_eq!(&data[..4], &keccak256("pay(address,bytes32,address,uint256)")[..4]);
    assert_eq!(data.len(), 4 + 4 * 32);
    assert_eq!(SpritePayRouter::payCall::abi_decode(&data).unwrap(), call);
}

#[test]
fn every_known_contract_error_decodes_to_its_revert_code() {
    use IdentityRegistry::*;
    use PayeeRegistry::*;
    use SpritePayRouter::*;
    let cases: Vec<(Vec<u8>, &str)> = vec![
        (IntentNotFound {}.abi_encode(), "IntentNotFound"),
        (IntentExpired {}.abi_encode(), "IntentExpired"),
        (NotAuthorized {}.abi_encode(), "NotAuthorized"),
        (OwnerPaused {}.abi_encode(), "OwnerPaused"),
        (PayeeNotRegistered {}.abi_encode(), "PayeeNotRegistered"),
        (ZeroAmount {}.abi_encode(), "ZeroAmount"),
        (ExceedsPerInvoiceCap { amount: U256::from(5), cap: U256::from(4) }.abi_encode(), "ExceedsPerInvoiceCap"),
        (ExceedsDailyCap { amount: U256::from(5), remaining: U256::from(1) }.abi_encode(), "ExceedsDailyCap"),
        (InvoiceAlreadyPaid {}.abi_encode(), "InvoiceAlreadyPaid"),
        (TransferFailed {}.abi_encode(), "TransferFailed"),
        (SpritePayRouter::ZeroAddress {}.abi_encode(), "ZeroAddress"),
        (PayeeNotApproved {}.abi_encode(), "PayeeNotApproved"),
        (AlreadyRegistered {}.abi_encode(), "AlreadyRegistered"),
        (NotRegistered {}.abi_encode(), "NotRegistered"),
        (InvalidSignature {}.abi_encode(), "InvalidSignature"),
        (NoPendingRecovery {}.abi_encode(), "NoPendingRecovery"),
        (NotCurrentWallet {}.abi_encode(), "NotCurrentWallet"),
        (NotPayee {}.abi_encode(), "NotPayee"),
        (RecoveryPending {}.abi_encode(), "RecoveryPending"),
        (AgentNotFound {}.abi_encode(), "AgentNotFound"),
    ];
    for (data, name) in &cases {
        assert_eq!(decode_revert(data).name().as_deref(), Some(*name));
        assert_eq!(revert_code(data), Some(RevertCode::from_name(name)), "{name}");
    }
    // RecoveryTooEarly carries an argument; build it from the ABI so the test needn't know its name.
    let item = abi("PayeeRegistry").into_iter().find(|i| i["name"] == "RecoveryTooEarly").unwrap();
    let mut data = keccak256(signature(&item))[..4].to_vec();
    data.extend(std::iter::repeat_n([0u8; 32], item["inputs"].as_array().unwrap().len()).flatten());
    assert_eq!(revert_code(&data), Some(RevertCode::RecoveryTooEarly));
    assert_eq!(cases.len() + 1, KNOWN_REVERTS.len());
}

#[test]
fn router_errors_keep_their_arguments() {
    let data = SpritePayRouter::ExceedsPerInvoiceCap { amount: U256::from(7), cap: U256::from(3) }.abi_encode();
    match decode_revert(&data) {
        Decoded::Router(SpritePayRouter::SpritePayRouterErrors::ExceedsPerInvoiceCap(e)) => assert_eq!((e.amount, e.cap), (U256::from(7), U256::from(3))),
        other => panic!("{other:?}"),
    }
}

#[test]
fn token_reverts_map_like_translate_error() {
    let reason = |s: &str| alloy_sol_types::Revert { reason: s.into() }.abi_encode();
    // MockERC20: require(..., "allowance") / require(..., "balance").
    assert_eq!(revert_code(&reason("allowance")), Some(RevertCode::InsufficientAllowance));
    assert_eq!(revert_code(&reason("balance")), Some(RevertCode::InsufficientBalance));
    assert_eq!(revert_code(&reason("ERC20: transfer amount exceeds balance")), Some(RevertCode::InsufficientBalance));
    assert_eq!(revert_code(&reason("ERC20: insufficient ALLOWANCE")), Some(RevertCode::InsufficientAllowance));
    let oz = IERC20Errors::ERC20InsufficientAllowance { spender: Address::ZERO, allowance: U256::ZERO, needed: U256::from(1) }.abi_encode();
    assert_eq!(revert_code(&oz), Some(RevertCode::InsufficientAllowance));
    let oz = IERC20Errors::ERC20InsufficientBalance { sender: Address::ZERO, balance: U256::ZERO, needed: U256::from(1) }.abi_encode();
    assert_eq!(revert_code(&oz), Some(RevertCode::InsufficientBalance));
}

#[test]
fn unknown_reverts_are_none() {
    assert_eq!(revert_code(&PayeeRegistry::Reentrancy {}.abi_encode()), None, "Reentrancy is not in REVERTS");
    assert_eq!(revert_code(&alloy_sol_types::Revert { reason: "nope".into() }.abi_encode()), None);
    assert_eq!(decode_revert(&alloy_sol_types::Panic { code: U256::from(0x11) }.abi_encode()), Decoded::Panic(0x11));
    assert_eq!(revert_code(&[]), None);
    assert_eq!(revert_code(&[1, 2, 3, 4]), None);
}
