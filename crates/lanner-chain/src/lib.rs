//! Reading and writing the Lanner contracts (PayeeRegistry, SpritePayRouter, IdentityRegistry).
//!
//! - [`ChainRead`] / [`ChainWrite`]: the port, split so a worker can read any owner but write
//!   only as its own key.
//! - [`ledger`]: a synchronous in-memory chain that follows the contracts' rules, plus
//!   [`ledger::LedgerChain`], the port over it.

#[cfg(feature = "evm")]
pub mod evm;
pub mod ledger;
mod port;
mod types;

pub use port::{ChainRead, ChainWrite};
pub use types::*;
