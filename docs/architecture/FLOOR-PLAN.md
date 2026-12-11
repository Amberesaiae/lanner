# Lanner floor plan

Hand-written map for a new teammate. Method: backend-first-principles "Map" mode. Index: `docs/architecture/code/SUMMARY.md` (tracer output, 71 files, 484 functions). Every claim below is `file:line` against the tree at HEAD `0c4d21b` plus the uncommitted screen edits. Status words: VERIFIED = read in code; UNVERIFIED = inferred.

**Read this first.** HEAD is a hybrid. Commit `8081171` (2026-12-10 20:48, "push current frontend") overlaid an old copy of the frontend on top of newer work. The server, the contracts and parts of the app describe one version of the system; `ports/`, `adapters/chain/`, `config/`, `tsconfig.json`, `vercel.json` and `package.json` describe an older one. Sections marked **[BROKEN AT HEAD]** below are wired in code but cannot run. Details: `docs/review/rust-push-review.md` section "Root cause".

## 1. Rooms

| Room | What lives there | Anchor |
|---|---|---|
| Contracts (Solidity 0.8.24, `paris`) | `PayeeRegistry` (who gets paid; rotate by current-wallet signature, 72 h vetoable recovery), `SpritePayRouter` (`pay` has no destination; caps, expiry, pause, approved payees, one payment per invoice), `IdentityRegistry` (ERC-8004-style agent id), `MockERC20` (tests only) | `contracts/src/PayeeRegistry.sol:10,31`, `contracts/src/SpritePayRouter.sol:16,135`, `contracts/src/IdentityRegistry.sol:8`, `contracts/foundry.toml:7` |
| Domain (pure TS) | Hold rules `decide`, `reconcile` over all invoices, amounts, intake email rules, notices | `frontend/src/domain/rules.ts:27`, `frontend/src/domain/engine.ts:33`, `frontend/src/domain/intake.ts:109` |
| Ports | `ChainPort`, `Repository` interfaces | `frontend/src/ports/chain.ts:17`, `frontend/src/ports/repository.ts:4` |
| Chain adapters | `ViemChain` (real contracts), `DemoChain` over `SimulatedLedger` (demo), wallet backends `InjectedWallet`, `LocalKeyWallet`, `WagmiWallet`; one conformance suite runs on both | `frontend/src/adapters/chain/viem.ts:53`, `frontend/src/adapters/chain/demo.ts:23`, `frontend/src/adapters/chain/ledger.ts:21`, `frontend/src/adapters/chain/wallets.ts:36`, `frontend/src/adapters/chain/wallets.ts:100`, `frontend/src/adapters/chain/connectkit.tsx:21`, `frontend/src/adapters/chain/conformance.ts:35` |
| Repo adapters | `LocalRepository` (localStorage), `RemoteRepository` (`/api/business`), `codec` | `frontend/src/adapters/repo/local.ts:19`, `frontend/src/adapters/repo/remote.ts:10`, `frontend/src/adapters/repo/codec.ts:7` |
| Intake adapter | Optional call to `/api/intake` | `frontend/src/adapters/intake/model.ts:8` |
| App state | `AppProvider` holds snapshot + chain view, runs the browser agent loop, polls | `frontend/src/state/app.tsx:96,115,186` |
| Agent cycle | Shared read, sync, judge, dry-run, pay pass. Used by the server worker only | `frontend/src/agent/cycle.ts:70`, imported by `frontend/server/agent/worker.ts:1` |
| Screens | Welcome, Setup, Home, Invoices, Review, Sent, Agent, Receipts, Payee pages (Invite, Tracker, Paid, PayEntry), PublicReceipt | `frontend/src/App.tsx:37-53` |
| Server (Vercel Functions, `frontend/api/`) | auth (SIWE), business store, intake, report, health, agent info, scheduled agent run | `frontend/api/*.ts` |
| Server libs | `session`, `auth`, `store`, `db` (pg + migrations), `http` (handler, rate limit), `intake` (Claude), `agent/worker`, `agent/signer` | `frontend/server/*.ts` |
| Docs / design | threat model, audit scope, production runbook, strategy; design canvases and illustration proofs | `docs/threat-model.md`, `docs/audit-scope.md`, `docs/production.md`, `docs/strategy.md`, `design/` |

## 2. Who calls whom

