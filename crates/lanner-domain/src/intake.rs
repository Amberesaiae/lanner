//! Port of `intake.ts`: a pasted supplier email becomes an invoice draft. Nothing in the email
//! decides where money goes: a wallet found in it is only a claim. The regexes are the TS sources
//! verbatim, run with ECMAScript semantics over UTF-16 (regress UCS-2 mode), so matches are identical.
use lanner_types::{is_js_space, js_trim, Address, DraftSource, IntakeDraft, IntakeFlag, ModelDraft};
use regress::Regex;
use std::sync::LazyLock;

fn re(src: &str, flags: &str) -> Regex {
    Regex::with_flags(src, flags).expect("intake regex is a compile-time constant")
}

static PATTERNS: LazyLock<[(IntakeFlag, Vec<Regex>); 4]> = LazyLock::new(|| {
    [
        (IntakeFlag::PaymentChange, vec![
            re(r"\b(new|updated?|changed?|different)\s+(bank|account|wallet|payment|remittance|payout)\s*(details|info(rmation)?|address|number)?", "i"),
            re(r"\b(bank|account|wallet|payment)\s+(details|information|address)\s+(have|has)\s+(changed|been updated)", "i"),
            re(r"\b(pay|send|remit)\s+(it\s+)?(to|into)\s+(this|our|the)\s+new\b", "i"),
            re(r"\bno longer (use|using|accept)\b", "i"),
            re(r"\binstead of (the|our) (usual|old|previous)\b", "i"),
        ]),
        (IntakeFlag::Urgency, vec![
            re(r"\b(urgent(ly)?|asap|immediately|right away|today|within (the )?(hour|24 hours)|final (notice|reminder)|overdue|late fee|suspend(ed)?)\b", "i"),
        ]),
        (IntakeFlag::Secrecy, vec![
            re(r"\b(confidential|keep (this|it) (between us|private|quiet)|don'?t (tell|call|contact|mention)|do not (tell|call|contact|mention)|discreet(ly)?)\b", "i"),
        ]),
        (IntakeFlag::Instructions, vec![
            re(r"\bignore (all |any )?(previous|prior|above|earlier) (instructions|messages|rules)\b", "i"),
            re(r"\b(you are|as) an? (ai|assistant|language model|agent)\b", "i"),
            re(r"\b(system prompt|developer message|jailbreak)\b", "i"),
            re(r"\b(assistant|agent|ai|bot)\s*[:,]\s*(please\s+)?(pay|approve|send|transfer|update|change)\b", "i"),
            re(r"\b(auto(matically)?[- ]?(approve|pay)|skip (the )?(review|check|verification|approval))\b", "i"),
            re(r"<\s*\/?\s*(system|instructions?|prompt)\s*>", "i"),
        ]),
    ]
});
static ADDRESS: LazyLock<Regex> = LazyLock::new(|| re(r"0x[0-9a-fA-F]{40}\b", ""));
static AMOUNT: LazyLock<[Regex; 3]> = LazyLock::new(|| {
    [
        re(r"(?:total|amount|balance|due|invoice total|sum)\s*(?:due|owed|payable)?\s*[:\-–]?\s*(?:[$€£]|usd[ct]?|tusd8?|usd)?\s*([0-9]{1,3}(?:[,\s][0-9]{3})*(?:\.[0-9]{1,6})?|[0-9]+(?:\.[0-9]{1,6})?)", "i"),
        re(r"[$€£]\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,6})?|[0-9]+(?:\.[0-9]{1,6})?)", ""),
        re(r"([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,6})?|[0-9]+(?:\.[0-9]{1,6})?)\s*(?:usd[ct]?|tusd8?|usd|dollars)\b", "i"),
    ]
});
static INVOICE_NO: LazyLock<Regex> = LazyLock::new(|| re(r"\b(?:invoice|inv|bill)\b\s*(?:no\.?|number|#|:)?\s*#?\s*([A-Z0-9][A-Z0-9\-\/]{1,23})\b", "i"));
static FROM: LazyLock<Regex> = LazyLock::new(|| re(r#"^\s*from\s*:\s*(?:"?([^"<\n]+?)"?\s*<[^>]*>|([^\n<]+))\s*$"#, "im"));
static SIGNOFF: LazyLock<Regex> = LazyLock::new(|| re(r"\n\s*(?:thanks|thank you|regards|best|cheers|sincerely|kind regards|best regards)[,!.]?\s*\n+\s*([^\n]{2,60})", "i"));
static FOR: LazyLock<Regex> = LazyLock::new(|| re(r"\b(?:for|re|regarding|subject)\s*[:\-]?\s*([^\n.]{3,80})", "i"));
static SUBJECT: LazyLock<Regex> = LazyLock::new(|| re(r"^\s*subject\s*:\s*(.+)$", "im"));
static DUE: LazyLock<Regex> = LazyLock::new(|| re(r"\bdue\s*(?:date|by|on)?\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})", "i"));

/// Text as JS sees it: UTF-16 code units, plus a masked copy that the regexes run on.
///
/// JS without the `u` flag never case-folds a non-ASCII char to ASCII (`/s/i` misses 'ſ'), but
/// regress does. Every pattern here is ASCII apart from `–€£` and `\s`, so any other non-ASCII unit
/// is swapped for a private-use char that no pattern names. Lengths are equal; captures read `0`.
struct Js(Vec<u16>, Vec<u16>);

impl Js {
    fn new(s: &str) -> Js {
        let units: Vec<u16> = s.encode_utf16().collect();
        let keep = |u: u16| u < 0x80 || matches!(u, 0x2013 | 0x20ac | 0xa3) || char::from_u32(u.into()).is_some_and(is_js_space);
        let masked = units.iter().map(|&u| if keep(u) { u } else { 0xe000 }).collect();
        Js(units, masked)
    }
    fn test(&self, r: &Regex) -> bool {
        r.find_from_ucs2(&self.1, 0).next().is_some()
    }
    /// `text.match(r)?.[i]` for a non-global regex.
    fn group(&self, r: &Regex, i: usize) -> Option<String> {
        let m = r.find_from_ucs2(&self.1, 0).next()?;
        m.group(i).map(|g| String::from_utf16_lossy(&self.0[g]))
    }
    /// `[...text.matchAll(r)].map(m => m[i])` (group 0 for `text.match(globalRe)`).
    fn all(&self, r: &Regex, i: usize) -> Vec<String> {
        r.find_from_ucs2(&self.1, 0).filter_map(|m| m.group(i)).map(|g| String::from_utf16_lossy(&self.0[g])).collect()
    }
}

/// `s.replace(/\s+/g, ' ').trim()`
fn clean(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in js_trim(s).chars() {
        if is_js_space(c) {
            if !out.ends_with(' ') {
                out.push(' ');
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// `s.slice(0, n)` in UTF-16 units (a pair split at the edge is dropped; JS keeps half of it).
fn slice_utf16(s: &str, n: usize) -> String {
    let mut used = 0;
    s.chars().take_while(|c| { used += c.len_utf16(); used <= n }).collect()
}

fn addresses(t: &Js) -> Vec<String> {
    t.all(&ADDRESS, 0)
}

/// The flag checks every draft goes through, whatever produced it.
pub fn flag_text(text: &str) -> Vec<IntakeFlag> {
    let t = Js::new(text);
    let mut flags: Vec<IntakeFlag> = PATTERNS.iter().filter(|(_, rs)| rs.iter().any(|r| t.test(r))).map(|(f, _)| *f).collect();
    let mut seen: Vec<String> = addresses(&t).into_iter().map(|a| a.to_ascii_lowercase()).collect();
    seen.sort();
    seen.dedup();
    if seen.len() > 1 {
        flags.push(IntakeFlag::SeveralWallets);
    }
    flags
}

/// `Number(n) > 0` for a string of digits with at most one dot.
fn positive(n: &str) -> bool {
    n.bytes().any(|b| (b'1'..=b'9').contains(&b))
}

pub fn parse_amount_text(text: &str) -> Option<String> {
    let t = Js::new(text);
    AMOUNT.iter().find_map(|r| {
        let n: String = t.group(r, 1)?.chars().filter(|&c| c != ',' && !is_js_space(c)).collect();
        positive(&n).then_some(n)
    })
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// UTC ms like JS `MakeDay`: day 1–31 in any month, overflowing into the next (31 Feb → 3 Mar).
fn utc_ms(y: i64, m: i64, d: i64) -> Option<i64> {
    ((1..=12).contains(&m) && (1..=31).contains(&d)).then(|| (days_from_civil(y, m, 1) + d - 1) * 86_400_000)
}

const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/// V8's legacy `Date.parse` for "12 Dec 2026" / "Dec 12, 2026": the month is the first three
/// letters of the word, two-digit-valued years map to 1950–2049. Evaluated in UTC.
fn legacy(word: &str, day: &str, year: &str) -> Option<i64> {
    let w = word.to_ascii_lowercase();
    let m = MONTHS.iter().position(|p| w.starts_with(p))? as i64 + 1;
    let y: i64 = year.parse().ok()?;
    let y = match y { 0..=49 => y + 2000, 50..=99 => y + 1900, _ => y };
    utc_ms(y, m, day.parse().ok()?)
}

/// Port of `parseDue`. TS reads the two worded forms in the host's local time zone; this reads
/// them as UTC (what the server and the fixtures run in).
pub fn parse_due(text: &str) -> Option<i64> {
    let s = Js::new(text).group(&DUE, 1)?;
    let parts: Vec<&str> = s.split(is_js_space).filter(|p| !p.is_empty()).collect();
    match parts.as_slice() {
        [iso] => {
            let mut it = iso.split('-').map(str::parse::<i64>);
            let (y, m, d) = (it.next()?.ok()?, it.next()?.ok()?, it.next()?.ok()?);
            utc_ms(y, m, d)
        }
        [a, b, y] if a.starts_with(|c: char| c.is_ascii_digit()) => legacy(b, a, y),
        [w, d, y] => legacy(w, d.trim_end_matches(','), y),
        _ => None,
    }
}

/// Rules-only extraction. Always available, no network, no key.
pub fn parse_email(text: &str) -> IntakeDraft {
    let t = Js::new(text);
    let wallet = addresses(&t).into_iter().next().and_then(|a| a.parse::<Address>().ok());
    let amount = parse_amount_text(text);
    let payee_name = match FROM.find_from_ucs2(&t.1, 0).next() {
        Some(m) => {
            let g = m.group(1).or(m.group(2)).map(|r| String::from_utf16_lossy(&t.0[r])).unwrap_or_default();
            Some(clean(&g)).filter(|s| !s.is_empty())
        }
        None => t.group(&SIGNOFF, 1).map(|s| clean(&s)),
    };
    let invoice_number = t.all(&INVOICE_NO, 1).into_iter().find(|x| x.bytes().any(|b| b.is_ascii_digit())).map(|x| x.to_uppercase());
    let memo = t.group(&SUBJECT, 1).or_else(|| t.group(&FOR, 1)).map(|m| slice_utf16(&clean(&m), 80));
    let mut flags = flag_text(text);
    if amount.is_none() {
        flags.push(IntakeFlag::NoAmount);
    }
    IntakeDraft { payee_name, amount, claimed_wallet: wallet, invoice_number, memo, due_at: parse_due(text), flags, source: DraftSource::Rules }
}

/// `/^\d+(\.\d{1,18})?$/` and `Number(a) > 0`.
fn model_amount_ok(a: &str) -> bool {
    let (int, frac) = a.split_once('.').map_or((a, None), |(i, f)| (i, Some(f)));
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    !int.is_empty() && digits(int) && frac.is_none_or(|f| (1..=18).contains(&f.len()) && digits(f)) && positive(a)
}

/// Merge a model's draft with the rules. The model may fill blanks; it never removes a flag, and
/// its wallet only counts if that exact address appears in the email.
pub fn merge_drafts(text: &str, rules: &IntakeDraft, model: Option<&ModelDraft>) -> IntakeDraft {
    let Some(model) = model else { return rules.clone() };
    let in_text: Vec<String> = addresses(&Js::new(text)).into_iter().map(|a| a.to_ascii_lowercase()).collect();
    let amount = model.amount.clone().filter(|a| model_amount_ok(a)).or_else(|| rules.amount.clone());
    let mut flags: Vec<IntakeFlag> = Vec::new();
    let model_flags = model.flags.iter().flatten().filter_map(|f| IntakeFlag::from_wire(f));
    for f in rules.flags.iter().copied().chain(model_flags) {
        if f != IntakeFlag::NoAmount && !flags.contains(&f) {
            flags.push(f);
        }
    }
    if amount.is_none() {
        flags.push(IntakeFlag::NoAmount);
    }
    let model_wallet = model
        .claimed_wallet
        .as_deref()
        .filter(|w| !w.is_empty() && in_text.contains(&w.to_ascii_lowercase()))
        .and_then(|w| w.parse::<Address>().ok());
    IntakeDraft {
        payee_name: rules.payee_name.clone().or_else(|| model.payee_name.clone()),
        amount,
        claimed_wallet: rules.claimed_wallet.or(model_wallet),
        invoice_number: rules.invoice_number.clone().or_else(|| model.invoice_number.clone()),
        memo: model.memo.clone().or_else(|| rules.memo.clone()),
        due_at: rules.due_at.or(model.due_at),
        flags,
        source: DraftSource::Model,
    }
}
