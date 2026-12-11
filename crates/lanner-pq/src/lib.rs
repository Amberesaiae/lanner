//! Quantum-safe confirmation of payee (`docs/plan/RUST.md` §3.2).
//!
//! A payee signs one canonical [`Statement`] with ML-DSA-65 (FIPS 204):
//!
//! ```text
//! "LANNER-PAYEE-V1" || chainId (u64 BE) || payee (20 B) || payoutWallet (20 B) || nonce (u64 BE) || issuedAt ms (u64 BE)
//! ```
//!
//! `keccak256(publicKey)` and `keccak256(statement)` are anchored on chain by the payee's wallet
//! (`PayeeProofs.anchor`), which binds the ECDSA half. [`check`] recomputes everything from
//! on-chain facts. It is evidence on top of the registry, not a replacement for it.
//!
//! The ML-DSA implementation is `fips204` (pinned). It has not been independently audited.

use fips204::ml_dsa_65;
use fips204::traits::{KeyGen, SerDes, Signer, Verifier};
use lanner_types::{Address, Millis};
use serde::{Deserialize, Serialize};
use tiny_keccak::{Hasher, Keccak};

pub const DOMAIN: &[u8; 15] = b"LANNER-PAYEE-V1";
pub const STATEMENT_LEN: usize = 15 + 8 + 20 + 20 + 8 + 8;
pub const SEED_LEN: usize = 32;
pub const PUBLIC_KEY_LEN: usize = ml_dsa_65::PK_LEN;
pub const SIGNATURE_LEN: usize = ml_dsa_65::SIG_LEN;
/// FIPS 204 context string. Empty: the statement carries its own domain tag.
const CTX: &[u8] = b"";

pub type Hash32 = [u8; 32];

pub fn keccak256(bytes: &[u8]) -> Hash32 {
    let mut out = [0u8; 32];
    let mut k = Keccak::v256();
    k.update(bytes);
    k.finalize(&mut out);
    out
}

/// What the payee attests: "on `chain_id`, `payee` is paid at `payout_wallet`, as of rotation `nonce`".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Statement {
    pub chain_id: u64,
    pub payee: Address,
    pub payout_wallet: Address,
    /// The registry's `rotationNonce(payee)` when signed.
    pub nonce: u64,
    pub issued_at: Millis,
}

impl Statement {
    pub fn to_bytes(&self) -> [u8; STATEMENT_LEN] {
        let mut b = [0u8; STATEMENT_LEN];
        b[..15].copy_from_slice(DOMAIN);
        b[15..23].copy_from_slice(&self.chain_id.to_be_bytes());
        b[23..43].copy_from_slice(&self.payee.0);
        b[43..63].copy_from_slice(&self.payout_wallet.0);
        b[63..71].copy_from_slice(&self.nonce.to_be_bytes());
        b[71..79].copy_from_slice(&self.issued_at.to_be_bytes());
        b
    }

    pub fn hash(&self) -> Hash32 {
        keccak256(&self.to_bytes())
    }
}

/// The 32-byte ML-DSA seed (FIPS 204 `ξ`). It is the whole secret: back it up, never send it.
pub struct Seed(pub [u8; SEED_LEN]);

impl std::fmt::Debug for Seed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Seed(<redacted>)")
    }
}

#[derive(Clone, PartialEq, Eq)]
pub struct PublicKey(pub [u8; PUBLIC_KEY_LEN]);

#[derive(Clone, PartialEq, Eq)]
pub struct Signature(pub [u8; SIGNATURE_LEN]);

impl std::fmt::Debug for PublicKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "PublicKey(keccak 0x{})", hex::encode(self.key_hash()))
    }
}

impl std::fmt::Debug for Signature {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Signature(0x{}…)", hex::encode(&self.0[..8]))
    }
}

impl PublicKey {
    /// `pqKeyHash` as anchored on chain.
    pub fn key_hash(&self) -> Hash32 {
        keccak256(&self.0)
    }

    /// ML-DSA-65 verification of `sig` over the statement's canonical bytes.
    pub fn verify(&self, statement: &Statement, sig: &Signature) -> bool {
        // try_from_bytes rejects malformed keys; a malformed key verifies nothing.
        ml_dsa_65::PublicKey::try_from_bytes(self.0).is_ok_and(|pk| pk.verify(&statement.to_bytes(), &sig.0, CTX))
    }
}

pub struct SigningKey(ml_dsa_65::PrivateKey);

impl SigningKey {
    /// FIPS 204 `ML-DSA.KeyGen_internal(ξ)`: the same seed always gives the same key pair.
    pub fn from_seed(seed: &Seed) -> (SigningKey, PublicKey) {
        let (pk, sk) = ml_dsa_65::KG::keygen_from_seed(&seed.0);
        (SigningKey(sk), PublicKey(pk.into_bytes()))
    }

    /// Deterministic ML-DSA signing (FIPS 204 §3.4, `rnd = 0^32`): same key and statement, same signature.
    pub fn sign(&self, statement: &Statement) -> Signature {
        match self.0.try_sign_with_seed(&[0u8; 32], &statement.to_bytes(), CTX) {
            Ok(sig) => Signature(sig),
            Err(_) => unreachable!("ML-DSA signing only fails for a context over 255 bytes; CTX is empty"),
        }
    }
}

/// What the payee publishes next to the invite and the receipt.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Proof {
    pub statement: Statement,
    #[serde(with = "hex_bytes")]
    pub public_key: PublicKey,
    #[serde(with = "hex_bytes")]
    pub signature: Signature,
}

