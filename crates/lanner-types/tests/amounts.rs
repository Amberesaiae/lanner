//! TS parity (fixtures from `amounts.ts` via lanner-domain/parity/gen.ts) and properties.
use lanner_types::*;
use proptest::prelude::*;
use serde_json::Value;

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../fixtures/amounts.json")).unwrap()
}

#[test]
fn parse_matches_ts() {
    let f = fixtures();
    let cases = f["parse"].as_array().unwrap();
    for c in cases {
        let got = Amount::parse(c["input"].as_str().unwrap(), c["decimals"].as_u64().unwrap() as u8);
        let want = c["out"].as_str().map(|s| Amount(s.parse().unwrap()));
        assert_eq!(got, want, "parse {c}");
    }
    eprintln!("amount parse parity: {} cases", cases.len());
}

#[test]
fn format_matches_ts() {
    let f = fixtures();
    let cases = f["format"].as_array().unwrap();
    for c in cases {
        let a = Amount(c["units"].as_str().unwrap().parse().unwrap());
        let got = a.format(c["decimals"].as_u64().unwrap() as u8, c["min"].as_u64().unwrap() as u8);
        assert_eq!(got, c["out"].as_str().unwrap(), "format {c}");
    }
    eprintln!("amount format parity: {} cases", cases.len());
}

#[test]
fn tusd8_rejects_a_seventh_decimal() {
    assert_eq!(Amount::parse("12.50", 6), Some(Amount(12_500_000)));
    assert_eq!(Amount::parse("1.1234567", 6), None);
    assert_eq!(Amount::parse("1e3", 6), None);
    assert_eq!(Amount::parse("-1", 6), None);
}

#[test]
fn wire_forms() {
    let a: Amount = serde_json::from_str("\"340282366920938463463374607431768211455\"").unwrap();
    assert_eq!(a, Amount(u128::MAX));
    for bad in ["12", "\"\"", "\"-1\"", "\"1.5\"", "\"340282366920938463463374607431768211456\"", "\" 1\""] {
        assert!(serde_json::from_str::<Amount>(bad).is_err(), "{bad}");
    }
    let addr: Address = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed".parse().unwrap();
    assert_eq!(addr.to_string(), "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"); // EIP-55 test vector
    assert!("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beae".parse::<Address>().is_err());
    let snap = r#"{"version":2,"owner":null,"businessName":null,"agentAddress":null,"invoices":[]}"#;
    let s: Snapshot = serde_json::from_str(snap).unwrap();
    assert_eq!(serde_json::to_string(&s).unwrap(), snap);
    assert!(serde_json::from_str::<Snapshot>(&snap.replace(":2", ":3")).is_err());
    assert!(serde_json::from_str::<Snapshot>(&snap.replace("}", ",\"x\":1}")).is_err());
    assert_eq!(RevertCode::from_name("Nope"), RevertCode::Unknown("Nope".into()));
    for n in RevertCode::KNOWN {
        assert_eq!(RevertCode::from_name(n).name(), n);
    }
}

proptest! {
    #[test]
    fn parse_never_panics(s in "\\PC{0,40}", d in any::<u8>()) {
        let _ = Amount::parse(&s, d);
    }

    #[test]
    fn format_then_parse_is_identity(v in 1u128.., d in 0u8..=38) {
        // Values that format to more integer digits than u128 holds at `d` decimals can't parse back.
        prop_assert_eq!(Amount::parse(&Amount(v).format(d, 0), d), Some(Amount(v)));
    }

    #[test]
    fn address_round_trips(b in any::<[u8; 20]>()) {
        let a = Address(b);
        prop_assert_eq!(a.to_string().parse::<Address>(), Ok(a));
        prop_assert_eq!(a.to_lower_hex().parse::<Address>(), Ok(a));
    }

    #[test]
    fn wire_amount_round_trips(v in any::<u128>()) {
        let j = serde_json::to_string(&Amount(v)).unwrap();
        prop_assert_eq!(serde_json::from_str::<Amount>(&j).unwrap(), Amount(v));
    }
}

#[test]
fn every_revert_maps_to_its_code_and_back() {
    use lanner_types::{Amount, Revert, RevertCode};
    let with_args = [
        Revert::ExceedsPerInvoiceCap { amount: Amount(2), cap: Amount(1) },
        Revert::ExceedsDailyCap { amount: Amount(2), remaining: Amount(1) },
        Revert::RecoveryTooEarly { executable_at: 5 },
    ];
    for name in RevertCode::KNOWN {
        let code = RevertCode::from_name(name);
        match Revert::bare(&code) {
            Some(r) => assert_eq!((r.name(), RevertCode::from(r)), (name, code)),
            None => assert!(with_args.iter().any(|r| r.name() == name), "{name}"),
        }
    }
    assert_eq!(Revert::bare(&RevertCode::from_name("Reentrancy")), None);
}

#[test]
fn tx_hashes_and_invoice_refs_round_trip_as_lower_hex() {
    use lanner_types::{Hex, InvoiceRef, TxHash};
    let h: TxHash = format!("0x{}", "AB".repeat(32)).parse().unwrap();
    assert_eq!(h.to_string(), format!("0x{}", "ab".repeat(32)));
    assert_eq!(serde_json::to_string(&h).unwrap(), format!("\"0x{}\"", "ab".repeat(32)));
    assert_eq!(Hex::from(h).as_str(), h.to_string());
    assert!("0x01".parse::<TxHash>().is_err());
    assert_eq!(InvoiceRef::from_id("INV-1").unwrap().to_string(), format!("0x494e562d31{}", "0".repeat(54)));
    assert!(InvoiceRef::from_id(&"x".repeat(32)).is_some());
    assert!(InvoiceRef::from_id(&"x".repeat(33)).is_none());
}
