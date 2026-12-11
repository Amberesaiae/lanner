//! `session.ts`: stateless session, `base64url(payload).base64url(hmac-sha256(payload))`.
//! The payload text is `{"address":…,"chainId":…,"exp":…}` (that key order), so tokens
//! minted by TS verify here and the other way round.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

pub const COOKIE: &str = "sp_session";
pub const SESSION_TTL_S: u64 = 7 * 24 * 3600;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// Lower-case `0x` address.
    pub address: String,
    pub chain_id: u64,
    /// Unix seconds.
    pub exp: u64,
}

/// Signing keys, newest first. Tokens are signed with the first and accepted under any,
/// so rotating is: put the new key in front, drop the old one after `SESSION_TTL_S`.
/// (`SESSION_KEYS=k2,k1` in the plan.) Each key must be at least 32 bytes, as in `session.ts`.
#[derive(Clone)]
pub struct SessionKeys(Vec<Vec<u8>>);

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
#[error("session keys must be 1 or more, each at least 32 bytes")]
pub struct WeakKeys;

impl SessionKeys {
    pub fn new(keys: Vec<Vec<u8>>) -> Result<SessionKeys, WeakKeys> {
        if keys.is_empty() || keys.iter().any(|k| k.len() < 32) { Err(WeakKeys) } else { Ok(SessionKeys(keys)) }
    }
}

fn mac(key: &[u8], body: &str) -> Hmac<Sha256> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).expect("hmac takes any key length");
    m.update(body.as_bytes());
    m
}

fn is_addr(s: &str) -> bool {
    s.len() == 42 && s.starts_with("0x") && s[2..].bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

impl Session {
    pub fn sign(&self, keys: &SessionKeys) -> String {
        let body = B64.encode(serde_json::to_string(self).expect("session json"));
        let tag = mac(&keys.0[0], &body).finalize().into_bytes();
        format!("{body}.{}", B64.encode(tag))
    }

    /// `None` for anything that is not a live token of ours: bad shape, bad MAC, expired, bad address.
    pub fn verify(token: &str, keys: &SessionKeys, now_ms: u64) -> Option<Session> {
        let mut parts = token.split('.');
        let (body, tag, None) = (parts.next()?, parts.next()?, parts.next()) else { return None };
        let tag = B64.decode(tag).ok()?;
        // `verify_slice` compares in constant time
        if !keys.0.iter().any(|k| mac(k, body).verify_slice(&tag).is_ok()) {
            return None;
        }
        let s: Session = serde_json::from_slice(&B64.decode(body).ok()?).ok()?;
        (s.exp.checked_mul(1000)? > now_ms && is_addr(&s.address)).then_some(s)
    }
}

pub fn read_cookie<'a>(header: Option<&'a str>, name: &str) -> Option<&'a str> {
    header?.split(';').filter_map(|p| p.trim_start().split_once('=')).find(|(k, _)| *k == name).map(|(_, v)| v)
}

pub fn set_cookie(token: &str, max_age: u64) -> String {
    format!("{COOKIE}={token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age={max_age}")
}
