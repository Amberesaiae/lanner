use lanner_types::{Address, Invoice, InvoiceRef, InvoiceStatus, PayeeSummary};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IdTooLong;

/// Consensus-critical: the bytes32 key the router marks paid. UTF-8 bytes of the id, right-padded
/// with zeros. Ids over 32 bytes are rejected, never truncated.
pub fn to_invoice_ref(id: &str) -> Result<InvoiceRef, IdTooLong> {
    let b = id.as_bytes();
    if b.len() > 32 {
        return Err(IdTooLong);
    }
    let mut r = [0u8; 32];
    r[..b.len()].copy_from_slice(b);
    Ok(InvoiceRef(r))
}

/// Inverse of `to_invoice_ref`: trailing zero bytes dropped, invalid UTF-8 replaced with U+FFFD.
pub fn from_invoice_ref(r: &InvoiceRef) -> String {
    let end = r.0.iter().rposition(|&b| b != 0).map_or(0, |i| i + 1);
    // TextDecoder (what TS uses) also drops a leading UTF-8 BOM.
    let bytes = r.0[..end].strip_prefix(b"\xef\xbb\xbf").unwrap_or(&r.0[..end]);
    String::from_utf8_lossy(bytes).into_owned()
}

/// Next "INV-n" past the highest number in use (never below 1001). Only plain ASCII-digit
/// suffixes count (TS `Number()` also accepts "0x10", "1e3", " 7", "1.5").
pub fn next_invoice_id(existing: &[String], prefix: &str) -> String {
    let max = existing
        .iter()
        .filter_map(|id| id.strip_prefix(prefix))
        .filter_map(|n| if n.is_empty() { Some(0) } else if n.bytes().all(|b| b.is_ascii_digit()) { n.parse::<u64>().ok() } else { None })
        .fold(1000u64, u64::max);
    format!("{prefix}{}", max.saturating_add(1))
}

/// Payees derived from invoices, in first-seen order.
pub fn summarise_payees(invoices: &[Invoice]) -> Vec<PayeeSummary> {
    let mut out: Vec<PayeeSummary> = Vec::new();
    for i in invoices {
        let Some(p) = i.payee else { continue };
        let paid = i.status == InvoiceStatus::Paid;
        match out.iter_mut().find(|s| s.address == p) {
            Some(s) => {
                s.invoice_count += 1;
                s.paid_before |= paid;
            }
            None => out.push(PayeeSummary { address: p, name: i.payee_name.clone(), invoice_count: 1, paid_before: paid }),
        }
    }
    out
}

pub fn is_open(i: &Invoice) -> bool {
    i.status.is_open()
}

pub fn same_address(a: Option<&Address>, b: Option<&Address>) -> bool {
    matches!((a, b), (Some(a), Some(b)) if a == b)
}
