//! EIP-4361 "Sign-In with Ethereum": strict parse, EIP-55 check, `personal_sign` recovery for EOAs.
//! Contract wallets (ERC-1271) are not handled here; they need a chain read (open item).

use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};
use sha3::{Digest, Keccak256};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SiweMessage {
    pub scheme: Option<String>,
    pub domain: String,
    pub address: String,
    pub statement: Option<String>,
    pub uri: String,
    pub version: String,
    pub chain_id: u64,
    pub nonce: String,
    pub issued_at: String,
    pub expiration_time: Option<String>,
    pub not_before: Option<String>,
    pub request_id: Option<String>,
    pub resources: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SiweError {
    #[error("not an EIP-4361 message: {0}")]
    Parse(&'static str),
    #[error("expired or not yet valid")]
    Time,
    #[error("bad signature")]
    Signature,
}

const HEADER_TAIL: &str = " wants you to sign in with your Ethereum account:";

fn keccak(b: &[u8]) -> [u8; 32] { Keccak256::digest(b).into() }

/// Even-length hex (no `0x`) to bytes.
pub fn hex_bytes(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 { return None; }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok()).collect()
}

/// EIP-55 checksum form of 20 address bytes.
pub fn checksum_address(bytes: &[u8; 20]) -> String {
    let lower: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let h = keccak(lower.as_bytes());
    let mut out = String::from("0x");
    for (i, c) in lower.chars().enumerate() {
        let nib = if i % 2 == 0 { h[i / 2] >> 4 } else { h[i / 2] & 0xf };
        out.push(if c.is_ascii_alphabetic() && nib >= 8 { c.to_ascii_uppercase() } else { c });
    }
    out
}

/// A 0x address; if it has both cases it must carry a valid EIP-55 checksum.
fn valid_address(a: &str) -> bool {
    let Some(h) = a.strip_prefix("0x") else { return false };
    let Some(b) = hex_bytes(h).filter(|b| b.len() == 20) else { return false };
    let mixed = h.bytes().any(|c| c.is_ascii_lowercase() && c.is_ascii_alphabetic()) && h.bytes().any(|c| c.is_ascii_uppercase());
    !mixed || checksum_address(b.as_slice().try_into().unwrap()) == a
}

fn field<'a>(lines: &mut std::iter::Peekable<std::slice::Iter<'a, &'a str>>, key: &'static str) -> Result<&'a str, SiweError> {
    let l = lines.next().ok_or(SiweError::Parse(key))?;
    l.strip_prefix(key).and_then(|v| v.strip_prefix(' ')).ok_or(SiweError::Parse(key))
}

fn optional<'a>(lines: &mut std::iter::Peekable<std::slice::Iter<'a, &'a str>>, key: &'static str) -> Option<&'a str> {
    let v = lines.peek()?.strip_prefix(key)?.strip_prefix(' ')?;
    lines.next();
    Some(v)
}

