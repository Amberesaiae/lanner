//! The chain port's types. The domain types are `lanner-types`'; only the port's own call
//! arguments and errors live here.

pub use lanner_types::{
    Address, Amount, Intent, InvoiceRef, Millis, PayeeChain, PaymentReceipt, RecoveryRequest, Revert, TxHash, TxResult,
    WalletEvent, WalletEventKind,
};

pub const DAY_MS: Millis = lanner_policy::DAY_MS;
pub const RECOVERY_DELAY_MS: Millis = 72 * 3_600_000;

/// `SpritePayRouter.pay` arguments. There is no destination: the registry decides.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PayArgs {
    pub owner: Address,
    pub invoice: InvoiceRef,
    pub payee: Address,
    pub amount: Amount,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChainError {
    /// The chain refused the call.
    Revert(Revert),
    /// The call never got an answer (network, RPC, decoding).
    Rpc(String),
}

impl From<Revert> for ChainError {
    fn from(r: Revert) -> Self {
        ChainError::Revert(r)
    }
}

impl ChainError {
    pub fn revert(&self) -> Option<Revert> {
        match self {
            ChainError::Revert(r) => Some(*r),
            ChainError::Rpc(_) => None,
        }
    }
}

pub type ChainResult<T> = Result<T, ChainError>;

