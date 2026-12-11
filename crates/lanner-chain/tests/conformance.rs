//! One behavioural spec for every chain adapter, ported from
//! `frontend/src/adapters/chain/conformance.ts` (which mirrors contracts/test/SpritePay.t.sol).
//! Every case is generic over `H: Harness`; `conformance!` instantiates them for an adapter.

mod common;

use common::*;
use lanner_chain::*;
use Who::*;

const DAY: Millis = 86_400_000;

async fn setup<H: Harness>(h: H) -> H {
    let owner = h.as_(Owner);
    h.mint(h.addr(Owner), u(100_000)).await;
    owner.approve(u(50_000)).await.unwrap();
    let now = owner.now().await.unwrap();
    owner
        .set_intent(Intent {
            agent: h.addr(Agent),
            max_per_invoice: u(500),
            max_per_day: u(1_000),
            expiry: now + 30 * DAY,
        })
        .await
        .unwrap();
    h.as_(Payee).register_payee(h.addr(Wallet1)).await.unwrap();
    owner.approve_payee(h.addr(Payee)).await.unwrap();
    h
}

fn args<H: Harness>(h: &H, id: &str, amount: Amount, payee: Who) -> PayArgs {
    PayArgs {
        owner: h.addr(Owner),
        invoice: inv(id),
        payee: h.addr(payee),
        amount,
    }
}
async fn pay<H: Harness>(h: &H, who: Who, id: &str, n: u128) -> ChainResult<TxResult> {
    h.as_(who).pay(args(h, id, u(n), Payee)).await
}
async fn bal<H: Harness>(h: &H, w: Who) -> Amount {
    h.as_(Stranger).balance_of(h.addr(w)).await.unwrap()
}

/* ── token ── */

async fn reads_balances_and_allowance<H: Harness>(h: H) {
    let h = setup(h).await;
    assert_eq!(bal(&h, Owner).await, u(100_000));
    assert_eq!(
        h.as_(Owner).allowance_of(h.addr(Owner)).await.unwrap(),
        u(50_000)
    );
}

/* ── payee registry ── */

async fn registers_a_payout_wallet_and_records_history<H: Harness>(h: H) {
    let h = setup(h).await;
    let s = h.as_(Stranger).payee(h.addr(Payee)).await.unwrap();
    assert_eq!(
        (s.wallet(), s.nonce, s.recovery),
        (Some(h.addr(Wallet1)), 0, None)
    );
    let hist = h.as_(Stranger).wallet_history(h.addr(Payee)).await.unwrap();
    assert_eq!(
        hist.iter().map(|e| e.kind).collect::<Vec<_>>(),
        [WalletEventKind::Registered]
    );
    assert_eq!(hist[0].wallet, h.addr(Wallet1));
}

async fn reports_an_unregistered_payee<H: Harness>(h: H) {
    let h = setup(h).await;
    let s = h.as_(Owner).payee(h.addr(Stranger)).await.unwrap();
    assert!(!s.registered && s.wallet().is_none());
}

async fn refuses_a_second_registration_and_a_zero_wallet<H: Harness>(h: H) {
    let h = setup(h).await;
    rejects(
        h.as_(Payee).register_payee(h.addr(Wallet2)).await,
        "AlreadyRegistered",
    );
    rejects(
        h.as_(Stranger).register_payee(Address::ZERO).await,
        "ZeroAddress",
    );
}

