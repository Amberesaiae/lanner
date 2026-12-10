# Lanner in Rust: what exists, what to build, how it scores

Written 10 Dec 2026, 23:30 UTC. Deadline 11 Dec 08:00 UTC. Research behind it: `docs/research/innovation-2026-12-10.md`,
`docs/research/rust-criteria-build-2026-12-10.md`, `docs/review/rust-push-review.md`.

## 1. Does Rust earn points?

Not by itself. Judges score what the Rust *does*. It earns points when it:
- runs in the product (not a side folder): **Technical quality 15**;
- does something new that fits QDay: **Innovation 20**;
- is reusable and licensed: the "ecosystem contribution" line DoraHacks lists.

So the plan is two things, both used by the app: the payment rules in Rust running in the browser and the agent
worker, and a post-quantum payee proof that only makes sense on QDay.

## 2. What exists today (committed)

`crates/lanner-policy` (Rust 2021, serde, serde_json, proptest):
- `decide(...)`: the hold rules from `frontend/src/domain/rules.ts`, over integer minor units (`u128`, JSON decimal
  strings) and millisecond times. Boundaries copied: expiry inactive only when `now > expiry`; wallet-change cooldown
  72 h (`now - lastMove < recentChangeMs`); daily cap `spent + amount > cap`.
- Router guards from `SpritePayRouter.sol#pay`.
- `decide_sequence`: running daily spend across a batch.
- CLI: `cargo run -- evaluate --file case.json [--router]`.
- Tests: `tests/golden.rs` checks 332 cases generated from the real `rules.ts` (`fixtures/decide.json`) and 16
  hand-written router cases (`fixtures/router.json`); `tests/props.rs` proptests (never approves if a rule fails; no
  panic; daily cap holds across a batch). `frontend/src/domain/policyFixtures.test.ts` fails if `rules.ts` drifts.
- The app does **not** call it yet.

## 3. Target shape (one workspace)

```
crates/
  lanner-policy/   pure rules (exists)
  lanner-pq/       NEW: ML-DSA-65 payee proofs (keygen, sign, verify), canonical statement encoding
  lanner-wasm/     NEW: wasm-bindgen wrapper exporting decide(), verifyPayeeProof(), signPayeeStatement()
contracts/src/
  PayeeProofs.sol  NEW, ~40 lines: anchors keccak(pqPublicKey) and keccak(statement) per payee; append-only events
frontend/
  src/domain/rules.ts   becomes a thin wrapper over lanner-wasm decide()
  src/pq/               loads lanner-wasm lazily; used by Payee, Review, PublicReceipt
```

### 3.1 `lanner-wasm`: Rust rules in the product (Technical)

- `wasm-pack build --target web crates/lanner-wasm` → `frontend/src/wasm/` (commit the build so Vercel doesn't need
  Rust).
- Export `decide(inputJson) -> outputJson`. Same JSON shapes as the fixtures, so the 332 golden cases test the WASM
  build too (add a vitest that runs them through WASM).
- `rules.ts` keeps its TypeScript signature and calls WASM; keep the TS implementation behind a flag for one release
  as the oracle and fallback if WASM fails to load (log it).
- The server worker (`frontend/server/agent`) uses the same WASM (Node can load `--target nodejs`, or `--target web`
  with `initSync`).
- Claim we can make: "One implementation of the hold rules, written in Rust, runs in the browser and in the agent
  worker; it is differential-tested against the original TypeScript and the router contract."
- Effort: 1.5–2 h. Risk: wasm-bindgen CLI version must match the crate version exactly; Vite needs `?url` or `init()`
  with the `.wasm` path.

### 3.2 `lanner-pq`: quantum-safe Confirmation of Payee (Innovation)

