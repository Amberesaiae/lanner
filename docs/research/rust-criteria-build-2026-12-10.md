# Lanner (formerly SpritePay) — Rust Build vs Aevum Builder Challenge #1 / QDay Criteria

Research date: Thu 2026-12-10 ~20:42 UTC. Deadline: Fri 2026-12-11 08:00 UTC (~11h17m remained when the official page was read live). Verified facts are cited; everything else is labelled recommendation.

## Summary

**Recommendation (one architecture): a pure, deterministic Rust policy crate (`lanner-policy`, serde only — no Tokio, no alloy, no clock, no I/O) wrapped by one thin Rust binary (`lanner-app`) that serves an Axum HTTP API and a clap CLI/demo harness from the same code path. SvelteKit/TypeScript stays the consumer UI and the only signing/execution adapter (testnet wallet). Contracts unchanged. Rust decides approve/held with reasons and emits a hash-chained audit record; the human wallet signs only on `approved`; settlement is tUSD8 on Aevum 44005. alloy is an optional, feature-flagged, read-only verifier (chain id, token decimals/balance) — never a signer tonight.**

Why: this is the only route that simultaneously (a) is buildable/testable in one night, (b) visibly hits Safety 15 + Technical 15 + Innovation 20 sub-criteria (caps, expiry, revocation, audit, agentic mandate), (c) keeps keys out of Rust entirely, and (d) leaves a production path (same crate → WASM, mobile core, on-chain/smart-account enforcement later). WASM-in-browser is the fallback only if no server host is available; it demos well but a client-side policy is bypassable, so its safety claim is weaker. Do not build Rust mobile/WalletConnect, ERC-4337, x402, paymaster, or ERC-8004 tonight — QDay's own starter kit says none is officially supported/open for this challenge (see §3).

## Findings

### 1. Official criteria, weights, sub-criteria — verified

