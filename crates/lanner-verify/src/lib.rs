//! Verification anyone can rerun without trusting a Lanner server.
//!
//! - [`receipt`]: re-derive a payment from a transaction's raw logs and check it.
//! - [`contracts`]: prove deployed runtime code matches our build; emit standard-JSON; Blockscout submit.
//! - [`audit`]: walk an exported audit log's hash chain.
//! - [`rpc`]: the few JSON-RPC reads the above need.

pub mod audit;
pub mod contracts;
pub mod receipt;
pub mod rpc;

use tiny_keccak::{Hasher, Keccak};

pub(crate) fn keccak256(bytes: &[u8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    let mut k = Keccak::v256();
    k.update(bytes);
    k.finalize(&mut out);
    out
}

/// Parse `0x`-hex (any case, possibly odd-free) into bytes.
pub fn parse_hex(s: &str) -> Option<Vec<u8>> {
    hex::decode(s.strip_prefix("0x")?).ok()
}
