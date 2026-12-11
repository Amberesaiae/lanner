//! The Worker's audit chain (`worker/src/index.ts`, function `audit`), in Rust.
//!
//! ```text
//! prev = hash of newest row, or "genesis"
//! body = JSON.stringify({ kind, input, output, at })
//! hash = hex(sha256(prev + body))
//! ```
//! `body` is a string the Worker hashes as is, so it must match JavaScript's
//! `JSON.stringify` exactly. [`js_json`] does that: key order, integer-like keys
//! first, and JS number formatting.

use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

pub const GENESIS: &str = "genesis";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuditRow {
    pub id: i64,
    /// Milliseconds. SQLite fills it from `unixepoch() * 1000`; the mem backend uses `at`.
    pub created_at: i64,
    pub kind: String,
    pub body: String,
    pub hash: String,
    pub prev_hash: String,
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum ChainBreak {
    #[error("row {id}: prev_hash does not match the row before it")]
    PrevMismatch { id: i64 },
    #[error("row {id}: hash does not match prev_hash + body")]
    HashMismatch { id: i64 },
}

/// One link of the chain: `sha256(prev_hash + body)` as lower-case hex.
pub fn link_hash(prev_hash: &str, body: &str) -> String {
    let mut h = Sha256::new();
    h.update(prev_hash.as_bytes());
    h.update(body.as_bytes());
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn body(kind: &str, input: &Value, output: &Value, at_ms: u64) -> String {
    let mut m = Map::new();
    m.insert("kind".into(), Value::String(kind.into()));
    m.insert("input".into(), input.clone());
    m.insert("output".into(), output.clone());
    m.insert("at".into(), Value::from(at_ms));
    js_json(&Value::Object(m))
}

/// Check rows in ascending id order. Returns the row count, or the first break.
/// Deleting the newest rows cannot be seen from the rows alone; anchor the head hash elsewhere.
pub fn verify_chain<'a>(rows: impl IntoIterator<Item = &'a AuditRow>) -> Result<u64, ChainBreak> {
    let mut prev = GENESIS.to_string();
    let mut n = 0;
    for r in rows {
        if r.prev_hash != prev {
            return Err(ChainBreak::PrevMismatch { id: r.id });
        }
        if r.hash != link_hash(&r.prev_hash, &r.body) {
            return Err(ChainBreak::HashMismatch { id: r.id });
        }
        prev = r.hash.clone();
        n += 1;
    }
    Ok(n)
}

/// `JSON.stringify(value)` as V8 prints it, for a value that came from `JSON.parse`.
pub fn js_json(v: &Value) -> String {
    let mut out = String::new();
    write(v, &mut out);
    out
}

fn write(v: &Value, out: &mut String) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => out.push_str(&js_number(n)),
        Value::String(s) => out.push_str(&serde_json::to_string(s).expect("string")),
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 { out.push(','); }
                write(x, out);
            }
            out.push(']');
        }
        Value::Object(m) => {
            out.push('{');
            for (i, (k, x)) in ordered(m).into_iter().enumerate() {
                if i > 0 { out.push(','); }
                out.push_str(&serde_json::to_string(k).expect("key"));
                out.push(':');
                write(x, out);
            }
            out.push('}');
        }
    }
}

/// Own-property order in JS: array-index keys ascending, then the rest in insertion order.
fn ordered(m: &Map<String, Value>) -> Vec<(&String, &Value)> {
    let index = |k: &str| -> Option<u32> {
        let canonical = k == "0" || (!k.starts_with('0') && !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit()));
        canonical.then(|| k.parse::<u32>().ok()).flatten().filter(|n| *n != u32::MAX)
    };
    let (mut idx, rest): (Vec<_>, Vec<_>) = m.iter().partition(|(k, _)| index(k).is_some());
    idx.sort_by_key(|(k, _)| index(k));
    idx.into_iter().chain(rest).collect()
}

const MAX_SAFE: u64 = 1 << 53;

/// `JSON.parse` turns every number into an f64, so integers past 2^53 lose digits before they are printed.
fn js_number(n: &serde_json::Number) -> String {
    if let Some(i) = n.as_i64() {
        if i.unsigned_abs() <= MAX_SAFE { return i.to_string(); }
    } else if let Some(u) = n.as_u64() {
        if u <= MAX_SAFE { return u.to_string(); }
    }
    js_f64(n.as_f64().expect("finite"))
}

/// ECMAScript `Number::toString(10)` for a finite f64.
fn js_f64(x: f64) -> String {
    if x == 0.0 { return "0".into(); }
    let sign = if x < 0.0 { "-" } else { "" };
    // `{:e}` prints the shortest round-trip digits: d.ddde<exp>
    let sci = format!("{:e}", x.abs());
    let (mant, exp) = sci.split_once('e').expect("exp");
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp.parse::<i32>().expect("exp int") + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let e = n - 1;
        let es = format!("{}{}", if e < 0 { '-' } else { '+' }, e.abs());
        if k == 1 { format!("{digits}e{es}") } else { format!("{}.{}e{es}", &digits[..1], &digits[1..]) }
    };
    format!("{sign}{body}")
}
