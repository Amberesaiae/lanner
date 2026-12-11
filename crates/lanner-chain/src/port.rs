//! The chain port (`frontend/src/ports/chain.ts`), split into reads and writes.
//! Futures are `Send` so a tokio worker can hold either half. Browser session methods
//! (`connect`, `onAccountChange`) stay in TS.

use core::future::Future;

use crate::types::*;

/// Reads anyone may make, for any owner. No key needed.
pub trait ChainRead {
    /// Chain time.
    fn now(&self) -> impl Future<Output = ChainResult<Millis>> + Send;
    fn balance_of(&self, a: Address) -> impl Future<Output = ChainResult<Amount>> + Send;
    /// Gas balance (tQDAY on Aevum).
    fn native_balance_of(&self, a: Address) -> impl Future<Output = ChainResult<Amount>> + Send;
    /// The owner's token allowance to the router.
    fn allowance_of(&self, owner: Address) -> impl Future<Output = ChainResult<Amount>> + Send;
    fn intent_of(&self, owner: Address)
        -> impl Future<Output = ChainResult<Option<Intent>>> + Send;
    fn is_paused(&self, owner: Address) -> impl Future<Output = ChainResult<bool>> + Send;
    fn spent_today(&self, owner: Address) -> impl Future<Output = ChainResult<Amount>> + Send;
    fn is_paid(
        &self,
        owner: Address,
        invoice: InvoiceRef,
    ) -> impl Future<Output = ChainResult<bool>> + Send;
    fn is_approved_payee(
        &self,
        owner: Address,
        payee: Address,
    ) -> impl Future<Output = ChainResult<bool>> + Send;
    fn payee(&self, identity: Address) -> impl Future<Output = ChainResult<PayeeChain>> + Send;
    fn wallet_history(
        &self,
        identity: Address,
    ) -> impl Future<Output = ChainResult<Vec<WalletEvent>>> + Send;
    fn agent_id_of(&self, wallet: Address)
        -> impl Future<Output = ChainResult<Option<u64>>> + Send;
    fn recovery_delay_ms(&self) -> impl Future<Output = ChainResult<Millis>> + Send;
    fn receipt(
        &self,
        tx: TxHash,
    ) -> impl Future<Output = ChainResult<Option<PaymentReceipt>>> + Send;
    /// The newest payment for an invoice, optionally by a specific owner.
    fn find_payment(
        &self,
        invoice: InvoiceRef,
        owner: Option<Address>,
    ) -> impl Future<Output = ChainResult<Option<PaymentReceipt>>> + Send;
    /// Dry-run `pay` as `from`: the wallet the money would reach, or the revert. Sends nothing.
    fn simulate_pay(
        &self,
        from: Address,
        pay: PayArgs,
    ) -> impl Future<Output = ChainResult<Address>> + Send;
}

/// Writes, signed as [`ChainWrite::account`]. A refused write returns `ChainError::Revert`.
pub trait ChainWrite {
    fn account(&self) -> Address;

    /* owner */
    fn approve(&self, amount: Amount) -> impl Future<Output = ChainResult<TxResult>> + Send;
    fn set_intent(&self, intent: Intent) -> impl Future<Output = ChainResult<TxResult>> + Send;
    fn clear_intent(&self) -> impl Future<Output = ChainResult<TxResult>> + Send;
    fn pause(&self) -> impl Future<Output = ChainResult<TxResult>> + Send;
    fn unpause(&self) -> impl Future<Output = ChainResult<TxResult>> + Send;
    fn approve_payee(&self, payee: Address) -> impl Future<Output = ChainResult<TxResult>> + Send;
    fn revoke_payee(&self, payee: Address) -> impl Future<Output = ChainResult<TxResult>> + Send;
    /// Owner or the intent's agent. No destination: the registry decides.
    fn pay(&self, pay: PayArgs) -> impl Future<Output = ChainResult<TxResult>> + Send;
    fn send_native(
        &self,
        to: Address,
        amount: Amount,
    ) -> impl Future<Output = ChainResult<TxResult>> + Send;

    /* payee */
    fn register_payee(&self, payout: Address)
        -> impl Future<Output = ChainResult<TxResult>> + Send;
    /// Rotation is signed by the CURRENT payout wallet, `signer`, over the current nonce.
    fn rotate_wallet(
        &self,
        new_wallet: Address,
        signer: Address,
    ) -> impl Future<Output = ChainResult<TxResult>> + Send;
    fn request_recovery(
        &self,
        payee: Address,
        new_wallet: Address,
    ) -> impl Future<Output = ChainResult<TxResult>> + Send;
    fn veto_recovery(&self, payee: Address) -> impl Future<Output = ChainResult<TxResult>> + Send;
    fn finalize_recovery(
        &self,
        payee: Address,
    ) -> impl Future<Output = ChainResult<TxResult>> + Send;

    /* agent identity */
    fn register_agent(
        &self,
        metadata_uri: &str,
    ) -> impl Future<Output = ChainResult<(TxResult, u64)>> + Send;
}
