//! `lanner mandate`: describe an owner's on-chain agent intent as an AP2-shaped "intent mandate".
//!
//! The authority is the intent stored in SpritePayRouter (`setIntent`), enforced by the contract on
//! every `pay`. This JSON is a portable, unsigned description of it, read from the chain; it grants
//! nothing by itself. Vocabulary is borrowed from AP2 (https://ap2-protocol.org/); none of its
//! plumbing (signed mandates, credential providers) is used.

use lanner_chain::evm::{EvmChain, EvmConfig};
use lanner_chain::ChainRead;
use lanner_types::{Address, Intent};
use serde_json::{json, Value};

use crate::{read, usage, Args, Fail, Out};

pub const HELP: &str = "usage: lanner mandate --owner <address> [--rpc URL] [--deployment deployments/44005.json]

Reads intentOf(owner), isPaused(owner) and spentToday(owner) from SpritePayRouter and prints an
AP2-shaped IntentMandate (JSON). The authority is the on-chain intent; the JSON is a portable
description, not a signature, and grants nothing on its own.
Flags fall back to env: RPC_URL, LANNER_DEPLOYMENT (default deployments/44005.json).
Exit codes: 0 printed (also when no intent is set: status \"none\"), 1 chain read failed, 2 usage.";

const SYMBOL: &str = "tUSD8";
const DECIMALS: u32 = 6;

/// Base units to a fixed-point decimal string: 450_000_000 at 6 decimals is "450.000000".
pub fn format_units(v: u128, decimals: u32) -> String {
    if decimals == 0 {
        return v.to_string();
    }
    let base = 10u128.pow(decimals);
    format!("{}.{:0width$}", v / base, v % base, width = decimals as usize)
}

/// Unix seconds to RFC 3339 UTC (`2100-01-01T00:00:00Z`). No time crate: civil-from-days.
pub fn iso_utc(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

fn money(v: u128) -> Value {
    json!({ "currency": SYMBOL, "decimals": DECIMALS, "value": format_units(v, DECIMALS), "baseUnits": v.to_string() })
}

/// What the chain said, at one block.
pub struct Read {
    pub chain_id: u64,
    pub router: Address,
    pub payee_registry: Address,
    pub token: Address,
    pub block: u64,
    pub now_secs: u64,
    pub owner: Address,
    pub intent: Option<Intent>,
    pub paused: bool,
    pub spent_today: u128,
}

pub fn mandate_json(r: &Read) -> Value {
    let evidence = json!({
        "chainId": r.chain_id,
        "contract": r.router.to_string(),
        "calls": ["intentOf(address)", "isPaused(address)", "spentToday(address)"],
        "blockNumber": r.block,
        "note": "Read with eth_call at the latest block; blockNumber was sampled just before the calls. Re-run to re-check."
    });
    let authority = "The authority is the intent stored on-chain in SpritePayRouter (setIntent), enforced by the contract on every pay(). This JSON is an unsigned, portable description of it, not a signature and not a credential.";
    let Some(i) = r.intent else {
        return json!({
            "type": "IntentMandate", "status": "none", "user": r.owner.to_string(),
            "authority": authority, "evidence": evidence,
        });
    };
    let expiry_secs = i.expiry / 1000;
    let status = if r.paused {
        "paused"
    } else if expiry_secs <= r.now_secs {
        "expired"
    } else {
        "active"
    };
    let remaining = i.max_per_day.0.saturating_sub(r.spent_today);
    json!({
        "type": "IntentMandate",
        "profile": "AP2 vocabulary (Human Not Present intent mandate); enforced on-chain, not by a merchant",
        "status": status,
        "user": r.owner.to_string(),
        "agent": i.agent.to_string(),
        "naturalLanguageDescription": format!(
            "Agent {} may pay this business's invoices: at most {} {SYMBOL} per invoice and {} {SYMBOL} per UTC day, until {}, only to each payee's registered payout wallet.",
            i.agent, format_units(i.max_per_invoice.0, DECIMALS), format_units(i.max_per_day.0, DECIMALS), iso_utc(expiry_secs)),
        "merchants": {
            "constraint": "payee-registered-wallets-only",
            "description": "pay() takes no destination: the router sends to PayeeRegistry.payoutWalletOf(payee). The agent may pay only payees the owner has approved (approvePayee) or paid before.",
            "payeeRegistry": r.payee_registry.to_string()
        },
        "amountLimits": {
            "perTransaction": money(i.max_per_invoice.0),
            "perDay": money(i.max_per_day.0),
            "spentToday": money(r.spent_today),
            "remainingToday": money(remaining),
            "dayBoundary": "UTC (block.timestamp / 86400)"
        },
        "token": { "symbol": SYMBOL, "decimals": DECIMALS, "address": r.token.to_string() },
        "intentExpiry": iso_utc(expiry_secs),
        "intentExpiryUnix": expiry_secs,
        "requiresRefundability": false,
        "userCartConfirmationRequired": false,
        "revocation": "Owner calls clearIntent() or pause() on the router; takes effect at the next block.",
        "chainId": r.chain_id,
        "contract": r.router.to_string(),
        "authority": authority,
        "evidence": evidence,
    })
}

pub fn mandate(a: &Args) -> Out {
    if a.has("help") || a.pos.get(1).is_some_and(|p| p == "help") {
        println!("{HELP}");
        return Ok(());
    }
    let owner = a.addr("owner", None)?;
    let path = a.get("deployment", Some("LANNER_DEPLOYMENT")).unwrap_or_else(|| "deployments/44005.json".into());
    let mut cfg = EvmConfig::from_deployment(&read(&path)?).map_err(|e| usage(format!("{e:?}")))?;
    if let Some(url) = a.get("rpc", Some("RPC_URL")) {
        cfg.rpc_url = url;
    }
    let c = cfg.contracts;
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| usage(e.to_string()))?;
    let r = rt
        .block_on(async {
            let chain = EvmChain::connect(cfg, vec![]).await?;
            let block = chain.block_number().await?;
            let now_secs = chain.now().await? / 1000;
            Ok::<_, lanner_chain::ChainError>(Read {
                chain_id: chain.chain_id(),
                router: c.router,
                payee_registry: c.payee_registry,
                token: c.token,
                block,
                now_secs,
                owner,
                intent: chain.intent_of(owner).await?,
                paused: chain.is_paused(owner).await?,
                spent_today: chain.spent_today(owner).await?.0,
            })
        })
        .map_err(|e| Fail::Check(format!("chain read failed: {e:?}")))?;
    crate::print(&mandate_json(&r));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use lanner_types::Amount;

    #[test]
    fn units() {
        assert_eq!(format_units(450_000_000, 6), "450.000000");
        assert_eq!(format_units(1, 6), "0.000001");
        assert_eq!(format_units(0, 6), "0.000000");
        assert_eq!(format_units(12_345_678, 6), "12.345678");
        assert_eq!(format_units(7, 0), "7");
    }

    #[test]
    fn iso() {
        assert_eq!(iso_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso_utc(4_102_444_800), "2100-01-01T00:00:00Z");
        assert_eq!(iso_utc(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(iso_utc(1_765_420_496), "2025-12-11T02:34:56Z");
    }

    fn sample(intent: Option<Intent>, paused: bool, now_secs: u64) -> Read {
        Read {
            chain_id: 44005,
            router: Address([1; 20]),
            payee_registry: Address([2; 20]),
            token: Address([3; 20]),
            block: 42,
            now_secs,
            owner: Address([4; 20]),
            intent,
            paused,
            spent_today: 1_500_000,
        }
    }

    fn intent(expiry_secs: u64) -> Intent {
        Intent { agent: Address([5; 20]), max_per_invoice: Amount(5_000_000), max_per_day: Amount(20_000_000), expiry: expiry_secs * 1000 }
    }

    #[test]
    fn shape() {
        let v = mandate_json(&sample(Some(intent(4_102_444_800)), false, 1_000));
        assert_eq!(v["type"], "IntentMandate");
        assert_eq!(v["status"], "active");
        assert_eq!(v["amountLimits"]["perTransaction"]["value"], "5.000000");
        assert_eq!(v["amountLimits"]["perTransaction"]["currency"], "tUSD8");
        assert_eq!(v["amountLimits"]["perDay"]["decimals"], 6);
        assert_eq!(v["amountLimits"]["remainingToday"]["baseUnits"], "18500000");
        assert_eq!(v["intentExpiry"], "2100-01-01T00:00:00Z");
        assert_eq!(v["evidence"]["blockNumber"], 42);
        assert_eq!(v["chainId"], 44005);
        assert!(v["authority"].as_str().unwrap().contains("not a signature"));
    }

    #[test]
    fn status_paused_expired_none() {
        assert_eq!(mandate_json(&sample(Some(intent(500)), false, 1_000))["status"], "expired");
        assert_eq!(mandate_json(&sample(Some(intent(4_102_444_800)), true, 1_000))["status"], "paused");
        let none = mandate_json(&sample(None, false, 1_000));
        assert_eq!(none["status"], "none");
        assert!(none.get("agent").is_none());
    }
}
