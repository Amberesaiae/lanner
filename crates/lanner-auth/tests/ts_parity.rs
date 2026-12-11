//! Parity with the real TypeScript: `session.ts` (vendored, unmodified) and viem's SIWE/personal_sign.
//! Needs node >= 22.18 and `npm ci` in tests/ref (viem).

mod common;
use common::*;
use lanner_auth::siwe::{recover_personal, SiweMessage};
use lanner_auth::*;
use serde_json::{json, Value};
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

fn script(name: &str) -> String { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/ref").join(name).to_str().unwrap().into() }

/// One JSON command per line in, one JSON result per line out.
fn node(script_name: &str, cmds: &[Value]) -> Vec<Value> {
    let ref_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/ref");
    assert!(ref_dir.join("node_modules/viem").exists(), "run `npm ci` in {}", ref_dir.display());
    let mut c = Command::new("node").arg(script(script_name)).current_dir(&ref_dir)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().expect("node is required");
    let input: String = cmds.iter().map(|c| format!("{c}\n")).collect();
    c.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
    let out = c.wait_with_output().unwrap();
    assert!(out.status.success(), "node failed:\n{}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8(out.stdout).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
}

const SECRET: &str = "0123456789abcdef0123456789abcdef";
fn keys() -> SessionKeys { SessionKeys::new(vec![SECRET.as_bytes().to_vec()]).unwrap() }

fn sessions() -> Vec<Session> {
    [(T0 / 1000 + SESSION_TTL_S, 44005), (1, 1), (2_000_000_000, 44005), (4_102_444_800, 0)]
        .into_iter()
        .map(|(exp, chain_id)| Session { address: format!("0x{}", "9f".repeat(20)), chain_id, exp })
        .collect()
}

#[test]
fn session_tokens_are_byte_identical_to_session_ts() {
    let ss = sessions();
    let cmds: Vec<Value> = ss.iter().map(|s| json!({"op":"sign","session":{"address":s.address,"chainId":s.chain_id,"exp":s.exp},"key":SECRET})).collect();
    for (s, ts) in ss.iter().zip(node("session.mjs", &cmds)) {
        assert_eq!(ts.as_str().unwrap(), s.sign(&keys()));
    }
}

#[test]
fn ts_verifies_rust_tokens_and_rust_verifies_ts_tokens_and_both_reject_the_same_bad_ones() {
    let now = T0;
    let live = sessions();
    let mut tokens: Vec<String> = live.iter().map(|s| s.sign(&keys())).collect();
    let good = tokens[0].clone();
    let (body, mac) = good.split_once('.').unwrap();
    let flip = |s: &str| format!("{}{}", if s.starts_with('A') { "B" } else { "A" }, &s[1..]);
    tokens.extend([
        format!("{}.{mac}", flip(body)),
        format!("{body}.{}", flip(mac)),
        body.to_string(),
        String::new(),
        format!("{body}."),
        "garbage".into(),
        // signed with a different key
        Session { address: live[0].address.clone(), chain_id: 44005, exp: live[0].exp }.sign(&SessionKeys::new(vec![b"zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz".to_vec()]).unwrap()),
        // upper-case address, validly signed
        Session { address: format!("0x{}", "AB".repeat(20)), chain_id: 44005, exp: live[0].exp }.sign(&keys()),
    ]);
    let cmds: Vec<Value> = tokens.iter().map(|t| json!({"op":"verify","token":t,"key":SECRET,"now":now})).collect();
    let ts = node("session.mjs", &cmds);
    for (t, ts) in tokens.iter().zip(ts) {
        let rust = Session::verify(t, &keys(), now).map(|s| json!({"address":s.address,"chainId":s.chain_id,"exp":s.exp}));
        assert_eq!(rust.unwrap_or(Value::Null), ts, "token {t}");
    }
    // expiry boundary: exp*1000 > now
    let t = Session { exp: 1000, ..live[0].clone() }.sign(&keys());
    let cmds = [json!({"op":"verify","token":t,"key":SECRET,"now":999_999}), json!({"op":"verify","token":t,"key":SECRET,"now":1_000_000})];
    let ts = node("session.mjs", &cmds);
    assert_eq!((ts[0].is_null(), ts[1].is_null()), (false, true));
    assert_eq!((Session::verify(&t, &keys(), 999_999).is_some(), Session::verify(&t, &keys(), 1_000_000).is_some()), (true, false));
}

#[test]
fn known_difference_ts_accepts_a_token_with_a_third_segment_rust_does_not() {
    let t = format!("{}.ignored", sessions()[0].sign(&keys()));
    let ts = node("session.mjs", &[json!({"op":"verify","token":t,"key":SECRET,"now":T0})]);
    assert!(!ts[0].is_null(), "session.ts destructures [body, mac] and ignores the rest");
    assert_eq!(Session::verify(&t, &keys(), T0), None);
}

fn params(addr: &str, nonce: &str, extra: Value) -> Value {
    let mut p = json!({"address": addr, "chainId": 44005, "domain": DOMAIN, "nonce": nonce, "uri": format!("https://{DOMAIN}/login"), "version": "1", "issuedAt": T0});
    p.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    p
}

#[test]
fn rust_parses_what_viem_writes_and_agrees_on_every_field() {
    let addr = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
    let variants = [
        json!({}),
        json!({"statement": "Sign in to Lanner."}),
        json!({"expirationTime": T0 + 600_000, "notBefore": T0 - 1000}),
        json!({"requestId": "req-42", "resources": ["https://a.example/x", "ipfs://bafy"], "statement": "Hi"}),
        json!({"scheme": "https"}),
    ];
    let cmds: Vec<Value> = variants.iter().enumerate().map(|(i, v)| json!({"op":"create","p": params(addr, &format!("nonce{i}abcdefgh"), v.clone())})).collect();
    let texts = node("viem.mjs", &cmds);
    let parsed = node("viem.mjs", &texts.iter().map(|t| json!({"op":"parse","message":t})).collect::<Vec<_>>());
    for (text, v) in texts.iter().zip(parsed) {
        let text = text.as_str().unwrap();
        let m = SiweMessage::parse(text).unwrap_or_else(|e| panic!("{e}: {text}"));
        assert_eq!(m.to_text(), text, "re-render is byte-identical to viem's text");
        assert_eq!(v["address"], m.address);
        assert_eq!(v["domain"], m.domain);
        assert_eq!(v["nonce"], m.nonce);
        assert_eq!(v["chainId"], m.chain_id);
        assert_eq!(v["uri"], m.uri);
        assert_eq!(v["statement"].as_str().map(str::to_string), m.statement);
        assert_eq!(v["requestId"].as_str().map(str::to_string), m.request_id);
        assert_eq!(v["scheme"].as_str().map(str::to_string), m.scheme);
        let ms = |k: &str| v[k].as_str().map(|s| lanner_auth::siwe::parse_time_ms(s).unwrap());
        assert_eq!(ms("issuedAt"), Some(T0 as i64));
        assert_eq!(ms("expirationTime"), m.expiration_time.as_deref().map(|s| lanner_auth::siwe::parse_time_ms(s).unwrap()));
        assert_eq!(v["resources"].as_array().map(|a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect::<Vec<_>>()).unwrap_or_default(), m.resources);
    }
}

#[test]
fn viem_signatures_recover_in_rust_and_rust_signatures_recover_in_viem() {
    let pk = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
    let msgs = ["hello", "", "multi\nline ✓ é 😀", &"x".repeat(1500)];
    let signed = node("viem.mjs", &msgs.iter().map(|m| json!({"op":"sign","pk":pk,"message":m})).collect::<Vec<_>>());
    for (m, s) in msgs.iter().zip(&signed) {
        let rec = recover_personal(m, s["signature"].as_str().unwrap()).unwrap();
        assert_eq!(rec, s["address"].as_str().unwrap().to_ascii_lowercase(), "viem sig over {m:?}");
    }
    let k = TestKey::random();
    let sigs: Vec<String> = msgs.iter().map(|m| k.sign(m)).collect();
    let recs = node("viem.mjs", &msgs.iter().zip(&sigs).map(|(m, s)| json!({"op":"recover","message":m,"signature":s})).collect::<Vec<_>>());
    for r in recs {
        assert_eq!(r.as_str().unwrap().to_ascii_lowercase(), k.address(), "viem recovers Rust signature");
    }
}

#[test]
fn full_login_with_a_viem_built_message_signed_by_viem() {
    let pk = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
    let nonces = MemNonceStore::new();
    let nonce = nonces.issue(T0, NONCE_TTL_MS);
    let msg = node("viem.mjs", &[json!({"op":"create","p": params("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", &nonce, json!({"statement":"Sign in to Lanner.","expirationTime": T0 + 600_000}))})]).remove(0);
    let msg = msg.as_str().unwrap();
    let sig = node("viem.mjs", &[json!({"op":"sign","pk":pk,"message":msg})]).remove(0)["signature"].as_str().unwrap().to_string();
    let (s, _) = verify_login(&nonces, msg, &sig, &VerifyOptions { domain: DOMAIN, chain_id: CHAIN }, &keys(), T0 + 5000).unwrap();
    assert_eq!(s.address, "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266".to_ascii_lowercase());
}
