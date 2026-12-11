mod common;
use common::*;
use lanner_auth::siwe::{checksum_address, parse_time_ms, recover_personal, SiweError, SiweMessage};
use lanner_auth::*;

fn keys() -> SessionKeys { SessionKeys::new(vec![b"0123456789abcdef0123456789abcdef".to_vec()]).unwrap() }
fn opts() -> VerifyOptions<'static> { VerifyOptions { domain: DOMAIN, chain_id: CHAIN } }

/// A fresh nonce store, a fresh random key, and a signed login at T0.
struct Login { nonces: MemNonceStore, key: TestKey, nonce: String }
fn login() -> Login {
    let nonces = MemNonceStore::new();
    let nonce = nonces.issue(T0, NONCE_TTL_MS);
    Login { nonces, key: TestKey::random(), nonce }
}
impl Login {
    fn msg(&self) -> Msg<'_> {
        Msg { address: "", domain: DOMAIN, chain: CHAIN, nonce: &self.nonce, issued_at: T0, expires_at: None, not_before: None, statement: Some("Sign in to Lanner.") }
    }
    fn text(&self, m: Msg<'_>) -> String { Msg { address: &self.key.checksum_address(), ..m }.text() }
    fn verify(&self, text: &str, sig: &str, now: u64) -> Result<(Session, String), AuthError> {
        verify_login(&self.nonces, text, sig, &opts(), &keys(), now)
    }
}

// ---- known vectors ----

