//! What a chain adapter must provide for the conformance suite (`Harness` in conformance.ts).
#![allow(dead_code, async_fn_in_trait)]

pub mod anvil;

use std::sync::{Arc, Mutex};

use lanner_chain::ledger::{Ledger, LedgerChain};
use lanner_chain::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Who {
    Owner,
    Agent,
    Payee,
    Wallet1,
    Wallet2,
    Recovered,
    Attacker,
    Stranger,
}
pub const WHO: [Who; 8] = [
    Who::Owner,
    Who::Agent,
    Who::Payee,
    Who::Wallet1,
    Who::Wallet2,
    Who::Recovered,
    Who::Attacker,
    Who::Stranger,
];

pub trait Harness {
    type C: ChainRead + ChainWrite;
    /// A port acting as this account.
    fn as_(&self, who: Who) -> Self::C;
    fn addr(&self, who: Who) -> Address;
    async fn mint(&self, to: Address, amount: Amount);
    /// Set an account's gas balance.
    async fn fund_native(&self, to: Address, amount: Amount);
    /// Move chain time forward (Anvil: evm_increaseTime).
    async fn advance(&self, ms: Millis);
}

/// 6-decimal test token.
pub const fn u(n: u128) -> Amount {
    Amount(n * 1_000_000)
}
pub fn inv(id: &str) -> InvoiceRef {
    InvoiceRef::from_id(id).unwrap()
}

pub const T0: Millis = 1_765_000_000_000;

pub struct LedgerHarness {
    pub base: LedgerChain,
}

impl LedgerHarness {
    pub fn fresh() -> Self {
        let ledger = Arc::new(Mutex::new(Ledger::new(T0)));
        LedgerHarness {
            base: LedgerChain::new(ledger, Address::ZERO),
        }
    }
}

pub fn who_addr(w: Who) -> Address {
    let i = WHO.iter().position(|x| *x == w).unwrap() as u8;
    let mut a = [0xa0u8; 20];
    a[19] = i + 1;
    Address(a)
}

impl Harness for LedgerHarness {
    type C = LedgerChain;
    fn as_(&self, who: Who) -> LedgerChain {
        self.base.act_as(who_addr(who))
    }
    fn addr(&self, who: Who) -> Address {
        who_addr(who)
    }
    async fn mint(&self, to: Address, amount: Amount) {
        self.base.ledger().mint(to, amount)
    }
    async fn fund_native(&self, to: Address, amount: Amount) {
        let mut l = self.base.ledger();
        let have = l.native_balance_of(to);
        assert!(amount >= have, "the ledger only adds gas");
        l.mint_native(to, Amount(amount.0 - have.0))
    }
    async fn advance(&self, ms: Millis) {
        self.base.ledger().advance(ms)
    }
}

/// The call must fail with exactly this revert code.
pub fn rejects<T: std::fmt::Debug>(r: ChainResult<T>, code: &str) {
    match r {
        Err(e) => assert_eq!(
            e.revert().map(|r| r.name()),
            Some(code),
            "expected revert {code}, got {e:?}"
        ),
        Ok(v) => panic!("expected revert {code}, but it succeeded: {v:?}"),
    }
}
