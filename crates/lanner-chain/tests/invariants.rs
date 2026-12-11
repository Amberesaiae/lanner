//! Proptest state machine over the ledger: random operation sequences from random actors
//! (including the zero address), with the ledger's promises checked after every step.

use lanner_chain::ledger::Ledger;
use lanner_chain::*;
use proptest::prelude::*;

const N: usize = 6; // actors; index N is the zero address
const HOUR: Millis = 3_600_000;
const INVOICES: u8 = 40;

fn who(i: usize) -> Address {
    if i == N {
        Address::ZERO
    } else {
        Address([i as u8 + 1; 20])
    }
}

#[derive(Debug, Clone)]
enum Op {
    Mint(usize, Amount),
    Approve(usize, Amount),
    SetIntent {
        owner: usize,
        agent: usize,
        per_invoice: Amount,
        per_day: Amount,
        expires_in: Millis,
    },
    ClearIntent(usize),
    Pause(usize, bool),
    ApprovePayee(usize, usize),
    RevokePayee(usize, usize),
    Register(usize, usize),
    Rotate {
        payee: usize,
        new: usize,
        signer: usize,
        stale: bool,
    },
    RequestRecovery {
        sender: usize,
        payee: usize,
        new: usize,
    },
    Veto(usize, usize),
    Finalize(usize, usize),
    Pay {
        sender: usize,
        owner: usize,
        invoice: u8,
        payee: usize,
        amount: Amount,
    },
    Advance(Millis),
    SendNative(usize, usize, Amount),
    RegisterAgent(usize),
}

fn actor() -> impl Strategy<Value = usize> {
    prop_oneof![9 => 0..N, 1 => Just(N)]
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        2 => (actor(), 0..5_000u128).prop_map(|(a, n)| Op::Mint(a, Amount(n))),
        2 => (actor(), 0..5_000u128).prop_map(|(a, n)| Op::Approve(a, Amount(n))),
        2 => (actor(), actor(), 0..=500u128, 0..=1_500u128, 0..240 * HOUR)
            .prop_map(|(owner, agent, per_invoice, per_day, expires_in)| Op::SetIntent { owner, agent, per_invoice: Amount(per_invoice), per_day: Amount(per_day), expires_in }),
        1 => actor().prop_map(Op::ClearIntent),
        1 => (actor(), any::<bool>()).prop_map(|(a, p)| Op::Pause(a, p)),
        2 => (actor(), actor()).prop_map(|(a, b)| Op::ApprovePayee(a, b)),
        1 => (actor(), actor()).prop_map(|(a, b)| Op::RevokePayee(a, b)),
        2 => (actor(), actor()).prop_map(|(a, b)| Op::Register(a, b)),
        2 => (actor(), actor(), actor(), prop::bool::weighted(0.2))
            .prop_map(|(payee, new, signer, stale)| Op::Rotate { payee, new, signer, stale }),
        1 => (actor(), actor(), actor()).prop_map(|(sender, payee, new)| Op::RequestRecovery { sender, payee, new }),
        1 => (actor(), actor()).prop_map(|(a, b)| Op::Veto(a, b)),
        1 => (actor(), actor()).prop_map(|(a, b)| Op::Finalize(a, b)),
        3 => (actor(), actor(), 0..INVOICES, actor(), 0..=600u128)
            .prop_map(|(sender, owner, invoice, payee, amount)| Op::Pay { sender, owner, invoice, payee, amount: Amount(amount) }),
        // Plausible payments: an owner or the usual agent (5), paying a likely payee.
        9 => (prop_oneof![Just(0usize), Just(1), Just(5), Just(5)], 0..3usize, 0..INVOICES, 3..5usize, 1..=300u128)
            .prop_map(|(s, owner, invoice, payee, amount)| Op::Pay { sender: if s == 5 { 5 } else { owner }, owner, invoice, payee, amount: Amount(amount) }),
        2 => (0..80 * HOUR).prop_map(Op::Advance),
        // Land near the recovery deadline and day boundaries, where off-by-one bugs live.
        1 => (RECOVERY_DELAY_MS - 2_000..RECOVERY_DELAY_MS + 2_000).prop_map(Op::Advance),
        1 => (0..2_000 as Millis).prop_map(Op::Advance),
        1 => (actor(), actor(), 0..100u128).prop_map(|(a, b, n)| Op::SendNative(a, b, Amount(n))),
        1 => actor().prop_map(Op::RegisterAgent),
    ]
}

