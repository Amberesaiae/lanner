//! Offline receipt check (plan §1, "a receipt anyone can check"). Port of the TS chain adapter's
//! `receipt(txHash)` plus the four checks it never made:
//!
//! 1. the `Paid` event came from the router we verified (logs from other addresses are ignored, like TS);
//! 2. the invoice ref decodes to an invoice id and re-encodes to the same bytes;
//! 3. the token `Transfer` moved exactly the `Paid` amount to the `Paid` wallet;
//! 4. that wallet is the one the registry held for the payee in that block.

use crate::keccak256;
use crate::rpc::word_to_address;
use lanner_domain::invoice::{from_invoice_ref, to_invoice_ref};
use lanner_types::{Address, Amount, Hex, InvoiceRef, PaymentReceipt};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Log {
    pub address: Address,
    pub topics: Vec<[u8; 32]>,
    pub data: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TxReceipt {
    pub tx_hash: Hex,
    pub block_number: u64,
    pub success: bool,
    pub logs: Vec<Log>,
}

/// The deployment the receipt is checked against.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Deployment {
    pub router: Address,
    pub token: Address,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReceiptError {
    Reverted,
    /// No `Paid` event from the router: not a Lanner payment (TS returns null).
    NotAPayment,
    MalformedPaid,
    /// Invoice ref bytes do not round-trip through the invoice id.
    BadInvoiceRef,
    NoMatchingTransfer,
    AmountMismatch { paid: Amount, transferred: Amount },
    /// The registry held a different wallet (or none) for the payee in that block.
    NotRegisteredWallet { paid_to: Address, registry: Option<Address> },
}

impl std::fmt::Display for ReceiptError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ReceiptError::Reverted => f.write_str("the transaction reverted"),
            ReceiptError::NotAPayment => f.write_str("no Paid event from the Lanner router: not a Lanner payment"),
            ReceiptError::MalformedPaid => f.write_str("the Paid event is malformed"),
            ReceiptError::BadInvoiceRef => f.write_str("the invoice reference does not decode to an invoice id"),
            ReceiptError::NoMatchingTransfer => f.write_str("no token transfer to the paid wallet"),
            ReceiptError::AmountMismatch { paid, transferred } => write!(f, "Paid says {} but the token moved {}", paid.0, transferred.0),
            ReceiptError::NotRegisteredWallet { paid_to, registry } => match registry {
                Some(r) => write!(f, "paid to {paid_to}, but the registry held {r} in that block"),
                None => write!(f, "paid to {paid_to}, but the payee was not registered in that block"),
            },
        }
    }
}

impl std::error::Error for ReceiptError {}

pub fn paid_topic() -> [u8; 32] {
    keccak256(b"Paid(bytes32,address,address,uint256,address)")
}

pub fn transfer_topic() -> [u8; 32] {
    keccak256(b"Transfer(address,address,uint256)")
}

/// A decoded `Paid` event.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Paid {
    pub invoice_ref: InvoiceRef,
    pub payee: Address,
    pub wallet: Address,
    pub amount: Amount,
    pub paid_by: Address,
}

fn addr_word(w: &[u8]) -> Option<Address> {
    let w: &[u8; 32] = w.try_into().ok()?;
    if w[..12].iter().any(|&b| b != 0) {
        return None;
    }
    word_to_address(w).or(Some(Address([0; 20])))
}

fn amount_word(w: &[u8]) -> Option<Amount> {
    if w.len() != 32 || w[..16].iter().any(|&b| b != 0) {
        return None;
    }
    Some(Amount(u128::from_be_bytes(w[16..].try_into().ok()?)))
}

/// First `Paid` from the router, as TS `parseEventLogs(...)[0]`.
pub fn find_paid(r: &TxReceipt, router: &Address) -> Result<Paid, ReceiptError> {
    let l = r
        .logs
        .iter()
        .find(|l| l.address == *router && l.topics.first() == Some(&paid_topic()))
        .ok_or(ReceiptError::NotAPayment)?;
    if l.topics.len() != 3 || l.data.len() != 96 {
        return Err(ReceiptError::MalformedPaid);
    }
    let d = &l.data;
    Ok(Paid {
        invoice_ref: InvoiceRef(l.topics[1]),
        payee: addr_word(&l.topics[2]).ok_or(ReceiptError::MalformedPaid)?,
        wallet: addr_word(&d[..32]).ok_or(ReceiptError::MalformedPaid)?,
        amount: amount_word(&d[32..64]).ok_or(ReceiptError::MalformedPaid)?,
        paid_by: addr_word(&d[64..]).ok_or(ReceiptError::MalformedPaid)?,
    })
}

/// Token `Transfer(from, to, value)` logs, in order.
fn transfers<'a>(r: &'a TxReceipt, token: &'a Address) -> impl Iterator<Item = (Address, Address, Option<Amount>)> + 'a {
    r.logs.iter().filter(move |l| l.address == *token && l.topics.len() == 3 && l.topics[0] == transfer_topic()).filter_map(|l| {
        Some((addr_word(&l.topics[1])?, addr_word(&l.topics[2])?, amount_word(&l.data)))
    })
}

/// The result of a successful check: the TS `PaymentReceipt` plus the decoded invoice id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verified {
    pub receipt: PaymentReceipt,
    pub invoice_id: String,
    pub block_number: u64,
}

/// Run the four checks. `registry_wallet` is `payoutWalletOf(payee)` at `r.block_number`
/// (read with [`crate::rpc::Rpc::payout_wallet_at`]); `at_ms` is that block's timestamp in ms.
pub fn verify_receipt(r: &TxReceipt, d: &Deployment, registry_wallet: Option<Address>, at_ms: u64) -> Result<Verified, ReceiptError> {
    if !r.success {
        return Err(ReceiptError::Reverted);
    }
    let paid = find_paid(r, &d.router)?;
    let invoice_id = from_invoice_ref(&paid.invoice_ref);
    if to_invoice_ref(&invoice_id) != Ok(paid.invoice_ref) {
        return Err(ReceiptError::BadInvoiceRef);
    }
    let (owner, _, moved) = transfers(r, &d.token).find(|(_, to, _)| *to == paid.wallet).ok_or(ReceiptError::NoMatchingTransfer)?;
    let moved = moved.ok_or(ReceiptError::NoMatchingTransfer)?;
    if moved != paid.amount {
        return Err(ReceiptError::AmountMismatch { paid: paid.amount, transferred: moved });
    }
    if registry_wallet != Some(paid.wallet) {
        return Err(ReceiptError::NotRegisteredWallet { paid_to: paid.wallet, registry: registry_wallet });
    }
    let tx_hash = r.tx_hash.as_str().parse().map_err(|_| ReceiptError::MalformedPaid)?;
    Ok(Verified {
        receipt: PaymentReceipt {
            tx_hash,
            invoice_ref: paid.invoice_ref,
            payee: paid.payee,
            wallet: paid.wallet,
            amount: paid.amount,
            paid_by: paid.paid_by,
            owner: Some(owner),
            at: at_ms,
        },
        invoice_id,
        block_number: r.block_number,
    })
}
