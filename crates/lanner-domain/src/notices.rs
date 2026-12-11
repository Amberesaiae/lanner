//! Which notices need the owner's attention. Codes only; wording stays in the UI.
use lanner_types::{Amount, Intent, Millis};
use serde::{Deserialize, Serialize};

pub const DAY_MS: Millis = 86_400_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum NoticeId {
    AgentGas,
    Paused,
    NoLimits,
    Expired,
    Expiring,
    Allowance,
    Balance,
}

/// The slice of the app's chain view the notices read.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoticeView {
    pub chain_now: Millis,
    pub balance: Amount,
    pub allowance: Amount,
    pub intent: Option<Intent>,
    pub paused: bool,
    pub agent_gas: Option<Amount>,
}

pub fn derive_notices(v: Option<&NoticeView>, agent_gas_min: Option<Amount>) -> Vec<NoticeId> {
    let Some(v) = v else { return Vec::new() };
    let Some(intent) = &v.intent else { return vec![NoticeId::NoLimits] };
    let mut out = Vec::new();
    if matches!((v.agent_gas, agent_gas_min), (Some(g), Some(min)) if g < min) {
        out.push(NoticeId::AgentGas);
    }
    if v.paused {
        out.push(NoticeId::Paused);
    }
    if v.chain_now > intent.expiry {
        out.push(NoticeId::Expired);
    } else if intent.expiry - v.chain_now < 3 * DAY_MS {
        out.push(NoticeId::Expiring);
    }
    if v.allowance < intent.max_per_day {
        out.push(NoticeId::Allowance);
    }
    if v.balance < intent.max_per_invoice {
        out.push(NoticeId::Balance);
    }
    out
}
