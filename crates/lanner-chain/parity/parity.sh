#!/usr/bin/env bash
# Ledger parity: same scenarios through the TS SimulatedLedger (via DemoChain) and the Rust
# LedgerChain; exits non-zero on any difference. Usage: parity/parity.sh [count=500] [seed=44005]
set -euo pipefail
cd "$(dirname "$0")"
./vendor.sh --check
out="${TMPDIR:-/tmp}/lanner-chain-parity"; mkdir -p "$out"
npx tsx run.ts gen "${1:-500}" "${2:-44005}" > "$out/scenarios.json"
npx tsx run.ts run "$out/scenarios.json" > "$out/ts-trace.json"
cargo run -q --release --example parity -- "$out/scenarios.json" > "$out/rust-trace.json"
npx tsx run.ts diff "$out/ts-trace.json" "$out/rust-trace.json" "$out/scenarios.json"