fn pay_args(owner: usize, invoice: u8, payee: usize, amount: Amount) -> PayArgs {
    PayArgs {
        owner: who(owner),
        invoice: InvoiceRef::from_id(&format!("INV-{invoice}")).unwrap(),
        payee: who(payee),
        amount,
    }
}

/// Apply one op. `Err` means the ledger refused it.
fn apply(l: &mut Ledger, op: &Op) -> Result<(), Revert> {
    match *op {
        Op::Mint(a, n) => l.mint(who(a), n),
        Op::Approve(a, n) => {
            let _ = l.approve(who(a), n);
        }
        Op::SetIntent {
            owner,
            agent,
            per_invoice,
            per_day,
            expires_in,
        } => {
            let i = Intent {
                agent: who(agent),
                max_per_invoice: per_invoice,
                max_per_day: per_day,
                expiry: l.now() + expires_in,
            };
            l.set_intent(who(owner), i)?;
        }
        Op::ClearIntent(a) => {
            let _ = l.clear_intent(who(a));
        }
        Op::Pause(a, p) => {
            let _ = l.set_paused(who(a), p);
        }
        Op::ApprovePayee(a, b) => {
            let _ = l.approve_payee(who(a), who(b))?;
        }
        Op::RevokePayee(a, b) => {
            let _ = l.revoke_payee(who(a), who(b));
        }
        Op::Register(a, b) => {
            let _ = l.register(who(a), who(b))?;
        }
        Op::Rotate {
            payee,
            new,
            signer,
            stale,
        } => {
            let nonce = l.payee(who(payee)).nonce + u128::from(stale);
            l.rotate(who(payee), who(new), who(signer), nonce)?;
        }
        Op::RequestRecovery { sender, payee, new } => {
            let _ = l.request_recovery(who(sender), who(payee), who(new))?;
        }
        Op::Veto(a, b) => {
            let _ = l.veto_recovery(who(a), who(b))?;
        }
        Op::Finalize(a, b) => {
            let _ = l.finalize_recovery(who(a), who(b))?;
        }
        Op::Pay {
            sender,
            owner,
            invoice,
            payee,
            amount,
        } => {
            let _ = l.pay(who(sender), pay_args(owner, invoice, payee, amount))?;
        }
        Op::Advance(ms) => l.advance(ms),
        Op::SendNative(a, b, n) => {
            let _ = l.send_native(who(a), who(b), n)?;
        }
        Op::RegisterAgent(a) => {
            let _ = l.register_agent(who(a), "ipfs://x");
        }
    }
    Ok(())
}