impl SiweMessage {
    pub fn parse(text: &str) -> Result<SiweMessage, SiweError> {
        let all: Vec<&str> = text.split('\n').collect();
        let mut it = all.iter().peekable();
        let head = it.next().and_then(|l| l.strip_suffix(HEADER_TAIL)).ok_or(SiweError::Parse("header"))?;
        let (scheme, domain) = match head.split_once("://") {
            Some((s, d)) => (Some(s.to_string()), d),
            None => (None, head),
        };
        if domain.is_empty() || domain.contains(['/', ' ', '?', '#', '@']) || scheme.as_deref() == Some("") {
            return Err(SiweError::Parse("domain"));
        }
        let address = it.next().copied().filter(|a| valid_address(a)).ok_or(SiweError::Parse("address"))?;
        if it.next().copied() != Some("") { return Err(SiweError::Parse("blank after address")); }
        // `statement LF LF`, or just `LF` when there is none
        let statement = match it.next().copied() {
            Some("") => None,
            Some(s) if !s.starts_with("URI: ") => {
                if it.next().copied() != Some("") { return Err(SiweError::Parse("blank after statement")); }
                Some(s.to_string())
            }
            _ => return Err(SiweError::Parse("statement")),
        };
        let uri = field(&mut it, "URI:")?;
        if uri.is_empty() || uri.contains(' ') { return Err(SiweError::Parse("URI")); }
        let version = field(&mut it, "Version:")?;
        if version != "1" { return Err(SiweError::Parse("Version")); }
        let chain = field(&mut it, "Chain ID:")?;
        if chain.is_empty() || !chain.bytes().all(|b| b.is_ascii_digit()) { return Err(SiweError::Parse("Chain ID")); }
        let chain_id = chain.parse::<u64>().map_err(|_| SiweError::Parse("Chain ID"))?;
        let nonce = field(&mut it, "Nonce:")?;
        if nonce.len() < 8 || !nonce.bytes().all(|b| b.is_ascii_alphanumeric()) { return Err(SiweError::Parse("Nonce")); }
        let issued_at = field(&mut it, "Issued At:")?;
        parse_time_ms(issued_at).ok_or(SiweError::Parse("Issued At"))?;
        let expiration_time = optional(&mut it, "Expiration Time:");
        let not_before = optional(&mut it, "Not Before:");
        let request_id = optional(&mut it, "Request ID:");
        for t in [expiration_time, not_before].into_iter().flatten() {
            parse_time_ms(t).ok_or(SiweError::Parse("time"))?;
        }
        let mut resources = vec![];
        if it.peek().copied() == Some(&"Resources:") {
            it.next();
            while let Some(r) = it.next_if(|l| l.starts_with("- ")) {
                resources.push(r[2..].to_string());
            }
        }
        if it.next().is_some() { return Err(SiweError::Parse("trailing text")); }
        Ok(SiweMessage {
            scheme,
            domain: domain.into(),
            address: address.into(),
            statement,
            uri: uri.into(),
            version: version.into(),
            chain_id,
            nonce: nonce.into(),
            issued_at: issued_at.into(),
            expiration_time: expiration_time.map(Into::into),
            not_before: not_before.map(Into::into),
            request_id: request_id.map(Into::into),
            resources,
        })
    }

    /// The message is in force at `now_ms`: after `notBefore`, before `expirationTime` (same bounds as viem).
    pub fn check_time(&self, now_ms: u64) -> Result<(), SiweError> {
        let now = now_ms as i64;
        if let Some(e) = &self.expiration_time {
            if now >= parse_time_ms(e).ok_or(SiweError::Time)? { return Err(SiweError::Time); }
        }
        if let Some(n) = &self.not_before {
            if now < parse_time_ms(n).ok_or(SiweError::Time)? { return Err(SiweError::Time); }
        }
        Ok(())
    }

    /// `personal_sign` over the exact message text recovers the claimed address, and the message is in force.
    pub fn verify_eoa(&self, signature_hex: &str, now_ms: u64) -> Result<(), SiweError> {
        self.check_time(now_ms)?;
        let recovered = recover_personal(&self.to_text(), signature_hex).ok_or(SiweError::Signature)?;
        if recovered.eq_ignore_ascii_case(&self.address) { Ok(()) } else { Err(SiweError::Signature) }
    }

    /// Re-render the message. For anything `parse` accepted this is the input text.
    pub fn to_text(&self) -> String {
        let mut s = String::new();
        if let Some(sc) = &self.scheme { s += &format!("{sc}://"); }
        s += &format!("{}{HEADER_TAIL}\n{}\n\n", self.domain, self.address);
        if let Some(st) = &self.statement { s += &format!("{st}\n"); }
        s += &format!("\nURI: {}\nVersion: {}\nChain ID: {}\nNonce: {}\nIssued At: {}", self.uri, self.version, self.chain_id, self.nonce, self.issued_at);
        if let Some(v) = &self.expiration_time { s += &format!("\nExpiration Time: {v}"); }
        if let Some(v) = &self.not_before { s += &format!("\nNot Before: {v}"); }
        if let Some(v) = &self.request_id { s += &format!("\nRequest ID: {v}"); }
        if !self.resources.is_empty() {
            s += "\nResources:";
            for r in &self.resources { s += &format!("\n- {r}"); }
        }
        s
    }
}

