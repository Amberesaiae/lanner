# lanner-domain

Pure port of `frontend/src/domain` (lanner `6c6c05c`): `engine::reconcile` + `hold_from_revert`,
`invoice` (bytes32 refs, next id, payee summary), `intake` (flags, amount, due date, email draft,
model merge), `diff`, `notices` (codes only). Decisions go through `lanner-policy::decide`.

## Parity
`parity/gen.ts` runs the real TS functions on seeded inputs and writes `fixtures/*.json` (and
`../lanner-types/fixtures/amounts.json`). `tests/parity.rs` asserts identical JSON.

    cd parity && npm i && npm run gen     # copies TS from $LANNER_RO (default /tmp/lanner-ro), TZ=UTC
    cargo +1.88.0 test

Intake regexes are the TS sources run with ECMAScript semantics (regress, UCS-2 mode) on UTF-16.

## Known TS/Rust differences (by design, kept out of fixtures)
- Addresses: Rust emits EIP-55; TS echoes the input casing (intake parity compares wallets case-insensitively).
- `parseDue` worded dates: TS uses the host time zone; Rust uses UTC.
- `nextInvoiceId`: Rust counts only ASCII-digit suffixes; TS `Number()` also takes `0x10`, `1e3`, ` 7`, `1.5`, and loses precision past 2^53.
- `mergeDrafts`: TS `f in FLAG_COPY` lets `toString`/`constructor` through as flags; Rust drops them.
- Amounts above u128 parse to `None`; TS returns the bigint. Negative format is TS-only.
- UTF-16 edge: `memo.slice(0, 80)` or a capture that splits a surrogate pair keeps a lone surrogate in TS; Rust drops it / uses U+FFFD.
- Model `dueAt` must be an integer (no floats); invalid model JSON is rejected whole (`deny_unknown_fields`).

## Open
- ReDoS shared with TS: `total` + N spaces + `x` is polynomial in N (TS 1000 spaces ≈ 83 s; Rust 300 ≈ 6 s). See `examples/slow_input.rs`.
- `PayPermit` and the explicit transition table (§4.2) are not built; `reconcile` returns invoices like TS.