#[test]
fn hardhat_account_zero_derives_the_published_address() {
    let k = TestKey::from_hex("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
    assert_eq!(k.checksum_address(), "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
}

#[test]
fn eip55_vectors_from_the_spec() {
    for a in ["0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB", "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb"] {
        let bytes: Vec<u8> = (0..20).map(|i| u8::from_str_radix(&a[2 + 2 * i..4 + 2 * i], 16).unwrap()).collect();
        assert_eq!(checksum_address(bytes.as_slice().try_into().unwrap()), a);
    }
}

#[test]
fn time_parser_matches_known_epochs() {
    assert_eq!(parse_time_ms("2024-01-01T00:00:00.000Z"), Some(1_704_067_200_000));
    assert_eq!(parse_time_ms("1970-01-01T00:00:00Z"), Some(0));
    assert_eq!(parse_time_ms("2024-02-29T12:34:56.789Z"), Some(1_709_210_096_789));
    assert_eq!(parse_time_ms("2024-01-01T02:00:00.5+02:00"), Some(1_704_067_200_500));
    assert_eq!(parse_time_ms("2023-02-29T00:00:00Z"), None);
    assert_eq!(parse_time_ms("2024-13-01T00:00:00Z"), None);
    assert_eq!(parse_time_ms("2024-01-01 00:00:00Z"), None);
    assert_eq!(parse_time_ms("2024-01-01T00:00:00"), None);
    for ms in [0u64, T0, T0 + 123, 4_102_444_800_000] {
        assert_eq!(parse_time_ms(&iso(ms)), Some(ms as i64));
    }
}

// ---- sign-in ----

#[test]
fn valid_sign_in_with_a_local_key_returns_a_verifiable_session() {
    let l = login();
    let text = l.text(l.msg());
    let sig = l.key.sign(&text);
    let (s, token) = l.verify(&text, &sig, T0 + 1000).unwrap();
    assert_eq!(s.address, l.key.address(), "session address is the lower-case signer");
    assert_eq!(s.address, s.address.to_ascii_lowercase());
    assert_eq!(s.chain_id, CHAIN);
    assert_eq!(s.exp, (T0 + 1000) / 1000 + SESSION_TTL_S);
    assert_eq!(Session::verify(&token, &keys(), T0 + 2000), Some(s));
}

#[test]
fn recovery_accepts_v_as_0_or_1_too() {
    let k = TestKey::random();
    let sig = k.sign("hello");
    let mut raw = sig.clone();
    let v = u8::from_str_radix(&sig[130..], 16).unwrap() - 27;
    raw.replace_range(130.., &format!("{v:02x}"));
    assert_eq!(recover_personal("hello", &sig), Some(k.address()));
    assert_eq!(recover_personal("hello", &raw), Some(k.address()));
    assert_ne!(recover_personal("hello!", &sig), Some(k.address()));
}

#[test]
fn replayed_nonce_is_rejected() {
    let l = login();
    let text = l.text(l.msg());
    let sig = l.key.sign(&text);
    l.verify(&text, &sig, T0 + 1).unwrap();
    let err = l.verify(&text, &sig, T0 + 2).unwrap_err();
    assert_eq!(err, AuthError::Unauthorized("This sign-in request expired or was already used."));
    assert_eq!(err.status(), 401);
}

#[test]
fn unknown_nonce_is_rejected() {
    let l = login();
    let text = l.text(Msg { nonce: "neverIssued123", ..l.msg() });
    let sig = l.key.sign(&text);
    assert_eq!(l.verify(&text, &sig, T0).unwrap_err(), AuthError::Unauthorized("This sign-in request expired or was already used."));
}

#[test]
fn nonce_past_its_ttl_is_rejected() {
    let l = login();
    let text = l.text(l.msg());
    let sig = l.key.sign(&text);
    let err = l.verify(&text, &sig, T0 + NONCE_TTL_MS).unwrap_err();
    assert_eq!(err, AuthError::Unauthorized("This sign-in request expired or was already used."));
}

#[test]
fn wrong_domain_is_rejected_and_does_not_burn_the_nonce() {
    let l = login();
    let bad = l.text(Msg { domain: "evil.example", ..l.msg() });
    assert_eq!(l.verify(&bad, &l.key.sign(&bad), T0).unwrap_err(), AuthError::Unauthorized("Signed for a different site."));
    // domain is checked before the nonce is burned, so the real login still works
    let good = l.text(l.msg());
    l.verify(&good, &l.key.sign(&good), T0).unwrap();
}

#[test]
fn wrong_chain_is_rejected_and_does_not_burn_the_nonce() {
    let l = login();
    let bad = l.text(Msg { chain: 1, ..l.msg() });
    assert_eq!(l.verify(&bad, &l.key.sign(&bad), T0).unwrap_err(), AuthError::Unauthorized("Signed for a different network."));
    let good = l.text(l.msg());
    l.verify(&good, &l.key.sign(&good), T0).unwrap();
}

#[test]
fn expired_message_is_rejected() {
    let l = login();
    let text = l.text(Msg { expires_at: Some(T0 + 60_000), ..l.msg() });
    let sig = l.key.sign(&text);
    assert_eq!(l.verify(&text, &sig, T0 + 60_000).unwrap_err(), AuthError::Unauthorized("The signature does not match."));
    // one millisecond earlier it was fine, on a fresh nonce
    let l2 = login();
    let t2 = l2.text(Msg { expires_at: Some(T0 + 60_000), ..l2.msg() });
    l2.verify(&t2, &l2.key.sign(&t2), T0 + 59_999).unwrap();
}

#[test]
fn not_yet_valid_message_is_rejected() {
    let l = login();
    let text = l.text(Msg { not_before: Some(T0 + 5_000), ..l.msg() });
    let sig = l.key.sign(&text);
    assert_eq!(l.verify(&text, &sig, T0 + 4_999).unwrap_err(), AuthError::Unauthorized("The signature does not match."));
}

#[test]
fn signature_from_another_key_is_rejected_and_the_nonce_is_burned() {
    let l = login();
    let text = l.text(l.msg());
    let forged = TestKey::random().sign(&text);
    assert_eq!(l.verify(&text, &forged, T0).unwrap_err(), AuthError::Unauthorized("The signature does not match."));
    // burn-first, as in auth.ts: the honest signature on the same nonce is now dead
    assert_eq!(l.verify(&text, &l.key.sign(&text), T0).unwrap_err(), AuthError::Unauthorized("This sign-in request expired or was already used."));
}

#[test]
fn message_edited_after_signing_is_rejected() {
    let l = login();
    let text = l.text(l.msg());
    let sig = l.key.sign(&text);
    let edited = text.replace("Sign in to Lanner.", "Send all funds.");
    assert_eq!(l.verify(&edited, &sig, T0).unwrap_err(), AuthError::Unauthorized("The signature does not match."));
}

#[test]
fn claiming_someone_elses_address_is_rejected() {
    let l = login();
    let victim = TestKey::random().checksum_address();
    let text = Msg { address: &victim, ..l.msg() }.text();
    assert_eq!(l.verify(&text, &l.key.sign(&text), T0).unwrap_err(), AuthError::Unauthorized("The signature does not match."));
}

#[test]
fn malformed_input_is_a_400() {
    let l = login();
    let text = l.text(l.msg());
    let sig = l.key.sign(&text);
    let bad_req = AuthError::BadRequest("Send { message, signature }.");
    assert_eq!(l.verify(&text, "0x", T0).unwrap_err(), bad_req);
    assert_eq!(l.verify(&text, "deadbeef", T0).unwrap_err(), bad_req);
    assert_eq!(l.verify(&text, "0xzz", T0).unwrap_err(), bad_req);
    assert_eq!(l.verify(&"x".repeat(2001), &sig, T0).unwrap_err(), bad_req);
    assert_eq!(l.verify("hello world", &sig, T0).unwrap_err(), AuthError::BadRequest("Not a sign-in message."));
    assert_eq!(AuthError::BadRequest("x").status(), 400);
    // a 65-byte-less hex signature is a 401, not a 400 (it passed the shape check)
    assert_eq!(l.verify(&text, "0xabcd", T0).unwrap_err(), AuthError::Unauthorized("The signature does not match."));
}

#[test]
fn nonce_is_consumed_exactly_once_under_contention() {
    let store = MemNonceStore::new();
    let n = store.issue(T0, NONCE_TTL_MS);
    let wins: usize = std::thread::scope(|s| {
        let hs: Vec<_> = (0..16).map(|_| s.spawn(|| store.consume(&n, T0 + 1))).collect();
        hs.into_iter().map(|h| h.join().unwrap() as usize).sum()
    });
    assert_eq!(wins, 1);
}

#[test]
fn issued_nonces_are_alnum_32_and_distinct() {
    let store = MemNonceStore::new();
    let ns: std::collections::HashSet<_> = (0..200).map(|_| store.issue(T0, NONCE_TTL_MS)).collect();
    assert_eq!(ns.len(), 200);
    assert!(ns.iter().all(|n| n.len() == 32 && n.bytes().all(|b| b.is_ascii_alphanumeric())));
}

// ---- EIP-4361 parser ----

fn base() -> String {
    let k = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
    Msg { address: k, domain: DOMAIN, chain: CHAIN, nonce: "abcdefgh12345678", issued_at: T0, expires_at: None, not_before: None, statement: Some("Sign in.") }.text()
}

#[test]
fn parse_round_trips_every_optional_field() {
    let text = format!(
        "https://{DOMAIN} wants you to sign in with your Ethereum account:\n0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266\n\nSign in.\n\nURI: https://{DOMAIN}/login\nVersion: 1\nChain ID: 44005\nNonce: abcdefgh12345678\nIssued At: 2024-01-01T00:00:00.000Z\nExpiration Time: 2024-01-02T00:00:00.000Z\nNot Before: 2023-12-31T00:00:00.000Z\nRequest ID: req-1\nResources:\n- https://a.example/\n- ipfs://b"
    );
    let m = SiweMessage::parse(&text).unwrap();
    assert_eq!((m.scheme.as_deref(), m.domain.as_str(), m.chain_id), (Some("https"), DOMAIN, 44005));
    assert_eq!(m.statement.as_deref(), Some("Sign in."));
    assert_eq!(m.resources, ["https://a.example/", "ipfs://b"]);
    assert_eq!(m.request_id.as_deref(), Some("req-1"));
    assert_eq!(m.to_text(), text);
}

#[test]
fn parse_handles_no_statement() {
    let text = format!("{DOMAIN} wants you to sign in with your Ethereum account:\n0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266\n\n\nURI: https://{DOMAIN}\nVersion: 1\nChain ID: 1\nNonce: abcdefgh\nIssued At: 2024-01-01T00:00:00Z");
    let m = SiweMessage::parse(&text).unwrap();
    assert_eq!(m.statement, None);
    assert_eq!(m.to_text(), text);
}

#[test]
fn parse_rejects_malformed_messages() {
    let ok = base();
    assert!(SiweMessage::parse(&ok).is_ok());
    let cases: Vec<(&str, String)> = vec![
        ("trailing newline", format!("{ok}\n")),
        ("trailing text", format!("{ok}\nExtra: 1")),
        ("version 2", ok.replace("Version: 1", "Version: 2")),
        ("short nonce", ok.replace("abcdefgh12345678", "abc")),
        ("non-alnum nonce", ok.replace("abcdefgh12345678", "abcdefgh-123")),
        ("lowercase header", ok.replace("wants you", "wants YOU")),
        ("bad checksum", ok.replace("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", "0xf39fd6e51aad88F6F4ce6aB8827279cffFb92266")),
        ("short address", ok.replace("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", "0xf39F")),
        ("chain id letters", ok.replace("Chain ID: 44005", "Chain ID: 44x05")),
        ("chain id overflow", ok.replace("Chain ID: 44005", "Chain ID: 99999999999999999999999")),
        ("no URI", ok.replace("URI: https://lanner.example\n", "")),
        ("fields out of order", ok.replace("Version: 1\nChain ID: 44005", "Chain ID: 44005\nVersion: 1")),
        ("bad issued at", ok.replace("2024-01-01T00:00:00.000Z", "yesterday")),
        ("domain with path", ok.replacen("lanner.example wants", "lanner.example/x wants", 1)),
        ("windows newlines", ok.replace('\n', "\r\n")),
        ("empty", String::new()),
    ];
    for (name, text) in cases {
        assert!(matches!(SiweMessage::parse(&text), Err(SiweError::Parse(_))), "{name} should not parse");
    }
}

// ---- sessions ----

fn sess(exp: u64) -> Session { Session { address: format!("0x{}", "ab".repeat(20)), chain_id: CHAIN, exp } }

#[test]
fn session_round_trips_and_has_the_ts_payload_shape() {
    let t = sess(2_000_000_000).sign(&keys());
    let body = t.split('.').next().unwrap();
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    assert_eq!(String::from_utf8(URL_SAFE_NO_PAD.decode(body).unwrap()).unwrap(), format!(r#"{{"address":"0x{}","chainId":44005,"exp":2000000000}}"#, "ab".repeat(20)));
    assert_eq!(Session::verify(&t, &keys(), 1_000_000_000_000), Some(sess(2_000_000_000)));
}

#[test]
fn expired_session_is_rejected_at_the_boundary() {
    let t = sess(1000).sign(&keys());
    assert!(Session::verify(&t, &keys(), 999_999).is_some());
    assert!(Session::verify(&t, &keys(), 1_000_000).is_none(), "exp*1000 > now is strict");
}

#[test]
fn tampered_sessions_are_rejected() {
    let t = sess(2_000_000_000).sign(&keys());
    let (body, mac) = t.split_once('.').unwrap();
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    let forged_body = URL_SAFE_NO_PAD.encode(format!(r#"{{"address":"0x{}","chainId":44005,"exp":9999999999}}"#, "ab".repeat(20)));
    let flip = |s: &str| { let mut b = s.as_bytes().to_vec(); b[3] = if b[3] == b'A' { b'B' } else { b'A' }; String::from_utf8(b).unwrap() };
    for (name, bad) in [
        ("edited payload, old mac", format!("{forged_body}.{mac}")),
        ("flipped payload char", format!("{}.{mac}", flip(body))),
        ("flipped mac char", format!("{body}.{}", flip(mac))),
        ("truncated mac", format!("{body}.{}", &mac[..mac.len() - 2])),
        ("no mac", body.to_string()),
        ("empty mac", format!("{body}.")),
        ("empty", String::new()),
        ("extra segment", format!("{t}.x")),
        ("not base64", "!!!.???".into()),
    ] {
        assert_eq!(Session::verify(&bad, &keys(), 1_000_000_000_000), None, "{name}");
    }
    let other = SessionKeys::new(vec![b"another-secret-another-secret-0000".to_vec()]).unwrap();
    assert_eq!(Session::verify(&t, &other, 1_000_000_000_000), None, "wrong key");
}

#[test]
fn a_validly_signed_but_malformed_payload_is_rejected() {
    let bad_addr = Session { address: format!("0x{}", "AB".repeat(20)), ..sess(2_000_000_000) }.sign(&keys());
    assert_eq!(Session::verify(&bad_addr, &keys(), 0), None, "upper-case address");
    let short = Session { address: "0x12".into(), ..sess(2_000_000_000) }.sign(&keys());
    assert_eq!(Session::verify(&short, &keys(), 0), None);
}

#[test]
fn key_rotation_accepts_old_tokens_until_the_old_key_is_dropped() {
    let k1 = b"old-key-old-key-old-key-old-key-0".to_vec();
    let k2 = b"new-key-new-key-new-key-new-key-0".to_vec();
    let old = SessionKeys::new(vec![k1.clone()]).unwrap();
    let rotating = SessionKeys::new(vec![k2.clone(), k1.clone()]).unwrap();
    let new_only = SessionKeys::new(vec![k2.clone()]).unwrap();
    let t_old = sess(2_000_000_000).sign(&old);
    assert!(Session::verify(&t_old, &rotating, 0).is_some());
    assert!(Session::verify(&t_old, &new_only, 0).is_none());
    let t_new = sess(2_000_000_000).sign(&rotating);
    assert!(Session::verify(&t_new, &new_only, 0).is_some(), "new tokens are signed with the first key");
    assert!(Session::verify(&t_new, &old, 0).is_none());
}

#[test]
fn weak_or_missing_keys_are_refused() {
    assert!(SessionKeys::new(vec![]).is_err());
    assert!(SessionKeys::new(vec![b"too short".to_vec()]).is_err());
    assert!(SessionKeys::new(vec![vec![b'a'; 32], b"short".to_vec()]).is_err());
    assert!(SessionKeys::new(vec![vec![b'a'; 32]]).is_ok());
}

#[test]
fn cookie_helpers_match_session_ts() {
    assert_eq!(set_cookie("tok", SESSION_TTL_S), "sp_session=tok; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800");
    assert_eq!(set_cookie("", 0), "sp_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
    assert_eq!(read_cookie(Some("a=1; sp_session=tok; b=2"), COOKIE), Some("tok"));
    assert_eq!(read_cookie(Some("sp_session=tok"), COOKIE), Some("tok"));
    assert_eq!(read_cookie(Some("xsp_session=tok"), COOKIE), None);
    assert_eq!(read_cookie(None, COOKIE), None);
}
