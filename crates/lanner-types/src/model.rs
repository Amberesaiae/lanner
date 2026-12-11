use crate::{Address, Amount, Hex, InvoiceRef, TxHash};
use serde::{de, Deserialize, Deserializer, Serialize, Serializer};

/// Times are milliseconds of chain time.
pub type Millis = u64;

fn dec_u128<'de, D: Deserializer<'de>>(d: D) -> Result<u128, D::Error> {
    Amount::deserialize(d).map(|a| a.0)
}
fn ser_u128<S: Serializer>(v: &u128, s: S) -> Result<S::Ok, S::Error> {
    Amount(*v).serialize(s)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TokenInfo {
    pub address: Address,
    pub symbol: String,
    pub decimals: u8,
}

/// What the owner signs for their agent (`SpritePayRouter.setIntent`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Intent {
    pub agent: Address,
    pub max_per_invoice: Amount,
    pub max_per_day: Amount,
    pub expiry: Millis,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecoveryRequest {
    pub new_wallet: Address,
    pub executable_at: Millis,
}

/// PayeeRegistry state for one payee identity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PayeeChain {
    pub registered: bool,
    pub payout_wallet: Option<Address>,
    pub last_changed_at: Option<Millis>,
    #[serde(deserialize_with = "dec_u128", serialize_with = "ser_u128")]
    pub nonce: u128,
    pub recovery: Option<RecoveryRequest>,
}

impl PayeeChain {
    /// An identity the registry has never seen.
    pub const UNREGISTERED: PayeeChain =
        PayeeChain { registered: false, payout_wallet: None, last_changed_at: None, nonce: 0, recovery: None };

