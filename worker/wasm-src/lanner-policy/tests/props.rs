use lanner_policy::*;
use proptest::prelude::*;

fn wallet() -> impl Strategy<Value = Option<String>> {
    prop_oneof![Just(None), Just(Some("0xAa".to_string())), Just(Some("0xaa".to_string())), Just(Some("0xbb".to_string()))]
}
fn ev() -> impl Strategy<Value = WalletEvent> {
    (0..3u8, any::<u64>()).prop_map(|(k, at)| WalletEvent {
        kind: [EventKind::Registered, EventKind::Rotated, EventKind::Recovered][k as usize],
        at,
    })
}
fn input() -> impl Strategy<Value = DecideInput> {
    let a = prop_oneof![0u128..2000, any::<u128>()];
    (
        (any::<u64>(), any::<u64>(), any::<bool>(), proptest::option::of((a.clone(), a.clone(), any::<u64>())), any::<bool>()),
        (wallet(), any::<bool>(), wallet(), proptest::collection::vec(ev(), 0..5), any::<bool>()),
        (a.clone(), a.clone(), a.clone(), a),
    )
        .prop_map(|((now, rc, paused, intent, registered), (pw, recovery, cw, history, paid), (amount, spent, balance, allowance))| DecideInput {
            now,
            recent_change_ms: rc,
            paused,
            intent: intent.map(|(mi, md, expiry)| Intent { max_per_invoice: mi, max_per_day: md, expiry }),
            registered,
            payout_wallet: pw,
            recovery,
            claimed_wallet: cw,
            history,
            paid_before: paid,
            amount,
            spent_today: spent,
            balance,
            allowance,
        })
}

proptest! {
    /// Never approved if any single rule fails; decide never panics.
    #[test]
    fn never_pay_if_a_rule_fails(c in input()) {
        let d = decide(&c);
        if d.is_pay() {
            let i = c.intent.as_ref().expect("pay implies intent");
            prop_assert!(!c.paused && c.now <= i.expiry);
            prop_assert!(c.registered && c.payout_wallet.is_some());
            prop_assert!(c.amount <= c.allowance && c.amount <= c.balance);
            prop_assert!(!c.recovery);
            prop_assert!(c.paid_before);
            prop_assert!(c.amount <= i.max_per_invoice);
            prop_assert!(c.spent_today.checked_add(c.amount).is_some_and(|t| t <= i.max_per_day));
            if let Some(last) = c.history.iter().rev().find(|e| e.kind != EventKind::Registered) {
                prop_assert!(c.now >= last.at && c.now - last.at >= c.recent_change_ms);
            }
        }
    }

    /// A batch never spends beyond the daily cap.
    #[test]
    fn sequence_respects_daily_cap(c in input(), amounts in proptest::collection::vec(0u128..3000, 0..8)) {
        let ds = decide_sequence(&c, &amounts);
        prop_assert_eq!(ds.len(), amounts.len());
        if let Some(i) = &c.intent {
            let paid: u128 = ds.iter().zip(&amounts).filter(|(d, _)| d.is_pay()).map(|(_, a)| *a).sum();
            if paid > 0 { prop_assert!(c.spent_today.saturating_add(paid) <= i.max_per_day); }
        }
    }

    #[test]
    fn router_ok_implies_all_guards(caller in 0..3u8, now in any::<u64>(), amount in any::<u128>(), spent in any::<u128>(),
            mi in any::<u128>(), md in any::<u128>(), exp in any::<u64>(), flags in any::<[bool; 4]>(), has in any::<bool>()) {
        let r = RouterInput {
            now, caller: [Caller::Owner, Caller::Agent, Caller::Other][caller as usize],
            intent: has.then_some(Intent { max_per_invoice: mi, max_per_day: md, expiry: exp }),
            paused: flags[0], amount, payee_registered: flags[1], payee_approved: flags[2], invoice_paid: flags[3], spent_today: spent,
        };
        if router_guard(&r).is_ok() {
            prop_assert!(!r.paused && r.amount > 0 && r.payee_registered && !r.invoice_paid && r.caller != Caller::Other);
            prop_assert!(r.now <= exp && r.amount <= mi);
            prop_assert!(spent.checked_add(amount).is_some_and(|t| t <= md));
        }
    }
}
