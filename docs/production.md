# Production runbook

What runs where, how to launch, how to operate, what to do when something breaks.

## Architecture in production

```mermaid
flowchart LR
  user[Owner / payee browser] -->|HTTPS| app[Vercel: static app + /api functions]
  app -->|SIWE session| api[/api/business · /api/auth/*/]
  api --> db[(Postgres: businesses, invoices, audit_log)]
  sched[Vercel Schedule: payables-agent, every 15 min] --> worker[/api/agent/run (private)/]
  worker --> db
  worker -->|agent key: env or KMS| chain[(Aevum: Router · Registry · Identity)]
  user -->|wallet| chain
```

| Piece | Where | Setting |
|---|---|---|
| App | Vercel, root `frontend` | `VITE_DATA_SOURCE=chain`, contract addresses, `VITE_DATA_STORE=remote`, `VITE_AGENT_MODE=server`, `VITE_ERROR_REPORTS=1` |
| Accounts | `/api/auth/*`: Sign-In with Ethereum, HttpOnly session cookie | `SESSION_SECRET`, `APP_DOMAIN`, `CHAIN_ID`, `RPC_URL` |
| Data | Postgres (any provider); tables created and migrated on first request | `DATABASE_URL` |
| Agent | `api/agent/run`, a private scheduled function | `AGENT_PRIVATE_KEY` or a KMS `RemoteSigner`, contract addresses, `AGENT_GAS_MIN` |
| Email intake (optional) | `/api/intake` | `ANTHROPIC_API_KEY`, `VITE_INTAKE_API=/api/intake` |

## Launch checklist

**Contracts**
- [ ] Audit complete; findings F-1 to F-4 in [`audit-scope.md`](audit-scope.md) resolved or accepted in writing.
- [ ] Deployed with `npm run deploy` (or Foundry), verified on the explorer, addresses recorded in `deployments/<chainId>.json`.
- [ ] `npm run test:chain` passes against the audited source.

**Keys**
- [ ] Deployer key: offline after deploy; holds nothing.
- [ ] Agent key: in a KMS (preferred) or as an encrypted environment variable, never in a repository or a chat. Funded with gas only; it never holds tUSD8.
- [ ] `SESSION_SECRET`: 32+ random bytes, set per environment, rotation tested (it signs everyone out).

**Platform**
- [ ] `DATABASE_URL` points to a managed Postgres with daily backups and point-in-time recovery; a restore has been tested once.
- [ ] Vercel deployment protection is set for the audience (public for production, protected previews).
- [ ] Custom domain set; `APP_DOMAIN` equals it exactly (sign-in messages are bound to it).
- [ ] Firewall: rate-limit rules on `/api/auth/*` and `/api/intake` (the in-function limit is per instance only).
- [ ] Log drain to your log tool; alerts below configured.
- [ ] `/api/health` on an uptime monitor.

**Legal**
- [ ] Terms of service and privacy policy (what is stored: business name, invoice text, wallet addresses; what is not: keys, card data).
- [ ] Payments compliance review for the jurisdictions you serve.

## Monitoring and alerts

All server logs are one JSON line each. Alert on:

| Signal | Log event | Threshold |
|---|---|---|
| Agent failing | `agent.business.error` | any, 3 runs in a row |
| Agent stalled | absence of `agent.run` | none in 45 minutes |
| Agent paying | `agent.paid` | sum per hour above the expected volume |
| Payment destination moved under the agent | `agent.hold.destination-moved` | any (possible attack on a payee, worth a look) |
| API errors | `http.error` | above 1% of requests for 5 minutes |
| Client crashes | `client.error` | spike after a deploy (roll back) |
| Database | `/api/health` `database: down` | any |

Agent run history is in the `agent_runs` table; every saved change to a business is in `audit_log`.

## Incidents

| Situation | Do this first | Then |
|---|---|---|
| Agent key suspected leaked | Owners pause from the app (one transaction each), or disable the `payables-agent` schedule | New key; owners re-sign intents naming it (`setIntent`). Losses are bounded by each owner's daily cap (see F-2) |
| Wrong payments | Disable the schedule | Read `agent_runs`, `audit_log` and `Paid` events; payments only ever reach registered wallets, so contact the payee |
| Bad deploy | Roll back in Vercel (instant) | Static schedules follow the current deployment |
| Database lost | Restore from backup | Funds, wallets and receipts live on-chain and are unaffected; invoice names and memos since the last backup are lost |
| Session secret leaked | Rotate `SESSION_SECRET` (signs everyone out) | Review `audit_log` for unexpected saves |
| Payee reports a recovery they didn't start | Tell them to veto from their current wallet (payee tracker) | See F-1 |

## Environments

| | Preview | Production |
|---|---|---|
| Chain | Aevum testnet | Aevum (or the production network when available) |
| Database | its own `DATABASE_URL` | production database |
| Schedule | off by default (enable per branch for testing) | on |
| Agent key | testnet key | KMS key |

## Still to do before real funds

1. Fix and re-audit F-1 (recovery griefing); decide on F-2 (on-chain payee allowlist).
2. Move the agent key to a KMS and implement its `RemoteSigner` (`frontend/server/agent/signer.ts`).
3. Run the full launch checklist above on a staging environment against the testnet.
