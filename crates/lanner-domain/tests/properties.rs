//! Invariants (RUST-ENGINE-REBUILD §8.2) and no-panic properties over arbitrary input.
use lanner_domain::{diff, engine, intake, invoice, notices};
use lanner_types::*;
use proptest::prelude::*;
use std::collections::HashMap;

fn addr(i: u8) -> Address {
    Address([i; 20])
}

fn arb_invoice() -> impl Strategy<Value = Invoice> {
    (0u8..4, 0u128..200, 0u64..10, 0usize..5, any::<bool>(), prop::option::of(0u8..4)).prop_map(|(p, amount, due, st, conf, claimed)| Invoice {
        id: format!("INV-{p}{amount}{due}{st}"),
        payee: (p > 0).then(|| addr(p)),
        payee_name: "p".into(),
        memo: String::new(),
        amount: Amount(amount),
        due_at: due,
        created_at: 0,
        claimed_wallet: claimed.map(|c| addr(10 + c)),
        status: [InvoiceStatus::AwaitingPayee, InvoiceStatus::Ready, InvoiceStatus::Held, InvoiceStatus::Paid, InvoiceStatus::Rejected][st],
        hold: None,
        confirmation_requested: conf.then_some(true),
        paid: None,
    })
}

fn arb_ctx() -> impl Strategy<Value = engine::EngineContext> {
    (0u128..300, 0u128..400, 0u128..400, 0u128..500, 0u128..500, any::<bool>(), prop::collection::vec((1u8..4, 0u8..4, any::<bool>(), prop::option::of(any::<bool>())), 0..4))
        .prop_map(|(spent, per, day, bal, allow, can, views)| engine::EngineContext {
            now: 1_000_000,
            recent_change_ms: 0,
            intent: Some(Intent { agent: addr(99), max_per_invoice: Amount(per), max_per_day: Amount(day), expiry: 2_000_000 }),
            paused: false,
            spent_today: Amount(spent),
            balance: Amount(bal),
            allowance: Amount(allow),
            payees: views
                .into_iter()
                .map(|(p, w, reg, approved)| {
                    let chain = PayeeChain { registered: reg, payout_wallet: Some(addr(10 + w)), last_changed_at: None, nonce: 0, recovery: None };
                    (addr(p), engine::PayeeView { chain, history: vec![], approved })
                })
                .collect::<HashMap<_, _>>(),
            agent_can_pay: can,
        })
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(2000))]

    #[test]
    fn reconcile_never_pays_past_the_daily_cap(invs in prop::collection::vec(arb_invoice(), 0..10), c in arb_ctx()) {
        let r = engine::reconcile(&invs, &c);
        let total: u128 = r.pay.iter().map(|i| i.amount.0).sum();
        let i = c.intent.as_ref().unwrap();
        prop_assert!(r.pay.is_empty() || c.spent_today.0 + total <= i.max_per_day.0);
        prop_assert!(total <= c.balance.0 && total <= c.allowance.0);
        prop_assert_eq!(r.invoices.len(), invs.len());
        for (before, after) in invs.iter().zip(&r.invoices) {
            prop_assert_eq!(&before.id, &after.id);
            if !before.status.is_open() { prop_assert_eq!(before, after); }
        }
        for p in &r.pay {
            prop_assert!(p.status == InvoiceStatus::Ready && p.amount <= i.max_per_invoice);
            prop_assert!(p.claimed_wallet.is_none() || p.claimed_wallet == c.payees[&p.payee.unwrap()].chain.payout_wallet);
        }
        if !c.agent_can_pay { prop_assert!(r.pay.is_empty()); }
    }

    #[test]
    fn invoice_ref_round_trips(id in "[^\u{0}]{0,32}") {
        match invoice::to_invoice_ref(&id) {
            Ok(r) => prop_assert_eq!(invoice::from_invoice_ref(&r), id.strip_prefix('\u{feff}').unwrap_or(&id)),
            Err(_) => prop_assert!(id.len() > 32),
        }
    }

    #[test]
    fn invoice_ref_rejects_over_32_bytes(id in "\\PC{0,64}") {
        prop_assert_eq!(invoice::to_invoice_ref(&id).is_ok(), id.len() <= 32);
    }

    #[test]
    fn from_ref_never_panics(b in any::<[u8; 32]>()) {
        let _ = invoice::from_invoice_ref(&InvoiceRef(b));
    }

    #[test]
    fn intake_never_panics(text in "(\\PC|[\r\n\u{2028}]|0x[0-9a-f]{40}|due |total |\\$){0,60}", m in any::<Option<(Option<String>, Option<String>, Option<i64>)>>()) {
        let rules = intake::parse_email(&text);
        prop_assert_eq!(rules.flags.contains(&IntakeFlag::NoAmount), rules.amount.is_none());
        let model = m.map(|(amount, claimed_wallet, due_at)| ModelDraft { amount, claimed_wallet, due_at, flags: Some(vec!["urgency".into(), "x".into()]), ..Default::default() });
        let merged = intake::merge_drafts(&text, &rules, model.as_ref());
        // Rules beat the model: no rules flag dropped, and a rules wallet is never replaced.
        for f in rules.flags.iter().filter(|f| **f != IntakeFlag::NoAmount) { prop_assert!(merged.flags.contains(f)); }
        if rules.claimed_wallet.is_some() { prop_assert_eq!(merged.claimed_wallet, rules.claimed_wallet); }
        if let Some(w) = merged.claimed_wallet {
            prop_assert!(text.to_ascii_lowercase().contains(&w.to_lower_hex()));
        }
        let _ = intake::parse_due(&text);
    }

    #[test]
    fn diff_counts_match(a in "\\PC{0,50}", b in "\\PC{0,50}") {
        let d = diff::diff_addresses(&a, &b);
        prop_assert_eq!(d.a.len(), a.chars().count());
        prop_assert_eq!(d.changed as usize, d.a.iter().filter(|c| c.differs).count().max(d.b.iter().filter(|c| c.differs).count()));
        prop_assert_eq!(diff::to_rows(&d.a, 8).concat(), d.a);
    }

    #[test]
    fn notices_never_panic(now in any::<u64>(), exp in any::<u64>(), gas in any::<Option<u128>>(), min in any::<Option<u128>>()) {
        let v = notices::NoticeView { chain_now: now, balance: Amount(1), allowance: Amount(1), intent: Some(Intent { agent: addr(1), max_per_invoice: Amount(2), max_per_day: Amount(2), expiry: exp }), paused: false, agent_gas: gas.map(Amount) };
        let n = notices::derive_notices(Some(&v), min.map(Amount));
        prop_assert!(!(n.contains(&notices::NoticeId::Expired) && n.contains(&notices::NoticeId::Expiring)));
    }
}