```
frontend/src/main.tsx:7 -> frontend/src/boot.tsx:13 parseConfig -> frontend/src/boot.tsx:14 createServices (frontend/src/services.ts:32)
   source=demo : createDemo  (frontend/src/services.ts:66)  DemoChain+SimulatedLedger, agent = chain.actAs(...)
   source=chain: createChain (frontend/src/services.ts:36)  ViemChain(InjectedWallet) + agent ViemChain(LocalKeyWallet)
frontend/src/App.tsx:58 AppProvider(services) -> screens -> useApp() -> state/app.tsx
   frontend/src/state/app.tsx:115 doRefresh: read chain -> reconcile (frontend/src/domain/engine.ts:33) -> decide (frontend/src/domain/rules.ts:27)
                      -> agent.simulatePay -> agent.pay (browser agent)
Vercel Schedule -> frontend/api/agent/run.ts:15 -> frontend/server/agent/worker.ts:39 runAgentOnce
   -> loadBusiness/saveBusiness (server/store.ts) + frontend/src/agent/cycle.ts:70 runCycle -> ChainPort(viem)
Browser -> /api/auth/* , /api/business -> server/{auth,session,store,db}
```

The agent loop exists twice: `frontend/src/state/app.tsx:115-171` (browser) and `frontend/src/agent/cycle.ts:70-119` (server). The comment at `frontend/src/agent/cycle.ts:64` says they are shared; at HEAD they are not (`state/app.tsx` does not import `cycle.ts`, VERIFIED by grep). The copies already differ: only `frontend/src/agent/cycle.ts:58` reads `isApprovedPayee`.

## 3. Where state lives

| State | Store | Anchor |
|---|---|---|
| Money, payee wallets, intent, pause, spend, paid invoice ids | Chain (source of truth) | `contracts/src/SpritePayRouter.sol:52-56`, `contracts/src/PayeeRegistry.sol:69-70` |
| Demo mode: simulated chain + app data | `localStorage` keys `<storageKey>.ledger/.scenario/.snapshot` | `frontend/src/services.ts:73,75,121`, `frontend/src/config/index.ts:131` |
| Chain mode, app data (names, invoices) | `localStorage` `<storageKey>.snapshot` via `LocalRepository` | `frontend/src/services.ts:45`, `frontend/src/adapters/repo/local.ts:19` |
| Chain mode, browser agent private key | `localStorage` `<storageKey>.agentKey` | `frontend/src/services.ts:51-53` |
| Server DB (Postgres): businesses, invoices, nonces, audit_log, leases, runs | `frontend/server/db.ts:38-87` | reachable only through `/api/*`; no client wiring at HEAD (`RemoteRepository` is never constructed, see section 7) |
| Server session | Stateless HMAC cookie `sp_session`, 7 days | `frontend/server/session.ts:7-8,20` |
| Server agent key | env `AGENT_PRIVATE_KEY`, or a `RemoteSigner` (KMS) | `frontend/server/agent/signer.ts:14,50` |

## 4. Trust boundaries

- The only enforcement that survives a compromised browser or agent is the contracts. The router has no destination parameter (`contracts/src/SpritePayRouter.sol:135`), agents may pay only approved payees (`:145`), caps and expiry apply to the owner too (`:140-152`), anyone can pause/clear (`:79,95`).
- Off-chain rules are advisory: `decide` (`frontend/src/domain/rules.ts:27-39`) produces holds the router does not know about (`recent-change`, `wallet-mismatch`, `new-payee` in TS; the router enforces only registered, approved, caps, expiry, pause, paid-once).
- What the agent can do: call `pay` for invoices the owner's intent covers. What it cannot: choose a destination, exceed caps, pay unapproved payees, outlive `expiry`. It holds gas only (`frontend/src/agent/cycle.ts:55`).
- Keys: owner key stays in the wallet (`InjectedWallet`, `frontend/src/adapters/chain/wallets.ts:36`). Browser agent key is in `localStorage` (`frontend/src/services.ts:52-53`), readable by any script on the origin; the CSP that mitigated this was dropped from `vercel.json` (section 7). Server agent key is a Vercel env var (`frontend/server/agent/signer.ts:50`).
- Server trust: identity = SIWE session cookie (`frontend/server/auth.ts:28-41`); ownership = `session.address` is the only owner key (`frontend/api/business.ts:9,21`). `/api/intake` has no session (`frontend/api/intake.ts:9`).
- Intake: model output is untrusted, merged under rules (`frontend/server/intake.ts:5-12`, `frontend/src/domain/intake.ts:135`).