async fn rotates_only_with_the_current_wallets_signature_and_burns_the_nonce<H: Harness>(h: H) {
    let h = setup(h).await;
    let p = h.as_(Payee);
    rejects(
        p.rotate_wallet(h.addr(Attacker), h.addr(Attacker)).await,
        "InvalidSignature",
    );
    p.rotate_wallet(h.addr(Wallet2), h.addr(Wallet1))
        .await
        .unwrap();
    let s = p.payee(h.addr(Payee)).await.unwrap();
    assert_eq!((s.wallet(), s.nonce), (Some(h.addr(Wallet2)), 1));
    let hist = p.wallet_history(h.addr(Payee)).await.unwrap();
    assert_eq!(
        hist.iter().map(|e| e.kind).collect::<Vec<_>>(),
        [WalletEventKind::Registered, WalletEventKind::Rotated]
    );
    assert_eq!(
        (hist[1].wallet, hist[1].previous),
        (h.addr(Wallet2), Some(h.addr(Wallet1)))
    );
    // The old wallet's signature is spent: it can't rotate again.
    rejects(
        p.rotate_wallet(h.addr(Attacker), h.addr(Wallet1)).await,
        "InvalidSignature",
    );
}

/// New (contract rule): every wallet change bumps lastChangedAt to the chain time.
async fn a_wallet_change_bumps_last_changed_at<H: Harness>(h: H) {
    let h = setup(h).await;
    let at0 = h
        .as_(Stranger)
        .payee(h.addr(Payee))
        .await
        .unwrap()
        .last_changed_at
        .unwrap();
    h.advance(3_600_000).await;
    let tx = h
        .as_(Payee)
        .rotate_wallet(h.addr(Wallet2), h.addr(Wallet1))
        .await
        .unwrap();
    let at1 = h
        .as_(Stranger)
        .payee(h.addr(Payee))
        .await
        .unwrap()
        .last_changed_at
        .unwrap();
    assert!(at1 >= at0 + 3_600_000);
    assert_eq!(at1, tx.at);
}

async fn cannot_rotate_an_unregistered_payee<H: Harness>(h: H) {
    let h = setup(h).await;
    rejects(
        h.as_(Stranger)
            .rotate_wallet(h.addr(Wallet2), h.addr(Stranger))
            .await,
        "NotRegistered",
    );
}

/* ── recovery (72h, vetoable) ── */

async fn only_the_payee_requests_and_a_pending_recovery_cant_be_replaced<H: Harness>(h: H) {
    let h = setup(h).await;
    rejects(
        h.as_(Attacker)
            .request_recovery(h.addr(Payee), h.addr(Attacker))
            .await,
        "NotPayee",
    );
    h.as_(Payee)
        .request_recovery(h.addr(Payee), h.addr(Recovered))
        .await
        .unwrap();
    let first = h
        .as_(Stranger)
        .payee(h.addr(Payee))
        .await
        .unwrap()
        .recovery
        .unwrap();
    h.advance(3_600_000).await;
    rejects(
        h.as_(Payee)
            .request_recovery(h.addr(Payee), h.addr(Wallet2))
            .await,
        "RecoveryPending",
    );
    assert_eq!(
        h.as_(Stranger).payee(h.addr(Payee)).await.unwrap().recovery,
        Some(first)
    );
}

async fn only_the_current_wallet_vetoes<H: Harness>(h: H) {
    let h = setup(h).await;
    let delay = h.as_(Payee).recovery_delay_ms().await.unwrap();
    let before = h.as_(Payee).now().await.unwrap();
    h.as_(Payee)
        .request_recovery(h.addr(Payee), h.addr(Recovered))
        .await
        .unwrap();
    let r = h
        .as_(Stranger)
        .payee(h.addr(Payee))
        .await
        .unwrap()
        .recovery
        .unwrap();
    assert_eq!(r.new_wallet, h.addr(Recovered));
    assert!(r.executable_at >= before + delay - 5_000);
    rejects(
        h.as_(Attacker).veto_recovery(h.addr(Payee)).await,
        "NotCurrentWallet",
    );
    h.as_(Wallet1).veto_recovery(h.addr(Payee)).await.unwrap();
    assert_eq!(
        h.as_(Stranger).payee(h.addr(Payee)).await.unwrap().recovery,
        None
    );
    rejects(
        h.as_(Wallet1).veto_recovery(h.addr(Payee)).await,
        "NoPendingRecovery",
    );
}

