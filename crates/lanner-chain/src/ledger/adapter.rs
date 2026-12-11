//! The chain port over a shared [`Ledger`] (`DemoChain` in TS). Each handle acts as one account.

use std::sync::{Arc, Mutex, MutexGuard};

use super::Ledger;
use crate::port::{ChainRead, ChainWrite};
use crate::types::*;

#[derive(Debug, Clone)]
pub struct LedgerChain {
    ledger: Arc<Mutex<Ledger>>,
    account: Address,
}

impl LedgerChain {
    pub fn new(ledger: Arc<Mutex<Ledger>>, account: Address) -> Self {
        Self { ledger, account }
    }
    /// The same ledger, acting as someone else.
    pub fn act_as(&self, account: Address) -> Self {
        Self {
            ledger: self.ledger.clone(),
            account,
        }
    }
    pub fn ledger(&self) -> MutexGuard<'_, Ledger> {
        self.ledger.lock().expect("ledger lock poisoned")
    }
    fn read<T>(&self, f: impl FnOnce(&Ledger) -> T) -> ChainResult<T> {
        Ok(f(&self.ledger()))
    }
    fn write(
        &self,
        f: impl FnOnce(&mut Ledger, Address) -> Result<TxHash, Revert>,
    ) -> ChainResult<TxResult> {
        let mut l = self.ledger();
        let hash = f(&mut l, self.account)?;
        Ok(TxResult { hash, at: l.now() })
    }
}

impl ChainRead for LedgerChain {
    async fn now(&self) -> ChainResult<Millis> {
        self.read(|l| l.now())
    }
    async fn balance_of(&self, a: Address) -> ChainResult<Amount> {
        self.read(|l| l.balance_of(a))
    }
    async fn native_balance_of(&self, a: Address) -> ChainResult<Amount> {
        self.read(|l| l.native_balance_of(a))
    }
    async fn allowance_of(&self, o: Address) -> ChainResult<Amount> {
        self.read(|l| l.allowance_of(o))
    }
    async fn intent_of(&self, o: Address) -> ChainResult<Option<Intent>> {
        self.read(|l| l.intent_of(o))
    }
    async fn is_paused(&self, o: Address) -> ChainResult<bool> {
        self.read(|l| l.is_paused(o))
    }
    async fn spent_today(&self, o: Address) -> ChainResult<Amount> {
        self.read(|l| l.spent_today(o))
    }
    async fn is_paid(&self, o: Address, i: InvoiceRef) -> ChainResult<bool> {
        self.read(|l| l.is_paid(o, i))
    }
    async fn is_approved_payee(&self, o: Address, p: Address) -> ChainResult<bool> {
        self.read(|l| l.is_approved_payee(o, p))
    }
    async fn payee(&self, i: Address) -> ChainResult<PayeeChain> {
        self.read(|l| l.payee(i))
    }
    async fn wallet_history(&self, i: Address) -> ChainResult<Vec<WalletEvent>> {
        self.read(|l| l.wallet_history(i))
    }
    async fn agent_id_of(&self, w: Address) -> ChainResult<Option<u64>> {
        self.read(|l| l.agent_id_of(w))
    }
    async fn recovery_delay_ms(&self) -> ChainResult<Millis> {
        self.read(|l| l.recovery_delay())
    }
    async fn receipt(&self, tx: TxHash) -> ChainResult<Option<PaymentReceipt>> {
        self.read(|l| l.receipt(tx))
    }
    async fn find_payment(
        &self,
        i: InvoiceRef,
        o: Option<Address>,
    ) -> ChainResult<Option<PaymentReceipt>> {
        self.read(|l| l.find_payment(i, o))
    }
    async fn simulate_pay(&self, from: Address, p: PayArgs) -> ChainResult<Address> {
        Ok(self.ledger().check_pay(from, p)?)
    }
}

impl ChainWrite for LedgerChain {
    fn account(&self) -> Address {
        self.account
    }
    async fn approve(&self, amount: Amount) -> ChainResult<TxResult> {
        self.write(|l, s| Ok(l.approve(s, amount)))
    }
    async fn set_intent(&self, i: Intent) -> ChainResult<TxResult> {
        self.write(|l, s| l.set_intent(s, i))
    }
    async fn clear_intent(&self) -> ChainResult<TxResult> {
        self.write(|l, s| Ok(l.clear_intent(s)))
    }
    async fn pause(&self) -> ChainResult<TxResult> {
        self.write(|l, s| Ok(l.set_paused(s, true)))
    }
    async fn unpause(&self) -> ChainResult<TxResult> {
        self.write(|l, s| Ok(l.set_paused(s, false)))
    }
    async fn approve_payee(&self, p: Address) -> ChainResult<TxResult> {
        self.write(|l, s| l.approve_payee(s, p))
    }
    async fn revoke_payee(&self, p: Address) -> ChainResult<TxResult> {
        self.write(|l, s| Ok(l.revoke_payee(s, p)))
    }
    async fn pay(&self, p: PayArgs) -> ChainResult<TxResult> {
        self.write(|l, s| l.pay(s, p))
    }
    async fn send_native(&self, to: Address, amount: Amount) -> ChainResult<TxResult> {
        self.write(|l, s| l.send_native(s, to, amount))
    }
    async fn register_payee(&self, w: Address) -> ChainResult<TxResult> {
        self.write(|l, s| l.register(s, w))
    }
    async fn rotate_wallet(&self, new_wallet: Address, signer: Address) -> ChainResult<TxResult> {
        self.write(|l, s| {
            let nonce = l.payee(s).nonce;
            l.rotate(s, new_wallet, signer, nonce)
        })
    }
    async fn request_recovery(&self, p: Address, w: Address) -> ChainResult<TxResult> {
        self.write(|l, s| l.request_recovery(s, p, w))
    }
    async fn veto_recovery(&self, p: Address) -> ChainResult<TxResult> {
        self.write(|l, s| l.veto_recovery(s, p))
    }
    async fn finalize_recovery(&self, p: Address) -> ChainResult<TxResult> {
        self.write(|l, s| l.finalize_recovery(s, p))
    }
    async fn register_agent(&self, uri: &str) -> ChainResult<(TxResult, u64)> {
        let mut l = self.ledger();
        let (hash, id) = l.register_agent(self.account, uri);
        Ok((TxResult { hash, at: l.now() }, id))
    }
}
