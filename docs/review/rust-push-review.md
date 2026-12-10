# Review: the "Rust push" (f1b125e) and the existing Lanner backend

Reviewer: backend-first-principles method (Audit + Review modes, Map first). Evidence: `file:line` at HEAD `0c4d21b` plus uncommitted screen edits, run 2026-12-10 22:45 UTC (9h15m before the 2026-12-11 08:00 UTC deadline). Nothing was modified outside `docs/architecture/` and `docs/review/`. Map: `docs/architecture/FLOOR-PLAN.md`.

## 1. Verdict

**NO-GO on the plan as written** (Axum `lanner-app`, Rust as the decision authority, hash-chained audit, SvelteKit client). **Conditional GO on one small slice**, only after the repo builds again: a pure `lanner-policy` crate with golden fixtures and a CLI, labelled a reference implementation checked against `rules.ts`. No server, no signing, no audit chain claim.

Why, in order of weight:

1. **The repo does not currently build or pass its own tests, and the cause is not Rust.** Commit `8081171` ("push current frontend", 20:48 UTC) pasted a stale copy of about 15 core files over newer work. `tsc` reports 18 errors, 4 of 104 tests fail, and the entire server (`frontend/server`, `frontend/api`) lost its dependencies, its schedule, its CSP and its type-check and test coverage (section 3). Fixing that is worth more points than any new component, and the Rust plan's own precondition ("assumes existing UI + contracts ready", research:112) is false.
2. **The doc targets a stack that does not exist.** There is no SvelteKit. The UI is React 18 + Vite (`frontend/package.json:21-24`, `frontend/vite.config.ts:4`), in `frontend/`, not `web/` (research:74).
3. **It creates a fourth copy of the rules**, and the doc never names a single source of truth (section 4).
4. **The safety story is overclaimed and weaker than what already ships.** The router already enforces the caps, expiry, pause, approved payees, registered destination and paid-once on-chain (`contracts/src/SpritePayRouter.sol:135-168`), which is what actually stops a compromised agent. A caller-fed off-chain decision service is advisory at best (section 6).
5. **The schedule is not credible** (section 7): no deploy host for a long-running Axum process (Vercel serverless is where the app lives, `docs/production.md:5-10`), new toolchain, wire-format work, and a UI that cannot compile today.

What is good in the doc and worth keeping: shared golden JSON fixtures as the contract (research:56), the pure-function discipline (research:53), integer money and `checked_add`, the honest "claims not to make" list (research:126), and the observation that on-chain caps are the real roadmap. Those fit the slice in section 9.

## 2. Findings, ranked (the Rust plan)

Severity per the skill: P0 breach/money wrong, P1 outage or wrong under retry/failure, P2 debt that will cause a P1, P3 polish.

### R1 [P1] [Confirmed] Consistency with the stack: the plan is written for SvelteKit; the repo is React + Vite
Evidence: research:7 ("SvelteKit/TypeScript stays the consumer UI"), :43, :55, :74 (`web/ # existing SvelteKit TS; src/lib/policy-client.ts`), :112, :117. Repo: `frontend/package.json:21-24` (`react`, `react-dom`, `react-router-dom`), `frontend/vite.config.ts:4` (`@vitejs/plugin-react`), `frontend/src/App.tsx:2`. No `svelte` string exists outside the two research files.
What it changes:
- Every UI integration step is wrong. There is no `src/lib/policy-client.ts` location; the decision point in this app is `reconcile` (`frontend/src/domain/engine.ts:33`) and `decide` (`frontend/src/domain/rules.ts:27`), both **synchronous and pure**, called from `state/app.tsx:115` and `agent/cycle.ts:87`. Calling an HTTP service means making the hold decision async at the heart of the agent loop, in the browser and in the Vercel worker. That is a refactor of the riskiest code, not "wire a client".
- The WASM fallback the doc ranks second (research:43,49) is about SvelteKit/Vite SSR pitfalls. For a client-only React/Vite SPA it is actually the **lower-risk** route (no SSR, the app is already Vite, `vite.config.ts:4`), contradicting the doc's ranking.
- Wire types: repo uses `bigint` with a `{ $big }` JSON replacer (`adapters/repo/codec.ts:4-5`), milliseconds for all times (`domain/types.ts` `Intent.expiry`; `viem.ts:84` `now()` returns ms), and `{ error: string }` errors (`server/http.ts:21`). The doc uses decimal strings, **seconds**, and `{ error: { code, message, requestId } }` (research:82-100, :57). That is a third wire dialect and a ms-versus-s unit trap.
- Hosting: the app deploys as static assets plus Vercel Functions (`docs/production.md:5-10`). The doc itself says serverless does not suit Axum (research:60) and lists the host as an unresolved blocker (research:127).
Fix: restate the plan for React/Vite, with `frontend/` as the client and `rules.ts` as the thing being mirrored.

