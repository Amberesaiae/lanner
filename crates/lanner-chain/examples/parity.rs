//! Rust side of the ledger parity check (see parity/run.ts): run the scripted scenarios
//! through `LedgerChain` and print the trace in the TS shape.
//!   cargo run --release --example parity -- scenarios.json > rust-trace.json

use std::sync::{Arc, Mutex};

use lanner_chain::ledger::{Ledger, LedgerChain};
use lanner_chain::*;
use pollster::block_on;
use serde_json::{json, Value};

const N: usize = 6;
const T0: Millis = 1_765_000_000_000;
const INVOICES: u64 = 12;

fn addr(i: usize) -> Address {
    Address([if i == N { 0 } else { i as u8 + 1 }; 20])
}
fn inv(k: u64) -> InvoiceRef {
    InvoiceRef::from_id(&format!("INV-{k}")).unwrap()
}
/// The trace's text form: lower-case hex for addresses and hashes (as the TS trace prints them).
fn s<T: ToString>(x: T) -> Value {
    Value::String(x.to_string().to_lowercase())
}

fn main() {
    let path = std::env::args().nth(1).expect("scenarios.json");
    let scenarios: Vec<Vec<Value>> =
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let out: Vec<Value> = scenarios.iter().map(|ops| run(ops)).collect();
    println!("{}", Value::Array(out));
}

fn run(ops: &[Value]) -> Value {
    let base = LedgerChain::new(Arc::new(Mutex::new(Ledger::new(T0))), Address::ZERO);
    let as_ = |i: usize| base.act_as(addr(i));
    let mut steps = Vec::new();
    for o in ops {
        let n = |k: &str| o[k].as_u64().unwrap();
        let i = |k: &str| o[k].as_u64().unwrap() as usize;
        let amt = || o["amount"].as_str().unwrap().parse::<Amount>().unwrap();
        let pay_args = || PayArgs {
            owner: addr(i("owner")),
            invoice: inv(n("invoice")),
            payee: addr(i("payee")),
            amount: amt(),
        };
        let hash = |r: ChainResult<TxResult>| r.map(|t| t.hash.to_string());
        let r: ChainResult<String> = block_on(async {
            match o["op"].as_str().unwrap() {
                "mint" => Ok((base.ledger().mint(addr(i("who")), amt()), "ok".into()).1),
                "mintNative" => Ok((
                    base.ledger().mint_native(addr(i("who")), amt()),
                    "ok".into(),
                )
                    .1),
                "advance" => Ok((base.ledger().advance(n("ms")), "ok".into()).1),
                "approve" => hash(as_(i("who")).approve(amt()).await),
                "setIntent" => {
                    let now = base.ledger().now();
                    let p = |k: &str| o[k].as_str().unwrap().parse::<Amount>().unwrap();
                    hash(
                        as_(i("who"))
                            .set_intent(Intent {
                                agent: addr(i("agent")),
                                max_per_invoice: p("perInvoice"),
                                max_per_day: p("perDay"),
                                expiry: now + n("expiresIn"),
                            })
                            .await,
                    )
                }
                "clearIntent" => hash(as_(i("who")).clear_intent().await),
                "pause" => hash(as_(i("who")).pause().await),
                "unpause" => hash(as_(i("who")).unpause().await),
                "registerAgent" => as_(i("who"))
                    .register_agent("ipfs://x")
                    .await
                    .map(|(t, id)| format!("{}#{id}", t.hash)),
                "approvePayee" => hash(as_(i("who")).approve_payee(addr(i("other"))).await),
                "revokePayee" => hash(as_(i("who")).revoke_payee(addr(i("other"))).await),
                "register" => hash(as_(i("who")).register_payee(addr(i("other"))).await),
                "veto" => hash(as_(i("who")).veto_recovery(addr(i("other"))).await),
                "finalize" => hash(as_(i("who")).finalize_recovery(addr(i("other"))).await),
                "rotate" => {
                    let who = addr(i("who"));
                    let signer = match o["signer"].as_i64().unwrap() {
                        -1 => base.ledger().payee(who).wallet().unwrap_or(who),
                        k => addr(k as usize),
                    };
                    hash(
                        as_(i("who"))
                            .rotate_wallet(addr(i("newWallet")), signer)
                            .await,
                    )
                }
                "requestRecovery" => hash(
                    as_(i("who"))
                        .request_recovery(addr(i("payee")), addr(i("newWallet")))
                        .await,
                ),
                "sendNative" => hash(as_(i("who")).send_native(addr(i("other")), amt()).await),
                "pay" => hash(as_(i("who")).pay(pay_args()).await),
                "simulate" => base
                    .simulate_pay(addr(i("who")), pay_args())
                    .await
                    .map(|w| format!("wallet:{w}")),
                op => panic!("unknown op {op}"),
            }
        });
        let r = r.unwrap_or_else(|e| {
            format!("revert:{}", e.revert().expect("ledger only reverts").name())
        });
        let mut step = json!({ "r": r });
        if o["op"] == "pay" && r.starts_with("0x") {
            let rc = base.ledger().receipt(r.parse::<TxHash>().unwrap()).unwrap();
            step["receipt"] = json!([
                s(rc.invoice_ref),
                s(rc.payee),
                s(rc.wallet),
                s(rc.amount),
                s(rc.paid_by),
                rc.owner.map(s),
                rc.at
            ]);
        }
        steps.push(step);
    }
    json!({ "steps": steps, "state": snapshot(&base.ledger()) })
}

fn snapshot(l: &Ledger) -> Value {
    let actors: Vec<Value> = (0..=N)
        .map(|i| {
            let a = addr(i);
            let p = l.payee(a);
            json!({
                "balance": s(l.balance_of(a)), "allowance": s(l.allowance_of(a)), "native": s(l.native_balance_of(a)),
                "payee": [p.registered, p.wallet().map(s), p.last_changed_at, s(p.nonce),
                          p.recovery.map(|r| json!([s(r.new_wallet), r.executable_at]))],
                "intent": l.intent_of(a).map(|it| json!([s(it.agent), s(it.max_per_invoice), s(it.max_per_day), it.expiry])),
                "paused": l.is_paused(a), "spentToday": s(l.spent_today(a)), "agentId": l.agent_id_of(a).map(s),
                "approved": (0..=N).map(|j| l.is_approved_payee(a, addr(j))).collect::<Vec<_>>(),
                "paid": (0..INVOICES).map(|k| l.is_paid(a, inv(k))).collect::<Vec<_>>(),
                "found": (0..INVOICES).map(|k| l.find_payment(inv(k), Some(a)).map(|r| s(r.tx_hash))).collect::<Vec<_>>(),
                "history": l.wallet_history(a).iter().map(|e| json!([
                    match e.kind { WalletEventKind::Registered => "registered", WalletEventKind::Rotated => "rotated", WalletEventKind::Recovered => "recovered" },
                    s(e.wallet), e.previous.map(s), e.at, s(e.tx_hash)])).collect::<Vec<_>>(),
            })
        })
        .collect();
    let any: Vec<Value> = (0..INVOICES)
        .map(|k| l.find_payment(inv(k), None).map(|r| s(r.tx_hash)).into())
        .collect();
    json!({ "now": l.now(), "actors": actors, "anyFound": any })
}
