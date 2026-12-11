use lanner_pq::*;
use ml_dsa::{EncodedVerifyingKey, MlDsa65};
use proptest::prelude::*;

fn addr(b: u8) -> lanner_types::Address {
    lanner_types::Address([b; 20])
}

fn statement() -> Statement {
    Statement { chain_id: 44005, payee: addr(0xaa), payout_wallet: addr(0xbb), nonce: 3, issued_at: 1_765_400_000_000 }
}

fn facts() -> PayeeFacts {
    PayeeFacts { chain_id: 44005, payee: addr(0xaa), payout_wallet: Some(addr(0xbb)), nonce: 3 }
}

const SEED: [u8; 32] = [7u8; 32];

fn proof() -> Proof {
    Proof::create(&Seed(SEED), statement())
}

fn anchor_for(p: &Proof) -> Anchor {
    let (pq_key_hash, statement_hash) = p.anchor_hashes();
    Anchor { payee: p.statement.payee, pq_key_hash, statement_hash }
}

#[test]
fn statement_bytes_follow_the_spec_layout() {
    let b = statement().to_bytes();
    let expected = [
        b"LANNER-PAYEE-V1".to_vec(),
        44005u64.to_be_bytes().to_vec(),
        vec![0xaa; 20],
        vec![0xbb; 20],
        3u64.to_be_bytes().to_vec(),
        1_765_400_000_000u64.to_be_bytes().to_vec(),
    ]
    .concat();
    assert_eq!(b.to_vec(), expected);
    assert_eq!(b.len(), 79);
    assert_eq!(statement().hash(), keccak256(&expected));
}

#[test]
fn sizes_are_ml_dsa_65() {
    assert_eq!(PUBLIC_KEY_LEN, 1952);
    assert_eq!(SIGNATURE_LEN, 3309);
}

#[test]
fn known_answer_fixed_seed_gives_fixed_public_key() {
    let (_, pk) = SigningKey::from_seed(&Seed(SEED));
    // Golden value; cross_implementation_* below proves it is FIPS 204 and not just self-consistent.
    assert_eq!(hex::encode(pk.key_hash()), KAT_PK_KECCAK);
    let (_, again) = SigningKey::from_seed(&Seed(SEED));
    assert_eq!(pk, again);
}
const KAT_PK_KECCAK: &str = "be210bfd8691cea81a1f3960179ba192743fa6b40eb9052fce6038472d762282";

#[test]
fn cross_implementation_public_key_matches_rustcrypto_ml_dsa() {
    let (_, pk) = SigningKey::from_seed(&Seed(SEED));
    let theirs = ml_dsa::SigningKey::<MlDsa65>::from_seed(&SEED.into());
    assert_eq!(theirs.expanded_key().verifying_key().encode().as_slice(), &pk.0[..]);
}

#[test]
fn cross_implementation_signatures_are_identical_and_verify_both_ways() {
    let p = proof();
    let msg = p.statement.to_bytes();
    let theirs = ml_dsa::SigningKey::<MlDsa65>::from_seed(&SEED.into());
    let their_sig = theirs.expanded_key().sign_deterministic(&msg, b"").unwrap();
    assert_eq!(their_sig.encode().as_slice(), &p.signature.0[..]);
    let vk = ml_dsa::VerifyingKey::<MlDsa65>::decode(&EncodedVerifyingKey::<MlDsa65>::try_from(&p.public_key.0[..]).unwrap());
    assert!(vk.verify_with_context(&msg, b"", &ml_dsa::Signature::<MlDsa65>::decode(&their_sig.encode()).unwrap()));
    assert!(p.public_key.verify(&p.statement, &p.signature));
}

#[test]
fn signing_is_deterministic() {
    assert_eq!(proof().signature, proof().signature);
}

#[test]
fn valid_proof_confirms() {
    let p = proof();
    assert_eq!(check(&p, &anchor_for(&p), &facts()), Ok(()));
}

#[test]
fn tampered_statement_fails_signature() {
    let mut p = proof();
    p.statement.issued_at += 1;
    assert_eq!(check_signature(&p), Err(ProofError::BadSignature));
    // An anchor recomputed for the tampered statement still fails on the signature.
    assert_eq!(check(&p, &anchor_for(&p), &facts()), Err(ProofError::BadSignature));
}