### R2 [P1] [Confirmed] Duplication and drift: a fourth implementation of the same rules, with no named source of truth
The decision rules already live in three places:
1. On-chain: `SpritePayRouter.pay` (`SpritePayRouter.sol:135-168`): intent exists, caller is owner or agent, not paused, `block.timestamp > expiry` revert, zero amount, per-invoice cap, payee registered, agent only for approved payees, paid-once, per-day cap on a UTC calendar day (`:148`).
2. Off-chain TS: `decide` (`rules.ts:27-39`) adds what the chain does not check: `recent-change` (`:35`), `wallet-mismatch` (`:33`), `new-payee` (`:36`), `recovery-pending` (`:32`), `funds` (`:31`); `reconcile` (`engine.ts:33-69`) applies them in due-date order with running spend.
3. The simulated chain: `SimulatedLedger` re-implements the router (`adapters/chain/ledger.ts:21`), held honest by a conformance suite that runs the same assertions on both (`adapters/chain/conformance.ts:35`, README:83).
The Rust crate would be a fourth. The drift is not hypothetical, it already shows in the doc:
- Expiry boundary: research:104 says "expiry == now held". Router: `block.timestamp > intent.expiry` reverts (`SpritePayRouter.sol:140`), so `now == expiry` is **valid**; TS agrees (`rules.ts:29`, `c.now > c.intent.expiry`).
- Cooldown: research:87 uses `walletChangeCooldownSeconds: 86400` (24 h). Repo: 72 h (`config/index.ts:43`, `rules.ts:35`, `PayeeRegistry.sol:31`).
- Reason codes: research:100 lists 11 codes. Repo has 9 hold reasons (`domain/types.ts:74-83`: `unregistered, wallet-mismatch, recent-change, recovery-pending, new-payee, over-limit, daily-cap, funds, agent-inactive`). The doc lacks `recovery-pending`, `new-payee`, `funds`, a distinct `paused`; the repo lacks `AMOUNT_NOT_POSITIVE` and `CHAIN_OR_TOKEN_MISMATCH` as rules (the first is a router revert `ZeroAmount`, the second a `ViemChain.create` check at `viem.ts:41`).
- Daily cap: the doc takes `spentTodayMinor` as an input (research:86); the router computes it on a UTC calendar day (`:148-149`) and the app reads it from chain (`viem.ts:66`).
The single source of truth the plan should name: **the deployed contracts for anything that moves or limits money** (they are the only layer that holds if the UI, the agent or a new service is compromised), **and `frontend/src/domain/rules.ts` as the one off-chain policy spec** for the advisory holds the chain cannot know (look-alike wallet, recent change, first payee). Rust, if built, is a conformance mirror: it must pass the same golden fixtures that are generated from `rules.ts` and the router tests. The repo already has the right pattern (one suite, two implementations); extend it, do not add a service. Do not describe Rust as "the source of truth for the serde/TS contract" (research:56): that inverts the dependency and forces the TS app to follow generated types.
Fix: one sentence at the top of the plan naming chain-as-authority and `rules.ts`-as-spec; fixtures live in the repo and both sides must pass them.

### R3 [P1] [Confirmed] Overclaim: "fail-closed" and "approved/held" as a control
Evidence: research:7 ("Rust decides approve/held"), :54 ("Fail closed"), :43 ("server-side, fail-closed"), :55 ("held → adapter must not construct a transaction (assert this in UI test)"), :82-91 (request body).
- Every fact that decides the outcome is supplied by the caller: `nowUnixSeconds`, `spentTodayMinor`, `revoked`, `registeredWallet`, `walletChangedAtUnixSeconds` (research:82-91). A compromised or buggy client sends `revoked:false`, `spentTodayMinor:"0"` and gets `approved`. "Fail closed" describes the crate's default branch, not the system.
- Nothing forces the signer to honour `held`: the UI and the agent both talk to the router directly (`viem.ts:173-188`, `cycle.ts:106`), and the router is the only gate. The doc concedes this at research:126, then still ranks the route "High safety".
- Availability is unspecified. If the service is down or slow (5 s timeout, research:59), does the UI hold, approve, or fall back to `rules.ts`? Holding makes a new single instance a payment outage; falling back makes two live truth sources; approving is fail-open.
Fix: call it "advisory pre-check; enforcement is on-chain"; define the outage behaviour as "fall back to `rules.ts`, which is already the same logic", and that makes the service redundant.

