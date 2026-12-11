//! wasm32 façade over `lanner-pq` for the browser (quantum-safe confirmation of payee).
//! ABI (same shape as lanner-policy-wasm): the host writes UTF-8 JSON into memory from `alloc`,
//! calls `pq`, and gets back `(ptr << 32) | len` of a UTF-8 JSON reply it must `dealloc`.
//!
//! Request: `{"op": "...", ...}`. Ops:
//! - `keygen {seed}` -> `{publicKey, secretKey}`; the secret key IS the 32-byte seed (FIPS 204 ξ).
//!   No RNG in wasm: the seed comes from `crypto.getRandomValues` in JS.
//! - `sign {secretKey, statement}` -> `{signature}` (deterministic)
//! - `verify {publicKey, statement, signature}` -> `{ok}`
//! - `statementHash {statement}` / `keyHash {publicKey}` -> `{hash}` (keccak256, the anchored values)
//! All byte strings are 0x-hex. `statement` is the lanner-pq `Statement` JSON object
//! (`chainId, payee, payoutWallet, nonce, issuedAt`). Errors: `{"error": "..."}`.

use lanner_pq::{PublicKey, Seed, Signature, SigningKey, Statement, PUBLIC_KEY_LEN, SIGNATURE_LEN};
use serde_json::{json, Value};

fn hx(b: &[u8]) -> String {
    format!("0x{}", hex::encode(b))
}

fn bytes<const N: usize>(v: &Value, k: &str) -> Result<[u8; N], String> {
    let s = v.get(k).and_then(Value::as_str).ok_or(format!("missing {k}"))?;
    let raw = hex::decode(s.strip_prefix("0x").unwrap_or(s)).map_err(|e| format!("{k}: {e}"))?;
    raw.try_into().map_err(|r: Vec<u8>| format!("{k}: expected {N} bytes, got {}", r.len()))
}

fn statement(v: &Value) -> Result<Statement, String> {
    let s = v.get("statement").ok_or("missing statement")?;
    serde_json::from_value(s.clone()).map_err(|e| format!("statement: {e}"))
}

pub fn handle(req: &Value) -> Result<Value, String> {
    match req.get("op").and_then(Value::as_str).unwrap_or("") {
        "keygen" => {
            let seed = bytes::<32>(req, "seed")?;
            let (_, pk) = SigningKey::from_seed(&Seed(seed));
            Ok(json!({ "publicKey": hx(&pk.0), "secretKey": hx(&seed) }))
        }
        "sign" => {
            let (sk, _) = SigningKey::from_seed(&Seed(bytes::<32>(req, "secretKey")?));
            Ok(json!({ "signature": hx(&sk.sign(&statement(req)?).0) }))
        }
        "verify" => {
            let st = statement(req)?;
            let pk = PublicKey(bytes::<PUBLIC_KEY_LEN>(req, "publicKey")?);
            let sig = Signature(bytes::<SIGNATURE_LEN>(req, "signature")?);
            Ok(json!({ "ok": pk.verify(&st, &sig) }))
        }
        "statementHash" => Ok(json!({ "hash": hx(&statement(req)?.hash()) })),
        "keyHash" => Ok(json!({ "hash": hx(&PublicKey(bytes::<PUBLIC_KEY_LEN>(req, "publicKey")?).key_hash()) })),
        op => Err(format!("unknown op {op:?}")),
    }
}