async fn finalises_only_after_the_delay_then_pays_the_new_wallet<H: Harness>(h: H) {
    let h = setup(h).await;
    let p = h.as_(Stranger);
    rejects(
        p.finalize_recovery(h.addr(Payee)).await,
        "NoPendingRecovery",
    );
    h.as_(Payee)
        .request_recovery(h.addr(Payee), h.addr(Recovered))
        .await
        .unwrap();
    rejects(p.finalize_recovery(h.addr(Payee)).await, "RecoveryTooEarly");
    h.advance(p.recovery_delay_ms().await.unwrap() + 60_000)
        .await;
    p.finalize_recovery(h.addr(Payee)).await.unwrap();
    let s = p.payee(h.addr(Payee)).await.unwrap();
    assert_eq!(
        (s.wallet(), s.recovery, s.nonce),
        (Some(h.addr(Recovered)), None, 1)
    );
    let kinds: Vec<_> = p
        .wallet_history(h.addr(Payee))
        .await
        .unwrap()
        .iter()
        .map(|e| e.kind)
        .collect();
    assert_eq!(
        kinds,
        [WalletEventKind::Registered, WalletEventKind::Recovered]
    );
    // The nonce bump invalidates the old wallet's rotation signature (PayeeRegistry: "invalidate outstanding").
    rejects(
        h.as_(Payee)
            .rotate_wallet(h.addr(Attacker), h.addr(Wallet1))
            .await,
        "InvalidSignature",
    );
    pay(&h, Agent, "AFTER-RECOVERY", 10).await.unwrap();
    assert_eq!(bal(&h, Recovered).await, u(10));
}

async fn cannot_open_a_recovery_for_an_unregistered_payee<H: Harness>(h: H) {
    let h = setup(h).await;
    rejects(
        h.as_(Stranger)
            .request_recovery(h.addr(Stranger), h.addr(Attacker))
            .await,
        "NotRegistered",
    );
}

/* ── intent and pause ── */

async fn stores_and_clears_the_intent<H: Harness>(h: H) {
    let h = setup(h).await;
    let o = h.as_(Owner);
    let i = o.intent_of(h.addr(Owner)).await.unwrap().unwrap();
    assert_eq!(
        (i.agent, i.max_per_invoice, i.max_per_day),
        (h.addr(Agent), u(500), u(1_000))
    );
    o.clear_intent().await.unwrap();
    assert_eq!(o.intent_of(h.addr(Owner)).await.unwrap(), None);
    rejects(pay(&h, Agent, "NO-INTENT", 1).await, "IntentNotFound");
}

async fn pauses_and_resumes<H: Harness>(h: H) {
    let h = setup(h).await;
    let o = h.as_(Owner);
    o.pause().await.unwrap();
    assert!(o.is_paused(h.addr(Owner)).await.unwrap());
    o.unpause().await.unwrap();
    assert!(!o.is_paused(h.addr(Owner)).await.unwrap());
}

/* ── pay (no destination parameter) ── */

async fn pays_the_registered_wallet_once_and_leaves_a_readable_receipt<H: Harness>(h: H) {
    let h = setup(h).await;
    let tx = pay(&h, Agent, "INV-1", 200).await.unwrap();
    let o = h.as_(Stranger);
    assert_eq!(bal(&h, Wallet1).await, u(200));
    assert_eq!(bal(&h, Attacker).await, Amount(0));
    assert_eq!(bal(&h, Owner).await, u(100_000 - 200));
    assert_eq!(o.spent_today(h.addr(Owner)).await.unwrap(), u(200));
    assert!(o.is_paid(h.addr(Owner), inv("INV-1")).await.unwrap());
    let r = o.receipt(tx.hash).await.unwrap().unwrap();
    assert_eq!(
        (r.invoice_ref, r.payee, r.wallet, r.amount, r.paid_by, r.owner),
        (
            inv("INV-1"),
            h.addr(Payee),
            h.addr(Wallet1),
            u(200),
            h.addr(Agent),
            Some(h.addr(Owner))
        )
    );
    assert_eq!(
        o.find_payment(inv("INV-1"), Some(h.addr(Owner)))
            .await
            .unwrap()
            .map(|r| r.tx_hash),
        Some(tx.hash)
    );
    assert_eq!(
        o.find_payment(inv("INV-1"), Some(h.addr(Stranger)))
            .await
            .unwrap(),
        None
    );
    assert_eq!(o.find_payment(inv("NOPE"), None).await.unwrap(), None);
    rejects(pay(&h, Agent, "INV-1", 200).await, "InvoiceAlreadyPaid");
}