### R4 [P2] [Confirmed] Overclaim: "tamper-evident audit"
Evidence: research:58 (hash chain, in-memory ring "demo mode only", JSONL if `AUDIT_PATH`, `txHash` "later attached"), research:130.
- The chain is held by the same operator who can rewrite it end to end; no anchor outside the process, so it is evidence only against partial edits. Nothing is on-chain (the doc admits it).
- Inputs are caller-supplied (R3), so the hash proves what the caller said, not what was true.
- A chain with a `prevAuditHash` needs one writer. Several instances fork it; two concurrent requests need a lock (lens 16).
- "Later `txHash` attached" mutates a hashed record; append-only needs a second event record.
- The system already has a stronger trail: `Paid` events and receipts rebuilt from chain logs with no login (`viem.ts:142-158`, `docs/threat-model.md` row 10) and a Postgres `audit_log` (`server/db.ts:63-71`). The Rust log would be a third store.
Fix wording: "hash-chained decision log (not tamper-proof, not on-chain)". Point judges to the on-chain `Paid` events as the audit trail.

### R5 [P2] [Confirmed] Wrong premises about the repo (research:127-133 "could not verify")
The doc lists as unknown things the repo answers:
- "Whether the existing contract enforces any caps/registry on-chain" (research:127): it does (above), so the copy at research:126 ("a compromised payer key bypasses off-chain policy") misdescribes the system. The agent key is bounded on-chain; only the owner's own wallet is unbounded.
- "Existing Lanner contract/UI state ... not in mission sources" (research:133). They are in the repo.
- "Do not build DB/auth/multi-tenancy" (research:125): the repo already has SIWE auth, Postgres and a worker (`server/`, `api/`) that are, today, broken (section 3).
- Rust toolchain: present (`rustc 1.97.0`), so that blocker is closed.

### R6 [P2] [Confirmed] Proposed API surface, lens findings
- **Auth (4, 39):** none, justified as "read-only" (research:59). It is not read-only: every `POST /v1/evaluate` appends to the audit chain and `GET /v1/audit` returns payee names, ids and amounts (research:82-98) to anyone. Anyone can flood or pollute the log and read business data. Needs either no storage or a key per caller.
- **Idempotency (18):** `requestId` exists but no dedupe rule. A retry duplicates the audit record and moves the chain head. Key the append on `requestId` or the inputs hash.
- **Concurrency (16):** hash-chain head needs a mutex; JSONL append is not atomic across processes.
- **Clock (22):** `nowUnixSeconds` in seconds from the caller. The router uses block time (`viem.ts:84` returns chain time, ms). A browser clock here would diverge from enforcement; the doc must say "chain time, seconds, converted at one place".
- **TOCTOU (failure view):** decision at t, payee rotates, payment at t+n. The repo already closes this with a dry run that compares the destination to the judged wallet (`agent/cycle.ts:98-105`, `state/app.tsx:155-160`). The doc does not mention it and the service would add another stale window.
- **Failure modes (23-25):** 5 s timeout, no retry policy, no breaker, no defined UI behaviour (R3). Free-tier hosts sleep longer than 5 s.
- **Rollback / kill switch (28):** none. A wrong policy version in the service blocks every payment; there is no flag to bypass it.
- **Input boundary (3):** `u64` minor units while the app deliberately never assumes decimals (`domain/amounts.test.ts:5`, `viem.ts:36-43` reads decimals from the token) and the router uses `uint256`.
- **Privacy (40):** audit rows hold `displayName` and amounts; research:58 says "keep PII out" yet specifies them.
- **Supply chain / CI (43, 49):** adds `Cargo.lock` and a Docker build; the repo has no CI at all (`.github` absent).
- **Good:** no keys in Rust, CORS allowlist, body limit, no `unwrap` in handlers, `policyVersion` in output.

### R7 [P3] [Confirmed] Factual cross-check (section 5 of this file has the full table)
Research facts that match the repo: chain 44005, tUSD8 address, 6 decimals, seven weights. Mismatches: `evm_version`, native gas symbol, cooldown, expiry boundary, the stack, the directory name.

## 3. Findings, ranked (the existing backend)

Scope: `frontend/server/*`, `frontend/api/*`, `frontend/src/agent/cycle.ts`, `frontend/src/adapters/*`, `frontend/src/state/app.tsx`, `frontend/src/services.ts`. The server is only exercised by tests that no longer run, so each "Confirmed" below is by reading plus the commands cited.