**Statement** (canonical bytes, no JSON ambiguity):
```
"LANNER-PAYEE-V1" || chainId (u64 BE) || payee (20 B) || payoutWallet (20 B) || nonce (u64 BE) || issuedAt ms (u64 BE)
```
**Flow**
1. Payee opens the invite (`/pay/:id`), connects their wallet, signs the ECDSA registration as today.
2. New step, same screen: "Add a quantum-safe signature". WASM generates an ML-DSA-65 key pair from a 32-byte seed
   (from `crypto.getRandomValues`), signs the statement, and offers the seed for download as a backup file. The seed
   never leaves the device.
3. The payee's wallet sends one transaction to `PayeeProofs.anchor(pqKeyHash, statementHash)`. `msg.sender` is the ECDSA
   half; the hashes bind the PQ half.
4. The PQ public key (1,952 B) and signature (3,309 B) are stored with the invite record (repository) and in the public
   receipt data.
5. **Verification** (Review screen, public receipt, CLI): recompute the statement from on-chain facts (payee, current
   payout wallet, nonce), check `keccak(pk)` and `keccak(statement)` match the anchored event, verify the ML-DSA
   signature. Show "Wallet confirmed twice: by the payee's wallet signature and by a post-quantum signature (ML-DSA-65)".
6. On wallet rotation, the old PQ proof no longer matches the payout wallet and the UI says "post-quantum proof is for
   an older wallet": the payee must re-sign. This is a second, independent check against redirection.

**Crate choice:** `ml-dsa` (RustCrypto) for the widest use and an existing WASM wrapper; or `fips204` for `no_std`,
no-`unsafe` and its WASM example. Pick one, pin the exact version, note "not independently audited" in the README.

**Contract:** `PayeeProofs.sol` — `anchor(bytes32 pqKeyHash, bytes32 statementHash)` emits
`ProofAnchored(address indexed payee, bytes32 pqKeyHash, bytes32 statementHash, uint256 at)` and stores the latest per
payee. No admin, no upgrade, no funds. Foundry tests: anchors, overwrites, events. It does not touch the audited
`PayeeRegistry` or router.

**Roadmap line:** when QDay's ML-DSA-65 precompile is confirmed (the wiki lists it as provisional), `PayeeRegistry`
can require a valid PQ signature for `rotate`, making redirection need *both* keys. EIP-8355 proposes the same
precompile shape for Ethereum.

Effort: crate + tests 1.5 h, WASM bindings 0.5 h, contract + tests 0.5 h, UI on three screens 1.5 h. Total about 4 h.

### 3.3 CLI (Demo and Docs)

`lanner evaluate --file`, `lanner pq keygen|sign|verify`, `lanner verify-receipt --tx <hash>` (reads the chain over
HTTP JSON-RPC with `ureq`; no signer). The CLI is how a judge checks our claims without the UI.

## 4. What Rust must not do tonight

- No Axum service, no audit hash-chain claim, no signing of payments, no keys on a server. The router contract stays
  the gate. (Reasons: `docs/review/rust-push-review.md` §2, §6.)
- No ERC-4337, x402 or paymaster integration.

## 5. Tests and checks

- `cargo test --workspace` (golden fixtures, proptests, PQ known-answer test: keygen from a fixed seed gives a fixed
  public key; tampered statement fails; wrong wallet fails).
- `npx vitest run` includes the WASM golden run.
- `forge test` for `PayeeProofs` (Foundry isn't installed in this cloud session; run locally or in CI).
- Add `.github/workflows/ci.yml`: cargo test, tsc, vitest, forge test. Today there's no CI.

## 6. Order of work (if we do it)

1. `lanner-wasm` + `rules.ts` swap + golden-in-WASM test (2 h).
2. `lanner-pq` crate + KAT tests (1.5 h).
3. `PayeeProofs.sol` + tests, add to the deploy script (0.5 h).
4. UI: Payee "add quantum-safe signature", Review and receipt badge (1.5 h).
5. README section and CLI examples (0.5 h).

Steps 1–2 can run in parallel with deployment. Steps 3–4 need the contract deployed with the others.