async fn lets_the_owner_pay_directly<H: Harness>(h: H) {
    let h = setup(h).await;
    let tx = pay(&h, Owner, "INV-2", 100).await.unwrap();
    assert_eq!(
        h.as_(Stranger)
            .receipt(tx.hash)
            .await
            .unwrap()
            .unwrap()
            .paid_by,
        h.addr(Owner)
    );
}

async fn follows_a_rotation<H: Harness>(h: H) {
    let h = setup(h).await;
    h.as_(Payee)
        .rotate_wallet(h.addr(Wallet2), h.addr(Wallet1))
        .await
        .unwrap();
    pay(&h, Agent, "INV-3", 50).await.unwrap();
    assert_eq!((bal(&h, Wallet2).await, bal(&h, Wallet1).await), (u(50), u(0)));
}

async fn enforces_every_guard_with_the_contracts_own_error<H: Harness>(h: H) {
    let h = setup(h).await;
    rejects(pay(&h, Attacker, "A", 10).await, "NotAuthorized");
    let mut b = args(&h, "B", u(1), Payee);
    b.owner = h.addr(Stranger);
    rejects(h.as_(Agent).pay(b).await, "IntentNotFound");
    rejects(pay(&h, Agent, "C", 0).await, "ZeroAmount");
    let e = pay(&h, Agent, "D", 501).await.unwrap_err();
    assert_eq!(
        e.revert(),
        Some(Revert::ExceedsPerInvoiceCap {
            amount: u(501),
            cap: u(500)
        })
    );
    rejects(
        h.as_(Agent).pay(args(&h, "E", u(10), Stranger)).await,
        "PayeeNotRegistered",
    );
    pay(&h, Agent, "F1", 500).await.unwrap();
    pay(&h, Agent, "F2", 400).await.unwrap();
    let e = pay(&h, Agent, "F3", 200).await.unwrap_err();
    assert_eq!(
        e.revert(),
        Some(Revert::ExceedsDailyCap {
            amount: u(200),
            remaining: u(100)
        })
    );
    h.as_(Owner).pause().await.unwrap();
    rejects(pay(&h, Agent, "G", 1).await, "OwnerPaused");
}

async fn stops_at_expiry_and_when_the_allowance_or_balance_is_short<H: Harness>(h: H) {
    let h = setup(h).await;
    let o = h.as_(Owner);
    o.approve(u(10)).await.unwrap();
    rejects(pay(&h, Agent, "H", 20).await, "InsufficientAllowance");
    o.approve(u(50_000)).await.unwrap();
    h.advance(31 * DAY).await;
    rejects(pay(&h, Agent, "I", 20).await, "IntentExpired");
}

/// New (MockERC20 rule): allowance is checked before balance.
async fn a_short_balance_reverts_after_the_allowance_check<H: Harness>(h: H) {
    let h = setup(h).await;
    // Stranger owns nothing but approves 100 and sets an intent: allowance passes, balance fails.
    let poor = h.as_(Stranger);
    poor.approve(u(100)).await.unwrap();
    poor.set_intent(Intent {
        agent: h.addr(Agent),
        max_per_invoice: u(500),
        max_per_day: u(1_000),
        expiry: Millis::MAX,
    })
    .await
    .unwrap();
    let mut a = args(&h, "POOR", u(10), Payee);
    a.owner = h.addr(Stranger);
    rejects(poor.pay(a).await, "InsufficientBalance");
    a.amount = u(101);
    rejects(poor.pay(a).await, "InsufficientAllowance");
}