Weights (verified live, https://qday.io/builder-challenge, read 2026-12-10): Innovation and originality **20**, User experience and presentation **15**, Technical quality and platform integration **15**, Real-world utility **15**, Safety, trust and controls **15**, Clear well-structured demo **10**, Documentation **10** = 100 across seven criteria. This confirms the prior research exactly.

Sub-criteria (index, https://dorahacks.io/hackathon/qday/detail, page crawled 2026-11-13; starter kit says DoraHacks rules win over the kit): UX = intuitive/responsive, clear status, plain-language errors, compelling narrative. Demo = reliable reproducible end-to-end walkthrough incl. agent actions and edge cases; visible tx hashes/explorer links/state changes. Docs = README with architecture flowcharts, env vars, testnet addresses, reproduction steps; integration depth, API examples, constraints, roadmap. Innovation = non-derivative, **creative agentic mechanics**. Technical = **smart accounts, scoped session keys, spending limits, identity primitives**; clean tested code, retries, async confirmations, contract security. Utility = workflow fit, path to scale/monetisation/mainnet. Safety = **least privilege, session expiration, spend caps vs compromised keys/runaway spending/prompt injection; review/approval steps, instant revocation, privacy, verifiable on-chain audit trails**.

**Discrepancy to flag:** DoraHacks lists an 8th criterion, "Ecosystem contribution (reusable, open source)" (modular licensed code, reusable SDKs/templates), with no weights on that page; qday.io scores 7 criteria/100 with no ecosystem line. Treat ecosystem as either folded in or a tiebreak — a reusable, MIT/Apache-licensed policy crate + API docs covers it either way at near-zero cost. The starter kit's judging table (https://aevum-starter-kit.vercel.app/docs) matches the 7 qday.io criteria and adds: technical = "smart accounts, scoped sessions, budgets, expiry… retries, idempotency and async failures"; safety = "least-privilege sessions, budget caps, safe key storage, injection protection, audit trails, verifiable receipts, easy revoke".

Tracks include Invoice Payments, Confirmation of Payee, Native AI Assistants — Lanner's registered-payee + mandate policy sits squarely in all three; name the primary track (Invoice Payments / Confirmation of Payee) in the submission rather than claiming all.

### 2. Submission requirements — verified, one correction

From qday.io (verified live) + DoraHacks + starter kit (index): one complete stablecoin payment flow on Aevum Testnet; public GitHub repo, clean readable code, permissive licence (MIT/Apache-2.0), credit reused code; evidence of QDay infrastructure use (contracts on Aevum / QDay dapps); live deployment (working demo, prototype interface, or Docker image); documentation (problem, architecture, workflows, technologies); all settlement on Aevum (Base/other chain doesn't count); core code written in build window Nov 16–Dec 11, boilerplate/libraries allowed; test tokens only; deadlines firm; submit via DoraHacks by Dec 11 08:00 UTC, submit early (portal slows). Starter-kit checklist: repo public/logged-out accessible, no keys/.env in repo or history, stranger can run from README, demo link works without login, contract addresses + explorer links + exact deployed commit + sample tx hashes (explorer contract verification is broken, so addresses+commit substitute), all team members registered.

**Correction to prior context:** no primary page fetched says a demo *video* is a submission field. DoraHacks/qday.io say top 5 present a **3–5 minute live** demo on a video call Dec 15 06:00 UTC, and qday.io FAQ: pre-recorded video cannot replace live attendance. The DoraHacks submission form itself was not readable signed-out, so a video field may still exist there — record a ≤3-minute video anyway (it doubles as Demo-10 insurance and the live-demo rehearsal), but do not assume it substitutes for the live call or for a working demo link.

### 3. Chain/token and QDay-native features — verified, with conflicts

Verified across qday.io, starter kit, wiki FAQ (index, https://wiki.qday.info/guide/faq): Aevum Testnet chain **44005** (0xABE5), RPC `https://rpc-test.qday.info`, explorer `https://explorer-test.qday.info`, gas tQDAY 18dp, EVM **Shanghai** (Cancun opcodes revert `invalid opcode`; keep `evm_version="shanghai"`, anvil `--hardfork shanghai`), **tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals**, USDC-style EIP-2612 permit + EIP-3009, EIP-712 domain name `tUSD8` version `2`. Starter-kit operational facts: `eth_getLogs` >1,000 blocks fails (chunk it); kit scripts/relayer send **legacy type-0** txs; gasless = EIP-3009 `receiveWithAuthorization` + relayer (nonce bound to order, relayer rails: only that call/price, simulate first, 1h signature cap, rate limits, daily cap, in-memory limits don't survive serverless); anyone can pay any order any amount in the sample Checkout — never trust `isPaid` alone, compare amount, use unguessable order ids.

QDay-native features — **conflicting sources, resolve conservatively:**
- Wiki FAQ claims x402 facilitator, stablecoin paymaster, and agent wallets/session keys (ERC-4337 policy engine, caps/time locks) are "live on Aevum testnet", mainnet Q1 2027 — but in the same breath: step-by-step docs, contract addresses and endpoints "will be published"; official SDK `@qday-io/sdk` planned Q1 2027, not on npm; ERC-8004 documentation to follow. Wiki also lists a WebSocket RPC.
- Starter kit (challenge-specific, and it defers to DoraHacks) says the opposite for builders: ERC-8004 registry "still in internal testing and isn't open for this challenge" (keep name→address mapping in your own contract); account abstraction "isn't required… no officially supported bundler or paymaster… For budgets, limits, expiry and revoke, write them into your own contract. You can deploy your own ERC-4337 setup… but the team won't support or debug it"; "no public paymaster that takes tUSD8 yet" (gasless = relayer pays tQDAY); RPC HTTPS only, no WebSocket (poll).
- **Conclusion for tonight:** x402/paymaster/session-keys/ERC-8004 are not usable, documented, supported integration surfaces for this challenge. Emulating their *semantics* (scoped mandate, caps, expiry, revoke, audit) in Rust + existing contract is exactly what the starter kit directs, and is honest if labelled as such. Roadmap language may cite QDay's stated Q1 2027 mainnet payment network; present-tense integration claims may not.

### 4. Rust build routes compared (recommendation, grounded in cited sources)

| Route | Criteria impact | Tonight risk | Demo visibility | Safety | Production path |
|---|---|---|---|---|---|
| **Pure policy crate + Axum service + CLI (recommended)** | Safety/Technical/Innovation high; reusable crate = ecosystem; API = agentic surface | Low–med: one deploy + CORS | High: UI shows decision/reasons/audit; CLI fallback | High: server-side, fail-closed, no keys in Rust | Same crate → WASM/mobile/on-chain mirror |
| Pure crate + WASM in SvelteKit | Same logic, weaker enforcement story | Med: wasm-bindgen CLI/crate version must match exactly, SSR pitfalls | High, zero hosting | Low–med: client policy bypassable | Good (shared core) |
| Pure crate + CLI only | Technical/docs only | Lowest | Low: terminal, weak UX/Demo | Med (offline) | Good as harness, not product |
| Axum + alloy signing/relayer in Rust | Technical superficially high | High: key custody, nonce/gas/legacy-tx, retries | Med | Low tonight: hot key in new code | Real later with KMS/HSM |
| Rust mobile / WalletConnect / Leptos full-stack rewrite | UX risk, no criteria gain | Very high | Low | — | Later, if ever |
| Own ERC-4337 bundler/paymaster/session keys | Matches sub-criteria words | Very high, unsupported per kit | Low | Unproven | Post-hackathon |

Sources for route facts: Axum 0.8/Tokio/Tower current practice — thin handlers, explicit `AppState: Clone` (Arc), one `thiserror` error enum → `IntoResponse` with stable code/safe message, timeouts/body-limit/tracing/graceful shutdown from day one, test Router via `tower::ServiceExt::oneshot` without sockets (index, https://www.derar.dev/blog/rust-axum-tokio-production-services-2026). alloy: `ProviderBuilder::connect_http`, `sol! #[sol(rpc)]` generates typed contract calls, `.call()` vs `.send()` (index, https://docs.rs/alloy/1.0.11/alloy/contract/index.html); `PrivateKeySigner` local key, optional encrypted keystore feature, docs warn credential access exposes key material — do not log/disclose (index, https://docs.rs/alloy/latest/alloy/signers/local/index.html). WASM/SvelteKit: wasm-bindgen `--target web` needs no Vite plugin, dynamic `import()` in `onMount` keeps glue out of SSR bundle; bundler target needs vite-plugin-wasm/top-level-await which has Svelte 5 issues; CLI version must equal crate version (index, https://www.v10r.dev/docs/blueprint/architecture/wasm and https://www.webassembly-wasm.com/production-wasm-workloads-and-deployment/full-stack-frameworks-with-wasm/using-wasm-in-a-sveltekit-app/). ts-rs generates TS types from Rust structs/enums, serde-compatible, export via test (index, https://docs.rs/ts-rs/latest/ts_rs/). clap derive `Parser` (index, https://docs.rs:443/clap/4.1.0/i686-pc-windows-msvc/clap/_derive/_tutorial/index.html). cargo-fuzz/libFuzzer requires nightly (index, https://rust-fuzz.github.io/book/print.html) — hence proptest on stable tonight, fuzz target as stretch only.

### 5. Cross-cutting design decisions (recommendation)

- **Determinism/time:** `evaluate(policy, invoice, context, now_unix_seconds)` is pure; `now`, spent-today, registry snapshot are inputs, never read from clock/DB inside the crate. Same inputs → byte-identical decision + audit hash. All money is integer minor units (`u64`, 6dp; serialise as string in JSON to dodge JS number limits), `checked_add` everywhere, overflow = held. No floats anywhere. Addresses: validated `0x`+40-hex newtype, compared case-insensitively, stored lowercase. IDs: opaque strings, length-capped.
- **Fail closed, collect all reasons:** unknown payee, wallet mismatch, wallet changed inside cooldown, amount ≤0 or >per-invoice cap, spent+amount >daily cap, mandate expired/not-yet-valid, revoked, chain/token mismatch, malformed input → `held` (or 422 for malformed JSON, never `approved`). Return every applicable check with pass/fail so UI/demo can show the full picture; `primary_reason` by fixed precedence.
- **Signing boundary:** Rust never holds a payer key tonight. Approved → SvelteKit adapter prompts wallet / existing contract call; held → adapter must not construct a transaction (assert this in UI test/demo). If a relayer exists, it keeps starter-kit rails. Production: KMS/HSM or smart-account session key with on-chain caps; alloy keystore is testnet-only at most.
- **Serde/TS contract:** one source of truth in Rust; `#[serde(rename_all="camelCase")]`, tagged enums (`{"status":"approved"|"held"}`), `deny_unknown_fields` on requests, version field `schemaVersion: 1`. Generate TS with ts-rs in a test/export step and commit the bindings; if ts-rs fights the toolchain for >20 min, hand-write the 4 TS types + golden JSON fixtures shared by both test suites (fixtures are the contract). Amounts/timestamps as strings/numbers per above — document it.
- **Errors:** policy outcomes are data (200 + held), not HTTP errors. HTTP errors only for malformed/oversized/unauthenticated: `{error:{code,message,requestId}}`, stable codes, no internals leaked, full detail in tracing logs. No `unwrap/expect/panic` in handlers or policy crate.
- **Audit:** every evaluation returns an audit record: `auditId` (hash), `prevAuditHash` (server-side chain; genesis constant for CLI), canonical-JSON SHA-256 over inputs+decision+policy version, timestamp (server receipt time, separate from injected `now`), mandate/invoice/payee/amount, checks, decision, later `txHash` attached by UI/adapter callback or documented as explorer-linked manually. Server appends JSONL if `AUDIT_PATH` set; in-memory ring for `GET /v1/audit?limit=` in demo mode only. Hash-chained append-only logs are the standard tamper-evident pattern; keep secrets/PII out (index, https://owasp.github.io/APTS/standard/5_Auditability/Implementation_Guide.html). Call it "tamper-evident audit record", not "immutable/on-chain audit" unless a hash actually goes on-chain.
- **Service hardening (cheap, tonight):** `/healthz` + `/v1/version`; body limit 64KiB; 5s timeout; CORS allowlist = exact frontend origin from env (never `Any` in the submitted deployment); tracing JSON logs with request id, never log keys/signatures; graceful shutdown; config parsed once, fail fast; bind `0.0.0.0:$PORT`. No auth tonight only if evaluate is read-only/decision-only and rate-limited — say so in README; production needs API keys/mTLS per agent.
- **Deployment:** multi-stage Docker (cargo-chef or dummy-main dependency caching) → distroless/cc or debian-slim nonroot runtime; Axum is a long-running process — Fly/Railway/Render/VM all work, serverless does not suit it (index, https://www.irurueta.com/backend/axum/deployment.html). Docker image also independently satisfies "live deployment" deliverable wording. Pin Rust toolchain + `Cargo.lock`; commit both.
- **Observability tonight:** structured logs + health/version + audit endpoint is enough. Metrics/OpenTelemetry = roadmap line, not tonight.

### 6. Exact architecture, layout, API/data shapes (recommendation)

```
lanner/
  Cargo.toml                  # workspace, pinned deps
  rust-toolchain.toml
  crates/lanner-policy/       # pure: serde, serde_json, sha2 only. No tokio/alloy/clock/IO
    src/lib.rs  types.rs  evaluate.rs  audit.rs  error.rs
    tests/golden.rs  property.rs   fixtures/*.json (shared with TS)
  crates/lanner-app/          # bin: axum+tokio+tower-http, clap; alloy behind feature "chain-read"
    src/main.rs (serve|evaluate|demo|verify-chain)  routes.rs  state.rs  audit_store.rs
  web/                        # existing SvelteKit TS; src/lib/policy-client.ts, generated types
  contracts/                  # unchanged
  Dockerfile  README.md  docs/{architecture,api,demo-script,security}.md
```

Core types (JSON wire shape; Rust mirrors with newtypes):
```jsonc
// POST /v1/evaluate
{ "schemaVersion":1, "requestId":"req_…", "nowUnixSeconds":1765400000,
  "mandate":{ "mandateId":"mnd_…","payer":"0x…","chainId":44005,
    "token":"0x456569838f1d43009A91ebA4263147Afd7233483",
    "perInvoiceCapMinor":"5000000","dailyCapMinor":"20000000",
    "spentTodayMinor":"3000000","validFromUnixSeconds":…,"expiresAtUnixSeconds":…,
    "revoked":false,"walletChangeCooldownSeconds":86400 },
  "payee":{ "payeeId":"pay_…","displayName":"…","registeredWallet":"0x…",
    "walletChangedAtUnixSeconds":… /* or null */ },
  "invoice":{ "invoiceId":"inv_…","payeeId":"pay_…","payTo":"0x…",
    "amountMinor":"1250000","currency":"tUSD8" } }
// 200 →
{ "schemaVersion":1,"requestId":"req_…","decision":"approved"|"held",
  "primaryReason":null|"PAYEE_WALLET_RECENTLY_CHANGED"|"OVER_PER_INVOICE_CAP"|…,
  "checks":[{"code":"REGISTERED_PAYEE","passed":true,"detail":"…"}, …],
  "audit":{ "auditId":"sha256:…","prevAuditHash":"sha256:…|null",
    "policyVersion":"lanner-policy/0.1.0","evaluatedAtUnixSeconds":…,
    "inputsHash":"sha256:…","decision":"…" } }
```
Reason codes (closed enum): `UNREGISTERED_PAYEE, PAYEE_WALLET_MISMATCH, PAYEE_WALLET_RECENTLY_CHANGED, AMOUNT_NOT_POSITIVE, OVER_PER_INVOICE_CAP, OVER_DAILY_CAP, MANDATE_NOT_YET_VALID, MANDATE_EXPIRED, MANDATE_REVOKED, CHAIN_OR_TOKEN_MISMATCH, INVOICE_PAYEE_MISMATCH`. CLI: `lanner-app evaluate --file fixture.json`, `demo` runs the 4 golden scenarios and prints decisions+audit hashes, `verify-chain` (feature) prints chain id/decimals/balance via alloy read-only. Name it a **mandate/policy session**, not a cryptographic session key, in all copy.

### 7. Test matrix, demo script, documentation checklist

Tests (all must pass before freeze): unit per rule incl. boundaries (amount == cap passes, cap+1 held; wallet changed exactly at cooldown boundary — define and test; expiry == now held); golden fixtures (approved, wallet-changed held, over-cap held, revoked/expired held) asserted in Rust *and* TS client; proptest invariants: never approved if any check fails, approved ⇒ amount≤caps ∧ not expired/revoked ∧ payee match, determinism (evaluate twice = identical), no panic on arbitrary amounts/timestamps/addresses; Axum `oneshot` integration: health, approved, held, malformed JSON 422, oversized 413, CORS preflight; CLI demo smoke; existing contract tests unchanged; one real testnet tx + explorer link. Fuzzing: proptest covers tonight; cargo-fuzz target only if nightly already installed (30-min cap), else roadmap.

Demo (3–5 min live; same script for recorded backup): 0:00 problem — agent/human paying invoices, payee-wallet swap fraud + runaway spend. 0:30 mandate shown: registered payee, caps, expiry, revoke. 1:00 approved invoice → Rust checks all pass → wallet signs → tUSD8 tx → explorer. 2:00 held: payee wallet changed 1h ago (or over cap) → held with plain-language reason, **no signature prompt**, audit record shown. 3:00 revoke mandate → same invoice now held `MANDATE_REVOKED`. 3:30 audit trail + architecture one-liner + honest limits/roadmap (on-chain caps/smart accounts when QDay tooling opens). Pre-stage funded wallet, second browser profile, recorded backup, tx hashes in README in case testnet stalls.

Docs checklist: README (problem, track, 60-second run, architecture diagram, criteria map table, addresses/commit/tx hashes, env vars, demo link, licence/credits, honest limitations); `docs/api.md` (evaluate request/response, reason codes, curl examples); `docs/security.md` (threat model: wallet-swap, prompt injection, compromised agent; what Rust does/doesn't enforce; key custody); `docs/demo-script.md`; roadmap (production: DB-backed spent-today with idempotency, auth per agent, on-chain/smart-account enforcement, x402/paymaster/ERC-8004 when QDay publishes endpoints, WASM/mobile reuse of crate).

### 8. Hour-by-hour tonight (Thu 20:45 → Fri 08:00 UTC), what not to build, claims, blockers

Assumes existing SvelteKit UI + contracts + funded testnet wallet; if any assumption is false, cut alloy/CLI polish first, never tests/demo/submission buffer.
- 20:45–21:15 Freeze scope; confirm deploy host for Axum + frontend origin; create workspace skeleton, fixtures first.
- 21:15–23:00 `lanner-policy`: types, evaluate, reasons, audit hash; unit tests as you go.
- 23:00–23:45 Golden fixtures + proptest; TS types (ts-rs attempt capped 20 min, else hand-written + fixtures).
- 23:45–00:45 Axum routes/health/CORS/limits/tracing + oneshot tests; CLI evaluate/demo.
- 00:45–01:30 Deploy Rust service (Docker) + wire SvelteKit policy-client; approved→sign, held→no prompt.
- 01:30–02:15 End-to-end on Aevum: approved tx, held case, revoke case; capture hashes/screenshots. (Optional alloy verify-chain only if ahead.)
- 02:15–03:15 README/docs/api/security/demo-script; criteria map; licence/credits; secrets sweep of repo+history.
- 03:15–04:00 Record demo video; rehearse live script; logged-out check of repo + demo link.
- 04:00–05:00 Buffer/fixes only. **Code freeze 05:00.**
- 05:00–06:30 Submit on DoraHacks (early; portal slows), verify every field/link, team members listed.
- 06:30–08:00 Contingency only; no new features. Sleep before Dec 15 demo prep if top-5.

**Do not build tonight:** Rust signing/relayer/hot keys; ERC-4337 bundler/paymaster; x402 facilitator/client; ERC-8004 registration; Rust mobile/WalletConnect/Leptos rewrite; DB/auth/multi-tenancy; contract changes (unless a held-flow bypass is found); mainnet anything.
**Claims not to make:** "QDay-native session keys/paymaster/x402/ERC-8004 integrated"; "gasless in tUSD8"; "on-chain/immutable audit" (unless true); "post-quantum secure" for Lanner itself; "production-ready/audited/custodial"; "agent cannot overspend" without the qualifier "through Lanner's adapter, under this mandate" (a compromised payer key bypasses off-chain policy — state it; that's the honest Safety story and the roadmap to on-chain caps).
**Unresolved blockers (need owner confirmation):** deployment host/account for the Axum service and its public URL/CORS origin; "Lord" blocker as named in the mission — identity/role not in sources, cannot verify; whether existing contract enforces any caps/registry on-chain (changes safety copy); funded wallet + tUSD8/tQDAY balances for demo txs; DoraHacks form fields (video required?) and team registration completeness; Rust toolchain availability/version on the build machine (ts-rs MSRV 1.88 per docs.rs index).

## Could not verify
- DoraHacks submission-form fields signed-out (video requirement, exact field list); DoraHacks page index crawl was 2026-11-13, weights taken from live qday.io instead.
- Whether x402/paymaster/session-key endpoints exist anywhere usable: wiki says live-but-undocumented, starter kit says unsupported/not open — no addresses/endpoints found in primary sources.
- WebSocket RPC: wiki lists `wss://rpc-test.qday.info`, starter kit says HTTPS only/no WS. Plan on HTTPS polling.
- Existing Lanner contract/UI state, deployment host, "Lord" blocker, wallet funding — not in mission sources; schedule assumes them ready.
- Exact current crate versions beyond indexed docs (axum 0.8.x per Nov-2026 source; alloy 1.x docs) — pin in Cargo.lock at build time.

## Sources
- verified live 2026-12-10: https://qday.io/builder-challenge
- index 2026-12-10: https://dorahacks.io/hackathon/qday/detail ; https://aevum-starter-kit.vercel.app/docs ; https://wiki.qday.info/guide/faq
- index (Rust practice): https://www.derar.dev/blog/rust-axum-tokio-production-services-2026 ; https://docs.rs/alloy/1.0.11/alloy/contract/index.html ; https://docs.rs/alloy/latest/alloy/signers/local/index.html ; https://docs.rs/ts-rs/latest/ts_rs/ ; https://www.v10r.dev/docs/blueprint/architecture/wasm ; https://www.webassembly-wasm.com/production-wasm-workloads-and-deployment/full-stack-frameworks-with-wasm/using-wasm-in-a-sveltekit-app/ ; https://rust-fuzz.github.io/book/print.html ; https://www.irurueta.com/backend/axum/deployment.html ; https://owasp.github.io/APTS/standard/5_Auditability/Implementation_Guide.html
