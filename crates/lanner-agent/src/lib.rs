//! The payables agent (`frontend/src/agent/cycle.ts`).
//!
//! [`cycle::run_cycle`] is one pass: read the chain → record payments made elsewhere → re-judge every
//! invoice → pay the routine ones, each after a dry run that must land on the wallet the rules judged.

pub mod cycle;
pub mod db;
pub mod worker;
pub mod signer;
pub mod once;