/// `eth_sign`-style hash: keccak256("\x19Ethereum Signed Message:\n" + len + message).
pub fn personal_hash(message: &str) -> [u8; 32] {
    let mut b = format!("\x19Ethereum Signed Message:\n{}", message.len()).into_bytes();
    b.extend_from_slice(message.as_bytes());
    keccak(&b)
}

/// Address (lower-case `0x…`) that produced a 65-byte `r‖s‖v` signature over `message`. `v` is 27/28 or 0/1.
pub fn recover_personal(message: &str, signature_hex: &str) -> Option<String> {
    let raw = hex_bytes(signature_hex.strip_prefix("0x")?)?;
    if raw.len() != 65 { return None; }
    let rid = RecoveryId::from_byte(match raw[64] { 27 | 28 => raw[64] - 27, v @ (0 | 1) => v, _ => return None })?;
    let sig = Signature::from_slice(&raw[..64]).ok()?;
    let key = VerifyingKey::recover_from_prehash(&personal_hash(message), &sig, rid).ok()?;
    Some(address_of(&key))
}

pub fn address_of(key: &VerifyingKey) -> String {
    let point = key.to_encoded_point(false);
    let h = keccak(&point.as_bytes()[1..]);
    format!("0x{}", h[12..].iter().map(|b| format!("{b:02x}")).collect::<String>())
}

/// RFC 3339 / ISO 8601 `YYYY-MM-DDTHH:MM:SS[.f+](Z|±HH:MM)` to epoch milliseconds.
pub fn parse_time_ms(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    let num = |r: std::ops::Range<usize>| -> Option<i64> {
        let t = s.get(r)?;
        t.bytes().all(|c| c.is_ascii_digit()).then(|| t.parse().ok()).flatten()
    };
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || !matches!(b[10], b'T' | b't') || b[13] != b':' || b[16] != b':' { return None; }
    let (y, mo, d, h, mi, sec) = (num(0..4)?, num(5..7)?, num(8..10)?, num(11..13)?, num(14..16)?, num(17..19)?);
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let dim = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if !(1..=12).contains(&mo) || d < 1 || d > dim[(mo - 1) as usize] || h > 23 || mi > 59 || sec > 59 { return None; }
    let mut i = 19;
    let mut ms = 0;
    if b[i] == b'.' {
        let start = i + 1;
        i = start;
        while i < b.len() && b[i].is_ascii_digit() { i += 1; }
        if i == start { return None; }
        let frac = &s[start..i.min(start + 3)];
        ms = frac.parse::<i64>().ok()? * 10_i64.pow(3 - frac.len() as u32);
    }
    let offset = match &s[i..] {
        "Z" | "z" => 0,
        z if z.len() == 6 && (z.starts_with('+') || z.starts_with('-')) && z.as_bytes()[3] == b':' => {
            let (oh, om) = (z[1..3].parse::<i64>().ok()?, z[4..6].parse::<i64>().ok()?);
            if oh > 23 || om > 59 { return None; }
            (oh * 60 + om) * if z.starts_with('-') { -1 } else { 1 }
        }
        _ => return None,
    };
    // days from civil (Howard Hinnant)
    let yy = if mo <= 2 { y - 1 } else { y };
    let era = yy.div_euclid(400);
    let yoe = yy - era * 400;
    let doy = (153 * (if mo > 2 { mo - 3 } else { mo + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(((days * 24 + h) * 60 + mi - offset) * 60_000 + sec * 1000 + ms)
}

/// `0x` + 40 hex characters, any case, to the 20 address bytes.
pub fn parse_address(s: &str) -> Option<[u8; 20]> {
    hex_bytes(s.strip_prefix("0x")?)?.try_into().ok()
}