## 5. Entry points

UI routes (`frontend/src/App.tsx`): `/` :37, `/welcome` :38, `/setup` :39, `/home` :41, `/invoices` :42, `/invoices/:id` :43, `/sent/:id` :44, `/agent` :45, `/receipts` :46, `/pay` :48, `/pay/:id` :49, `/pay/:id/status` :50, `/pay/:id/paid` :51, `/receipt/:hash` :52. The tracer reports `routes 0` because nested `<Route>` JSX is not understood (UNVERIFIED by tracer, VERIFIED by reading).

HTTP (Vercel file routes, UNVERIFIED by tracer: `endpoints.md` is empty because exports are `export const GET = handler(...)`):

| Endpoint | Auth | File |
|---|---|---|
| `POST /api/auth/nonce` | none, 20/min/IP | `frontend/api/auth/nonce.ts:6` |
| `POST /api/auth/verify` | SIWE signature | `frontend/api/auth/verify.ts:8` |
| `GET/DELETE /api/auth/session` | cookie | `frontend/api/auth/session.ts:5,9` |
| `GET/PUT /api/business` | cookie, same-origin on PUT | `frontend/api/business.ts:7,14` |
| `POST /api/intake` | none, 10/min/IP, needs `ANTHROPIC_API_KEY` | `frontend/api/intake.ts:9` |
| `POST /api/report` | none, 30/min/IP | `frontend/api/report.ts:5` |
| `GET /api/health` | none | `frontend/api/health.ts:5` |
| `GET /api/agent/info` | none, returns agent public address | `frontend/api/agent/info.ts:5` |
| `POST /api/agent/run` | platform schedule only (`handleSchedule`) | `frontend/api/agent/run.ts:15` |

Scheduled: `*/15 * * * *` was in `vercel.json` at `70b02c0`; **absent at HEAD** (`frontend/vercel.json:1`). Client timers: `frontend/src/state/app.tsx:207`, `frontend/src/state/invite.ts:48` (the tracer's two `scheduled-job` entries, `entry-points.md`).

## 6. Dead, unreachable or orphaned (index plus reading)

The tracer's `dead` list is mostly callbacks and class methods it cannot follow (58 entries); only these are real orphans:

- `RemoteRepository` and the whole account/DB path: nothing constructs it (`grep RemoteRepository` hits only its own file). `frontend/src/services.ts:45` always uses `LocalRepository`.
- `frontend/src/adapters/repo/local.ts:7-17` duplicates `frontend/src/adapters/repo/codec.ts:4-16` (index: both `replacer`/`reviver` dead).
- `frontend/src/adapters/intake/model.ts:8` `extractWithModel`: no caller, so `/api/intake` has no client at HEAD (the config flag `intakeApi` was removed, `config/index.ts`).
- `adapters/chain/connectkit.tsx` (`WagmiWallet`, `createConnectKit`): not referenced from `services.ts`.
- `frontend/src/lib/report.ts:15` `installErrorReporting`: no caller (call removed from `main.tsx` by `8081171`), so `/api/report` receives nothing.
- `agent/cycle.ts` is test-only/unresolved for the browser; only the worker uses it.
- Superseded docs: `docs/screens.md`, `docs/flows.md`, `docs/features.md` (`README.md:57`).
- Tracer scope: `frontend/tsconfig.json:15` includes only `src`, so the stock run did not index `server/` or `api/`. A supplementary trace with `server` and `api` included is in `docs/architecture/generated-server-scope/` (94 files, 575 functions).

## 7. Known contradictions with the docs (CONTRADICTION rows)

- `README.md:82` claims 132 tests; `npx vitest run` at HEAD runs 104 (`frontend/vitest.config.ts:8` no longer includes `server/**`).
- `docs/architecture.md:48` says `VITE_AGENT_MODE=browser`; `config/index.ts` no longer defines `agentMode` (`frontend/src/services.ts:46` still reads it).
- `docs/strategy.md:114` says `foundry.toml` is `shanghai`; `contracts/foundry.toml:7` is `paris`.
- `frontend/server/api.test.ts`, `backend.test.ts`, `intake.test.ts` exist but are not run, and `pg`, `@anthropic-ai/sdk`, `@vercel/schedules`, `@electric-sql/pglite` are not in `frontend/package.json:16-40`.

Check: `node tooling/dist/cli.js check /home/user/lanner` reports no mismatches between this file and the index.
