# Lanner on Cloudflare (menamber25 account)

Live: **https://lanner.nora-gh.workers.dev**
Account: Menamber25@gmail.com — `1b4bfa61b77648c5bb6ad2dfc6f29b69`
No Vercel. No custom domain (this account has no zones; `workers.dev` is the route).

## Architecture

```
browser ──► Worker `lanner` ──► Static Assets (Vite dist, SPA fallback)
                 │  ├─ POST /api/decide       deterministic policy decision
                 │  ├─ POST /api/router-guard on-chain router guard mirror
                 │  ├─ GET  /api/audit        hash-chained audit log
                 │  └─ GET  /api/healthz
                 ├─ D1 `lanner` (bb111dff-6742-4916-a1b0-9b2fa727fd3e) — audit_log
                 └─ R2 `lanner-media` — art / media
```

## Why this shape

- **Axum cannot run on Workers.** Axum is a Tokio HTTP server; Workers is a
  V8 isolate runtime with no TCP listener. The Axum server in `crates/`
  stays as the local/CLI reference (`lanner-policy evaluate --file …`).
- The policy logic does not need Axum. `crates/lanner-policy` is a pure
  crate (serde only, no Tokio, no I/O), so it compiles to
  `wasm32-unknown-unknown` and runs inside a Worker.
- **Current state (checked 11 Dec, 03:10 UTC):** `worker/src/index.ts` now imports the WASM build
  (`worker/src/policy-wasm.ts` → `worker/wasm/policy.wasm`), but the Worker live at
  lanner.nora-gh.workers.dev was uploaded before that and still answers `POST /api/decide {}` with
  a 200 decision (the WASM build returns 400 `invalid input`). Redeploy to make the live Worker
  match the source. Before the WASM switch, the Worker ran `worker/src/policy.ts`, a
  TypeScript port of `crates/lanner-policy/src/lib.rs` (`decide` +
  `router_guard`, same checks, same order, same reason strings; amounts are
  decimal strings / BigInt, times are ms). It is verified by 10 decision
  cases + router-guard cases (see `worker/src/policy.ts` header). The WASM
  build of the Rust crate is the follow-up that replaces `policy.ts` — the
  endpoint shapes stay identical, so the frontend does not change.
- **Signing stays client-side.** The Worker never holds a private key and
  never signs. Payments are signed by the user's wallet (ConnectKit) or by
  signed intents; the Worker only *decides* and *audits*. The old Vercel
  scheduled agent (`frontend/api/agent/run.ts`, hot `AGENT_PRIVATE_KEY`) is
  **not** ported to Workers — a scheduled run that pays would need a key,
  which must not live in a Worker. If scheduled runs return, they belong in
  a key-holding service (KMS signer), not here.

## Resources (created 2026-12-11)

| Resource | Name | ID / location |
|---|---|---|
| Worker | `lanner` | `lanner.nora-gh.workers.dev` |
| D1 | `lanner` | `bb111dff-6742-4916-a1b0-9b2fa727fd3e` |
| R2 | `lanner-media` | ENAM, Standard |

Migrations: `worker/migrations/0001_audit.sql` (`audit_log`, hash-chained).

## API

- `GET /api/healthz` → `{ ok: true, service: "lanner", time }`
- `POST /api/decide` — body is a `DecideInput` (same shape as the Rust
  crate: `now`, `recentChangeMs`, `paused`, `intent {maxPerInvoice,
  maxPerDay, expiry}`, `registered`, `payoutWallet`, `recovery`,
  `claimedWallet`, `history[]`, `paidBefore`, `amount`, `spentToday`,
  `balance`, `allowance`; amounts as decimal strings). Returns
  `{ pay: true }` or `{ pay: false, reason }`. Reason strings are
  kebab-case: `agent-inactive`, `unregistered`, `funds`,
  `recovery-pending`, `wallet-mismatch`, `recent-change`, `new-payee`,
  `over-limit`, `daily-cap`. Every call is appended to `audit_log`.
- `POST /api/router-guard` — body is a `RouterInput`; returns
  `{ ok: true }` or `{ ok: false, error }` (same guard order as
  `SpritePayRouter.pay`).
- `GET /api/audit?limit=20` — recent audit rows, newest first.

Decision order (`decide`): agent-inactive → unregistered → funds →
recovery-pending → wallet-mismatch → recent-change → new-payee →
over-limit → daily-cap → pay.

## Env / secrets

Set via the Cloudflare API (never in this repo):

| Secret | Purpose |
|---|---|
| `SESSION_SECRET` | session signing (when auth lands) |
| `ANTHROPIC_API_KEY` | intake only |

Never set: `AGENT_PRIVATE_KEY`, `DEPLOYER_PRIVATE_KEY` — testnet deploy keys
stay on the deployer's machine; the Worker never signs.

Frontend chain-mode env (Vite, build time): `VITE_RPC_URL`,
`VITE_TOKEN_ADDRESS`, `VITE_ROUTER_ADDRESS`, `VITE_PAYEE_REGISTRY_ADDRESS`.
The contracts are deployed and verified on Aevum Testnet; the addresses are in
`deployments/44005.json`. Chain mode needs those values set at build time;
demo mode needs nothing.

## Deploy / run

```bash
# 1. Build the UI (from repo root; needs the merged main tree)
npm --prefix frontend run build        # -> frontend/dist

# 2. Build the policy WASM (follow-up; replaces worker/src/policy.ts)
#    cargo + wasm-pack, target wasm32-unknown-unknown, from crates/lanner-policy

# 3. Deploy the Worker (script + assets) via the Cloudflare API using the
#    custom.cloudflare-jingo token — see worker/src/index.ts for the entrypoint
#    and worker/wrangler.toml for bindings. No Wrangler in this repo's flow.
#    Script: worker/scripts/deploy-assets.py — builds the manifest, uploads
#    frontend/dist via the Direct Uploads flow, and redeploys the script with
#    the assets JWT + SPA config. Run from the repo root:
#      python3 worker/scripts/deploy-assets.py
#    It needs frontend/dist built (step 1) and worker/dist/index.js +
#    worker/dist/policy.js — the type-stripped modules of worker/src/*.ts.
#    Deployment 7abbf67b (2026-12-11) serves the UI live; /api/* still works.
#    The deploy script's DIST/WORKER_DIST paths are env-overridable.

# 4. Apply D1 migrations
#    POST /accounts/<acct>/d1/database/<db-id>/query
#    { "sql": "<contents of worker/migrations/0001_audit.sql>" }
```

Verify after deploy:

```bash
curl https://lanner.nora-gh.workers.dev/api/healthz
curl -X POST https://lanner.nora-gh.workers.dev/api/decide \
  -H 'content-type: application/json' -d '{ ...DecideInput... }'
```

## What is NOT here (yet)

- Static UI assets: **served live since 2026-12-11** — `frontend/dist`
  (merged main 6c6c05c, `npm run build`) uploaded as Worker assets,
  deployment `7abbf67b`, 235 files. `/` serves the Lanner UI (Welcome /
  onboarding), `/api/*` still answers, SPA fallback returns `index.html`.
  Re-deploy after any frontend change with `worker/scripts/deploy-assets.py`.
- WASM policy build (replaces `policy.ts`, same endpoint shapes).
- Scheduled agent runs (see "Signing stays client-side" above).
- Custom domain (needs a zone on this account first).