impl Proof {
    pub fn create(seed: &Seed, statement: Statement) -> Proof {
        let (sk, public_key) = SigningKey::from_seed(seed);
        let signature = sk.sign(&statement);
        Proof { statement, public_key, signature }
    }

    /// The `(pqKeyHash, statementHash)` pair the payee's wallet anchors.
    pub fn anchor_hashes(&self) -> (Hash32, Hash32) {
        (self.public_key.key_hash(), self.statement.hash())
    }
}

/// The latest `ProofAnchored(payee, pqKeyHash, statementHash, at)` for a payee.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Anchor {
    pub payee: Address,
    pub pq_key_hash: Hash32,
    pub statement_hash: Hash32,
}

/// The registry as it stands now, read from chain.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PayeeFacts {
    pub chain_id: u64,
    pub payee: Address,
    /// `None` when the payee is not registered.
    pub payout_wallet: Option<Address>,
    pub nonce: u64,
}

/// Why a proof does not confirm the payee. Checked in this order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProofError {
    /// The anchor was sent by a different payee wallet than the statement names.
    AnchorPayeeMismatch,
    /// `keccak(publicKey)` is not the anchored key hash.
    KeyNotAnchored,
    /// `keccak(statement)` is not the anchored statement hash.
    StatementNotAnchored,
    BadSignature,
    WrongChain,
    WrongPayee,
    NotRegistered,
    /// The payee rotated since signing: "post-quantum proof is for an older wallet". Re-sign.
    OlderWallet,
    /// Same wallet, but the rotation nonce moved (rotated away and back). Re-sign.
    StaleNonce,
}

impl std::fmt::Display for ProofError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            ProofError::AnchorPayeeMismatch => "the on-chain anchor is from a different payee",
            ProofError::KeyNotAnchored => "the public key does not match the anchored key hash",
            ProofError::StatementNotAnchored => "the statement does not match the anchored statement hash",
            ProofError::BadSignature => "the post-quantum signature does not verify",
            ProofError::WrongChain => "the statement is for a different chain",
            ProofError::WrongPayee => "the statement is for a different payee",
            ProofError::NotRegistered => "the payee is not registered",
            ProofError::OlderWallet => "post-quantum proof is for an older wallet",
            ProofError::StaleNonce => "post-quantum proof predates the latest wallet rotation",
        })
    }
}

impl std::error::Error for ProofError {}

/// Signature only: the proof is internally consistent. Says nothing about the chain.
pub fn check_signature(proof: &Proof) -> Result<(), ProofError> {
    if proof.public_key.verify(&proof.statement, &proof.signature) {
        Ok(())
    } else {
        Err(ProofError::BadSignature)
    }
}

/// The current registry agrees with what was signed.
pub fn check_facts(statement: &Statement, facts: &PayeeFacts) -> Result<(), ProofError> {
    if statement.chain_id != facts.chain_id {
        return Err(ProofError::WrongChain);
    }
    if statement.payee != facts.payee {
        return Err(ProofError::WrongPayee);
    }
    let Some(wallet) = facts.payout_wallet else { return Err(ProofError::NotRegistered) };
    if statement.payout_wallet != wallet {
        return Err(ProofError::OlderWallet);
    }
    if statement.nonce != facts.nonce {
        return Err(ProofError::StaleNonce);
    }
    Ok(())
}

/// Full check (RUST.md §3.2 step 5): anchored hashes, ML-DSA signature, then today's registry.
pub fn check(proof: &Proof, anchor: &Anchor, facts: &PayeeFacts) -> Result<(), ProofError> {
    if anchor.payee != proof.statement.payee {
        return Err(ProofError::AnchorPayeeMismatch);
    }
    let (key_hash, statement_hash) = proof.anchor_hashes();
    if key_hash != anchor.pq_key_hash {
        return Err(ProofError::KeyNotAnchored);
    }
    if statement_hash != anchor.statement_hash {
        return Err(ProofError::StatementNotAnchored);
    }
    check_signature(proof)?;
    check_facts(&proof.statement, facts)
}

/// `0x`-hex (de)serialisation for the fixed-size byte newtypes.
mod hex_bytes {
    use serde::{de, Deserialize, Deserializer, Serializer};

    pub trait Bytes: Sized {
        fn bytes(&self) -> &[u8];
        fn from_vec(v: Vec<u8>) -> Option<Self>;
    }
    impl Bytes for super::PublicKey {
        fn bytes(&self) -> &[u8] {
            &self.0
        }
        fn from_vec(v: Vec<u8>) -> Option<Self> {
            v.try_into().ok().map(super::PublicKey)
        }
    }
    impl Bytes for super::Signature {
        fn bytes(&self) -> &[u8] {
            &self.0
        }
        fn from_vec(v: Vec<u8>) -> Option<Self> {
            v.try_into().ok().map(super::Signature)
        }
    }

    pub fn serialize<T: Bytes, S: Serializer>(v: &T, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(&format_args!("0x{}", hex::encode(v.bytes())))
    }

    pub fn deserialize<'de, T: Bytes, D: Deserializer<'de>>(d: D) -> Result<T, D::Error> {
        let s = <std::borrow::Cow<'de, str>>::deserialize(d)?;
        let h = s.strip_prefix("0x").ok_or_else(|| de::Error::custom("expected 0x-prefixed hex"))?;
        let v = hex::decode(h).map_err(de::Error::custom)?;
        let n = v.len();
        T::from_vec(v).ok_or_else(|| de::Error::custom(format!("wrong length: {n} bytes")))
    }
}
