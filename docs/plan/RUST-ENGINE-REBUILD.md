# Lanner engine in Rust: the full rebuild plan

**Status:** plan only. No code in this document has been written yet; nothing here changes what ships tonight unless the "Tonight" section says so.
**Written:** 10 Dec 2026, 23:20 UTC. Submissions close 11 Dec 08:00 UTC (about 8.5 hours away).
**Reads with:** `docs/architecture/FLOOR-PLAN.md` (today's rooms), `docs/threat-model.md`, `docs/plan/RUST.md` (the PQ payee proof), `docs/research/hackathon-criteria-full.md`.

---

## 0. The decision in one page

1. **What moves to Rust is the engine, not the app.** The engine is everything that decides, checks, pays, stores or proves something: the rules, the reconcile pass, the chain reads and writes, the agent worker, the server, intake, auth, the receipt check, explorer verification, and the post-quantum payee proof. The screens stay React and TypeScript. A wallet in a browser has to sign from the browser, and the UI copy is written for people, so it stays in TypeScript.
2. **One engine, three places it runs.**
   - The same Rust core compiles to native for the server and the `lanner` CLI.
   - It compiles to WebAssembly for the browser, which replaces `rules.ts`, `engine.ts` and `intake.ts` logic.
   - It runs in tests against a simulated ledger **and** a real EVM (Anvil), and both must agree.

   Today the TS engine runs in the browser and on Vercel, and the Rust crate is only a reference copy. After the rebuild there is one implementation.
3. **The core has no I/O.** `lanner-types`, `lanner-policy` and `lanner-domain` take values and return values. They use no clock, network, randomness or floats, and never panic on any input. Everything else is an adapter behind a trait. This is the existing ports and adapters design (`ChainPort`, `Repository`) carried over exactly, not a new architecture.
4. **Three engine changes are not just ports.** These are the parts a judge can see:
   - **Destination pinning on-chain.** Today the agent dry-runs a payment and then sends it, so there is a window between the dry run and inclusion in which the registered wallet can change. Router v2 adds `payTo(owner, invoiceId, payee, amount, expectedWallet)`, which reverts unless the registered wallet still equals `expectedWallet`. The router still never chooses the destination, so the "no destination parameter" rule holds; it only refuses a stale one. The rules' judgement becomes atomic with the payment.
   - **A receipt anyone can check offline.** `lanner verify-receipt <tx>` (CLI and WASM) re-derives a payment from raw logs and checks four things: the transfer went to the wallet the registry held in that block, the invoice reference decodes, the amount matches, and the router is the verified contract. No Lanner server is involved.
   - **A quantum-safe confirmation of payee** (`lanner-pq`, ML-DSA-65, FIPS 204). This is specified in `RUST.md` §3 and is placed here in the crate graph.
5. **Verified source as part of the build, not a one-off upload.** `lanner-verify` pins the compiler, emits Solidity standard-JSON input, submits it to the Aevum Blockscout, and independently proves the match: it fetches `eth_getCode`, zeroes immutables, strips CBOR metadata, and compares the result with our own build. This proof sits behind a `/contracts` page and a CI job.
6. **Honest about tonight.** The full rebuild is roughly 9–12 working days for one engineer (see §12). It is **not** tonight's work. Tonight's Rust is limited to what makes the submission true and checkable (§11). The rest of this plan is the roadmap we show the judges, which the Technical (15) and Innovation (20) criteria reward when it is concrete.

---

## 1. Today's floor plan, room by room, and where each part goes

This section maps every engine file that exists on `claude/optimistic-knuth-8mpkzi` to its destination. The **Fate** column uses four values:
- **Port**: same behaviour, rewritten in Rust.
- **Replace**: rewritten with a changed design.
- **Stay**: stays in TypeScript.
- **Delete**: removed once the Rust version ships.

Line counts are today's.

### 1.1 Contracts (`contracts/src`), which stay Solidity

| Contract | Today | Fate | Rust touch-points |
|---|---|---|---|
| `PayeeRegistry.sol` | `register`, `rotate(newWallet, sig)` (EIP-712, ERC-1271), `requestRecovery` / `vetoRecovery` / `finalizeRecovery` with a delay, views `payoutWalletOf`, `isRegistered`, `walletLastChangedAt`, `rotationNonce`; reentrancy lock | **Stay** | `lanner-abi` generates bindings with `alloy::sol!`; `lanner-chain::ledger` mirrors it; differential tests (§8.4) |
| `SpritePayRouter.sol` | Per-owner `Intent{agent,maxPerInvoice,maxPerDay,expiry}`, pause, approved payees, `pay(owner, invoiceId, payee, amount)` to the *registered* wallet, paid-invoice set, day buckets | **Replace → Router v2** | Adds `payTo(..., expectedWallet)` (§4.1) and an `InvoicePaid` event carrying `wallet`, so receipts need no second read. v1 stays deployed for history. |
| `IdentityRegistry.sol` | `register(uri)`, `agentIdOf`, `agentWallet`, `metadataURI` | **Stay** | Read by `lanner-chain` |
| `MockERC20.sol` | Test token | **Stay** (tests only) | Anvil fixture |
| *(new)* `PayeeProofs.sol` | `anchor(pqKeyHash, statementHash)`, `ProofAnchored` | **New** | `lanner-pq` (see `RUST.md` §3) |

The Solidity is pinned to **one exact compiler** (`0.8.30+commit.73712a01`, `paris`, optimizer 200 runs). Today's `package.json` allows `^0.8.24` and compiles with whatever `solc` npm resolves, which is the first thing that breaks verification.

### 1.2 Domain (`frontend/src/domain`): the pure core

| File (lines) | What it does | Fate → Rust | Notes that matter |
|---|---|---|---|
| `types.ts` (122) | `Address`, `Hex`, `Intent`, `PayeeChain`, `WalletEvent`, `PaymentReceipt`, `Invoice`, `InvoiceStatus`, `HoldReason` (9 reasons), `Snapshot v2`, `PayeeSummary` | **Port** → `lanner-types` | Newtypes; `bigint` becomes `Amount(u128)`; JSON keeps decimal strings; TS types are **generated** from Rust (§6) |
| `rules.ts` (46) | `decide()`, the 9 checks in a fixed order, plus `payableByOwner` | **Done** → `lanner-policy::decide` | 332 golden fixtures already prove parity. Becomes the only implementation once WASM ships |
| `engine.ts` (86) | `reconcile(invoices, ctx)` re-judges each invoice and returns `{invoices, pay[], changed}`; `holdFromRevert(code)` | **Port** → `lanner-domain::engine`; `holdFromRevert` → `lanner-policy::revert` | The daily-cap running total across one pass must match exactly (see §8.1 fixture set B) |
| `intake.ts` (151) | `flagText`, `parseAmountText`, `parseDue`, `parseEmail`, `mergeDrafts(text, rules, model)` | **Port** → `lanner-domain::intake` | Model output is untrusted: `mergeDrafts` keeps the rule over the model for any field the text proves (§4.5) |
| `invoice.ts` (38) | `toInvoiceRef`/`fromInvoiceRef` (id ↔ bytes32), `nextInvoiceId`, `summarisePayees`, `isOpen`, `sameAddress` | **Port** → `lanner-domain::invoice` | `toInvoiceRef` is **consensus-critical**: an on-chain paid flag is keyed by it. It needs byte-identical fixtures and rejection of ids over 32 bytes |
| `amounts.ts` (32) | Parse and format token amounts with decimals | **Port** → `lanner-types::amount` | Reject more than 6 decimals for tUSD8. No floats anywhere |
| `diff.ts` (24) | What changed between snapshots | **Port** → `lanner-domain::diff` | Used for audit lines |
| `errors.ts` (57) | `ChainRevert` codes and messages | **Split**: codes → `lanner-types::RevertCode` (generated from the ABI); messages **Stay** in TS |
| `notices.ts` (39) | Which notices to show | **Split**: `lanner-domain::notices` returns codes; wording stays in TS |
| `copy.ts` (42), `format.ts` (41), `share.ts` (43) | UI wording, display formatting, share links | **Stay** | People-facing text is not engine |

### 1.3 Ports (`frontend/src/ports`): become traits

| Port | Fate → Rust | Shape |
|---|---|---|
| `ChainPort` (91 lines: session, reads, owner writes, payee writes, `simulatePay`, `pay`, `receipt`, `findPayment`, `walletHistory`) | `lanner-chain::{ChainRead, ChainWrite}` | Split into **read** and **write** traits, so the worker can hold a reader for any owner and a writer only for its own agent key. Today's `agent: ChainPort \| null` becomes `Option<impl ChainWrite>`. Browser session methods (`connect`, `onAccountChange`) **stay** in TS and never enter Rust. |
| `Repository` (14) | `lanner-store::Store` | `load(owner) → (Snapshot, Version)`, `save(owner, Snapshot, expected: Version)`, plus row-level `update_invoice` (§5.2) |

### 1.4 Chain adapters (`frontend/src/adapters/chain`)

| File (lines) | Fate → Rust | Notes |
|---|---|---|
| `viem.ts` (299) | **Replace** → `lanner-chain::evm` (alloy) on the server and CLI. **Stays** in the browser for wallet writes | Carries over the chunked `eth_getLogs` (Aevum caps at 1,000 blocks; `LOG_BLOCK_RANGE`), legacy type-0 transactions, receipt timeout, and dry-run before pay. Adds a nonce manager and a pending-tx table (§4.3) |
| `ledger.ts` (277) + `demo.ts` (137) | **Port** → `lanner-chain::ledger` (in-memory simulation that follows the contracts' rules) | Also compiled to WASM so demo mode runs the *same* ledger as the tests. `capabilities.timeTravel` stays |
| `invariants.ts` (101) | **Port** → `lanner-chain::ledger::invariants` + a proptest state machine | Examples: money is conserved; paid never unsets; a wallet change always bumps `lastChangedAt`; caps never exceeded |
| `conformance.ts` (291) | **Port** → `lanner-chain/tests/conformance.rs`, generic over `ChainRead + ChainWrite` | Runs against `Ledger` **and** Anvil with the real contracts. This is how we prove the demo does not lie |
| `wallets.ts` (121) | **Stay** (Injected, Wagmi). `LocalKeyWallet` → `lanner-agent::signer::LocalSigner` | |
| `abi.generated.ts` (1,057) | **Replace** → `lanner-abi` (`sol!` from the pinned build artifacts) | The TS file is then generated from the same artifacts |

### 1.5 Repo adapters (`frontend/src/adapters/repo`)

| File | Fate |
|---|---|
| `local.ts` (43, localStorage) | **Stay** (browser only) |
| `remote.ts` (86, `/api/business` with optimistic version) | **Stay**, talks to the Rust server with the same wire contract |
| `codec.ts` (17) | **Replace**: the schema comes from Rust (`schemars` → JSON Schema → TS types and a validator). Each side has a decoder, but there is one schema |

### 1.6 Agent (`frontend/src/agent/cycle.ts`, 137)

**Port** → `lanner-agent::cycle`. Today's pass is `readView` → record payments made elsewhere (`isPaid` + `findPayment`) → `reconcile` → for each payable invoice: dry run, compare the wallet, pay, read the receipt, update. The Rust version keeps that order and changes three things:
1. **Pin the destination:** `pay` becomes `payTo(expectedWallet = judged)` (§4.1). The dry-run comparison stays as a fast early exit, but the contract enforces it.
2. **Make sending idempotent:** a `pending_payments` row (owner, ref, tx hash, nonce, sent_at) is written **before** broadcast. The next pass resolves it first and never re-sends while the transaction is pending.
3. **Keep reads and writes apart:** `read_view` takes `&impl ChainRead` only. `pay` takes `&impl ChainWrite` plus a `PayPermit` value that only `reconcile` can construct. The type system then makes "pay without judging" impossible to write.

### 1.7 Server (`frontend/api` + `frontend/server`)

| Today | Lines | Fate → Rust |
|---|---|---|
| `api/auth/nonce.ts` POST | 9 | `lanner-server::routes::auth::nonce` |
| `api/auth/verify.ts` POST (SIWE → `sp_session` cookie, audit `login`) | 18 | `routes::auth::verify` using `lanner-auth` |
| `api/auth/session.ts` GET / DELETE | 12 | `routes::auth::session` |
| `api/business.ts` GET / PUT (409 on version clash, 120 per minute) | 23 | `routes::business` |
| `api/intake.ts` POST (session, 64 KB, `INTAKE_PER_MIN`) | 25 | `routes::intake` using `lanner-intake` |
| `api/report.ts` POST (client errors to log, 30 per minute) | 11 | `routes::report` |
| `api/health.ts` GET | 12 | `routes::health` (adds RPC head-block lag and last agent run) |
| `api/agent/info.ts` GET (public agent address) | 9 | `routes::agent::info` |
| `api/agent/run.ts` POST (Vercel schedule: reap, `startRun`, `runAgentOnce`) | 44 | **Replace**: an in-process scheduler (`tokio` interval + Postgres lease), with the same `agent_runs` bookkeeping |
| `server/session.ts`, `auth.ts` | 46 + 41 | `lanner-auth` |
| `server/db.ts` (migrations, advisory lock), `store.ts` | 116 + 93 | `lanner-store::pg` (`sqlx`) |
| `server/http.ts` (JSON errors, same-origin, rate limit, body cap) | 65 | `tower` layers in `lanner-server::http` |
| `server/intake.ts` (`claude-opus-5-5`, `max_tokens 16000`) | 59 | `lanner-intake` (rules first, smaller model, about 2,000 tokens; §4.5) |
| `server/agent/worker.ts` (lease, runs, reap) | 115 | `lanner-agent::worker` |
| `server/agent/signer.ts` (`AGENT_PRIVATE_KEY` or `RemoteSigner`) | 55 | `lanner-agent::signer` (trait; local key and KMS) |
| `server/config.ts` | 7 | `lanner-server::config`: all environment variables parsed once at boot into one typed struct; an unknown or missing variable stops the boot with the variable's name |

### 1.8 What the 9 Dec floor plan says that is no longer true

Tonight's fixes made these parts of `FLOOR-PLAN.md` stale. The rebuild starts from the corrected picture.
- **Agent schedule:** the floor plan says it is missing. It has been restored in `vercel.json`, every 15 minutes.
- **Two agent loops:** the browser and server loops have been merged. `state/app.tsx` calls the shared `runCycle`.
- **Intake:** it no longer works without a session. It now needs a session, has a 64 KB cap and a per-minute limit.
- **Log reads:** they no longer exceed the 1,000-block cap. They are chunked by `LOG_BLOCK_RANGE`.
- **Pool before migrate:** this race is fixed. The pool is now assigned after migration, which runs under an advisory lock.
- **Stuck agent runs:** these now have lease renewal, `reapStuckRuns` and a receipt timeout.
- **Still true:** there is no CI, no Dockerfile and no verified contracts, and the deployed addresses are not in the README.

---

## 2. Target architecture

### 2.1 Workspace layout

```
crates/
  lanner-types/      newtypes, wire schema, revert codes            no_std + alloc, no I/O
  lanner-policy/     decide, router guards, holdFromRevert (exists)  no_std + alloc, no I/O
  lanner-domain/     reconcile, invoice refs, intake rules, diff,     no_std + alloc, no I/O
                     notices (codes), PayPermit
  lanner-abi/        alloy sol! bindings from pinned artifacts        build-time only
  lanner-chain/      ChainRead/ChainWrite; evm (alloy); ledger (sim)  async; ledger is sync + no_std
  lanner-store/      Store trait; pg (sqlx); mem                      async
  lanner-agent/      cycle, worker (leases, runs, pending), signer    async
  lanner-intake/     model client, schema, budget, cache              async
  lanner-auth/       SIWE (EIP-4361), sessions, nonces                async
  lanner-pq/         ML-DSA-65 payee statements                       no_std + alloc
  lanner-verify/     standard-json, Blockscout submit, bytecode match async (CLI and CI only)
  lanner-server/     axum app, routes, tower layers, scheduler        bin
  lanner-wasm/       wasm-bindgen façade over types/policy/domain/    cdylib
                     ledger/pq/receipt-check
  lanner-cli/        `lanner` binary                                  bin
xtask/               fixtures, abi + ts type generation, release      dev only
```

### 2.2 Dependency rules (checked in CI, not on trust)

```
types ← policy ← domain ← { chain, store, intake, auth, pq } ← agent ← { server, cli }
                         ↖──────────── wasm (types, policy, domain, chain::ledger, pq, receipt check)
abi ← chain, verify
```

- `types`, `policy`, `domain` and `pq` must build for `wasm32-unknown-unknown` and `thumbv7em-none-eabihf` (a `no_std` smoke target).
  - They must have no `tokio`, `reqwest`, `sqlx`, `std::time` or `rand` in their dependency tree.
  - An `xtask check-layers` runs `cargo metadata` and fails on a forbidden edge.
- Only `lanner-server` and `lanner-cli` read environment variables.
- Only `lanner-agent::signer` touches key material.

### 2.3 Where each runtime lives

| Runtime | Built from | Hosts |
|---|---|---|
| Browser | React + `lanner-wasm` (about 300 KB gzip target, checked in CI) | Vercel static, as today |
| API + agent | `lanner-server` | One Docker image (distroless, non-root, read-only filesystem) on a container host. A Docker image is one of the hackathon's accepted deployment forms |
| Ops | `lanner-cli` | Release binaries for Linux and macOS, plus `cargo install` |

**Why not Rust on Vercel Functions?** The agent needs a long-lived lease, a nonce manager and a pending-transaction resolver, and Vercel's 15-minute schedule plus cold starts are what caused the stuck-run and lease bugs we fixed tonight. A single always-on process with a Postgres lease is simpler and easier to reason about. The trade-off is one more thing to host. During migration the Vercel TS server keeps running behind the same paths (§10, strangler).

---

## 3. Types: the contract between everything

All in `lanner-types`, with `#[serde(rename_all = "camelCase")]`, `#[serde(deny_unknown_fields)]` on inputs and `schemars::JsonSchema` on everything.

| Type | Representation | Invariant enforced at construction |
|---|---|---|
| `Address` | `[u8; 20]` | Parsed from hex. Display is EIP-55 checksummed. Equality is on bytes, which removes `sameAddress` lower-casing bugs |
| `Amount` | `u128` minor units | JSON is a decimal string. `checked_add` only. `Amount::parse("12.50", 6)` rejects a 7th decimal place, signs and exponents |
| `Millis` | `u64` | Chain time, never wall time, inside the core |
| `ChainId` | `u64` | 44005 for Aevum testnet |
| `InvoiceId` | `String` of 1–32 ASCII bytes | Must fit the `bytes32` reference. Longer ids are **rejected**, not truncated |
| `InvoiceRef` | `[u8; 32]` | Only from `InvoiceId::to_ref()` |
| `HoldReason` | enum (9) | `#[non_exhaustive]`. Its kebab-case string form is the wire value |
| `InvoiceStatus` | enum (5) | Transitions only through `domain::invoice::transition` (§4.2) |
| `Snapshot` | `{ version: 2, owner, businessName, agentAddress, invoices }` | `version` must be 2 |
| `RevertCode` | enum generated from the ABI `error` list | Unknown selector → `RevertCode::Unknown([u8;4])`, never a panic |

**Generated, not hand-copied:** `xtask gen` writes:
- `schema/lanner.schema.json`
- `frontend/src/domain/types.generated.ts` (using `ts-rs` or `specta`)
- `frontend/src/adapters/chain/abi.generated.ts`

CI fails if `git diff --exit-code` shows drift after `xtask gen`.

---

## 4. The engine, module by module

### 4.1 `lanner-policy`: the rules (exists; finish it)

- **Keep:** `decide` with the 9 checks in the same order (`agent-inactive`, `unregistered`, `funds`, `recovery-pending`, `wallet-mismatch`, `recent-change`, `new-payee`, `over-limit`, `daily-cap`). The order is part of the product, because it is what a person hears first.
- **Add:**
  - `router::check_pay(state, args) -> Result<(), RevertCode>`: the on-chain guards, mirrored, for v1 and v2.
  - `revert::hold_from(code) -> HoldReason`
  - `payable_by_owner(reason)`
- **Router v2 `payTo` (the Solidity change this plan proposes):**
  ```solidity
  error WalletChanged(address expected, address actual);
  function payTo(address owner, bytes32 invoiceId, address payee, uint256 amount, address expectedWallet) external;
  // same guards as pay(), then: if (registry.payoutWalletOf(payee) != expectedWallet) revert WalletChanged(...)
  event InvoicePaid(address indexed owner, bytes32 indexed invoiceId, address indexed payee, address wallet, uint256 amount, address paidBy);
  ```
  - The destination is still read from the registry. `expectedWallet` can only make the call fail, never redirect it.
  - `WalletChanged` maps to the hold reason `recent-change`.
  - Foundry tests cover: a rotation between quote and pay reverts, a recovery finalised between quote and pay reverts, and the happy path costs almost no extra gas, because `pay()` already reads the registered wallet and v2 only adds one comparison (to be measured with `forge snapshot`).

### 4.2 `lanner-domain`: reconcile and the invoice state machine

- `reconcile(invoices, ctx) -> Reconciled { invoices, pay: Vec<PayPermit>, changed }`
  - `PayPermit { invoice_id, ref, payee, amount, expected_wallet, judged_at }` has a private constructor. Only `reconcile` creates one, and `ChainWrite::pay` takes one.
  - The running daily total inside one pass is carried exactly as in `engine.ts`. Fixture set B (§8.1) locks it.
- **Transitions** are an explicit table. Any other move returns an error, so a held invoice can't silently become `paid` without a receipt.

  | From | To | Trigger |
  |---|---|---|
  | `awaiting-payee` | `ready` / `held` | Payee registered |
  | `ready` / `held` | `held` / `ready` | Re-judged |
  | `ready` / `held` | `paid` | Only with a `PaymentReceipt` whose `wallet` and `amount` match |
  | any open state | `rejected` | Owner |
  | `paid` | *(none)* | Terminal |
- `invoice::to_ref` and `from_ref`: byte-identical to TS, with 200 fixtures including UTF-8 edge cases. Today's ids are ASCII. Non-ASCII ids are rejected to keep the bytes32 encoding unambiguous.
- `intake` (rules only, no I/O): `flag_text`, `parse_amount_text`, `parse_due`, `parse_email`, `merge_drafts`, ported with the TS test corpus as fixtures.

### 4.3 `lanner-chain`: reading and writing Aevum correctly

- **`evm` adapter, built on alloy:**
  - **Provider:** HTTPS only (`rpc-test.qday.info`), with `tower` retry, a timeout and a concurrency limit. The chain id is checked at startup against `ChainId(44005)`; on mismatch the process refuses to run.
  - **Logs:** a `LogCursor` walks `[from, to]` in steps of `LOG_BLOCK_RANGE`, at most 1,000 blocks each. It halves the step on a "range too large" error and stores the cursor per payee, so history is incremental rather than re-read from `DEPLOY_BLOCK` on every pass.
  - **Transactions:** legacy type 0 (the kit's default on Aevum), with gas price from `eth_gasPrice` × 1.2, capped by `AGENT_MAX_GAS_PRICE`.
    - Nonces are managed locally and reconciled against `pending` on start.
    - The gas limit comes from `eth_estimateGas` × 1.25.
  - **Confirmations:** `pay` returns `Sent { hash, nonce }` immediately. A separate `confirm(hash)` waits up to `RECEIPT_TIMEOUT_MS`. Confirmed means one block on testnet; this is configurable.
  - **Dry run:** `eth_call` of `payTo` at `pending`. A revert is decoded to a `RevertCode` through `lanner-abi`.
- **`ledger` adapter** (sync, `no_std`): the in-memory chain. Today's `SimulatedLedger` rules move here, and the browser demo uses it through WASM.

### 4.4 `lanner-agent`: the worker

- **Loop:** every `AGENT_INTERVAL` (default 60 s; today's 15-minute schedule is a Vercel limit, not a product choice):
  1. Resolve the `pending_payments` rows.
  2. Reap stuck runs.
  3. For each business with an `agent_address` this process holds a key for, take the lease, run `cycle::run`, renew the lease, then release it.
- **Lease:** `agent_leases(owner, holder, until)` with `update … where until < now() or holder = $me`. This is the same SQL as today, owned by one module.
- **Idempotency:**
  - A payment is sent only if `isPaid(owner, ref)` is false **and** there is no pending row.
  - Even a double send cannot double-pay, because the router's paid set stops the second one. The pending row stops us wasting gas and logging a false failure.
- **Signer trait:** `sign_tx(&TxRequest) -> Signed`.
  - `LocalSigner` reads a key from a file descriptor or an environment variable and zeroises it on drop.
  - `KmsSigner` (AWS KMS `ECC_SECG_P256K1` or GCP) is behind a feature flag. The key never enters the process.
- **Gas floor:** below `AGENT_GAS_MIN` (0.002 tQDAY), the agent stops paying and raises the `agent-inactive` notice code. It does not fail mid-pass.

### 4.5 `lanner-intake`: spend fewer credits, trust nothing

Today every email costs a `claude-opus-5-5` call with `max_tokens: 16000`, even when the rules already found every field. The rebuilt pipeline:

1. Run the rules first (`domain::intake::parse_email`). If amount, payee, due date and wallet are all found and none is flagged, **do not call a model**.
2. Otherwise send only the missing fields to a smaller model. Use a JSON-schema tool output, `max_tokens ≈ 2,000`, and a 20k-character input cap (already enforced).
3. Cache results by SHA-256 of the normalised text for 24 hours, so the same email never costs twice.
4. Budget per owner: `INTAKE_PER_MIN` (exists) plus `INTAKE_PER_DAY`. When over budget, return the rules-only draft with a "read by rules only" flag. Never return a 500.
5. **Merge:** a model value never overrides a field the text proves. A wallet address from the model is accepted only if the exact 40 hex characters appear in the source text. This closes the "model invents a wallet" path in the threat model.

The model choice and price should be re-checked against current API docs before switching. The plan does not hard-code prices.

### 4.6 `lanner-auth`: sign-in with Ethereum

- Parse and verify EIP-4361 messages: domain, URI, chain id 44005, nonce, issued-at, expiry.
- Support EOA signatures with `ecrecover`, and ERC-1271 contract wallets (an `isValidSignature` call through `ChainRead`).
- Nonces are single-use (`siwe_nonces.used_at`) with a 10-minute TTL.
- The session cookie `sp_session` is HMAC-SHA256 over `{address, chainId, iat, exp}` with key rotation (`SESSION_KEYS=k2,k1`). Cookies are `HttpOnly; Secure; SameSite=Lax; Path=/`.
- A same-origin check applies on every state-changing route (exists today; moves to a layer).

### 4.7 `lanner-store`: Postgres

- `sqlx` with `migrations/0001_…sql`. **Adoption migration 0000** uses only `create … if not exists`, so the Rust server can take over the existing database, keeping the tables and data the TS server wrote. The old `schema_version` table is left in place and read once to confirm the TS migrations 0–9 ran.
- **New tables:**
  - `pending_payments(owner, ref, tx_hash, nonce, sent_at, resolved_at)`
  - `log_cursors(payee, next_block)`
  - `intake_cache(hash, draft, at)`
  - `contract_verifications(address, name, code_hash, verified_at, explorer_url)`
- **Row-level writes:** today the browser saves the whole snapshot under one version, so two tabs can clash. The agent writes **per invoice** (`update invoices set data = $3 where owner=$1 and id=$2 and updated_at=$4`). Whole-snapshot `PUT` stays for the browser with the 409 it already has.
- `audit_log` becomes **append-only** through a Postgres role that has no `update` or `delete` on it.

### 4.8 `lanner-server`: Axum

- **Routes** keep today's paths and payloads exactly (§1.7), so the React client does not change.
- **Layers, in order:**
  1. Request id
  2. `tracing` span
  3. Body limit per route (8 KB auth, 64 KB intake, 16 KB report, 1 MB business)
  4. Same-origin for unsafe methods
  5. Rate limit (keyed by session address or client IP, backed by Postgres so it holds across instances; today it is per instance in memory)
  6. Timeout
  7. JSON error mapper (`{ error }` with no stack traces)
- **Process:** graceful shutdown that finishes the current agent pass and releases leases. `/api/health` adds RPC lag, database status and the last run.

### 4.9 `lanner-verify`: explorer verification and an independent match

See §7.

### 4.10 `lanner-pq`: the post-quantum payee proof

This is specified in `docs/plan/RUST.md` §3: ML-DSA-65 over `"LANNER-PAYEE-V1" ‖ chainId ‖ payee ‖ payoutWallet ‖ nonce ‖ issuedAt`. The crate choice is `fips204` because it is `no_std` and has a WASM example; `libcrux-ml-dsa` is the audited-path alternative. The hash goes on-chain through `PayeeProofs.anchor`. Verification runs in WASM on the payee page. It is **evidence on top of** the registry, not a replacement for ECDSA, which is what Aevum accepts today.

### 4.11 `lanner-wasm`: the browser façade

The exports are values in and values out (JSON or `serde-wasm-bindgen`):
- `decide`
- `reconcile`
- `parseEmail`
- `mergeDrafts`
- `toInvoiceRef`
- `ledger_*` (the demo chain)
- `verifyReceipt(rawLogs, registryAtBlock)`
- `pqVerify`

The bundle is built with `wasm-pack --target web` and `wasm-opt -Oz`, and lazy-loaded off the first paint. A shadow mode (§10, step 2) runs WASM and TS side by side, and any disagreement is reported to `/api/report`.

### 4.12 `lanner-cli`

```
lanner evaluate --file case.json                 # exists
lanner reconcile --snapshot s.json --view v.json
lanner verify-receipt <txHash> [--rpc URL]       # offline-checkable receipt
lanner verify-contracts [--submit]               # §7
lanner pq keygen|sign|verify                     # RUST.md
lanner agent run-once --dry-run                  # one pass, no sends
lanner db migrate | db check
```

---

## 5. State, trust boundaries and the threat model, mapped

### 5.1 Where truth lives

| Fact | Source of truth | Copies | Rule |
|---|---|---|---|
| Payee wallet, recovery state | `PayeeRegistry` | Ledger (demo), read cache | Always re-read before paying; pinned by `payTo` |
| Intent, caps, pause, approved payees | `SpritePayRouter` | None | Never cached across passes |
| Paid or not | Router paid set | `invoices.status` | The chain wins; reconcile records payments made elsewhere |
| Invoices, business name | Postgres (signed in) or localStorage (demo) | None | Versioned |
| Who is signed in | `sp_session` HMAC cookie | None | Short-lived, rotating keys |
| Agent key | KMS or the environment | None | Never logged, never returned (`/api/agent/info` returns the address only) |

### 5.2 Threat model → where Rust enforces it

| Threat (`docs/threat-model.md`) | Today | After the rebuild |
|---|---|---|
| Invoice names a different wallet | `wallet-mismatch` hold | Same, plus the wallet from intake must appear verbatim in the text (§4.5) |
| Payee wallet changed just before payment | `recent-change` hold + dry-run compare | **Atomic:** `payTo` reverts with `WalletChanged` |
| Stolen agent key | Caps, approved payees, pause | Same, plus a KMS signer, so there is no key in the environment |
| Agent pays twice | Router paid set | Same, plus `pending_payments` (no wasted sends) |
| Model invents fields | Merge favours rules | Typed schema output plus the verbatim-wallet rule |
| Replayed SIWE | Nonce table | Same, plus domain and chain-id binding checked in one module |
| Session theft | HMAC cookie | Same, plus key rotation, and an audit row on login |
| Log tampering | `audit_log` table | Append-only database role |
| Lookalike address (address poisoning) | Blobatar faces, full address on review | Same, plus a check-digit display in the CLI receipt |
| Fake "verified" claim | None | `lanner-verify` match proof on `/contracts` |
| Quantum-era signature forgery on payee confirmation | Out of scope | ML-DSA-65 statement anchored on-chain (evidence layer) |

---

## 6. Wire contracts and compatibility

- **JSON shapes do not change.** `serde` with `camelCase`, amounts as decimal strings and times in ms. The golden files in `crates/lanner-policy/fixtures` and new `crates/*/fixtures` are the contract, and the TS tests read the same files (`policyFixtures.test.ts` already does).
- **Errors:** `{ "error": "<sentence for a person>" }` plus the HTTP status, as today. Stable machine codes are added as `{ "code": "version-conflict" }`, which is additive.
- **Versioning:** a breaking change means `Snapshot.version = 3` with a pure migration function in `lanner-domain`, tested on fixtures of every older version.

---

## 7. Explorer verification: the design

**Facts we checked:**
- The Aevum Blockscout (`explorer-test.qday.info`) reports the Rust verifier microservice as enabled, with solc v0.4.10–v0.9.0, EVM targets including `paris`, and standard-JSON, multi-part and flattened submission. The starter kit's "verification not working" note may therefore be out of date. **We have not yet proven it works end to end.**
- This session's network proxy blocks the explorer, so the first real attempt has to run from your machine or CI.

**Steps:**
1. **Pin the build.**
   - The compiler is `0.8.30+commit.73712a01`. The settings `{ evmVersion: paris, optimizer: { enabled: true, runs: 200 }, metadata: { bytecodeHash: "ipfs" } }` are kept in one file, `contracts/solc.json`. It is read by both `compile.mjs` and `lanner-verify`.
   - Source keys stay the bare names the deploy used (`SpritePayRouter.sol`, `PayeeRegistry.sol`). The import path inside `SpritePayRouter.sol` is `./PayeeRegistry.sol`, which resolves to the bare key. **The keys used at verification must be the keys used at compile**, or the metadata hash differs and the match fails.
2. **Emit the standard-JSON input** for each deployed contract, together with ABI-encoded constructor arguments:
   - `SpritePayRouter(token, registry)`: two addresses.
   - `PayeeRegistry`: whatever constructor arguments the deploy passed, such as the recovery delay. These are read from the deploy receipt, not retyped.
3. **Submit:** `POST /api/v2/smart-contracts/{address}/verification/via/standard-input` (Blockscout v2) with `compiler_version`, `license_type=mit`, the input file and the constructor arguments. Poll `GET /api/v2/smart-contracts/{address}` until `is_verified`. Fallback: `forge verify-contract --verifier blockscout --verifier-url https://explorer-test.qday.info/api/`, which `deploy-lib.mjs` already prints.
4. **Prove the match ourselves, without trusting the explorer:**
   - `eth_getCode(address)` is the runtime code.
   - Our build gives `deployedBytecode` and `immutableReferences` (the router's `token` and `registry` are immutables).
   - Zero the immutable slots in both, strip the CBOR metadata tail (its length is the last 2 bytes), and compare the bytes.
   - Then compare the metadata hash separately. Equal means a **full** match, and different means a **partial** match (same code, different source metadata).
   - Store the result in `contract_verifications` and show it on `/contracts`, with the explorer link next to it.
5. **CI:** on a tag, run `lanner verify-contracts` against the addresses in `deployments/aevum.json`. If the runtime code no longer matches the source, the build fails.

This is also the evidence for hard requirement "verified source code" in `hackathon-criteria-full.md`.

---

## 8. Testing strategy

### 8.1 Golden fixtures: parity across languages

| Set | Count | Source | Proves |
|---|---|---|---|
| A: `decide` | 332 + 16 router (exists) | Generated from `rules.ts` | Rule parity |
| B: `reconcile` | ≥ 200 | Generated from `engine.ts` over random invoice lists | Order, daily running total, `changed` flag |
| C: `invoiceRef` | 200 | Generated | bytes32 encoding |
| D: intake | All TS intake tests plus 50 real-shaped emails (no personal data) | Hand-written | Parsing and merge rules |
| E: amounts | 300 | Generated with edge cases | No float drift, decimal limits |

Each set is generated once from TS. After the cut-over, Rust becomes the generator and the TS side reads the fixtures until it is deleted.

### 8.2 Properties (proptest)

- `decide` never panics. It is monotonic in funds: more balance never turns `pay` into a `funds` hold.
- `reconcile` never schedules payments whose sum exceeds `maxPerDay − spentToday`.
- `to_ref ∘ from_ref = id`.
- `Amount::parse ∘ format = id`.
- Ledger state machine: random sequences of register, rotate, recover, set intent, pay and pause keep every invariant in `invariants.ts`.

### 8.3 Conformance: the same suite against two chains

`conformance.rs` is generic over `C: ChainRead + ChainWrite`. It runs against:
- `Ledger`, the in-memory simulation.
- `Evm(Anvil)`, a fresh Anvil with the pinned contracts deployed, `--hardfork shanghai`, and a chain id set to 44005.

Both must pass the same 40+ scenarios that `conformance.ts` has today.

### 8.4 Differential and fuzz testing

- **Differential:** a random operation sequence is applied to the Ledger and to Anvil, then every view is compared. Any difference means the demo would mislead someone.
- **`cargo fuzz`** on: SIWE message parsing, `Amount::parse`, the intake text parsers, revert decoding and the snapshot decoder.
- **Foundry:** existing `SpritePay.t.sol`, plus `payTo` tests and invariant tests (`forge test --fuzz-runs 10000`).

### 8.5 End to end

- Playwright on the demo scenarios (`?scenario=busy|quiet|attention|fresh|onboarded`).
- One full chain-mode run on Aevum testnet, which is also the demo video flow: register, set intent, intake, agent pays, public receipt, `lanner verify-receipt`.

---

## 9. Engineering practice (concrete, not boilerplate)

- **Toolchain:** `rust-toolchain.toml` pinned (stable 1.8x), edition 2021. Edition 2024 is adopted after the crate set settles.
- **Lints:**
  - `#![forbid(unsafe_code)]` in every crate except `lanner-wasm`, which needs bindgen glue.
  - `clippy::pedantic` warns, and `clippy::unwrap_used` and `expect_used` are denied in non-test code.
  - `overflow-checks = true` in **release** as well.
- **Errors:** `thiserror` enums in libraries, `anyhow` only in binaries. Every error a person can see maps to a sentence in the TS copy table by code.
- **Secrets:** `secrecy::SecretString` and `zeroize`. No `Debug` on anything holding a key. Logs are structured `tracing` JSON with an allowlist of fields; no invoice memos and no emails.
- **Supply chain:**
  - `cargo deny` checks licences (MIT/Apache only), advisories and duplicate versions.
  - `cargo audit` runs in CI.
  - `Cargo.lock` is committed.
  - The release image is built reproducibly, with a pinned base by digest and an SBOM.
- **Observability:**
  - OpenTelemetry traces: span per request, per agent pass, per invoice.
  - Metrics: `agent_payments_total{result}`, `holds_total{reason}`, `rpc_errors_total`, `intake_model_calls_total`, `intake_cache_hits_total`.
- **Performance budget:**
  - A full pass for 500 invoices and 100 payees in under 3 s on testnet RPC, bounded by RPC, with 8 concurrent reads.
  - WASM `decide` under 50 µs per call.
  - Server p99 under 100 ms excluding the model.
- **CI** (`.github/workflows/ci.yml`; none exists today):
  1. `fmt` and `clippy`
  2. `test` (unit, fixtures, proptest with a fixed seed count)
  3. `xtask check-layers`
  4. `xtask gen` with a drift check
  5. `forge test`
  6. Anvil conformance
  7. WASM build plus a size check
  8. Frontend `tsc` and `vitest`
  9. `cargo deny`
  10. Docker build
  11. On a tag: `lanner verify-contracts`

---

## 10. Migration: strangler, never a big bang

Each step ships on its own and can be undone by flipping one flag.

| Step | What changes | Flag / rollback | Done when |
|---|---|---|---|
| 0 | CI and pinned solc; `lanner-verify` match-only | none | Contracts verified and match proof shown |
| 1 | `lanner-types` + generated TS types; fixture sets B–E | none | Drift check green |
| 2 | `lanner-wasm` with `decide` + `reconcile` in **shadow** beside TS | `VITE_ENGINE=shadow` | 0 disagreements over the demo scenarios and one week of reports |
| 3 | WASM becomes primary in the browser; TS rules deleted | `VITE_ENGINE=ts` to roll back | Fixtures green; TS `rules.ts`/`engine.ts` removed |
| 4 | Router v2 `payTo` deployed; TS and Rust agents both use it | `ROUTER_VERSION=1` | Foundry and conformance green on Aevum |
| 5 | `lanner-server` behind the same paths, read-only routes first (`health`, `agent/info`, `auth/session`) | Vercel rewrite back to TS functions | Health checks equal |
| 6 | Auth and business routes move | Same rewrite | SIWE fixtures plus Playwright sign-in green |
| 7 | Agent worker moves; Vercel schedule disabled | Re-enable the schedule | `agent_runs` shows only the Rust holder; no double sends |
| 8 | Intake moves with rules-first and budget | `INTAKE_ENGINE=ts` | Model calls per draft fall (target −60%) |
| 9 | Ledger in WASM drives demo mode | `VITE_LEDGER=ts` | Conformance and differential green |
| 10 | `lanner-pq` and `PayeeProofs` | Feature flag off | Payee page shows a verified PQ statement |
| 11 | Delete the TS engine and the Vercel functions | — | Only UI, wallets and copy remain in TS |

---

## 11. Tonight (before 08:00 UTC): only what makes the submission true

**Rule:** nothing in this list changes payment behaviour, and every item can be skipped without breaking the app.

| # | Item | Time | Who | Depends on |
|---|---|---|---|---|
| T1 | Deploy the contracts to Aevum | 20 min | **You**, on your machine (needs a funded test key; never paste it here) | Faucet tQDAY |
| T2 | Pin solc to exactly `0.8.30` in `package.json` and `compile.mjs`, then verify with the printed `forge verify-contract … --verifier blockscout` command, or the Blockscout UI's standard-JSON upload | 30 min | Me (pin) + you (submit; the explorer is blocked from this session) | T1 |
| T3 | Put the deployed addresses and explorer links in the README, and rename the README title from SpritePay to Lanner | 10 min | Me | T1 |
| T4 | Wire `lanner-policy` fixtures into a minimal GitHub Actions CI (`cargo test` + `vitest`) | 30 min | Me | none |
| T5 | Record the demo video (required by the form) | 40 min | You | T1, the Vercel deploy |
| T6 | Submit by 06:30 UTC | — | You | all |

**Not tonight:** Router v2, the Rust server, WASM, the PQ crate, the Rust agent. They appear in the submission as **this plan** (linked from the README under "Roadmap: one engine in Rust"), with the parity fixtures as proof that the Rust core already matches the rules that run today.

---

## 12. Effort after the hackathon (one engineer, focused days)

| Phase | Steps (§10) | Days |
|---|---|---|
| Foundations | 0–1 | 1.5 |
| WASM core | 2–3 | 2 |
| Router v2 | 4 | 1 |
| Server + auth + store | 5–6 | 2.5 |
| Agent worker | 7 | 1.5 |
| Intake | 8 | 0.5 |
| Ledger to WASM | 9 | 1 |
| PQ | 10 | 1.5 |
| Clean-up | 11 | 0.5 |
| **Total** | | **≈ 12 days** (9 if PQ and the WASM ledger slip) |

If Lanner makes the top 5, the live presentation on 15 Dec can show steps 0–3 working: verified contracts, CI, and the WASM rules in shadow with zero disagreements.

---

## 13. How this scores

| Criterion (points) | What this plan gives the judges | Proof they can click |
|---|---|---|
| Technical (15) | One engine with typed boundaries, parity fixtures across languages, conformance against a real EVM, pinned and verified contracts | CI run; `/contracts` match proof; fixtures folder |
| Innovation (20) | Destination pinning (`payTo`), receipts anyone can verify offline, quantum-safe confirmation of payee on a chain that plans post-quantum signatures | `lanner verify-receipt <tx>`; `RUST.md`; this plan |
| Safety (15) | The threat-model table (§5.2) with an enforcement point per threat; KMS signer; append-only audit | Threat model + tests |
| Utility (15) | Payment-diversion fraud is the problem (BEC $55.5B exposed losses; address poisoning $83.8M) | `docs/research/innovation-2026-12-10.md` |
| Docs (10) | This plan, floor plan, threat model, criteria map | `docs/` |
| UX (15) and Demo (10) | Unchanged by the rebuild; the WASM engine is invisible except that it is faster | Demo video |

---

## 14. Risks, and what we do about each

| Risk | Likelihood | Response |
|---|---|---|
| Blockscout verification still fails on Aevum | Medium | Ship our own bytecode match proof (§7.4) and say plainly that the explorer did not accept it |
| Aevum RPC rate limits or `eth_getLogs` behaviour changes | Medium | Adaptive log step; cursor; `fetchHistory=false` fallback (exists) |
| WASM bundle too large | Low | Feature-gate `pq` and `ledger` into separate lazy modules |
| `fips204` crate API changes, or an audit finds issues | Medium | Abstract behind `lanner-pq::Signer`; `libcrux-ml-dsa` as the swap |
| Aevum changes the post-quantum precompile (marked "provisional") | High | We do not depend on it; the statement is verified off-chain and only the hash is anchored |
| Two agents during migration send twice | Low | Router paid set + `pending_payments` + one lease table shared by both |
| Rewrite drifts from the product | Medium | Fixtures generated from TS first; shadow mode before every cut-over |

---

## 15. Decisions needed from you

1. **Tonight:** can you fund a test deployer and run T1 on your machine? Everything verifiable depends on it.
2. **Hosting for the Rust server later:** a container host (recommended: a Docker image satisfies the deployment rule and fits the always-on agent), or stay on Vercel.
3. **Router v2:** accept `payTo` with `expectedWallet`? It is a new deployment, so receipts from v1 stay readable but approvals and intents must be set again on v2.
4. **Post-quantum proof:** keep it as the one headline innovation in the submission text (roadmap), or leave it out until it is built?
5. **Intake model:** switch to rules-first plus a smaller model now (a config change in TS tonight), or only in the Rust rebuild?
