//! Pure port of `frontend/src/domain/rules.ts::decide` and the `SpritePayRouter.pay` guards.
//! Amounts are `u128` minor units (JSON: decimal strings), times are milliseconds.
//! No I/O, no clock, no panics on any input (all arithmetic is saturating/checked).

use serde::{Deserialize, Deserializer, Serialize};

fn amt<'de, D: Deserializer<'de>>(d: D) -> Result<u128, D::Error> {
    let s = String::deserialize(d)?;
    s.parse().map_err(serde::de::Error::custom)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EventKind {
    Registered,
    Rotated,
    Recovered,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct WalletEvent {
    pub kind: EventKind,
    pub at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Intent {
    #[serde(deserialize_with = "amt")]
    pub max_per_invoice: u128,
    #[serde(deserialize_with = "amt")]
    pub max_per_day: u128,
    pub expiry: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecideInput {
    pub now: u64,
    pub recent_change_ms: u64,
    pub paused: bool,
    pub intent: Option<Intent>,
    pub registered: bool,
    pub payout_wallet: Option<String>,
    pub recovery: bool,
    pub claimed_wallet: Option<String>,
    /// Newest last.
    pub history: Vec<WalletEvent>,
    pub paid_before: bool,
    #[serde(deserialize_with = "amt")]
    pub amount: u128,
    #[serde(deserialize_with = "amt")]
    pub spent_today: u128,
    #[serde(deserialize_with = "amt")]
    pub balance: u128,
    #[serde(deserialize_with = "amt")]
    pub allowance: u128,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HoldReason {
    Unregistered,
    WalletMismatch,
    RecentChange,
    RecoveryPending,
    NewPayee,
    OverLimit,
    DailyCap,
    Funds,
    AgentInactive,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum Decision {
    Pay { pay: bool },
    Hold { pay: bool, reason: HoldReason },
}

impl Decision {
    pub fn pay() -> Self {
        Decision::Pay { pay: true }
    }
    pub fn hold(reason: HoldReason) -> Self {
        Decision::Hold { pay: false, reason }
    }
    pub fn is_pay(&self) -> bool {
        matches!(self, Decision::Pay { .. })
    }
    pub fn reason(&self) -> Option<HoldReason> {
        match self {
            Decision::Hold { reason, .. } => Some(*reason),
            _ => None,
        }
    }
}

fn same_address(a: Option<&str>, b: Option<&str>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) if !a.is_empty() && !b.is_empty() => a.to_lowercase() == b.to_lowercase(),
        _ => false,
    }
}

/// Same checks, same order as `rules.ts::decide`.
pub fn decide(c: &DecideInput) -> Decision {
    use HoldReason::*;
    let intent = match &c.intent {
        Some(i) if !c.paused && c.now <= i.expiry => i, // expiry: strict `>` is inactive
        _ => return Decision::hold(AgentInactive),
    };
    let wallet = match (&c.payout_wallet, c.registered) {
        (Some(w), true) if !w.is_empty() => w,
        _ => return Decision::hold(Unregistered),
    };
    if c.amount > c.allowance || c.amount > c.balance {
        return Decision::hold(Funds);
    }
    if c.recovery {
        return Decision::hold(RecoveryPending);
    }
    if matches!(&c.claimed_wallet, Some(w) if !w.is_empty()) && !same_address(c.claimed_wallet.as_deref(), Some(wallet)) {
        return Decision::hold(WalletMismatch);
    }
    if let Some(last) = c.history.iter().rev().find(|e| e.kind != EventKind::Registered) {
        // JS: `now - at < recentChangeMs` (signed); future-dated events are treated as recent.
        let recent = if c.now >= last.at { c.now - last.at < c.recent_change_ms } else { true };
        if recent {
            return Decision::hold(RecentChange);
        }
    }
    if !c.paid_before {
        return Decision::hold(NewPayee);
    }
    if c.amount > intent.max_per_invoice {
        return Decision::hold(OverLimit);
    }
    // `spent + amount > cap`, overflow-safe: overflow certainly exceeds any u128 cap.
    if c.spent_today.checked_add(c.amount).is_none_or(|t| t > intent.max_per_day) {
        return Decision::hold(DailyCap);
    }
    Decision::pay()
}

// ---- router pay guards (contracts/src/SpritePayRouter.sol#pay), ms instead of seconds ----

pub const DAY_MS: u64 = 86_400_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Caller {
    Owner,
    Agent,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RouterInput {
    pub now: u64,
    pub caller: Caller,
    pub intent: Option<Intent>,
    pub paused: bool,
    #[serde(deserialize_with = "amt")]
    pub amount: u128,
    pub payee_registered: bool,
    pub payee_approved: bool,
    pub invoice_paid: bool,
    /// Already spent in the current UTC day (`now / DAY_MS`).
    #[serde(deserialize_with = "amt")]
    pub spent_today: u128,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RouterError {
    IntentNotFound,
    NotAuthorized,
    OwnerPaused,
    IntentExpired,
    ZeroAmount,
    ExceedsPerInvoiceCap,
    PayeeNotRegistered,
    PayeeNotApproved,
    InvoiceAlreadyPaid,
    ExceedsDailyCap,
}

/// Same guards, same order as the contract. `Ok(())` means the router would transfer.
pub fn router_guard(r: &RouterInput) -> Result<(), RouterError> {
    use RouterError::*;
    let i = r.intent.as_ref().ok_or(IntentNotFound)?;
    if r.caller == Caller::Other {
        return Err(NotAuthorized);
    }
    if r.paused {
        return Err(OwnerPaused);
    }
    if r.now > i.expiry {
        return Err(IntentExpired);
    }
    if r.amount == 0 {
        return Err(ZeroAmount);
    }
    if r.amount > i.max_per_invoice {
        return Err(ExceedsPerInvoiceCap);
    }
    if !r.payee_registered {
        return Err(PayeeNotRegistered);
    }
    if r.caller != Caller::Owner && !r.payee_approved {
        return Err(PayeeNotApproved);
    }
    if r.invoice_paid {
        return Err(InvoiceAlreadyPaid);
    }
    if r.spent_today.checked_add(r.amount).is_none_or(|t| t > i.max_per_day) {
        return Err(ExceedsDailyCap);
    }
    Ok(())
}

/// Running-spend loop of `reconcile`-style callers: sequentially decide a batch of amounts,
/// adding each approved amount to the day's spend before the next decision.
pub fn decide_sequence(base: &DecideInput, amounts: &[u128]) -> Vec<Decision> {
    let mut spent = base.spent_today;
    amounts
        .iter()
        .map(|a| {
            let mut c = base.clone();
            c.amount = *a;
            c.spent_today = spent;
            let d = decide(&c);
            if d.is_pay() {
                spent = spent.saturating_add(*a);
            }
            d
        })
        .collect()
}

/// `lanner-policy evaluate`: one decide input (or router input with `router`), or an array of them,
/// to the matching JSON verdict(s). The first input that doesn't parse fails the whole call.
pub fn evaluate(input: serde_json::Value, router: bool) -> Result<serde_json::Value, serde_json::Error> {
    let one = |it: serde_json::Value| -> Result<serde_json::Value, serde_json::Error> {
        if router {
            let i: RouterInput = serde_json::from_value(it)?;
            Ok(match router_guard(&i) {
                Ok(()) => serde_json::json!({"ok": true}),
                Err(e) => serde_json::json!({"ok": false, "error": e}),
            })
        } else {
            serde_json::to_value(decide(&serde_json::from_value::<DecideInput>(it)?))
        }
    };
    match input {
        serde_json::Value::Array(items) => items.into_iter().map(one).collect::<Result<Vec<_>, _>>().map(serde_json::Value::Array),
        single => one(single),
    }
}
