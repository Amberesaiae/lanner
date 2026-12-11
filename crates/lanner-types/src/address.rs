use serde::{de, Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;
use tiny_keccak::{Hasher, Keccak};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseError {
    Address,
    Hex,
    InvoiceRef,
    TxHash,
    Amount,
}

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let what = match self {
            ParseError::Address => "an address (0x + 40 hex digits)",
            ParseError::Hex => "hex (0x + hex digits)",
            ParseError::InvoiceRef => "an invoice ref (0x + 64 hex digits)",
            ParseError::TxHash => "a transaction hash (0x + 64 hex digits)",
            ParseError::Amount => "an amount (a decimal string of base units)",
        };
        write!(f, "expected {what}")
    }
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn parse_fixed<const N: usize>(s: &str) -> Option<[u8; N]> {
    let h = s.strip_prefix("0x")?.as_bytes();
    if h.len() != N * 2 {
        return None;
    }
    let mut out = [0u8; N];
    for (i, pair) in h.chunks_exact(2).enumerate() {
        out[i] = hex_val(pair[0])? << 4 | hex_val(pair[1])?;
    }
    Some(out)
}

fn lower_hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(2 + bytes.len() * 2);
    s.push_str("0x");
    for b in bytes {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

macro_rules! string_serde {
    ($t:ty) => {
        impl Serialize for $t {
            fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                s.collect_str(self)
            }
        }
        impl<'de> Deserialize<'de> for $t {
            fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
                let s = <std::borrow::Cow<'de, str>>::deserialize(d)?;
                s.parse().map_err(de::Error::custom)
            }
        }
    };
}

/// A 20-byte account. Parses any hex case; displays EIP-55 checksummed. Equality is on bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct Address(pub [u8; 20]);

impl Address {
    pub const ZERO: Address = Address([0; 20]);

    pub fn to_lower_hex(&self) -> String {
        lower_hex(&self.0)
    }
}

impl std::str::FromStr for Address {
    type Err = ParseError;
    fn from_str(s: &str) -> Result<Self, ParseError> {
        parse_fixed(s).map(Address).ok_or(ParseError::Address)
    }
}

impl fmt::Display for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let lower = self.to_lower_hex();
        let mut hash = [0u8; 32];
        let mut k = Keccak::v256();
        k.update(&lower.as_bytes()[2..]);
        k.finalize(&mut hash);
        let mut out = String::from("0x");
        for (i, c) in lower[2..].chars().enumerate() {
            let nibble = (hash[i / 2] >> if i % 2 == 0 { 4 } else { 0 }) & 0xf;
            out.push(if nibble >= 8 { c.to_ascii_uppercase() } else { c });
        }
        f.write_str(&out)
    }
}
string_serde!(Address);

/// `0x` followed by hex digits, kept exactly as given (tx hashes, signatures).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Hex(String);

impl Hex {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::str::FromStr for Hex {
    type Err = ParseError;
    fn from_str(s: &str) -> Result<Self, ParseError> {
        match s.strip_prefix("0x") {
            Some(h) if h.bytes().all(|b| b.is_ascii_hexdigit()) => Ok(Hex(s.to_owned())),
            _ => Err(ParseError::Hex),
        }
    }
}

impl fmt::Display for Hex {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}
string_serde!(Hex);

/// The bytes32 key the contracts use for an invoice. JSON: `0x` + 64 lower-case hex digits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct InvoiceRef(pub [u8; 32]);

impl InvoiceRef {
    /// `toInvoiceRef`: the id's UTF-8 bytes, right-padded with zeros to 32. `None` past 32 bytes:
    /// a longer id has no on-chain key, so it is refused rather than truncated.
    pub fn from_id(id: &str) -> Option<InvoiceRef> {
        let b = id.as_bytes();
        let mut out = [0u8; 32];
        out.get_mut(..b.len())?.copy_from_slice(b);
        Some(InvoiceRef(out))
    }
}

impl std::str::FromStr for InvoiceRef {
    type Err = ParseError;
    fn from_str(s: &str) -> Result<Self, ParseError> {
        parse_fixed(s).map(InvoiceRef).ok_or(ParseError::InvoiceRef)
    }
}

impl fmt::Display for InvoiceRef {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&lower_hex(&self.0))
    }
}
string_serde!(InvoiceRef);

/// A 32-byte transaction hash. JSON: `0x` + 64 lower-case hex digits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct TxHash(pub [u8; 32]);

impl std::str::FromStr for TxHash {
    type Err = ParseError;
    fn from_str(s: &str) -> Result<Self, ParseError> {
        parse_fixed(s).map(TxHash).ok_or(ParseError::TxHash)
    }
}

impl fmt::Display for TxHash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&lower_hex(&self.0))
    }
}
string_serde!(TxHash);

impl From<TxHash> for Hex {
    fn from(h: TxHash) -> Hex {
        Hex(lower_hex(&h.0))
    }
}