/* ── approved payees (F-2) ── */

async fn the_agent_cant_pay_a_payee_nobody_approved<H: Harness>(h: H) {
    let h = setup(h).await;
    h.as_(Attacker)
        .register_payee(h.addr(Attacker))
        .await
        .unwrap();
    rejects(
        h.as_(Agent).pay(args(&h, "X1", u(10), Attacker)).await,
        "PayeeNotApproved",
    );
    assert!(!h
        .as_(Stranger)
        .is_approved_payee(h.addr(Owner), h.addr(Attacker))
        .await
        .unwrap());
    assert_eq!(bal(&h, Attacker).await, Amount(0));
}

async fn the_owner_paying_a_payee_once_approves_them<H: Harness>(h: H) {
    let h = setup(h).await;
    h.as_(Stranger)
        .register_payee(h.addr(Wallet2))
        .await
        .unwrap();
    rejects(
        h.as_(Agent).pay(args(&h, "X2", u(10), Stranger)).await,
        "PayeeNotApproved",
    );
    h.as_(Owner)
        .pay(args(&h, "X3", u(10), Stranger))
        .await
        .unwrap();
    assert!(h
        .as_(Stranger)
        .is_approved_payee(h.addr(Owner), h.addr(Stranger))
        .await
        .unwrap());
    h.as_(Agent)
        .pay(args(&h, "X4", u(10), Stranger))
        .await
        .unwrap();
    assert_eq!(bal(&h, Wallet2).await, u(20));
}

async fn the_owner_can_revoke_and_approval_is_per_owner<H: Harness>(h: H) {
    let h = setup(h).await;
    h.as_(Owner).revoke_payee(h.addr(Payee)).await.unwrap();
    rejects(
        h.as_(Agent).pay(args(&h, "X5", u(10), Payee)).await,
        "PayeeNotApproved",
    );
    assert!(!h
        .as_(Stranger)
        .is_approved_payee(h.addr(Stranger), h.addr(Payee))
        .await
        .unwrap());
    rejects(
        h.as_(Owner).approve_payee(Address::ZERO).await,
        "ZeroAddress",
    );
}

/* ── pre-flight (simulatePay) ── */

async fn check<H: Harness>(
    h: &H,
    who: Who,
    id: &str,
    n: u128,
    payee: Who,
) -> Result<Address, &'static str> {
    h.as_(Stranger)
        .simulate_pay(h.addr(who), args(h, id, u(n), payee))
        .await
        .map_err(|e| e.revert().unwrap().name())
}

async fn simulate_reports_the_exact_wallet_and_changes_nothing<H: Harness>(h: H) {
    let h = setup(h).await;
    assert_eq!(
        check(&h, Agent, "P1", 120, Payee).await,
        Ok(h.addr(Wallet1))
    );
    assert!(!h
        .as_(Stranger)
        .is_paid(h.addr(Owner), inv("P1"))
        .await
        .unwrap());
    assert_eq!(bal(&h, Wallet1).await, Amount(0));
    assert_eq!(h.as_(Stranger).spent_today(h.addr(Owner)).await.unwrap(), Amount(0));
}

async fn simulate_follows_a_rotation_before_anything_is_sent<H: Harness>(h: H) {
    let h = setup(h).await;
    h.as_(Payee)
        .rotate_wallet(h.addr(Wallet2), h.addr(Wallet1))
        .await
        .unwrap();
    assert_eq!(check(&h, Owner, "P2", 10, Payee).await, Ok(h.addr(Wallet2)));
}

async fn simulate_returns_the_same_revert_the_payment_would_hit<H: Harness>(h: H) {
    let h = setup(h).await;
    assert_eq!(
        check(&h, Attacker, "P3", 10, Payee).await,
        Err("NotAuthorized")
    );
    assert_eq!(
        check(&h, Agent, "P4", 501, Payee).await,
        Err("ExceedsPerInvoiceCap")
    );
    assert_eq!(
        check(&h, Agent, "P5", 10, Stranger).await,
        Err("PayeeNotRegistered")
    );
    pay(&h, Agent, "P6", 10).await.unwrap();
    assert_eq!(
        check(&h, Agent, "P6", 10, Payee).await,
        Err("InvoiceAlreadyPaid")
    );
    h.as_(Owner).approve(u(5)).await.unwrap();
    assert_eq!(
        check(&h, Agent, "P7", 10, Payee).await,
        Err("InsufficientAllowance")
    );
}

