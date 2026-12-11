//! TS parity: fixtures written by `parity/gen.ts` from the real TS domain at lanner 6c6c05c.
//! Each test asserts Rust output equals the TS output as JSON values.
use lanner_domain::{diff, engine, intake, invoice, notices};
use lanner_types::*;
use serde_json::{json, Value};

fn load(name: &str) -> Value {
    let p = format!("{}/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}
fn arr(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}
fn to<T: serde::de::DeserializeOwned>(v: &Value) -> T {
    serde_json::from_value(v.clone()).unwrap_or_else(|e| panic!("{e}: {v}"))
}

#[test]
fn reconcile_matches_ts() {
    let f = load("reconcile.json");
    let (mut paid, mut changed) = (0, 0);
    for c in arr(&f) {
        let invoices: Vec<Invoice> = to(&c["invoices"]);
        let ctx: engine::EngineContext = to(&c["ctx"]);
        let got = serde_json::to_value(engine::reconcile(&invoices, &ctx)).unwrap();
        assert_eq!(got, c["out"], "reconcile case {}", c["ctx"]);
        paid += arr(&c["out"]["pay"]).len();
        changed += c["out"]["changed"].as_bool().unwrap() as usize;
    }
    eprintln!("reconcile parity: {} cases, {paid} payments scheduled, {changed} changed", arr(&f).len());
}

#[test]
fn summarise_payees_matches_ts() {
    let f = load("summarise-payees.json");
    for c in arr(&f) {
        let invoices: Vec<Invoice> = to(&c["invoices"]);
        assert_eq!(serde_json::to_value(invoice::summarise_payees(&invoices)).unwrap(), c["out"]);
    }
    eprintln!("summarisePayees parity: {} cases", arr(&f).len());
}

#[test]
fn invoice_refs_match_ts() {
    let f = load("invoice-ref.json");
    for c in arr(&f["toRef"]) {
        let got = invoice::to_invoice_ref(c["id"].as_str().unwrap()).ok().map(|r| r.to_string());
        assert_eq!(got.as_deref(), c["ref"].as_str(), "toRef {c}");
        if let Some(r) = got {
            let back = invoice::from_invoice_ref(&r.parse().unwrap());
            assert_eq!(back, c["id"].as_str().unwrap().trim_end_matches('\0'));
        }
    }
    for c in arr(&f["fromRef"]) {
        let r: InvoiceRef = c["ref"].as_str().unwrap().parse().unwrap();
        assert_eq!(invoice::from_invoice_ref(&r), c["id"].as_str().unwrap(), "fromRef {c}");
    }
    for c in arr(&f["next"]) {
        let existing: Vec<String> = to(&c["existing"]);
        assert_eq!(invoice::next_invoice_id(&existing, c["prefix"].as_str().unwrap()), c["out"].as_str().unwrap(), "next {c}");
    }
    eprintln!("invoice parity: {} toRef, {} fromRef, {} nextInvoiceId", arr(&f["toRef"]).len(), arr(&f["fromRef"]).len(), arr(&f["next"]).len());
}

/// TS echoes the wallet's casing from the email; Rust emits EIP-55. Compare case-insensitively.
fn norm(mut v: Value) -> Value {
    if let Some(w) = v.get_mut("claimedWallet") {
        if let Some(s) = w.as_str() {
            *w = json!(s.to_ascii_lowercase());
        }
    }
    v
}

#[test]
fn intake_matches_ts() {
    let f = load("intake.json");
    let mut merges = 0;
    for c in arr(&f) {
        let text = c["text"].as_str().unwrap();
        assert_eq!(serde_json::to_value(intake::flag_text(text)).unwrap(), c["flags"], "flagText {text:?}");
        assert_eq!(intake::parse_amount_text(text).as_deref(), c["amount"].as_str(), "parseAmountText {text:?}");
        assert_eq!(intake::parse_due(text), c["due"].as_i64(), "parseDue {text:?}");
        let rules = intake::parse_email(text);
        assert_eq!(norm(serde_json::to_value(&rules).unwrap()), norm(c["rules"].clone()), "parseEmail {text:?}");
        for m in arr(&c["merges"]) {
            let model: Option<ModelDraft> = to(&m["model"]);
            let got = intake::merge_drafts(text, &rules, model.as_ref());
            assert_eq!(norm(serde_json::to_value(got).unwrap()), norm(m["out"].clone()), "mergeDrafts {text:?} {}", m["model"]);
            merges += 1;
        }
    }
    eprintln!("intake parity: {} emails x (flagText, parseAmountText, parseDue, parseEmail), {merges} mergeDrafts", arr(&f).len());
}

#[test]
fn diff_notices_reverts_match_ts() {
    let d = load("diff.json");
    for c in arr(&d) {
        let got = diff::diff_addresses(c["a"].as_str().unwrap(), c["b"].as_str().unwrap());
        assert_eq!(serde_json::to_value(got).unwrap(), c["out"], "diff {c}");
    }
    let n = load("notices.json");
    for c in arr(&n) {
        let view: Option<notices::NoticeView> = to(&c["view"]);
        let min: Option<Amount> = to(&c["agentGasMin"]);
        assert_eq!(serde_json::to_value(notices::derive_notices(view.as_ref(), min)).unwrap(), c["out"], "notices {c}");
    }
    let r = load("revert.json");
    for c in arr(&r) {
        let got = engine::hold_from_revert(&RevertCode::from_name(c["code"].as_str().unwrap()));
        assert_eq!(serde_json::to_value(got).unwrap(), c["out"]);
    }
    eprintln!("parity: {} diffAddresses, {} deriveNotices, {} holdFromRevert", arr(&d).len(), arr(&n).len(), arr(&r).len());
}
