//! The in-memory chain: MockERC20 + PayeeRegistry + SpritePayRouter + IdentityRegistry
//! (`contracts/src`), ported from `frontend/src/adapters/chain/ledger.ts`. Same rules, same
//! reverts, no EVM. Synchronous and deterministic: time moves only through [`Ledger::advance`].
//!
//! Every write validates fully before it mutates, so a revert changes nothing.

mod adapter;
pub mod invariants;

pub use adapter::LedgerChain;

use std::collections::{BTreeMap, BTreeSet};

use lanner_policy::{router_guard, Caller, RouterError, RouterInput};
use tiny_keccak::{Hasher, Keccak};

use crate::types::*;

/// One event, as the contracts emit it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Transfer {
        from: Address,
        to: Address,
        amount: Amount,
    },
    Paid {
        invoice: InvoiceRef,
        payee: Address,
        wallet: Address,
        amount: Amount,
        paid_by: Address,
    },
    Registered {
        payee: Address,
        wallet: Address,
    },
    Rotated {
        payee: Address,
        old_wallet: Address,
        new_wallet: Address,
    },
    RecoveryRequested {
        payee: Address,
        new_wallet: Address,
        executable_at: Millis,
    },
    Vetoed {
        payee: Address,
    },
    RecoveryFinalized {
        payee: Address,
        new_wallet: Address,
    },
    IntentSet {
        owner: Address,
        intent: Intent,
    },
    IntentCleared {
        owner: Address,
    },
    OwnerPauseSet {
        owner: Address,
        paused: bool,
    },
    PayeeApprovalSet {
        owner: Address,
        payee: Address,
        approved: bool,
    },
    AgentRegistered {
        agent_id: u64,
        wallet: Address,
        metadata_uri: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Log {
    pub event: Event,
    pub tx: TxHash,
    pub at: Millis,
    pub sender: Address,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct PayeeRec {
    wallet: Address,
    last_changed_at: Millis,
    nonce: u128,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ledger {
    now: Millis,
    recovery_delay: Millis,
    tx_counter: u64,
    next_agent_id: u64,
    logs: Vec<Log>,
    // Raw u128 inside; the API speaks `Amount`.
    minted: u128,
    balances: BTreeMap<Address, u128>,
    native_minted: u128,
    native: BTreeMap<Address, u128>,
    /// owner -> allowance to the router
    allowances: BTreeMap<Address, u128>,
    /// Registered payees only.
    payees: BTreeMap<Address, PayeeRec>,
    recoveries: BTreeMap<Address, RecoveryRequest>,
    intents: BTreeMap<Address, Intent>,
    paused: BTreeSet<Address>,
    paid: BTreeSet<(Address, InvoiceRef)>,
    approved: BTreeSet<(Address, Address)>,
    /// (owner, day index) -> spent
    spent: BTreeMap<(Address, u64), u128>,
    agent_by_wallet: BTreeMap<Address, u64>,
}

/// `keccak256("tx:<n>:<sender lowercase>")`, the same fake hash the TS ledger makes.
fn tx_hash(n: u64, sender: Address) -> TxHash {
    let mut k = Keccak::v256();
    k.update(format!("tx:{n}:{}", sender.to_lower_hex()).as_bytes());
    let mut out = [0u8; 32];
    k.finalize(&mut out);
    TxHash(out)
}

fn nonzero(a: Address) -> Result<Address, Revert> {
    if a == Address::ZERO {
        Err(Revert::ZeroAddress)
    } else {
        Ok(a)
    }
}

impl Ledger {
    /// A fresh chain at time `now` with the contract's 72-hour recovery delay.
    pub fn new(now: Millis) -> Self {
        Self::with_recovery_delay(now, RECOVERY_DELAY_MS)
    }

    pub fn with_recovery_delay(now: Millis, recovery_delay: Millis) -> Self {
        Ledger {
            now,
            recovery_delay,
            tx_counter: 0,
            next_agent_id: 1,
            logs: Vec::new(),
            minted: 0,
            balances: BTreeMap::new(),
            native_minted: 0,
            native: BTreeMap::new(),
            allowances: BTreeMap::new(),
            payees: BTreeMap::new(),
            recoveries: BTreeMap::new(),
            intents: BTreeMap::new(),
            paused: BTreeSet::new(),
            paid: BTreeSet::new(),
            approved: BTreeSet::new(),
            spent: BTreeMap::new(),
            agent_by_wallet: BTreeMap::new(),
        }
    }

    pub fn now(&self) -> Millis {
        self.now
    }
    pub fn advance(&mut self, ms: Millis) {
        self.now = self.now.saturating_add(ms);
    }
    pub fn recovery_delay(&self) -> Millis {
        self.recovery_delay
    }
    pub fn logs(&self) -> &[Log] {
        &self.logs
    }
    fn day(&self) -> u64 {
        self.now / DAY_MS
    }

    fn tx(&mut self, sender: Address, events: Vec<Event>) -> TxHash {
        self.tx_counter += 1;
        let tx = tx_hash(self.tx_counter, sender);
        let at = self.now;
        self.logs.extend(events.into_iter().map(|event| Log {
            event,
            tx,
            at,
            sender,
        }));
        tx
    }

    /* ── token (MockERC20) ── */

    /// Test helper: no transaction, like the TS ledger.
    pub fn mint(&mut self, to: Address, amount: Amount) {
        self.minted += amount.0;
        *self.balances.entry(to).or_default() += amount.0;
    }
    pub fn balance_of(&self, a: Address) -> Amount {
        Amount(self.balances.get(&a).copied().unwrap_or(0))
    }
    pub fn allowance_of(&self, owner: Address) -> Amount {
        Amount(self.allowances.get(&owner).copied().unwrap_or(0))
    }
    pub fn approve(&mut self, sender: Address, amount: Amount) -> TxHash {
        self.allowances.insert(sender, amount.0);
        self.tx(sender, vec![])
    }

    /* ── gas ── */

    pub fn mint_native(&mut self, to: Address, amount: Amount) {
        self.native_minted += amount.0;
        *self.native.entry(to).or_default() += amount.0;
    }
    pub fn native_balance_of(&self, a: Address) -> Amount {
        Amount(self.native.get(&a).copied().unwrap_or(0))
    }
    pub fn send_native(
        &mut self,
        sender: Address,
        to: Address,
        amount: Amount,
    ) -> Result<TxHash, Revert> {
        nonzero(to)?;
        let from_bal = self.native_balance_of(sender);
        if from_bal < amount {
            return Err(Revert::InsufficientBalance);
        }
        self.native.insert(sender, from_bal.0 - amount.0);
        *self.native.entry(to).or_default() += amount.0;
        Ok(self.tx(sender, vec![]))
    }

    /* ── PayeeRegistry ── */

    pub fn payee(&self, identity: Address) -> PayeeChain {
        let rec = self.payees.get(&identity);
        PayeeChain {
            registered: rec.is_some(),
            payout_wallet: rec.map(|r| r.wallet),
            last_changed_at: rec.map(|r| r.last_changed_at),
            nonce: rec.map_or(0, |r| r.nonce),
            recovery: self.recoveries.get(&identity).copied(),
        }
    }

    pub fn register(&mut self, sender: Address, wallet: Address) -> Result<TxHash, Revert> {
        nonzero(wallet)?;
        if self.payees.contains_key(&sender) {
            return Err(Revert::AlreadyRegistered);
        }
        self.payees.insert(sender, PayeeRec { wallet, last_changed_at: self.now, nonce: 0 });
        Ok(self.tx(
            sender,
            vec![Event::Registered {
                payee: sender,
                wallet,
            }],
        ))
    }

    /// `signer`/`nonce` stand for the EIP-712 signature: who signed it, over which nonce.
    pub fn rotate(
        &mut self,
        sender: Address,
        new_wallet: Address,
        signer: Address,
        nonce: u128,
    ) -> Result<TxHash, Revert> {
        nonzero(new_wallet)?;
        let now = self.now;
        let rec = self.payees.get_mut(&sender).ok_or(Revert::NotRegistered)?;
        if nonce != rec.nonce || signer != rec.wallet {
            return Err(Revert::InvalidSignature);
        }
        let old_wallet = rec.wallet;
        rec.wallet = new_wallet;
        rec.last_changed_at = now;
        rec.nonce += 1; // burn the signature: replay reverts
        Ok(self.tx(
            sender,
            vec![Event::Rotated {
                payee: sender,
                old_wallet,
                new_wallet,
            }],
        ))
    }

    pub fn request_recovery(
        &mut self,
        sender: Address,
        payee: Address,
        new_wallet: Address,
    ) -> Result<TxHash, Revert> {
        nonzero(new_wallet)?;
        if !self.payees.contains_key(&payee) {
            return Err(Revert::NotRegistered);
        }
        if sender != payee {
            return Err(Revert::NotPayee);
        }
        if self.recoveries.contains_key(&payee) {
            return Err(Revert::RecoveryPending);
        }
        let executable_at = self.now + self.recovery_delay;
        self.recoveries.insert(
            payee,
            RecoveryRequest {
                new_wallet,
                executable_at,
            },
        );
        Ok(self.tx(
            sender,
            vec![Event::RecoveryRequested {
                payee,
                new_wallet,
                executable_at,
            }],
        ))
    }

    pub fn veto_recovery(&mut self, sender: Address, payee: Address) -> Result<TxHash, Revert> {
        // The contract compares against payoutWallet, which is zero when unregistered.
        if Some(sender) != self.payee(payee).wallet() {
            return Err(Revert::NotCurrentWallet);
        }
        if self.recoveries.remove(&payee).is_none() {
            return Err(Revert::NoPendingRecovery);
        }
        Ok(self.tx(sender, vec![Event::Vetoed { payee }]))
    }

    /// Anyone may finalize once the delay has passed.
    pub fn finalize_recovery(&mut self, sender: Address, payee: Address) -> Result<TxHash, Revert> {
        let rec = *self
            .recoveries
            .get(&payee)
            .ok_or(Revert::NoPendingRecovery)?;
        if self.now < rec.executable_at {
            return Err(Revert::RecoveryTooEarly {
                executable_at: rec.executable_at,
            });
        }
        let now = self.now;
        let p = self
            .payees
            .get_mut(&payee)
            .expect("a recovery exists only for a registered payee");
        self.recoveries.remove(&payee);
        p.wallet = rec.new_wallet;
        p.last_changed_at = now;
        p.nonce += 1; // invalidate outstanding rotation signatures
        Ok(self.tx(
            sender,
            vec![Event::RecoveryFinalized {
                payee,
                new_wallet: rec.new_wallet,
            }],
        ))
    }

    /* ── SpritePayRouter ── */

    pub fn set_intent(&mut self, sender: Address, intent: Intent) -> Result<TxHash, Revert> {
        nonzero(intent.agent)?;
        self.intents.insert(sender, intent);
        Ok(self.tx(
            sender,
            vec![Event::IntentSet {
                owner: sender,
                intent,
            }],
        ))
    }
    pub fn clear_intent(&mut self, sender: Address) -> TxHash {
        self.intents.remove(&sender);
        self.tx(sender, vec![Event::IntentCleared { owner: sender }])
    }
    pub fn intent_of(&self, owner: Address) -> Option<Intent> {
        self.intents.get(&owner).copied()
    }
    pub fn set_paused(&mut self, sender: Address, paused: bool) -> TxHash {
        if paused {
            self.paused.insert(sender)
        } else {
            self.paused.remove(&sender)
        };
        self.tx(
            sender,
            vec![Event::OwnerPauseSet {
                owner: sender,
                paused,
            }],
        )
    }
    pub fn is_paused(&self, owner: Address) -> bool {
        self.paused.contains(&owner)
    }
    pub fn approve_payee(&mut self, sender: Address, payee: Address) -> Result<TxHash, Revert> {
        nonzero(payee)?;
        self.approved.insert((sender, payee));
        Ok(self.tx(
            sender,
            vec![Event::PayeeApprovalSet {
                owner: sender,
                payee,
                approved: true,
            }],
        ))
    }
    pub fn revoke_payee(&mut self, sender: Address, payee: Address) -> TxHash {
        self.approved.remove(&(sender, payee));
        self.tx(
            sender,
            vec![Event::PayeeApprovalSet {
                owner: sender,
                payee,
                approved: false,
            }],
        )
    }
    pub fn is_approved_payee(&self, owner: Address, payee: Address) -> bool {
        self.approved.contains(&(owner, payee))
    }
    pub fn is_paid(&self, owner: Address, invoice: InvoiceRef) -> bool {
        self.paid.contains(&(owner, invoice))
    }
    pub fn spent_today(&self, owner: Address) -> Amount {
        Amount(self.spent.get(&(owner, self.day())).copied().unwrap_or(0))
    }

    /// Every check `pay` makes, in the contract's order, changing nothing. Returns the
    /// destination: the registered wallet at execution (there is no `to` parameter).
    /// The router guards come from `lanner-policy`, the same code the Worker runs.
    pub fn check_pay(&self, sender: Address, p: PayArgs) -> Result<Address, Revert> {
        let intent = self.intent_of(p.owner);
        let spent = self.spent_today(p.owner);
        let input = RouterInput {
            now: self.now,
            caller: match intent {
                _ if sender == p.owner => Caller::Owner,
                Some(i) if sender == i.agent => Caller::Agent,
                _ => Caller::Other,
            },
            intent: intent.map(|i| lanner_policy::Intent {
                max_per_invoice: i.max_per_invoice.0,
                max_per_day: i.max_per_day.0,
                expiry: i.expiry,
            }),
            paused: self.is_paused(p.owner),
            amount: p.amount.0,
            payee_registered: self.payees.contains_key(&p.payee),
            payee_approved: self.is_approved_payee(p.owner, p.payee),
            invoice_paid: self.is_paid(p.owner, p.invoice),
            spent_today: spent.0,
        };
        let (cap, day_cap) = intent.map_or((Amount::ZERO, Amount::ZERO), |i| (i.max_per_invoice, i.max_per_day));
        router_guard(&input).map_err(|e| match e {
            RouterError::IntentNotFound => Revert::IntentNotFound,
            RouterError::NotAuthorized => Revert::NotAuthorized,
            RouterError::OwnerPaused => Revert::OwnerPaused,
            RouterError::IntentExpired => Revert::IntentExpired,
            RouterError::ZeroAmount => Revert::ZeroAmount,
            RouterError::ExceedsPerInvoiceCap => Revert::ExceedsPerInvoiceCap {
                amount: p.amount,
                cap,
            },
            RouterError::PayeeNotRegistered => Revert::PayeeNotRegistered,
            RouterError::PayeeNotApproved => Revert::PayeeNotApproved,
            RouterError::InvoiceAlreadyPaid => Revert::InvoiceAlreadyPaid,
            RouterError::ExceedsDailyCap => Revert::ExceedsDailyCap {
                amount: p.amount,
                remaining: Amount(day_cap.0.saturating_sub(spent.0)),
            },
        })?;
        // MockERC20.transferFrom: allowance first, then balance.
        if self.allowance_of(p.owner) < p.amount {
            return Err(Revert::InsufficientAllowance);
        }
        if self.balance_of(p.owner) < p.amount {
            return Err(Revert::InsufficientBalance);
        }
        Ok(self.payees[&p.payee].wallet)
    }

    pub fn pay(&mut self, sender: Address, p: PayArgs) -> Result<TxHash, Revert> {
        let wallet = self.check_pay(sender, p)?;
        let mut events = Vec::with_capacity(3);
        if sender == p.owner && self.approved.insert((p.owner, p.payee)) {
            // The owner paying a payee is the human approval.
            events.push(Event::PayeeApprovalSet {
                owner: p.owner,
                payee: p.payee,
                approved: true,
            });
        }
        self.paid.insert((p.owner, p.invoice));
        *self.spent.entry((p.owner, self.day())).or_default() += p.amount.0;
        *self.allowances.get_mut(&p.owner).expect("checked") -= p.amount.0;
        *self.balances.get_mut(&p.owner).expect("checked") -= p.amount.0;
        *self.balances.entry(wallet).or_default() += p.amount.0;
        // The contract's order: Paid is emitted, then the token's Transfer.
        events.push(Event::Paid {
            invoice: p.invoice,
            payee: p.payee,
            wallet,
            amount: p.amount,
            paid_by: sender,
        });
        events.push(Event::Transfer {
            from: p.owner,
            to: wallet,
            amount: p.amount,
        });
        Ok(self.tx(sender, events))
    }

    /* ── IdentityRegistry ── */

    pub fn register_agent(&mut self, sender: Address, metadata_uri: &str) -> (TxHash, u64) {
        let agent_id = self.next_agent_id;
        self.next_agent_id += 1;
        self.agent_by_wallet.insert(sender, agent_id);
        let tx = self.tx(
            sender,
            vec![Event::AgentRegistered {
                agent_id,
                wallet: sender,
                metadata_uri: metadata_uri.to_owned(),
            }],
        );
        (tx, agent_id)
    }
    pub fn agent_id_of(&self, wallet: Address) -> Option<u64> {
        self.agent_by_wallet.get(&wallet).copied()
    }

    /* ── event reads ── */

    pub fn wallet_history(&self, identity: Address) -> Vec<WalletEvent> {
        let mut out: Vec<WalletEvent> = Vec::new();
        for l in &self.logs {
            let (kind, wallet, previous) = match l.event {
                Event::Registered { payee, wallet } if payee == identity => {
                    (WalletEventKind::Registered, wallet, None)
                }
                Event::Rotated {
                    payee,
                    old_wallet,
                    new_wallet,
                } if payee == identity => (WalletEventKind::Rotated, new_wallet, Some(old_wallet)),
                Event::RecoveryFinalized { payee, new_wallet } if payee == identity => (
                    WalletEventKind::Recovered,
                    new_wallet,
                    out.last().map(|e| e.wallet),
                ),
                _ => continue,
            };
            out.push(WalletEvent {
                kind,
                wallet,
                previous,
                at: l.at,
                tx_hash: l.tx,
            });
        }
        out
    }

    pub fn receipt(&self, tx: TxHash) -> Option<PaymentReceipt> {
        let in_tx = || self.logs.iter().filter(move |l| l.tx == tx);
        let (l, invoice, payee, wallet, amount, paid_by) = in_tx().find_map(|l| match l.event {
            Event::Paid {
                invoice,
                payee,
                wallet,
                amount,
                paid_by,
            } => Some((l, invoice, payee, wallet, amount, paid_by)),
            _ => None,
        })?;
        let owner = in_tx().find_map(|l| match l.event {
            Event::Transfer { from, .. } => Some(from),
            _ => None,
        });
        Some(PaymentReceipt {
            tx_hash: tx,
            invoice_ref: invoice,
            payee,
            wallet,
            amount,
            paid_by,
            owner,
            at: l.at,
        })
    }

    pub fn find_payment(
        &self,
        invoice: InvoiceRef,
        owner: Option<Address>,
    ) -> Option<PaymentReceipt> {
        self.logs
            .iter()
            .rev()
            .filter(|l| matches!(l.event, Event::Paid { invoice: i, .. } if i == invoice))
            .filter_map(|l| self.receipt(l.tx))
            .find(|r| owner.is_none() || r.owner == owner)
    }
}