/* ── gas ── */

async fn reads_and_sends_the_native_balance<H: Harness>(h: H) {
    let h = setup(h).await;
    const E18: u128 = 1_000_000_000_000_000_000;
    h.fund_native(h.addr(Owner), Amount(5 * E18)).await;
    h.fund_native(h.addr(Agent), Amount(0)).await;
    h.as_(Owner)
        .send_native(h.addr(Agent), Amount(E18 / 10))
        .await
        .unwrap();
    assert_eq!(
        h.as_(Stranger)
            .native_balance_of(h.addr(Agent))
            .await
            .unwrap(),
        Amount(E18 / 10)
    );
    assert!(
        h.as_(Stranger)
            .native_balance_of(h.addr(Owner))
            .await
            .unwrap()
            < Amount(5 * E18 - E18 / 10 + 1)
    );
    rejects(
        h.as_(Agent).send_native(h.addr(Owner), Amount(E18)).await,
        "InsufficientBalance",
    );
}

/* ── agent identity ── */

async fn registers_an_incrementing_id_bound_to_the_registering_wallet<H: Harness>(h: H) {
    let h = setup(h).await;
    let a = h.as_(Agent);
    assert_eq!(a.agent_id_of(h.addr(Agent)).await.unwrap(), None);
    let (_, id) = a.register_agent("ipfs://agent-card").await.unwrap();
    assert_eq!(id, 1);
    assert_eq!(a.agent_id_of(h.addr(Agent)).await.unwrap(), Some(1));
    let (_, id2) = h
        .as_(Stranger)
        .register_agent("ipfs://other")
        .await
        .unwrap();
    assert_eq!(id2, 2);
}

/* ── seeded random sequences (invariants.ts), generic over the adapter ── */

/// The LCG from invariants.ts, so a failing seed replays.
struct Rng(u32);
impl Rng {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(1664525).wrapping_add(1013904223);
        self.0 as f64 / 4294967296.0
    }
    fn pick<T: Copy>(&mut self, xs: &[T]) -> T {
        xs[(self.next() * xs.len() as f64) as usize]
    }
}

#[derive(Clone, Copy)]
enum Op {
    Pay,
    PayAttacker,
    Rotate,
    Pause,
    Unpause,
    Time,
    Approve,
}

