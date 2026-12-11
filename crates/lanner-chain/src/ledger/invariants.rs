//! What the ledger promises, checked by replaying its own event log against its state.
//! Because the log is append-only, a property derived from it can't be "undone" later:
//! a paid invoice stays paid, a spent day stays spent.

use std::collections::{BTreeMap, BTreeSet};

use super::{Event, Ledger};
use crate::types::*;

impl Ledger {
    /// `Ok` when every invariant holds; otherwise the first broken one, in words.
    pub fn check_invariants(&self) -> Result<(), String> {
        let sum = |m: &BTreeMap<Address, u128>| m.values().sum::<u128>();
        if sum(&self.balances) != self.minted {
            return Err(format!(
                "token not conserved: balances {} != minted {}",
                sum(&self.balances),
                self.minted
            ));
        }
        if sum(&self.native) != self.native_minted {
            return Err("gas not conserved".into());
        }

        let mut wallet: BTreeMap<Address, Address> = BTreeMap::new();
        let mut changes: BTreeMap<Address, (u64, Millis)> = BTreeMap::new(); // payee -> (wallet changes, last change)
        let mut requested: BTreeMap<Address, RecoveryRequest> = BTreeMap::new();
        let mut intent: BTreeMap<Address, Intent> = BTreeMap::new();
        let mut paid: BTreeSet<(Address, InvoiceRef)> = BTreeSet::new();
        let mut spent: BTreeMap<(Address, u64), u128> = BTreeMap::new();

        for (i, l) in self.logs.iter().enumerate() {
            match l.event {
                Event::Registered { payee, wallet: w } => {
                    if wallet.insert(payee, w).is_some() {
                        return Err(format!("{payee} registered twice"));
                    }
                    changes.insert(payee, (0, l.at));
                }
                Event::Rotated {
                    payee, new_wallet, ..
                }
                | Event::RecoveryFinalized { payee, new_wallet } => {
                    wallet
                        .insert(payee, new_wallet)
                        .ok_or(format!("wallet change for unregistered {payee}"))?;
                    let c = changes.get_mut(&payee).expect("registered");
                    *c = (c.0 + 1, l.at);
                    if matches!(l.event, Event::RecoveryFinalized { .. }) {
                        let r = requested
                            .remove(&payee)
                            .ok_or("finalized a recovery nobody requested")?;
                        if l.at < r.executable_at || r.new_wallet != new_wallet {
                            return Err(format!(
                                "recovery of {payee} finalized early or to another wallet"
                            ));
                        }
                    }
                }
                Event::RecoveryRequested {
                    payee,
                    new_wallet,
                    executable_at,
                } => {
                    if executable_at != l.at + self.recovery_delay
                        || requested
                            .insert(
                                payee,
                                RecoveryRequest {
                                    new_wallet,
                                    executable_at,
                                },
                            )
                            .is_some()
                    {
                        return Err(format!("bad recovery request for {payee}"));
                    }
                }
                Event::Vetoed { payee } => {
                    requested
                        .remove(&payee)
                        .ok_or("vetoed a recovery nobody requested")?;
                }
                Event::IntentSet { owner, intent: it } => {
                    intent.insert(owner, it);
                }
                Event::IntentCleared { owner } => {
                    intent.remove(&owner);
                }
                Event::Paid {
                    invoice,
                    payee,
                    wallet: to,
                    amount,
                    ..
                } => {
                    let owner = self.logs[i + 1..]
                        .iter()
                        .take_while(|t| t.tx == l.tx)
                        .find_map(|t| match t.event {
                            Event::Transfer {
                                from,
                                to: dest,
                                amount: a,
                            } if dest == to && a == amount => Some(from),
                            _ => None,
                        })
                        .ok_or("Paid without its Transfer")?;
                    if wallet.get(&payee) != Some(&to) {
                        return Err(format!("paid {to}, not the wallet {payee} had registered"));
                    }
                    if !paid.insert((owner, invoice)) {
                        return Err(format!("invoice {invoice} paid twice"));
                    }
                    let cap = intent.get(&owner).ok_or("paid with no intent")?;
                    let day = spent.entry((owner, l.at / DAY_MS)).or_default();
                    *day += amount.0;
                    if amount == Amount::ZERO
                        || amount > cap.max_per_invoice
                        || *day > cap.max_per_day.0
                        || l.at > cap.expiry
                    {
                        return Err(format!("payment of {} broke the intent {cap:?}", amount.0));
                    }
                }
                _ => {}
            }
        }

        if paid != self.paid {
            return Err("paid set disagrees with the Paid log".into());
        }
        if spent != self.spent {
            return Err("daily spend disagrees with the Paid log".into());
        }
        if requested != self.recoveries {
            return Err("pending recoveries disagree with the log".into());
        }
        if intent != self.intents {
            return Err("intents disagree with the log".into());
        }
        for (payee, rec) in &self.payees {
            let (n, at) = changes[payee];
            if rec.wallet != wallet[payee]
                || rec.nonce != u128::from(n)
                || rec.last_changed_at != at
            {
                return Err(format!(
                    "{payee}: wallet, nonce or lastChangedAt disagrees with its history"
                ));
            }
        }
        if self.payees.len() != wallet.len() {
            return Err("registry disagrees with Registered log".into());
        }
        Ok(())
    }
}