### B1 [P1] [Confirmed] Delivery · the whole server has no dependencies at HEAD
Evidence: `frontend/package.json:16-40` lacks `pg`, `@anthropic-ai/sdk`, `zod`, `@vercel/schedules` (runtime) and `@electric-sql/pglite`, `@types/pg` (tests); present before the push at `a18a681:frontend/package.json`. Importers: `server/db.ts:21` (`import('pg')`), `server/intake.ts:1-3`, `api/agent/run.ts:1`, `api/intake.ts:3`, `server/testdb.ts`. `ls frontend/node_modules/pg frontend/node_modules/@electric-sql frontend/node_modules/@anthropic-ai` all missing. `@web3icons/react` imported at `src/ui/web3.tsx:1` is also missing (tsc TS2307).
Failure: every `/api/business`, `/api/auth/verify`, `/api/intake`, `/api/agent/run` call fails at module load on a fresh Vercel build.
Fix: restore the dependency blocks from `a18a681` into `package.json` and the lockfile, keep the `lanner-web` rename. Verify: `npm ci && npx tsc --noEmit -p . && npx vitest run`.

### B2 [P1] [Confirmed] Scheduled jobs · the server agent is no longer scheduled; CSP and headers are gone
Evidence: `frontend/vercel.json:1` is a one-line rewrite. `a18a681:frontend/vercel.json` had `schedules."payables-agent"` (`*/15 * * * *`), `functions."api/agent/run.ts".experimentalTriggers`, CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, COOP, immutable asset caching, and a rewrite that excluded `/api/`. `api/agent/run.ts:15` (`handleSchedule`) depends on the trigger.
Failure: payables are never paid server-side; a browser agent key sits in `localStorage` (`services.ts:51-53`) with no CSP to limit script injection (the agent key is only worth gas plus on-chain-bounded spending, hence P1 not P0). The `/(.*)` rewrite no longer excludes `/api/` (Vercel normally serves functions first; UNVERIFIED).
Fix: restore `vercel.json` from `a18a681`. Verify: deployed `curl -I` shows the headers; Vercel shows the schedule.

### B3 [P1] [Confirmed] Protocol skew: the app speaks the pre-F-2 router
Evidence: router requires approval for agents (`SpritePayRouter.sol:145`, `PayeeNotApproved` `:29`; `approvePayee/revokePayee/isApprovedPayee` `:113-126`). At HEAD `ChainPort` lacks them (`ports/chain.ts`), `abi.generated.ts` has 24 entries vs 29 in the compiled contracts (failing `abi.sync.test.ts:7`), `viem.ts:20-24` `REVERTS` lacks `PayeeNotApproved/NotPayee/RecoveryPending`, `domain/errors.ts` same, `engine.ts:52` computes `paidBefore` from off-chain invoice status instead of on-chain approval, `holdFromRevert` has no case (`engine.ts:75-84`), and `ViemChain` has no `simulatePay` yet `state/app.tsx:155,260` and `agent/cycle.ts:98` call it.
Failure: in chain mode `agent.simulatePay is not a function` (TypeError, not a `ChainRevert`) escapes `cycle.ts:112` / `app.tsx` and aborts the pass; test `the agent pays a routine invoice on its own` fails. Even with it present, a first-time payee would revert `PayeeNotApproved` and be misfiled as `agent-inactive`.
Security note: `paidBefore` (`engine.ts:34`) trusts invoice status written by the browser (`server/store.ts:34` only checks the status string is in the enum, `:35` the amount type). F-2 moved this gate on-chain precisely because the off-chain flag is forgeable.
Fix: restore `ports/chain.ts`, `adapters/chain/{viem,ledger,demo,conformance,abi.generated}.ts`, `domain/{engine,errors,notices}.ts` from `a18a681` (see section 8), run `npm run abi`.

### B4 [P1] [Likely] Scale / failure · unbounded `eth_getLogs` and N+1 reads on every refresh
Evidence: `viem.ts:117-119` and `:161` query `fromBlock = deployBlock` (default `0n`: `.env.example` `VITE_DEPLOY_BLOCK=0`, `api/agent/run.ts:25`) to `latest`; one `getBlock` per event (`viem.ts:129`); refresh fires on **every new block** at a 4 s poll (`viem.ts:54`, `state/app.tsx:203`) plus 15 s timer (`:207`), and each pass makes about 8 RPCs per payee plus 2 per open invoice (`app.tsx:123-135`, `cycle.ts:50-60,79-83`). The research doc states Aevum fails `eth_getLogs` over 1,000 blocks (research:31; UNVERIFIED from this repo).
Failure: after the first thousand blocks past deploy, `walletHistory` throws, `readView` fails, and no invoice is judged or paid.
Fix: `decide` only needs the last wallet move (`rules.ts:34`), which `PayeeChain.lastChangedAt` already provides from `walletLastChangedAt` (`viem.ts:94-100`); fetch logs only for display, chunked at the RPC limit from config, with a cursor.