pub async fn random_sequence<H: Harness>(h: H, seed: u32, steps: usize) {
    let mut r = Rng(seed);
    let owner = h.addr(Owner);
    h.mint(owner, u(1_000_000)).await;
    h.as_(Owner).approve(u(1_000_000)).await.unwrap();
    let (cap_inv, cap_day) = (u(500), u(1_500));
    let now = h.as_(Owner).now().await.unwrap();
    h.as_(Owner)
        .set_intent(Intent {
            agent: h.addr(Agent),
            max_per_invoice: cap_inv,
            max_per_day: cap_day,
            expiry: now + 365 * DAY,
        })
        .await
        .unwrap();
    h.as_(Payee).register_payee(h.addr(Wallet1)).await.unwrap();
    h.as_(Attacker)
        .register_payee(h.addr(Attacker))
        .await
        .unwrap(); // registered, never approved
    let mut approved = false;
    let mut registered = Wallet1;
    let mut paid = std::collections::BTreeSet::new();
    let mut spent_by_day = std::collections::BTreeMap::<Millis, u128>::new();
    let mut total: u128 = 0;
    let start = bal(&h, Owner).await;
    let watch = [Wallet1, Wallet2, Recovered, Attacker, Stranger];
    let mut before = Vec::new();
    for w in watch {
        before.push(bal(&h, w).await);
    }

    for step in 0..steps {
        use Op::*;
        match r.pick(&[
            Pay,
            Pay,
            Pay,
            PayAttacker,
            Rotate,
            Pause,
            Unpause,
            Time,
            Approve,
        ]) {
            op @ (Pay | PayAttacker) => {
                let who = if matches!(op, PayAttacker) {
                    Attacker
                } else {
                    r.pick(&[Agent, Agent, Owner])
                };
                let id = format!("R{}", (r.next() * 12.0) as u32);
                let to_attacker = who == Agent && r.next() < 0.2;
                let amount = u(1 + (r.next() * 700.0) as u128);
                let day = h.as_(Owner).now().await.unwrap() / DAY;
                let (owner_before, dest_before) = (bal(&h, Owner).await, bal(&h, registered).await);
                let res = h
                    .as_(who)
                    .pay(PayArgs {
                        owner,
                        invoice: inv(&id),
                        payee: h.addr(if to_attacker { Attacker } else { Payee }),
                        amount,
                    })
                    .await;
                match res {
                    Ok(_) => {
                        assert_ne!(
                            who, Attacker,
                            "step {step}: only the owner or the intent agent can pay"
                        );
                        assert!(
                            !to_attacker,
                            "step {step}: the agent never pays an unapproved payee"
                        );
                        if who == Agent {
                            assert!(approved, "step {step}: the agent only pays approved payees");
                        } else {
                            approved = true;
                        }
                        assert!(
                            paid.insert(id.clone()),
                            "step {step}: invoice {id} paid twice"
                        );
                        assert!(amount <= cap_inv, "per-invoice cap");
                        let d = spent_by_day.entry(day).or_default();
                        *d += amount.0;
                        assert!(*d <= cap_day.0, "daily cap");
                        total += amount.0;
                        assert_eq!(
                            bal(&h, registered).await,
                            Amount(dest_before.0 + amount.0),
                            "money reached the registered wallet"
                        );
                        assert_eq!(bal(&h, Owner).await, Amount(owner_before.0 - amount.0));
                    }
                    Err(e) => {
                        assert!(e.revert().is_some(), "step {step}: {e:?}");
                        assert_eq!(
                            bal(&h, Owner).await,
                            owner_before,
                            "a failed payment moved nothing"
                        );
                    }
                }
            }
            Rotate => {
                let next = r.pick(&[Wallet1, Wallet2, Recovered]);
                if next != registered {
                    rejects(
                        h.as_(Payee)
                            .rotate_wallet(h.addr(Attacker), h.addr(Attacker))
                            .await,
                        "InvalidSignature",
                    );
                    h.as_(Payee)
                        .rotate_wallet(h.addr(next), h.addr(registered))
                        .await
                        .unwrap();
                    registered = next;
                }
            }
            Pause => {
                let _ = h.as_(Owner).pause().await.unwrap();
            }
            Unpause => {
                let _ = h.as_(Owner).unpause().await.unwrap();
            }
            Approve => {
                h.as_(Owner).approve_payee(h.addr(Payee)).await.unwrap();
                approved = true;
            }
            Time => h.advance((r.next() * 30.0) as Millis * 3_600_000).await,
        }
    }

    assert_eq!(bal(&h, Owner).await, Amount(start.0 - total));
    assert_eq!(
        bal(&h, Attacker).await,
        before[3],
        "the attacker received nothing"
    );
    assert_eq!(bal(&h, Stranger).await, before[4]);
    let mut received: u128 = 0;
    for (i, w) in [Wallet1, Wallet2, Recovered].into_iter().enumerate() {
        received += bal(&h, w).await.0 - before[i].0;
    }
    assert_eq!(received, total, "every paid unit is in a registered wallet");
}

