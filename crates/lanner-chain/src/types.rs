//! Local chain types. Kept here (not in lanner-types) until the two are unified.

use core::fmt;

/// Token minor units. The contracts use uint256; u128 covers every real amount.
pub type Amount = u128;
/// Chain time in milliseconds (the contracts use seconds; the app uses ms).
pub type Ms = u64;

pub const DAY_MS: Ms = lanner_policy::DAY_MS;
pub const RECOVERY_DELAY_MS: Ms = 72 * 3_600_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ParseError;

fn parse_hex<const N: usize>(s: &str) -> Result<[u8; N], ParseError> {
    let h = s.strip_prefix("0x").ok_or(ParseError)?;
    if h.len() != 2 * N {
        return Err(ParseError);
    }
    let mut out = [0u8; N];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(h.get(2 * i..2 * i + 2).ok_or(ParseError)?, 16)
            .map_err(|_| ParseError)?;
    }
    Ok(out)
}

fn write_hex(f: &mut fmt::Formatter<'_>, bytes: &[u8]) -> fmt::Result {
    f.write_str("0x")?;
    bytes.iter().try_for_each(|b| write!(f, "{b:02x}"))
}

macro_rules! bytes_newtype {
    ($name:ident, $n:literal) => {
        #[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
        pub struct $name(pub [u8; $n]);
        impl $name {
            /// `0x`-prefixed hex of exactly the right length, any case.
            pub fn parse(s: &str) -> Result<Self, ParseError> {
                parse_hex(s).map(Self)
            }
        }
        /// Lowercase `0x` hex.
        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write_hex(f, &self.0)
            }
        }
        impl fmt::Debug for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write_hex(f, &self.0)
            }
        }
    };
}

bytes_newtype!(Address, 20);
bytes_newtype!(TxHash, 32);
bytes_newtype!(InvoiceRef, 32);

impl Address {
    pub const ZERO: Address = Address([0; 20]);
}

impl InvoiceRef {
    /// `toInvoiceRef`: the UTF-8 id, right-padded with zeros to 32 bytes.
    pub fn from_id(id: &str) -> Option<Self> {
        let b = id.as_bytes();
        let mut out = [0u8; 32];
        out.get_mut(..b.len())?.copy_from_slice(b);
        Some(Self(out))
    }
}

/// `SpritePayRouter.Intent`: what the owner lets its agent spend.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Intent {
    pub agent: Address,
    pub max_per_invoice: Amount,
    pub max_per_day: Amount,
    pub expiry: Ms,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RecoveryRequest {
    pub new_wallet: Address,
    pub executable_at: Ms,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Payout {
    pub wallet: Address,
    pub last_changed_at: Ms,
}

/// A payee's registry entry. `payout` is `None` exactly when the payee is not registered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PayeeChain {
    pub payout: Option<Payout>,
    pub nonce: u64,
    pub recovery: Option<RecoveryRequest>,
}

impl PayeeChain {
    pub fn registered(&self) -> bool {
        self.payout.is_some()
    }
    pub fn wallet(&self) -> Option<Address> {
        self.payout.map(|p| p.wallet)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WalletEventKind {
    Registered,
    Rotated,
    Recovered,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WalletEvent {
    pub kind: WalletEventKind,
    pub wallet: Address,
    pub previous: Option<Address>,
    pub at: Ms,
    pub tx_hash: TxHash,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TxResult {
    pub hash: TxHash,
    pub at: Ms,
}

/// A payment read back from the chain: what a public receipt shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PaymentReceipt {
    pub tx_hash: TxHash,
    pub invoice: InvoiceRef,
    pub payee: Address,
    /// The wallet that received the money (the registry value at execution).
    pub wallet: Address,
    pub amount: Amount,
    pub paid_by: Address,
    /// Token source (the owner). `None` if the transfer log is missing.
    pub owner: Option<Address>,
    pub at: Ms,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PayArgs {
    pub owner: Address,
    pub invoice: InvoiceRef,
    pub payee: Address,
    pub amount: Amount,
}

/// Every contract revert the app understands, with the contracts' own arguments.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Revert {
    IntentNotFound,
    IntentExpired,
    NotAuthorized,
    OwnerPaused,
    PayeeNotRegistered,
    ZeroAmount,
    ExceedsPerInvoiceCap { amount: Amount, cap: Amount },
    ExceedsDailyCap { amount: Amount, remaining: Amount },
    InvoiceAlreadyPaid,
    TransferFailed,
    ZeroAddress,
    AlreadyRegistered,
    NotRegistered,
    InvalidSignature,
    NoPendingRecovery,
    RecoveryTooEarly { executable_at: Ms },
    NotCurrentWallet,
    AgentNotFound,
    PayeeNotApproved,
    NotPayee,
    RecoveryPending,
    InsufficientAllowance,
    InsufficientBalance,
}

impl Revert {
    /// The `RevertCode` string the TS app uses.
    pub fn code(&self) -> &'static str {
        use Revert::*;
        match self {
            IntentNotFound => "IntentNotFound",
            IntentExpired => "IntentExpired",
            NotAuthorized => "NotAuthorized",
            OwnerPaused => "OwnerPaused",
            PayeeNotRegistered => "PayeeNotRegistered",
            ZeroAmount => "ZeroAmount",
            ExceedsPerInvoiceCap { .. } => "ExceedsPerInvoiceCap",
            ExceedsDailyCap { .. } => "ExceedsDailyCap",
            InvoiceAlreadyPaid => "InvoiceAlreadyPaid",
            TransferFailed => "TransferFailed",
            ZeroAddress => "ZeroAddress",
            AlreadyRegistered => "AlreadyRegistered",
            NotRegistered => "NotRegistered",
            InvalidSignature => "InvalidSignature",
            NoPendingRecovery => "NoPendingRecovery",
            RecoveryTooEarly { .. } => "RecoveryTooEarly",
            NotCurrentWallet => "NotCurrentWallet",
            AgentNotFound => "AgentNotFound",
            PayeeNotApproved => "PayeeNotApproved",
            NotPayee => "NotPayee",
            RecoveryPending => "RecoveryPending",
            InsufficientAllowance => "InsufficientAllowance",
            InsufficientBalance => "InsufficientBalance",
        }
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invoice_refs_match_to_invoice_ref() {
        let r = InvoiceRef::from_id("INV-1042").unwrap();
        assert!(r.to_string().starts_with("0x494e562d31303432000000"));
        assert_eq!(r.to_string().len(), 66);
        assert!(InvoiceRef::from_id(&"x".repeat(32)).is_some());
        assert!(InvoiceRef::from_id(&"x".repeat(33)).is_none());
    }

    #[test]
    fn addresses_parse_any_case_and_print_lowercase() {
        let a = Address::parse("0xAbCdEf0000000000000000000000000000000001").unwrap();
        assert_eq!(a.to_string(), "0xabcdef0000000000000000000000000000000001");
        assert_eq!(Address::parse("abcdef0000000000000000000000000000000001"), Err(ParseError));
        assert_eq!(Address::parse("0x01"), Err(ParseError));
        assert_eq!(Address::parse("0xzz00000000000000000000000000000000000000"), Err(ParseError));
    }
}