fn step(l: &mut Ledger, op: &Op) -> Result<(), TestCaseError> {
    let before = l.clone();
    let preflight = match *op {
        Op::Pay {
            sender,
            owner,
            invoice,
            payee,
            amount,
        } => Some(before.check_pay(who(sender), pay_args(owner, invoice, payee, amount))),
        _ => None,
    };
    let result = apply(l, op);

    // A revert changes nothing at all.
    if result.is_err() {
        prop_assert_eq!(&*l, &before, "a reverted {:?} changed state", op);
    }
    // The dry run predicts the payment exactly: same revert, or the wallet that got paid.
    if let (Some(pre), Op::Pay { owner, amount, .. }) = (preflight, op) {
        match (pre, result) {
            (Err(a), Err(b)) => prop_assert_eq!(a, b),
            (Ok(wallet), Ok(())) => {
                if wallet != who(*owner) {
                    prop_assert_eq!(l.balance_of(wallet), Amount(before.balance_of(wallet).0 + amount.0));
                }
            }
            (pre, res) => prop_assert!(false, "dry run said {:?}, pay said {:?}", pre, res),
        }
    }
    for a in (0..=N).map(who) {
        // Paid never unsets.
        for i in 0..INVOICES {
            let r = InvoiceRef::from_id(&format!("INV-{i}")).unwrap();
            prop_assert!(!before.is_paid(a, r) || l.is_paid(a, r), "invoice unset");
        }
        // A wallet change (rotation or recovery, even to the same wallet) bumps
        // lastChangedAt to now and burns exactly one nonce; nothing else touches either.
        let (p0, p1) = (before.payee(a), l.payee(a));
        prop_assert!(
            p0.registered <= p1.registered,
            "a payee was unregistered"
        );
        if p0.registered && p1.registered {
            if p1.nonce != p0.nonce {
                prop_assert_eq!(p1.nonce, p0.nonce + 1);
                prop_assert_eq!(p1.last_changed_at, Some(l.now()));
            } else {
                prop_assert_eq!((p0.payout_wallet, p0.last_changed_at), (p1.payout_wallet, p1.last_changed_at));
            }
        }
    }
    l.check_invariants().map_err(TestCaseError::fail)
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 2_000, ..ProptestConfig::default() })]

    #[test]
    fn every_sequence_keeps_the_ledgers_promises(ops in prop::collection::vec(op(), 1..200)) {
        let mut l = Ledger::new(1_765_000_000_000);
        for op in &ops {
            step(&mut l, op)?;
        }
    }
}

fn funded_world() -> Ledger {
    let mut l = Ledger::new(1_765_000_000_000);
    for o in 0..3 {
        l.mint(who(o), Amount(1_000_000));
        l.approve(who(o), Amount(1_000_000));
        l.set_intent(
            who(o),
            Intent {
                agent: who(5),
                max_per_invoice: Amount(400),
                max_per_day: Amount(1_000),
                expiry: l.now() + 200 * HOUR,
            },
        )
        .unwrap();
    }
    for p in 3..5 {
        l.register(who(p), who(p)).unwrap();
        for o in 0..3 {
            l.approve_payee(who(o), who(p)).unwrap();
        }
    }
    l
}

// From a set-up world (funded owners, approved registered payees), so payments succeed often.
proptest! {
    #![proptest_config(ProptestConfig { cases: 2_000, ..ProptestConfig::default() })]

    #[test]
    fn a_funded_world_keeps_the_ledgers_promises(ops in prop::collection::vec(op(), 1..200)) {
        let mut l = funded_world();
        for op in &ops {
            step(&mut l, op)?;
        }
    }
}

/// The generator is not vacuous: over 500 funded sequences, count what actually succeeded.
#[test]
fn the_generator_reaches_successful_payments_rotations_and_recoveries() {
    use proptest::strategy::ValueTree;
    use proptest::test_runner::TestRunner;
    let mut runner = TestRunner::deterministic();
    let (mut pays, mut rot, mut fin, mut steps) = (0, 0, 0, 0);
    for _ in 0..500 {
        let ops = prop::collection::vec(op(), 1..200)
            .new_tree(&mut runner)
            .unwrap()
            .current();
        let mut l = funded_world();
        for op in &ops {
            steps += 1;
            if apply(&mut l, op).is_ok() {
                match op {
                    Op::Pay { .. } => pays += 1,
                    Op::Rotate { .. } => rot += 1,
                    Op::Finalize(..) => fin += 1,
                    _ => {}
                }
            }
        }
    }
    eprintln!("steps {steps}: successful pays {pays}, rotations {rot}, finalized recoveries {fin}");
    assert!(pays > 1_000 && rot > 100 && fin > 10);
}