#[test]
fn ts_unit_cases() {
    // From amounts.test.ts / intake.test.ts at 6c6c05c.
    assert_eq!(invoice::to_invoice_ref("INV-1042").unwrap().to_string(), "0x494e562d31303432000000000000000000000000000000000000000000000000");
    assert!(invoice::to_invoice_ref(&"x".repeat(33)).is_err());
    assert_eq!(invoice::next_invoice_id(&[], "INV-"), "INV-1001");
    assert_eq!(invoice::next_invoice_id(&["INV-1003".into(), "INV-1001".into(), "other".into()], "INV-"), "INV-1004");
    assert_eq!(intake::parse_amount_text("Total: 1,250.50").as_deref(), Some("1250.50"));
    assert_eq!(intake::parse_amount_text("€ 99").as_deref(), Some("99"));
    assert_eq!(intake::parse_amount_text("nothing here"), None);
    assert_eq!(intake::parse_due("Due date: 2026-12-20"), Some(1_797_724_800_000));
    assert_eq!(intake::parse_due("due 31 Feb 2026"), Some(1_772_496_000_000)); // V8 rolls into March
    assert_eq!(intake::flag_text("Please don't call our office"), vec![IntakeFlag::Secrecy]);
    let text = "Invoice 7 for 10 USDC";
    let m = ModelDraft { claimed_wallet: Some("0x1111111111111111111111111111111111111111".into()), ..Default::default() };
    assert_eq!(intake::merge_drafts(text, &intake::parse_email(text), Some(&m)).claimed_wallet, None);
}
