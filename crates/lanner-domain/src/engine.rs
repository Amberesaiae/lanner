use lanner_policy::{self as policy, DecideInput, EventKind};
use lanner_types::{Address, Amount, Hold, HoldReason, Intent, Invoice, InvoiceStatus, Millis, PayeeChain, RevertCode, WalletEvent, WalletEventKind};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PayeeView {
    pub chain: PayeeChain,
    /// Newest last.
    pub history: Vec<WalletEvent>,
    /// Owner approved this payee on-chain. `None` falls back to "paid before".
    #[serde(default)]
    pub approved: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EngineContext {
    pub now: Millis,
    pub recent_change_ms: Millis,
    pub intent: Option<Intent>,
    pub paused: bool,
    pub spent_today: Amount,
    pub balance: Amount,
    pub allowance: Amount,
    /// Keyed by payee identity. Keys are parsed, so lookups ignore hex case.
    pub payees: HashMap<Address, PayeeView>,
    /// Can this app's agent submit payments itself?
    pub agent_can_pay: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EngineResult {
    pub invoices: Vec<Invoice>,
    /// Routine invoices the agent should pay now, in order.
    pub pay: Vec<Invoice>,
    pub changed: bool,
}

fn hold_reason(r: policy::HoldReason) -> HoldReason {
    use policy::HoldReason as P;
    match r {
        P::Unregistered => HoldReason::Unregistered,
        P::WalletMismatch => HoldReason::WalletMismatch,
        P::RecentChange => HoldReason::RecentChange,
        P::RecoveryPending => HoldReason::RecoveryPending,
        P::NewPayee => HoldReason::NewPayee,
        P::OverLimit => HoldReason::OverLimit,
        P::DailyCap => HoldReason::DailyCap,
        P::Funds => HoldReason::Funds,
        P::AgentInactive => HoldReason::AgentInactive,
    }
}

fn decide(inv: &Invoice, view: &PayeeView, paid_before: bool, c: &EngineContext, spent: u128, balance: u128, allowance: u128) -> policy::Decision {
    let hex = |a: &Address| a.to_lower_hex();
    policy::decide(&DecideInput {
        now: c.now,
        recent_change_ms: c.recent_change_ms,
        paused: c.paused,
        intent: c.intent.as_ref().map(|i| policy::Intent { max_per_invoice: i.max_per_invoice.0, max_per_day: i.max_per_day.0, expiry: i.expiry }),
        registered: view.chain.registered,
        payout_wallet: view.chain.payout_wallet.as_ref().map(hex),
        recovery: view.chain.recovery.is_some(),
        claimed_wallet: inv.claimed_wallet.as_ref().map(hex),
        history: view
            .history
            .iter()
            .map(|e| policy::WalletEvent {
                kind: match e.kind {
                    WalletEventKind::Registered => EventKind::Registered,
                    WalletEventKind::Rotated => EventKind::Rotated,
                    WalletEventKind::Recovered => EventKind::Recovered,
                },
                at: e.at,
            })
            .collect(),
        paid_before,
        amount: inv.amount.0,
        spent_today: spent,
        balance,
        allowance,
    })
}

/// Port of `engine.ts::reconcile`. Re-judges every open invoice in due order, moves it between
/// awaiting-payee / ready / held, and lists what the agent may pay now. The daily total, balance and
/// allowance run down across the pass exactly as in TS, so later invoices see earlier payments.
pub fn reconcile(invoices: &[Invoice], c: &EngineContext) -> EngineResult {
    let paid_before: HashSet<Address> = invoices.iter().filter(|i| i.status == InvoiceStatus::Paid).filter_map(|i| i.payee).collect();
    let (mut spent, mut allowance, mut balance) = (c.spent_today.0, c.allowance.0, c.balance.0);
    let mut pay = Vec::new();
    let mut next: HashMap<&str, Invoice> = HashMap::new();

    let mut order: Vec<&Invoice> = invoices.iter().filter(|i| i.status.is_open()).collect();
    order.sort_by_key(|i| i.due_at); // stable, like Array.prototype.sort

    for inv in order {
        let view = inv.payee.and_then(|p| c.payees.get(&p));
        // TS compares object identity, so any rewrite counts as a change even if fields are equal.
        let mut out: Option<Invoice> = None;
        match (inv.payee, view) {
            (Some(payee), Some(view)) if view.chain.registered => {
                let pb = view.approved.unwrap_or(paid_before.contains(&payee));
                let d = decide(inv, view, pb, c, spent, balance, allowance);
                match d.reason() {
                    None => {
                        let ready = Invoice { status: InvoiceStatus::Ready, hold: None, confirmation_requested: None, ..inv.clone() };
                        if c.agent_can_pay {
                            pay.push(ready.clone());
                            spent = spent.saturating_add(inv.amount.0);
                            allowance = allowance.saturating_sub(inv.amount.0);
                            balance = balance.saturating_sub(inv.amount.0);
                        }
                        out = Some(ready);
                    }
                    Some(r) => {
                        let reason = hold_reason(r);
                        if inv.status != InvoiceStatus::Held || inv.hold.as_ref().map(|h| h.reason) != Some(reason) {
                            out = Some(Invoice { status: InvoiceStatus::Held, hold: Some(Hold { reason, at: c.now }), ..inv.clone() });
                        }
                    }
                }
                // A confirmation request is answered once the registered wallet is the one on the invoice.
                let cur = out.as_ref().unwrap_or(inv);
                if cur.confirmation_requested.unwrap_or(false) && crate::invoice::same_address(cur.claimed_wallet.as_ref(), view.chain.payout_wallet.as_ref()) {
                    out = Some(Invoice { confirmation_requested: None, ..cur.clone() });
                }
            }
            _ => {
                if inv.status != InvoiceStatus::AwaitingPayee {
                    out = Some(Invoice { status: InvoiceStatus::AwaitingPayee, hold: None, ..inv.clone() });
                }
            }
        }
        if let Some(o) = out {
            next.insert(&inv.id, o);
        }
    }

    let changed = !next.is_empty();
    let invoices = if changed { invoices.iter().map(|i| next.get(i.id.as_str()).cloned().unwrap_or_else(|| i.clone())).collect() } else { invoices.to_vec() };
    EngineResult { invoices, pay, changed }
}

/// Which hold a contract revert becomes when the agent's own payment attempt fails.
pub fn hold_from_revert(code: &RevertCode) -> HoldReason {
    match code {
        RevertCode::ExceedsPerInvoiceCap => HoldReason::OverLimit,
        RevertCode::ExceedsDailyCap => HoldReason::DailyCap,
        RevertCode::InsufficientAllowance | RevertCode::InsufficientBalance => HoldReason::Funds,
        RevertCode::PayeeNotRegistered => HoldReason::Unregistered,
        RevertCode::PayeeNotApproved => HoldReason::NewPayee,
        RevertCode::RecoveryPending => HoldReason::RecoveryPending,
        _ => HoldReason::AgentInactive,
    }
}
