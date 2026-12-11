use crate::{Result, StoreError};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fmt;

/// Whole-business version. `Version(0)` means nothing saved yet.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Version(pub u64);

/// Per-invoice revision, starts at 1 when the row is first written.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Rev(pub u64);

fn is_addr(s: &str) -> bool {
    s.len() == 42 && s.starts_with("0x") && s[2..].bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// A lower-case `0x` address (the key a business is stored under).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Owner(String);

impl Owner {
    pub fn parse(s: &str) -> Result<Owner> {
        let l = s.to_ascii_lowercase();
        if is_addr(&l) { Ok(Owner(l)) } else { Err(StoreError::Invalid("owner must be a 0x address".into())) }
    }
    pub fn as_str(&self) -> &str { &self.0 }
}
impl fmt::Display for Owner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str(&self.0) }
}

const STATUSES: [&str; 5] = ["awaiting-payee", "ready", "held", "paid", "rejected"];

/// JS `String.length` counts UTF-16 units; the TS limits are in those.
fn js_len(s: &str) -> usize { s.encode_utf16().count() }

/// One invoice. The fields the store indexes are lifted out; everything else rides in `raw`
/// untouched, because the invoice shape belongs to the domain, not to storage.
#[derive(Clone, Debug, PartialEq)]
pub struct Invoice {
    pub id: String,
    pub status: String,
    pub payee: Option<String>,
    raw: Map<String, Value>,
}

impl Invoice {
    /// Same checks as `validate` in `frontend/server/store.ts`, one invoice at a time.
    pub fn from_map(raw: Map<String, Value>) -> Result<Invoice> {
        let bad = |m: String| Err(StoreError::Invalid(m));
        let id = match raw.get("id") {
            Some(Value::String(s)) if (1..=32).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') => s.clone(),
            other => return bad(format!("Invoice id {} is invalid.", other.map_or("undefined".into(), |v| v.to_string()))),
        };
        let status = match raw.get("status") {
            Some(Value::String(s)) if STATUSES.contains(&s.as_str()) => s.clone(),
            _ => return bad(format!("Invoice {id} has an unknown status.")),
        };
        let amount_ok = match raw.get("amount") {
            Some(Value::Object(o)) if o.len() == 1 => matches!(o.get("$big"), Some(Value::String(d))
                if !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()) && d.bytes().any(|b| b != b'0')),
            _ => false,
        };
        if !amount_ok {
            return bad(format!("Invoice {id} has an invalid amount."));
        }
        let payee = match raw.get("payee") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) if s.is_empty() => None,
            Some(Value::String(s)) if is_addr(&s.to_ascii_lowercase()) => Some(s.to_ascii_lowercase()),
            _ => return bad(format!("Invoice {id} has an invalid payee.")),
        };
        let text_ok = |k: &str, max: usize| matches!(raw.get(k), Some(Value::String(s)) if js_len(s) <= max);
        if !text_ok("payeeName", 120) || !text_ok("memo", 200) {
            return bad(format!("Invoice {id} has fields that are too long."));
        }
        Ok(Invoice { id, status, payee, raw })
    }

    pub fn from_json(s: &str) -> Result<Invoice> {
        match serde_json::from_str(s) {
            Ok(Value::Object(m)) => Invoice::from_map(m),
            _ => Err(StoreError::Invalid("invoice must be a JSON object".into())),
        }
    }
    pub fn to_json(&self) -> String { Value::Object(self.raw.clone()).to_string() }
    pub fn get(&self, key: &str) -> Option<&Value> { self.raw.get(key) }
    /// Change a field and re-validate (status moves, payee edits).
    pub fn with(&self, key: &str, v: Value) -> Result<Invoice> {
        let mut raw = self.raw.clone();
        raw.insert(key.into(), v);
        Invoice::from_map(raw)
    }
}

impl Serialize for Invoice {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> { self.raw.serialize(s) }
}
impl<'de> Deserialize<'de> for Invoice {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        Invoice::from_map(Map::deserialize(d)?).map_err(serde::de::Error::custom)
    }
}

/// `{ version: 2, owner, businessName, agentAddress, invoices }`, the wire shape in `domain/types.ts`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Snapshot {
    pub version: u8,
    pub owner: Option<String>,
    pub business_name: Option<String>,
    pub agent_address: Option<String>,
    pub invoices: Vec<Invoice>,
}

impl Snapshot {
    pub fn empty(owner: Option<&Owner>) -> Snapshot {
        Snapshot { version: 2, owner: owner.map(|o| o.to_string()), business_name: None, agent_address: None, invoices: vec![] }
    }

    /// Same checks, same messages as `validate` in `frontend/server/store.ts`.
    pub fn validate(&self, owner: &Owner) -> Result<()> {
        let bad = |m: &str| Err(StoreError::Invalid(m.into()));
        if self.version != 2 {
            return bad("Unknown data format.");
        }
        if let Some(o) = &self.owner {
            if o.to_ascii_lowercase() != owner.as_str() {
                return bad("You can only save your own business.");
            }
        }
        if matches!(&self.business_name, Some(n) if js_len(n) > 80) {
            return bad("Business name is too long.");
        }
        if matches!(&self.agent_address, Some(a) if !is_addr(&a.to_ascii_lowercase())) {
            return bad("Agent address is invalid.");
        }
        if self.invoices.len() > 5000 {
            return bad("Too many invoices in one business.");
        }
        let mut seen = std::collections::HashSet::new();
        for i in &self.invoices {
            if !seen.insert(i.id.as_str()) {
                return Err(StoreError::Invalid(format!("Invoice id {} is invalid or repeated.", i.id)));
            }
        }
        Ok(())
    }
}
