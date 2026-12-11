use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DiffChar {
    pub ch: String,
    pub differs: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AddressDiff {
    pub a: Vec<DiffChar>,
    pub b: Vec<DiffChar>,
    pub changed: u32,
}

/// Character-level, case-insensitive comparison so a look-alike address is visible at a glance.
/// Walks chars (TS walks UTF-16 units; identical for addresses and any BMP text).
pub fn diff_addresses(a: &str, b: &str) -> AddressDiff {
    let (ca, cb): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let mut d = AddressDiff { a: Vec::new(), b: Vec::new(), changed: 0 };
    for i in 0..ca.len().max(cb.len()) {
        let (x, y) = (ca.get(i), cb.get(i));
        let low = |c: Option<&char>| c.map(|c| c.to_lowercase().collect::<String>()).unwrap_or_default();
        let differs = low(x) != low(y);
        d.changed += u32::from(differs);
        if let Some(x) = x {
            d.a.push(DiffChar { ch: x.to_string(), differs });
        }
        if let Some(y) = y {
            d.b.push(DiffChar { ch: y.to_string(), differs });
        }
    }
    d
}

pub fn to_rows<T: Clone>(chars: &[T], width: usize) -> Vec<Vec<T>> {
    chars.chunks(width.max(1)).map(<[T]>::to_vec).collect()
}