    /// The wallet a payment would reach right now: `None` unless registered.
    pub fn wallet(&self) -> Option<Address> {
        if self.registered {
            self.payout_wallet
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WalletEventKind {
    Registered,
    Rotated,
    Recovered,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WalletEvent {
    pub kind: WalletEventKind,
    pub wallet: Address,
    pub previous: Option<Address>,
    pub at: Millis,
    pub tx_hash: TxHash,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxResult {
    pub hash: TxHash,
    pub at: Millis,
}

/// A payment read back from the chain: what a public receipt shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PaymentReceipt {
    pub tx_hash: TxHash,
    pub invoice_ref: InvoiceRef,
    pub payee: Address,
    /// The wallet that actually received the money.
    pub wallet: Address,
    pub amount: Amount,
    pub paid_by: Address,
    pub owner: Option<Address>,
    pub at: Millis,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum InvoiceStatus {
    AwaitingPayee,
    Ready,
    Held,
    Paid,
    Rejected,
}

impl InvoiceStatus {
    pub fn is_open(self) -> bool {
        matches!(self, InvoiceStatus::AwaitingPayee | InvoiceStatus::Ready | InvoiceStatus::Held)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[non_exhaustive]
pub enum HoldReason {
    Unregistered,
    WalletMismatch,
    RecentChange,
    RecoveryPending,
    NewPayee,
    OverLimit,
    DailyCap,
    Funds,
    AgentInactive,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Hold {
    pub reason: HoldReason,
    pub at: Millis,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PaidBy {
    Agent,
    Owner,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Paid {
    pub tx_hash: Hex,
    pub at: Millis,
    pub by: PaidBy,
    pub wallet: Address,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Invoice {
    /// Human id, also the on-chain invoice key (bytes32-encoded).
    pub id: String,
    pub payee: Option<Address>,
    pub payee_name: String,
    pub memo: String,
    pub amount: Amount,
    pub due_at: Millis,
    pub created_at: Millis,
    /// Wallet written on the invoice itself: a claim, never an authority.
    pub claimed_wallet: Option<Address>,
    pub status: InvoiceStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hold: Option<Hold>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmation_requested: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paid: Option<Paid>,
}

/// The only snapshot version this build reads or writes. JSON: the number 2.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct V2;

impl Serialize for V2 {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_u8(2)
    }
}
impl<'de> Deserialize<'de> for V2 {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        match u64::deserialize(d)? {
            2 => Ok(V2),
            v => Err(de::Error::custom(format!("snapshot version {v} is not 2"))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Snapshot {
    pub version: V2,
    pub owner: Option<Address>,
    pub business_name: Option<String>,
    pub agent_address: Option<Address>,
    pub invoices: Vec<Invoice>,
}

/// A payee derived from invoices.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PayeeSummary {
    pub address: Address,
    pub name: String,
    pub invoice_count: u64,
    pub paid_before: bool,
}

/// Every contract revert the app understands. Any other name is `Unknown`, never an error.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum RevertCode {
    IntentNotFound,
    IntentExpired,
    NotAuthorized,
    OwnerPaused,
    PayeeNotRegistered,
    ZeroAmount,
    ExceedsPerInvoiceCap,
    ExceedsDailyCap,
    InvoiceAlreadyPaid,
    TransferFailed,
    ZeroAddress,
    AlreadyRegistered,
    NotRegistered,
    InvalidSignature,
    NoPendingRecovery,
    RecoveryTooEarly,
    NotCurrentWallet,
    AgentNotFound,
    PayeeNotApproved,
    NotPayee,
    RecoveryPending,
    InsufficientAllowance,
    InsufficientBalance,
    Unknown(String),
}

impl RevertCode {
    pub const KNOWN: [&'static str; 23] = [
        "IntentNotFound", "IntentExpired", "NotAuthorized", "OwnerPaused", "PayeeNotRegistered", "ZeroAmount",
        "ExceedsPerInvoiceCap", "ExceedsDailyCap", "InvoiceAlreadyPaid", "TransferFailed", "ZeroAddress",
        "AlreadyRegistered", "NotRegistered", "InvalidSignature", "NoPendingRecovery", "RecoveryTooEarly",
        "NotCurrentWallet", "AgentNotFound", "PayeeNotApproved", "NotPayee", "RecoveryPending",
        "InsufficientAllowance", "InsufficientBalance",
    ];

    pub fn from_name(name: &str) -> RevertCode {
        use RevertCode::*;
        match name {
            "IntentNotFound" => IntentNotFound,
            "IntentExpired" => IntentExpired,
            "NotAuthorized" => NotAuthorized,
            "OwnerPaused" => OwnerPaused,
            "PayeeNotRegistered" => PayeeNotRegistered,
            "ZeroAmount" => ZeroAmount,
            "ExceedsPerInvoiceCap" => ExceedsPerInvoiceCap,
            "ExceedsDailyCap" => ExceedsDailyCap,
            "InvoiceAlreadyPaid" => InvoiceAlreadyPaid,
            "TransferFailed" => TransferFailed,
            "ZeroAddress" => ZeroAddress,
            "AlreadyRegistered" => AlreadyRegistered,
            "NotRegistered" => NotRegistered,
            "InvalidSignature" => InvalidSignature,
            "NoPendingRecovery" => NoPendingRecovery,
            "RecoveryTooEarly" => RecoveryTooEarly,
            "NotCurrentWallet" => NotCurrentWallet,
            "AgentNotFound" => AgentNotFound,
            "PayeeNotApproved" => PayeeNotApproved,
            "NotPayee" => NotPayee,
            "RecoveryPending" => RecoveryPending,
            "InsufficientAllowance" => InsufficientAllowance,
            "InsufficientBalance" => InsufficientBalance,
            other => Unknown(other.to_owned()),
        }
    }

    pub fn name(&self) -> &str {
        match self {
            RevertCode::Unknown(s) => s,
            known => Self::KNOWN.into_iter().find(|n| &Self::from_name(n) == known).unwrap_or(""),
        }
    }
}

impl Serialize for RevertCode {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.name())
    }
}
impl<'de> Deserialize<'de> for RevertCode {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Ok(RevertCode::from_name(&<std::borrow::Cow<'de, str>>::deserialize(d)?))
    }
}

/// A contract revert with the contracts' own arguments: what a chain adapter returns when the chain
/// refuses a call. [`RevertCode`] is its wire name.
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
    RecoveryTooEarly { executable_at: Millis },
    NotCurrentWallet,
    AgentNotFound,
    PayeeNotApproved,
    NotPayee,
    RecoveryPending,
    InsufficientAllowance,
    InsufficientBalance,
}

impl Revert {
    /// The `RevertCode` name, e.g. `"ExceedsDailyCap"`.
    pub fn name(&self) -> &'static str {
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

    /// The argument-free revert for a known code: `None` for the three that carry arguments
    /// (they need them) and for `Unknown`.
    pub fn bare(code: &RevertCode) -> Option<Revert> {
        use Revert::*;
        Some(match code {
            RevertCode::IntentNotFound => IntentNotFound,
            RevertCode::IntentExpired => IntentExpired,
            RevertCode::NotAuthorized => NotAuthorized,
            RevertCode::OwnerPaused => OwnerPaused,
            RevertCode::PayeeNotRegistered => PayeeNotRegistered,
            RevertCode::ZeroAmount => ZeroAmount,
            RevertCode::InvoiceAlreadyPaid => InvoiceAlreadyPaid,
            RevertCode::TransferFailed => TransferFailed,
            RevertCode::ZeroAddress => ZeroAddress,
            RevertCode::AlreadyRegistered => AlreadyRegistered,
            RevertCode::NotRegistered => NotRegistered,
            RevertCode::InvalidSignature => InvalidSignature,
            RevertCode::NoPendingRecovery => NoPendingRecovery,
            RevertCode::NotCurrentWallet => NotCurrentWallet,
            RevertCode::AgentNotFound => AgentNotFound,
            RevertCode::PayeeNotApproved => PayeeNotApproved,
            RevertCode::NotPayee => NotPayee,
            RevertCode::RecoveryPending => RecoveryPending,
            RevertCode::InsufficientAllowance => InsufficientAllowance,
            RevertCode::InsufficientBalance => InsufficientBalance,
            RevertCode::ExceedsPerInvoiceCap | RevertCode::ExceedsDailyCap | RevertCode::RecoveryTooEarly | RevertCode::Unknown(_) => {
                return None
            }
        })
    }
}

impl From<Revert> for RevertCode {
    fn from(r: Revert) -> RevertCode {
        RevertCode::from_name(r.name())
    }
}

/// Warnings the intake rules raise on a pasted email. Declaration order is the order `flagText` emits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum IntakeFlag {
    PaymentChange,
    Urgency,
    Secrecy,
    Instructions,
    SeveralWallets,
    NoAmount,
}

impl IntakeFlag {
    pub fn from_wire(s: &str) -> Option<IntakeFlag> {
        use IntakeFlag::*;
        Some(match s {
            "payment-change" => PaymentChange,
            "urgency" => Urgency,
            "secrecy" => Secrecy,
            "instructions" => Instructions,
            "several-wallets" => SeveralWallets,
            "no-amount" => NoAmount,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DraftSource {
    Rules,
    Model,
}

/// An invoice draft from a pasted email. The wallet is only ever a claim.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IntakeDraft {
    pub payee_name: Option<String>,
    /// Display units with separators removed ("1,250.00" → "1250.00").
    pub amount: Option<String>,
    pub claimed_wallet: Option<Address>,
    pub invoice_number: Option<String>,
    pub memo: Option<String>,
    /// UTC ms; may be negative for odd years.
    pub due_at: Option<i64>,
    pub flags: Vec<IntakeFlag>,
    pub source: DraftSource,
}

/// A model's suggested draft: every field optional and untrusted.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelDraft {
    #[serde(default)]
    pub payee_name: Option<String>,
    #[serde(default)]
    pub amount: Option<String>,
    #[serde(default)]
    pub claimed_wallet: Option<String>,
    #[serde(default)]
    pub invoice_number: Option<String>,
    #[serde(default)]
    pub memo: Option<String>,
    #[serde(default)]
    pub due_at: Option<i64>,
    /// Raw strings: unknown flags are dropped by the merge, not rejected.
    #[serde(default)]
    pub flags: Option<Vec<String>>,
    #[serde(default)]
    pub source: Option<DraftSource>,
}
