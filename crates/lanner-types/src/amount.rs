use crate::{js_trim, ParseError};
use serde::{de, Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;

/// Token amount in base units. JSON is a decimal string; there are no floats anywhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub struct Amount(pub u128);

impl Amount {
    pub const ZERO: Amount = Amount(0);

    /// Port of `amounts.ts::parseAmount`: display text ("1,250.5") to base units. `None` for empty,
    /// zero, signs, exponents, junk, more fraction digits than `decimals`, or a value past u128.
    pub fn parse(input: &str, decimals: u8) -> Option<Amount> {
        let s: String = js_trim(input).chars().filter(|&c| c != ',').collect();
        if s.is_empty() || s == "." || !s.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
            return None;
        }
        let (int, frac) = s.split_once('.').unwrap_or((&s, ""));
        if frac.contains('.') || frac.len() > usize::from(decimals) {
            return None;
        }
        let mut v: u128 = 0;
        let padded = frac.bytes().chain(std::iter::repeat(b'0')).take(usize::from(decimals));
        for b in int.bytes().chain(padded) {
            v = v.checked_mul(10)?.checked_add(u128::from(b - b'0'))?;
        }
        (v > 0).then_some(Amount(v))
    }

    /// Port of `formatAmount`: grouped integer part, at least `min` fraction digits (never more
    /// than the token has), trailing zeros trimmed past that.
    pub fn format(self, decimals: u8, min: u8) -> String {
        let d = usize::from(decimals);
        let digits = format!("{:0>width$}", self.0, width = d + 1);
        let (int, frac) = digits.split_at(digits.len() - d);
        let trimmed = frac.trim_end_matches('0');
        let want = usize::from(min.min(decimals));
        let f = if trimmed.len() >= usize::from(min) { trimmed.to_owned() } else { format!("{trimmed:0<want$}") };
        let mut grouped = String::with_capacity(int.len() + int.len() / 3);
        for (i, c) in int.chars().enumerate() {
            if i > 0 && (int.len() - i) % 3 == 0 {
                grouped.push(',');
            }
            grouped.push(c);
        }
        if f.is_empty() { grouped } else { format!("{grouped}.{f}") }
    }

    /// `formatWhole`: limits shown without a fraction unless they have one.
    pub fn format_whole(self, decimals: u8) -> String {
        self.format(decimals, 0)
    }

    pub fn checked_add(self, o: Amount) -> Option<Amount> {
        self.0.checked_add(o.0).map(Amount)
    }
}

impl std::str::FromStr for Amount {
    type Err = ParseError;
    /// Wire form: ASCII digits only.
    fn from_str(s: &str) -> Result<Self, ParseError> {
        if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
            return Err(ParseError::Amount);
        }
        s.parse().map(Amount).map_err(|_| ParseError::Amount)
    }
}

impl fmt::Display for Amount {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl Serialize for Amount {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(self)
    }
}

impl<'de> Deserialize<'de> for Amount {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = <std::borrow::Cow<'de, str>>::deserialize(d)?;
        s.parse().map_err(de::Error::custom)
    }
}
