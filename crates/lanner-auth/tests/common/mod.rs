#![allow(dead_code)]
use k256::ecdsa::SigningKey;
use lanner_auth::siwe::{address_of, personal_hash};

pub struct TestKey(pub SigningKey);

impl TestKey {
    /// A fresh random key from the OS, generated per test run.
    pub fn random() -> TestKey {
        loop {
            let mut b = [0u8; 32];
            getrandom::fill(&mut b).unwrap();
            if let Ok(k) = SigningKey::from_slice(&b) { return TestKey(k); }
        }
    }
    pub fn from_hex(h: &str) -> TestKey {
        let b: Vec<u8> = (0..32).map(|i| u8::from_str_radix(&h[2 + 2 * i..4 + 2 * i], 16).unwrap()).collect();
        TestKey(SigningKey::from_slice(&b).unwrap())
    }
    pub fn address(&self) -> String { address_of(self.0.verifying_key()) }
    pub fn checksum_address(&self) -> String {
        let a = self.address();
        let bytes: Vec<u8> = (0..20).map(|i| u8::from_str_radix(&a[2 + 2 * i..4 + 2 * i], 16).unwrap()).collect();
        lanner_auth::siwe::checksum_address(bytes.as_slice().try_into().unwrap())
    }
    /// 65-byte r‖s‖v with v = 27/28, what wallets return from personal_sign.
    pub fn sign(&self, message: &str) -> String {
        let (sig, rid) = self.0.sign_prehash_recoverable(&personal_hash(message)).unwrap();
        let mut b = sig.to_bytes().to_vec();
        b.push(27 + rid.to_byte());
        format!("0x{}", b.iter().map(|x| format!("{x:02x}")).collect::<String>())
    }
}

pub const DOMAIN: &str = "lanner.example";
pub const CHAIN: u64 = 44005;
/// 2024-01-01T00:00:00.000Z
pub const T0: u64 = 1_704_067_200_000;

pub fn iso(ms: u64) -> String {
    // test-side formatter, independent of the crate's parser
    let secs = (ms / 1000) as i64;
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rem / 3600, rem % 3600 / 60, rem % 60, ms % 1000)
}

pub struct Msg<'a> {
    pub address: &'a str,
    pub domain: &'a str,
    pub chain: u64,
    pub nonce: &'a str,
    pub issued_at: u64,
    pub expires_at: Option<u64>,
    pub not_before: Option<u64>,
    pub statement: Option<&'a str>,
}

impl<'a> Msg<'a> {
    pub fn text(&self) -> String {
        let mut s = format!("{} wants you to sign in with your Ethereum account:\n{}\n\n", self.domain, self.address);
        if let Some(st) = self.statement { s += &format!("{st}\n"); }
        s += &format!("\nURI: https://{}\nVersion: 1\nChain ID: {}\nNonce: {}\nIssued At: {}", self.domain, self.chain, self.nonce, iso(self.issued_at));
        if let Some(e) = self.expires_at { s += &format!("\nExpiration Time: {}", iso(e)); }
        if let Some(n) = self.not_before { s += &format!("\nNot Before: {}", iso(n)); }
        s
    }
}