### B5 [P2] [Confirmed] Testing / CI · server is untested and untyped
Evidence: `frontend/vitest.config.ts:8` includes only `src/**` (was `server/**` too, `8081171` diff), `frontend/tsconfig.json:15` includes only `src` (was `src, server, api` and `types:["node"]`). README:82 claims 132 tests; vitest runs 104. No CI directory exists. So `server/api.test.ts`, `backend.test.ts`, `intake.test.ts`, `agent/worker.test.ts` do not run and the backend is not in `typecheck`.
Fix: restore both configs; add a CI job running `tsc`, `vitest`, `forge test`.

### B6 [P2] [Confirmed] Config / startup race in the database pool
Evidence: `server/db.ts:23-34`: `pool` is assigned before `await migrate(pool)`; a concurrent request on a warm instance returns the pool immediately (`:18`) while migrations are still running. Across instances `migrate` (`:89-97`) has no lock, so two cold starts run `create table if not exists` concurrently and one can fail with a catalog unique violation.
Fix: assign `pool` after `migrate`, cache the promise, and take `pg_advisory_lock` around migrations.

### B7 [P2] [Confirmed] Scheduled jobs · lease shorter than the job, runs recorded at-most-once
Evidence: lease default 120 s (`server/agent/worker.ts:46`), up to 5 passes per business (`:53`), each payment waits for a receipt with no timeout (`viem.ts:181`), function `maxDuration` was 300 s (old `vercel.json`). Run record inserted before work (`api/agent/run.ts:19-20`); a redelivery is skipped as duplicate (`:20`), including after a crash or after `throw e` (`:40`). Rows with `finished_at is null` are never reaped.
Failure: lease expiry mid-run lets a second runner enter; money is safe (router `InvoiceAlreadyPaid`, `:146`; invoice self-heals from `isPaid`, `cycle.ts:80-83`) but the loser fails on `409` (`store.ts:47`) and is counted `failed`. A platform retry after a crash is dropped, so a missed run waits for the next tick.
Fix: renew the lease per payment, bound receipt waits from config, mark and alert on stuck runs.

### B8 [P2] [Confirmed] Cost / rate limiting · `/api/intake` is an unauthenticated paid model call
Evidence: `api/intake.ts:9-15`: no session, limit is per instance and per `x-forwarded-for` (`server/http.ts:57-65`), `await request.json()` has no size cap before the 20 k-char check (`server/intake.ts:44`), `max_tokens: 16000` (`:47`), default SDK timeout and retries apply. `docs/production.md` itself says the in-function limit is per instance only.
Fix: require `requireSession`, use `readJson(req, cap)`, add a shared limiter or spend ceiling from config.

### B9 [P2] [Confirmed] Audit trail · `audit_log` records counts, not actions
Evidence: only `saveBusiness` writes it (`server/store.ts:61`) with `{version, invoices: n}`; no diff, no payment, no login (login is a stdout log only, `api/auth/verify.ts:13`), mutable table, no retention (one row per save, up to 120 saves/min/user, `api/business.ts:17`).
Relevance to the Rust push: the doc proposes a second audit store before the first is meaningful.

### B10 [P2] [Confirmed, latent] Concurrency · `RemoteRepository.save` queue stalls forever after one failure
Evidence: `adapters/repo/remote.ts:57` `this.queue = this.queue.then(async () => { ... throw new Error(...) })`; after one rejection every later `.then` is skipped and returns the same rejection, so no further save runs. Latent because `RemoteRepository` is never constructed at HEAD (`services.ts:45` always `LocalRepository`).
Fix: `this.queue = this.queue.catch(() => undefined).then(...)`.

### B11 [P2] [Confirmed] Drift · duplicated agent loop and codec
`state/app.tsx:115-171` and `agent/cycle.ts:70-119` are two copies (`cycle.ts:64` says shared; app.tsx does not import it). The browser copy lacks the approval read (`cycle.ts:58`) and the destination-moved log. `adapters/repo/local.ts:7-17` and `adapters/repo/codec.ts:4-16` are two copies of the same codec. Fix: after restoring `84b07b7`, have `app.tsx` call `runCycle`.