#[test]
fn signature_from_another_key_fails() {
    let mut p = proof();
    p.signature = Proof::create(&Seed([8u8; 32]), statement()).signature;
    assert_eq!(check_signature(&p), Err(ProofError::BadSignature));
}

#[test]
fn rotated_wallet_reports_older_wallet() {
    let p = proof();
    let rotated = PayeeFacts { payout_wallet: Some(addr(0xcc)), nonce: 4, ..facts() };
    assert_eq!(check(&p, &anchor_for(&p), &rotated), Err(ProofError::OlderWallet));
    assert_eq!(ProofError::OlderWallet.to_string(), "post-quantum proof is for an older wallet");
}

#[test]
fn rotated_away_and_back_reports_stale_nonce() {
    let p = proof();
    assert_eq!(check(&p, &anchor_for(&p), &PayeeFacts { nonce: 5, ..facts() }), Err(ProofError::StaleNonce));
}

#[test]
fn facts_mismatches_are_named() {
    let p = proof();
    let a = anchor_for(&p);
    assert_eq!(check(&p, &a, &PayeeFacts { chain_id: 1, ..facts() }), Err(ProofError::WrongChain));
    assert_eq!(check(&p, &a, &PayeeFacts { payee: addr(0x01), ..facts() }), Err(ProofError::WrongPayee));
    assert_eq!(check(&p, &a, &PayeeFacts { payout_wallet: None, ..facts() }), Err(ProofError::NotRegistered));
}

#[test]
fn anchor_mismatches_are_named() {
    let p = proof();
    let a = anchor_for(&p);
    assert_eq!(check(&p, &Anchor { payee: addr(0x01), ..a }, &facts()), Err(ProofError::AnchorPayeeMismatch));
    assert_eq!(check(&p, &Anchor { pq_key_hash: [0; 32], ..a }, &facts()), Err(ProofError::KeyNotAnchored));
    assert_eq!(check(&p, &Anchor { statement_hash: [0; 32], ..a }, &facts()), Err(ProofError::StatementNotAnchored));
}

#[test]
fn malformed_public_key_verifies_nothing() {
    let mut p = proof();
    p.public_key.0 = [0xff; PUBLIC_KEY_LEN];
    assert_eq!(check_signature(&p), Err(ProofError::BadSignature));
}

#[test]
fn proof_json_round_trips_with_camel_case_hex() {
    let p = proof();
    let j = serde_json::to_value(&p).unwrap();
    assert_eq!(j["statement"]["chainId"], 44005);
    assert_eq!(j["statement"]["issuedAt"], 1_765_400_000_000u64);
    assert!(j["publicKey"].as_str().unwrap().starts_with("0x"));
    assert_eq!(j["signature"].as_str().unwrap().len(), 2 + 2 * SIGNATURE_LEN);
    let back: Proof = serde_json::from_value(j).unwrap();
    assert_eq!(back, p);
}

#[test]
fn proof_json_rejects_wrong_lengths_and_unknown_fields() {
    let mut j = serde_json::to_value(proof()).unwrap();
    j["signature"] = "0xabcd".into();
    assert!(serde_json::from_value::<Proof>(j.clone()).unwrap_err().to_string().contains("wrong length"));
    let mut j = serde_json::to_value(proof()).unwrap();
    j["extra"] = 1.into();
    assert!(serde_json::from_value::<Proof>(j).is_err());
}

#[test]
fn seed_debug_is_redacted() {
    assert_eq!(format!("{:?}", Seed(SEED)), "Seed(<redacted>)");
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(24))]
    #[test]
    fn any_single_bit_flip_in_signature_fails(i in 0..SIGNATURE_LEN, bit in 0u8..8) {
        let mut p = proof();
        p.signature.0[i] ^= 1 << bit;
        prop_assert_eq!(check_signature(&p), Err(ProofError::BadSignature));
    }

    #[test]
    fn any_statement_field_change_changes_hash(nonce in any::<u64>(), at in any::<u64>()) {
        let s = Statement { nonce, issued_at: at, ..statement() };
        prop_assume!(s != statement());
        prop_assert_ne!(s.hash(), statement().hash());
    }
}
