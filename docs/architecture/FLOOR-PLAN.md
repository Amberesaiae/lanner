# Lanner floor plan

A map for a new teammate: where each part lives, who calls whom, where state is kept and where the trust boundaries are. The system diagram and component table are in [`docs/architecture.md`](../architecture.md).

## 1. Rooms

| Room | What lives there | Start reading at |
|---|---|---|
| Contracts (Solidity 0.8.24, `paris`) | `PayeeRegistry`, `LannerRouter`, `IdentityRegistry` (deployed on Aevum 44005); `PayeeProofs` (ML-DSA-65 anchor) and `LannerRouterV2` (`payTo`) in source, not deployed | `contracts/src/`, `deployments/44005.json`, `contracts/test/` |
| Rust engine | 15 crates: types, policy (+ wasm), domain, abi, chain, agent, store, pq (+ wasm), intake, auth, server, verify, cli | `Cargo.toml`, `crates/lanner-cli/src/main.rs` |
| Agent | One pass: read, reconcile, pending check, dry run, scoped sign, confirm | `crates/lanner-agent/src/once.rs`, `cycle.rs`, `signer.rs` |
| Post-quantum payee confirmation | ML-DSA-65 (FIPS 204) statement, sign, verify; browser build | `crates/lanner-pq/src/lib.rs`, `crates/lanner-pq-wasm`, `frontend/src/pq/` |
| Intake | Supplier email → invoice draft; Groq `openai/gpt-oss-120b`, one Gemini retry | `crates/lanner-intake/src/lib.rs`, `worker/src/intake.ts` |
| Cloudflare Worker | Static app, `/api/decide`, `/api/router-guard`, `/api/audit`, `/api/healthz`; D1 audit log, R2 media | `worker/src/index.ts`, `worker/wrangler.toml`, `docs/cloudflare.md` |
| Frontend | React app: owner, payee, receipt and `/contracts` screens; demo and chain modes | `frontend/src/App.tsx`, `frontend/src/services.ts`, `frontend/src/state/app.tsx` |
| Frontend domain | TypeScript hold rules and reconcile, parity-tested against the Rust crates | `frontend/src/domain/rules.ts`, `engine.ts` |
| Proof and tooling | On-chain proof script and log, parity harness | `scripts/aevum-proof.sh`, `docs/aevum-proof.tsv`, `parity/` |

## 2. Who calls whom

```
lanner agent run-once (lanner-cli)
  -> lanner-agent: read view (lanner-chain over lanner-abi, JSON-RPC to rpc-test.qday.info)
  -> lanner-domain reconcile -> lanner-policy decide        (held invoices stop here)
  -> lanner-store pending_payments check                    (no double pay after a crash)
  -> AgentSigner.simulate_pay -> abort if the registered wallet moved
  -> AgentSigner.send_pay -> LannerRouter.pay -> PayeeRegistry.payoutWalletOf -> tUSD8.transferFrom

Browser (frontend/src/main.tsx -> boot.tsx -> services.ts)
  demo : DemoChain over SimulatedLedger
  chain: ViemChain(owner wallet) + ViemChain(browser agent key)
  AppProvider loop: read chain -> reconcile -> decide -> simulatePay -> pay

Worker (worker/src/index.ts)
  /api/decide, /api/router-guard -> policy.ts -> D1 audit_log (hash-chained)

lanner-server (Axum, local and Docker)
  same routes as the Worker + /api/intake -> lanner-intake -> Groq, then Gemini

lanner pq keygen | sign | verify (lanner-cli -> lanner-pq)
  verify recomputes the statement from PayeeRegistry facts and checks the ML-DSA-65 signature
```

## 3. Where state lives

| State | Store |
|---|---|
| Money, payout wallets, intents, pause, daily spend, paid invoice ids | Aevum chain (source of truth) |
| PQ anchors (key hash, statement hash) | `PayeeProofs` once deployed; simulated in the demo |
| Demo mode ledger and app data | Browser `localStorage` (`lanner.*` keys; old `spritepay.*` keys are migrated once) |
| Browser agent key, PQ secret seeds | Browser `localStorage`, this device only |
| Policy decisions | Worker: D1 `audit_log`; local: SQLite via `lanner-store` |
| Rust agent in-flight payments | SQLite `pending_payments` |

## 4. Trust boundaries

- **Contracts are the only enforcement that survives a compromise.** `pay` has no destination; caps, expiry, pause, approved payees and replay protection are on-chain.
- **Off-chain rules are stricter but advisory.** They also hold first-time payees, recently changed wallets and wallet mismatches.
- **The agent key is scoped.** `AgentSigner` refuses every write except `pay` and its own `register_agent`. The Worker holds no signing key.
- **The model is untrusted.** Intake returns a JSON draft only; unknown keys are stripped and the rules run on top.
- **Post-quantum evidence is additive.** An ML-DSA-65 confirmation strengthens the registry's payout wallet; it never replaces the on-chain checks.

## 5. Not live yet

- `PayeeProofs` and `LannerRouterV2` are not deployed (`docs/plan/V2-DEPLOY.md`).
- The Worker has an intake handler (`worker/src/intake.ts`) and a WASM policy drop-in (`worker/src/policy-wasm.ts`) that `index.ts` does not route yet.
- The live demo runs in demo mode; real on-chain runs are recorded in `docs/aevum-proof.tsv`.