### B12 [P3] Auth and session
- Stateless 7-day cookie (`session.ts:8`) cannot be revoked; sign-out clears the cookie only (`api/auth/session.ts:11`). `verify` ignores `chainId` (`session.ts:34`).
- `requireSameOrigin` allows requests with no `Origin` header (`http.ts:36-37`); acceptable for a SameSite=Lax cookie but not a CSRF defence for non-browser callers.
- `issueNonce` runs a delete scan on every call (`auth.ts:10-11`); limiter is per instance (`api/auth/nonce.ts:7`).
- Positives (Confirmed): nonce burned before verification (`auth.ts:34-36`), domain and chain checked (`:32-33`), HMAC compare is constant time (`session.ts:30-31`), HttpOnly/Secure/SameSite cookie (`:45`), optimistic concurrency with `for update` (`store.ts:46-47`), parameterised SQL throughout, errors hidden behind a clean 500 (`http.ts:20-24`).

### B13 [P3] Smaller items
- `server/db.ts:22`: `/localhost|127\.0\.0\.1/.test(url)` disables TLS verification if those strings appear anywhere in the URL (password, query). Parse the host.
- `api/agent/run.ts:16` requires `CHAIN_ID`, while `server/config.ts:4` defaults to 44005; `NATIVE_SYMBOL` defaults `tQDAY` there (`run.ts:22`) but `AEV` in the client (`config/index.ts:41`, `.env.example`), while `frontend/scripts/networks.mjs:11` and the research say `tQDAY`.
- `server/agent/signer.ts:52-53`: `void w.connect({})` drops errors.
- `api/intake.ts`, `api/health.ts`, `api/agent/info.ts` are not wrapped by `handler`, so unexpected errors skip the structured log (`http.ts:20-23`).
- `lib/report.ts:15` `installErrorReporting` is never called (removed from `main.tsx` by `8081171`), so `/api/report` gets nothing.
- `cycle.ts:112` rethrows any non-revert error, so one transient RPC failure aborts every remaining payment in the pass (safe, but head-of-line blocking).

## 4. The type-check and test failures: root cause

Short answer: **a stale overlay, not a partial feature.** Commit `8081171` (2026-12-10 20:48, "Lanner: push current frontend") replaced files with an old version while the screens and some state files moved forward. The result is a hybrid in which new callers use an interface that old files no longer have.

Evidence (byte comparison of `8081171` file contents against history):
- `src/ports/chain.ts`, `src/adapters/chain/{viem,ledger,abi.generated,conformance}.ts`, `src/domain/{engine,errors,notices}.ts`, `src/adapters/repo/local.ts`, `src/ports/repository.ts`, `vitest.config.ts`, `scripts/chain-smoke.mjs` are **byte-identical to `9b4420f`** (2026-12-01 00:30, "real chain adapter"), the earliest chain commit.
- `tsconfig.json` and `vercel.json` are byte-identical to `23d3e66`, the very first frontend commit.
- `config/index.ts`, `package.json`, `.env.example`, `README.md`, `demo.ts` were edited from older shapes, dropping `agentMode`, `agentGas`, `walletUi`, `dataStore`, `intakeApi`, `walletConnectProjectId`.
- Meanwhile `src/state/app.tsx` (+91), `src/services.ts` and the screens were updated, and still call `nativeBalanceOf`, `simulatePay`, `sendNative`, `PayCheck`, `config.agentMode`, `config.agentGas` (`app.tsx:8,125,155,254,260`, `services.ts:46,61`).
- `contracts/`, `frontend/server/` and `frontend/api/` were **not touched** by the push (empty diff against `8081171~1`), so they are the newer reference.

Missing commits (all between `9b4420f` and `a18a681` on 2026-12-01): `a2bcb54` (agent pays by itself, `simulatePay`, gas), `bf92043` (email intake), `61ada4a` (ConnectKit, `walletUi`), `84b07b7` (agent cycle extraction), `f5d0fe3` (accounts, `dataStore`, `signMessage`), `70b02c0` (server agent: deps, schedule, `agentMode: 'server'`, tsconfig and vitest includes), `c9087a0` (CSP and headers), `a27f716` and `ea55fe8` (F-1..F-4: `approvePayee`, `PayeeNotApproved`), `85747d1` and `d029472` (ERC-1271/6492, new ABI entries), `a2f21f3` (invariants).

Mapping the known errors:

