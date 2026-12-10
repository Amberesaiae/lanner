# lanner-policy

A Rust **reference implementation** of the Lanner hold rules (`frontend/src/domain/rules.ts::decide`) and the
`SpritePayRouter.pay` guards, as pure functions over integer minor units (`u128`, JSON decimal strings) and
millisecond timestamps. No I/O, no clock, no network.

## Status, honestly

- It is **differential-tested**, not authoritative. The TypeScript rules are the oracle: `fixtures/decide.json` is
  generated from `rules.ts` (`cd frontend && npx vite-node scripts/gen-policy-fixtures.ts --write`); a vitest
  (`src/domain/policyFixtures.test.ts`) fails if the file drifts, and `cargo test` asserts Rust agrees on every case.
- `fixtures/router.json` is hand-written from `contracts/src/SpritePayRouter.sol#pay` (not generated from TS).
- The app does not call this crate. Replacing `rules.ts` with a WASM build of this crate (browser and Vercel worker)
  is **roadmap**, not done.
- Boundaries copied as-is: expiry is inactive only when `now > expiry`; the recent-change cooldown holds when
  `now - lastMove < recentChangeMs` (72h by default); daily cap is `spent + amount > cap`.
- Not included: any service, audit log, or signer-path change.

## Use

```
cargo test
cargo run -- evaluate --file case.json            # decide input (object or array)
cargo run -- evaluate --file router.json --router # router guard input
```

Input shape: see `fixtures/*.json` (`input` fields). Output: `{"pay":true}` / `{"pay":false,"reason":"daily-cap"}`.