pub fn handle_json(input: &str) -> Value {
    match serde_json::from_str::<Value>(input).map_err(|e| e.to_string()).and_then(|v| handle(&v)) {
        Ok(v) => v,
        Err(e) => json!({ "error": e }),
    }
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr`/`cap` must come from `alloc(cap)` or a reply of this module.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, cap: usize) {
    drop(Vec::from_raw_parts(ptr, 0, cap));
}

/// # Safety
/// `ptr` must point to `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn pq(ptr: *const u8, len: usize) -> u64 {
    let bytes = std::slice::from_raw_parts(ptr, len);
    let out = match std::str::from_utf8(bytes) {
        Ok(s) => handle_json(s),
        Err(e) => json!({ "error": e.to_string() }),
    };
    let reply = out.to_string().into_bytes().into_boxed_slice();
    let n = reply.len();
    let p = Box::into_raw(reply) as *mut u8;
    ((p as u64) << 32) | n as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    pub const KAT_STATEMENT: &str = r#"{"chainId":44005,"payee":"0x1111111111111111111111111111111111111111","payoutWallet":"0x2222222222222222222222222222222222222222","nonce":3,"issuedAt":1765400000000}"#;
    const SEED: &str = "0x0707070707070707070707070707070707070707070707070707070707070707";

    fn call(v: Value) -> Value {
        handle_json(&v.to_string())
    }

    fn st() -> Value {
        serde_json::from_str(KAT_STATEMENT).unwrap()
    }

    #[test]
    fn roundtrip_and_tamper() {
        let kp = call(json!({"op":"keygen","seed":SEED}));
        let sig = call(json!({"op":"sign","secretKey":kp["secretKey"],"statement":st()}))["signature"].clone();
        assert_eq!(call(json!({"op":"verify","publicKey":kp["publicKey"],"statement":st(),"signature":sig}))["ok"], true);
        let mut bad = st();
        bad["payoutWallet"] = json!("0x3333333333333333333333333333333333333333");
        assert_eq!(call(json!({"op":"verify","publicKey":kp["publicKey"],"statement":bad,"signature":sig}))["ok"], false);
        let mut s = sig.as_str().unwrap().to_string();
        let flip = if s.ends_with('0') { '1' } else { '0' };
        s.pop();
        s.push(flip);
        assert_eq!(call(json!({"op":"verify","publicKey":kp["publicKey"],"statement":st(),"signature":s}))["ok"], false);
        assert!(call(json!({"op":"verify","publicKey":"0x00","statement":st(),"signature":sig}))["error"].is_string());
    }

    #[test]
    fn matches_lanner_pq() {
        let statement: Statement = serde_json::from_str(KAT_STATEMENT).unwrap();
        let proof = lanner_pq::Proof::create(&Seed([7; 32]), statement);
        let (kh, sh) = proof.anchor_hashes();
        let kp = call(json!({"op":"keygen","seed":SEED}));
        assert_eq!(kp["publicKey"], hx(&proof.public_key.0));
        assert_eq!(call(json!({"op":"keyHash","publicKey":kp["publicKey"]}))["hash"], hx(&kh));
        assert_eq!(call(json!({"op":"statementHash","statement":st()}))["hash"], hx(&sh));
    }

    /// Known answer shared with frontend/src/pq/pq.test.ts. Regenerate with `-- --nocapture` if lanner-pq changes.
    #[test]
    fn known_answer() {
        let kp = call(json!({"op":"keygen","seed":SEED}));
        let sig = call(json!({"op":"sign","secretKey":kp["secretKey"],"statement":st()}))["signature"].clone();
        let kh = call(json!({"op":"keyHash","publicKey":kp["publicKey"]}))["hash"].clone();
        let sh = call(json!({"op":"statementHash","statement":st()}))["hash"].clone();
        let sigh = hx(&lanner_pq::keccak256(&hex::decode(&sig.as_str().unwrap()[2..]).unwrap()));
        println!("KAT keyHash={kh} statementHash={sh} sigKeccak={sigh}");
        assert_eq!(kh, KAT_KEY_HASH);
        assert_eq!(sh, KAT_STATEMENT_HASH);
        assert_eq!(sigh, KAT_SIG_KECCAK);
    }

    const KAT_KEY_HASH: &str = "0xbe210bfd8691cea81a1f3960179ba192743fa6b40eb9052fce6038472d762282";
    const KAT_STATEMENT_HASH: &str = "0x536cc0173615b65720d7aa9f6b15bac6224559eb4f395c7faf54b00b01b5910f";
    const KAT_SIG_KECCAK: &str = "0x413045c05a4891f13a4254867ffaa553abbfc4748fcc4f6e7959ee0fdcdf1cd1";
}