| Symptom | Cause |
|---|---|
| `ChainPort` lacks `approvePayee` / `nativeBalanceOf` / `isApprovedPayee` / `simulatePay` / `sendNative` (`invariants.ts:87`, `cycle.ts:55,58,98`, `app.tsx:125,155,254,260`) | `ports/chain.ts` is the `9b4420f` version |
| `PayCheck` not exported (`app.tsx:8`) | same file |
| `AppConfig` lacks `agentMode` / `agentGas` (`services.ts:46,61`) | `config/index.ts` lost `a2bcb54`..`70b02c0` fields |
| `@web3icons/react` not installed (`ui/web3.tsx:1`) | `package.json` lost it (it is the only UI import dropped; `app.tsx` screens still need it) |
| `abi.sync.test.ts:7` 24 vs 29 entries | `abi.generated.ts` is the `9b4420f` version; contracts are at `d029472` |
| 3 other failing tests (`deriveNotices` gas notice, two `app.dom` tests) | `notices.ts`, `engine.ts`, `viem.ts` stale; `review.test.ts:60-62` calls a newer 3-arg signature |
| Not in the list but real: `Receipts.tsx:40` icon size 14, `Welcome.tsx:1` unused import, 3 errors in `review.test.ts` | uncommitted screen work in progress by other agents (UNVERIFIED), not from the push |

Observed counts at 22:45 UTC: `npx tsc --noEmit -p tsconfig.json` 18 errors; `npx vitest run` 4 failed, 100 passed.

Recovery recipe (not run, report only): `git checkout a18a681 -- frontend/src/ports frontend/src/adapters frontend/src/domain/{engine,errors,notices}.ts frontend/src/config frontend/src/agent frontend/vercel.json frontend/tsconfig.json frontend/vitest.config.ts frontend/package.json frontend/package-lock.json frontend/.env.example frontend/scripts`, then reapply the three intentional changes from `8081171` (rename to `lanner`, `storageKey`, UI), `npm ci`, `npm run abi`, `tsc`, `vitest`. Screens must be diffed by hand: `8081171` also shrank `Sheets.tsx` by 162 lines and `Agent.tsx`, which may have removed the pre-flight pay sheet (UNVERIFIED).

## 5. Claim verification table (task c)

