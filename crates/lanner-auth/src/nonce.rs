use std::collections::HashMap;
use std::sync::Mutex;

pub const NONCE_TTL_MS: u64 = 10 * 60_000;
const ONE_DAY_MS: u64 = 24 * 3600 * 1000;

/// `siwe_nonces`: `issue` inserts, `consume` is the atomic
/// `update … set used_at = now where nonce = ? and used_at is null and expires_at > now`.
/// A SQL-backed store implements this trait; the contract is that `consume` returns true at most once per nonce.
pub trait NonceStore {
    fn issue(&self, now_ms: u64, ttl_ms: u64) -> String;
    fn consume(&self, nonce: &str, now_ms: u64) -> bool;
}

struct Entry {
    expires_at: u64,
    used: bool,
}

#[derive(Default)]
pub struct MemNonceStore(Mutex<HashMap<String, Entry>>);

impl MemNonceStore {
    pub fn new() -> Self { Self::default() }
}

/// 32 characters from [A-Za-z0-9] (EIP-4361 wants at least 8 alphanumerics), unbiased.
fn random_nonce() -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let mut out = String::with_capacity(32);
    while out.len() < 32 {
        let mut buf = [0u8; 48];
        getrandom::fill(&mut buf).expect("os randomness");
        // 248 = 62 * 4; reject the tail so every symbol is equally likely
        out.extend(buf.iter().filter(|b| **b < 248).map(|b| ALPHABET[(*b % 62) as usize] as char).take(32 - out.len()));
    }
    out
}

impl NonceStore for MemNonceStore {
    fn issue(&self, now_ms: u64, ttl_ms: u64) -> String {
        let nonce = random_nonce();
        let mut g = self.0.lock().unwrap();
        // like auth.ts: forget nonces that expired more than a day ago
        g.retain(|_, e| e.expires_at + ONE_DAY_MS >= now_ms);
        g.insert(nonce.clone(), Entry { expires_at: now_ms + ttl_ms, used: false });
        nonce
    }

    fn consume(&self, nonce: &str, now_ms: u64) -> bool {
        match self.0.lock().unwrap().get_mut(nonce) {
            Some(e) if !e.used && e.expires_at > now_ms => {
                e.used = true;
                true
            }
            _ => false,
        }
    }
}
