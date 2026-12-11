# lanner-chain

The chain port and the in-memory ledger for Lanner (plan: `docs/plan/RUST-ENGINE-REBUILD.md` §1.3, §1.4, §4.3, §8.3).

- `ChainRead` / `ChainWrite` (`src/port.rs`): `ports/chain.ts`, split so a worker can read any owner and write only as its own key. Futures are `Send`.
- `ledger::Ledger` (`src/ledger/mod.rs`): sync, deterministic port of `adapters/chain/ledger.ts`, following `contracts/src`. The pay guards come from `lanner-policy::router_guard`, the code the Worker runs.
- `ledger::LedgerChain` (`src/ledger/adapter.rs`): the port over a shared ledger (`DemoChain`).
- `Ledger::check_invariants` (`src/ledger/invariants.rs`): replays the event log against state.
- `evm::EvmChain` (feature `evm`): `ChainRead` + `ChainWrite` over the deployed contracts with alloy. See `EVM_WRITE_READY.md` at the repo root.

## Checks

```sh
cargo test --release                                   # conformance, proptest state machine
LANNER_DEPLOYMENT=…/44005.json cargo test --test evm_live -- --ignored  # live read-only RPC
parity/parity.sh 1000 44005                            # TS SimulatedLedger vs Rust, same scenarios
```

`parity/vendor` is an exact copy of the TS ledger files at the checkout `parity/vendor.sh` points to; `parity.sh` fails if they drift.

Use Rust 1.88. If you add dependencies, resolve with `CARGO_RESOLVER_INCOMPATIBLE_RUST_VERSIONS=fallback cargo update` (current alloy needs 1.91).