| Claim in research doc | Doc line | Repo says | Status |
|---|---|---|---|
| Chain id 44005 | :31 | `README.md:5`, `docs/strategy.md:50`, `frontend/src/config/index.ts:41`, `frontend/scripts/networks.mjs:5` | match |
| tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` | :31, :84 | `frontend/scripts/networks.mjs:12`, `contracts/script/Deploy.s.sol:17`, `docs/deploy.md:3`, `docs/strategy.md:50` (identical checksum casing) | match |
| tUSD8 6 decimals | :31 | `contracts/src/MockERC20.sol:10`, `networks.mjs:11`, `docs/strategy.md:50`; app reads decimals from token (`viem.ts:36-43`), never hard-coded | match; doc's fixed `u64`/6dp diverges from the app rule |
| `evm_version="shanghai"` ("keep") | :31 | `contracts/foundry.toml:7` = `paris`; also `frontend/scripts/compile.mjs:17`, `deploy-lib.mjs:65`, `README.md:45`, `docs/deploy.md:5`. `docs/strategy.md:114` says foundry is `shanghai` (stale) | **mismatch**: repo deliberately targets `paris` (no PUSH0), a safe subset of Shanghai; the doc's "keep shanghai" would change the audited build |
| Seven weights 20/15/15/15/15/10/10 = 100 | :15 | `docs/strategy.md:26-32` UX 15, demo 10, docs 10, innovation 20, technical 15, utility 15, safety 15 | match (strategy.md:135 also flags the unweighted 8th criterion, consistent with research:19) |
| Gas token `tQDAY` 18 dp | :31 | `docs/strategy.md:50`, `networks.mjs:11`, `run.ts:22` say tQDAY; `config/index.ts:41` and `.env.example` say `AEV` | doc matches docs; **repo internally inconsistent** |
| Cooldown 86400 s | :87 | 72 h: `config/index.ts:43`, `rules.ts:35`, `PayeeRegistry.sol:31` | **mismatch** |
| Expiry == now is held | :104 | `SpritePayRouter.sol:140` and `rules.ts:29` use strict `>`; equal is valid | **mismatch** |
| "SvelteKit UI", `web/` | :7,:74,:112 | React + Vite in `frontend/` | **mismatch** |
| Existing contract caps unknown | :127 | enforced on-chain (`SpritePayRouter.sol:140-152`) | doc unaware |
| Compile target "shanghai/paris" | task item | Foundry, solc-js and docs all `paris`; the research doc only mentions shanghai | see evm row |

## 6. Time feasibility and what is overclaimed

Now 22:45 UTC; deadline 08:00 UTC: 9h15m. The doc's own plan (research:112-123) starts at 20:45 and has 05:00 as code freeze, i.e. 6h15m of build left, of which the repo repair (B1-B5) comes first and is not in the plan. Items it books as 45 minutes (research:117 "deploy Rust service and wire policy-client") need a host, DNS or origin, CORS, a Docker build and an async refactor of `reconcile`. Unresolved blockers it lists itself (research:127): deploy host, funded wallet, "Lord", DoraHacks form. Realistic: repair 1.5-2.5 h, one real testnet payment end to end plus README addresses and tx hashes 2 h, demo script and video 1 h, buffer. A Rust service does not fit without cutting the items the judges score (demo 10, docs 10).

Overclaimed in the doc, with a suggested honest phrase:
- "fail-closed" (research:7,43,54): "advisory pre-check; enforcement is the on-chain router".
- "tamper-evident audit record" (research:58): "hash-chained decision log; on-chain `Paid` events are the audit trail".
- "High safety / server-side enforcement" (research:43): policy runs on caller-supplied facts.
- "keeps keys out of Rust entirely" (research:7): true but trivially, nothing in Rust holds keys; the browser agent key in `localStorage` (`services.ts:52-53`) is the real key-custody question.
- "Same crate -> WASM/mobile/on-chain mirror" (research:43): roadmap only; an on-chain mirror already exists in Solidity.
- "Hits Safety 15 + Technical 15 + Innovation 20" (research:9): those are already carried by the router, registry and look-alike diff (`docs/strategy.md:26-32`); a Rust service adds a layer, not a criterion.
- "agent cannot overspend ... a compromised payer key bypasses off-chain policy" (research:126): false for the agent key.

## 7. Recommendation

**Order of work (smallest honest path):**
1. Repair the push (B1-B5), about 1.5-2.5 h: restore from `a18a681` as in section 4, keep the Lanner rename and screens, get `tsc`, `vitest` (including `server/**`), `npm run abi` and `forge test` green. Re-add the schedule and headers.
2. Deploy contracts (or confirm addresses), run one real tUSD8 payment on 44005, put addresses, commit and tx hashes in the README (`docs/strategy.md:120`, research:25 checklist).
3. Only then, if there are 3 or more hours of buffer, the slice below.

**Minimal viable Rust slice (GO only after step 1):**
- One crate `crates/lanner-policy`: a port of `decide`, `reconcile`'s running-spend loop and the router's pay guards as pure functions over integer minor units, times in milliseconds to match the app, boundaries copied from the router (`>` for expiry, `<` for recent-change).
- Golden fixtures: JSON generated from the TypeScript `decide`/router tests, committed under one `fixtures/` directory; Rust and TS both assert them. The TS suite stays the oracle.
- A `lanner-policy evaluate --file` CLI plus `proptest` for "never approved if any rule fails" and "no panic".
- Describe it as "a Rust reference implementation of the Lanner hold rules, differential-tested against the TypeScript rules and the router", plus a roadmap line for a WASM build of the same crate replacing `rules.ts` in the browser and the Vercel worker (single implementation, no network hop).
- Explicitly **not**: Axum service, audit chain, CORS/deploy work, `alloy`, any change to the signer path.
- Cost: about 3-4 h including fixtures; value: Technical quality and Ecosystem contribution, with no new failure mode.

**If the team insists on a service:** name the source of truth (section 2, R2), define outage = fall back to `rules.ts`, authenticate callers, drop the audit chain claim, and keep it advisory.

## 8. Checks run

- Inventory and tracer: `python3 skills/backend-first-principles/scripts/inventory.py /home/user/lanner`; `node tooling/dist/cli.js /home/user/lanner --no-install` (tooling installed in the skills clone only). Output: `docs/architecture/` (71 files, 484 functions, 0 routes, 0 endpoints, 58 dead, 192 unresolved because library calls were not resolved with `--no-install`). Blind spots found and recorded in FLOOR-PLAN.md: only `frontend/src` is indexed (tsconfig include), nested `<Route>` JSX and Vercel `export const GET = handler(...)` are not recognised as routes/endpoints.
- Supplementary run with `server` and `api` included, on a scratch copy: `docs/architecture/generated-server-scope/`.
- `node tooling/dist/cli.js check /home/user/lanner`: "No mismatches between hand-written claims and the generated index." (FLOOR-PLAN.md contains no claim the index can contradict; the index cannot test claims about the server because of the scope above.)
- `npx tsc --noEmit -p tsconfig.json` (18 errors), `npx vitest run` (4 failed, 100 passed). Chain, Foundry and deploy tests were not run (`forge` absent, no local EVM).
- Not verified: Aevum `eth_getLogs` limit, Vercel `handleSchedule` behaviour without a trigger, `rewrites` precedence, Anthropic SDK default timeout, model id `claude-opus-5-5` and beta flag at `server/intake.ts:14,51`.