/// One `#[test]` per case, for one adapter.
macro_rules! conformance {
    ($harness:expr; $($case:ident),* $(,)?) => {
        $( #[test] fn $case() { pollster::block_on(super::$case($harness)) } )*
    };
}

mod ledger {
    use super::common::LedgerHarness;
    conformance!(LedgerHarness::fresh();
        reads_balances_and_allowance,
        registers_a_payout_wallet_and_records_history,
        reports_an_unregistered_payee,
        refuses_a_second_registration_and_a_zero_wallet,
        rotates_only_with_the_current_wallets_signature_and_burns_the_nonce,
        a_wallet_change_bumps_last_changed_at,
        cannot_rotate_an_unregistered_payee,
        only_the_payee_requests_and_a_pending_recovery_cant_be_replaced,
        only_the_current_wallet_vetoes,
        finalises_only_after_the_delay_then_pays_the_new_wallet,
        cannot_open_a_recovery_for_an_unregistered_payee,
        stores_and_clears_the_intent,
        pauses_and_resumes,
        pays_the_registered_wallet_once_and_leaves_a_readable_receipt,
        lets_the_owner_pay_directly,
        follows_a_rotation,
        enforces_every_guard_with_the_contracts_own_error,
        stops_at_expiry_and_when_the_allowance_or_balance_is_short,
        a_short_balance_reverts_after_the_allowance_check,
        the_agent_cant_pay_a_payee_nobody_approved,
        the_owner_paying_a_payee_once_approves_them,
        the_owner_can_revoke_and_approval_is_per_owner,
        simulate_reports_the_exact_wallet_and_changes_nothing,
        simulate_follows_a_rotation_before_anything_is_sent,
        simulate_returns_the_same_revert_the_payment_would_hit,
        reads_and_sends_the_native_balance,
        registers_an_incrementing_id_bound_to_the_registering_wallet,
    );

    #[test]
    fn random_sequences_hold_the_promises() {
        for seed in 1..=8 {
            pollster::block_on(super::random_sequence(LedgerHarness::fresh(), seed, 120));
        }
    }
}

/// The same cases on a fresh Anvil per test, through `EvmChain` (alloy, signed raw legacy txs).
macro_rules! conformance_evm {
    ($($case:ident),* $(,)?) => {
        $( #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
           async fn $case() { super::$case(AnvilHarness::fresh().await).await } )*
    };
}

mod evm {
    use super::common::anvil::AnvilHarness;
    conformance_evm!(
        reads_balances_and_allowance,
        registers_a_payout_wallet_and_records_history,
        reports_an_unregistered_payee,
        refuses_a_second_registration_and_a_zero_wallet,
        rotates_only_with_the_current_wallets_signature_and_burns_the_nonce,
        a_wallet_change_bumps_last_changed_at,
        cannot_rotate_an_unregistered_payee,
        only_the_payee_requests_and_a_pending_recovery_cant_be_replaced,
        only_the_current_wallet_vetoes,
        finalises_only_after_the_delay_then_pays_the_new_wallet,
        cannot_open_a_recovery_for_an_unregistered_payee,
        stores_and_clears_the_intent,
        pauses_and_resumes,
        pays_the_registered_wallet_once_and_leaves_a_readable_receipt,
        lets_the_owner_pay_directly,
        follows_a_rotation,
        enforces_every_guard_with_the_contracts_own_error,
        stops_at_expiry_and_when_the_allowance_or_balance_is_short,
        a_short_balance_reverts_after_the_allowance_check,
        the_agent_cant_pay_a_payee_nobody_approved,
        the_owner_paying_a_payee_once_approves_them,
        the_owner_can_revoke_and_approval_is_per_owner,
        simulate_reports_the_exact_wallet_and_changes_nothing,
        simulate_follows_a_rotation_before_anything_is_sent,
        simulate_returns_the_same_revert_the_payment_would_hit,
        reads_and_sends_the_native_balance,
        registers_an_incrementing_id_bound_to_the_registering_wallet,
    );

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn random_sequences_hold_the_promises() {
        for seed in 1..=3 {
            super::random_sequence(AnvilHarness::fresh().await, seed, 60).await;
        }
    }
}
