# SpritePay

**Payables an AI agent can run, and a scammer can't redirect.**

Built for the Aevum Builder Challenge #1 (QDay × PQA Labs) on **Aevum Testnet** (EVM, chain `44005`) with the challenge's test stablecoin **tUSD8** (6 decimals).

The core promise: even if the agent, or a person, is fooled by a *"we changed our bank details"* email, money can only reach the wallet **the payee registered on-chain themselves**. The payment function has no destination parameter at all.

## How it works

```mermaid
sequenceDiagram
    autonumber
    actor Owner as Business owner
    participant App as SpritePay app
    participant Agent as Payables agent (own key)
    participant Router as SpritePayRouter
    participant Registry as PayeeRegistry
    actor Payee
    Owner->>Router: approve tUSD8 + setIntent(agent, perInvoice, perDay, expiry)
    Owner->>App: request an invoice (or paste the supplier's email)
    App-->>Payee: invite link
    Payee->>Registry: register(payoutWallet)  (signed by the payee)
    App->>App: rules: new payee? wallet changed recently? over a cap? recovery pending?
    alt routine
        Agent->>Router: simulate pay → must land on the registered wallet
        Agent->>Router: pay(owner, invoiceId, payee, amount)
    else needs a person
        App->>Owner: held: verdict, evidence, one action
        Owner->>Router: dry run shows the destination, then pay(...)
    end
    Router->>Registry: payoutWalletOf(payee)
    Router-->>Payee: tUSD8 to the registered wallet only
    Note over Router: Paid event = public receipt at /receipt/:txHash
```

- **Changing a payout wallet** needs an EIP-712 signature from the **current** payout wallet, or a 72-hour public recovery that only the current wallet can veto. The agent holds any payment to a recently changed wallet.
- **The agent's authority** is the owner's on-chain intent: per-invoice cap, daily cap, expiry, pause, revoke. The owner is capped too.
- **Every payment is a receipt** anyone can verify from the chain, without logging in.

## Repository

| Path | What |
|---|---|
| [`contracts/`](contracts) | `PayeeRegistry`, `SpritePayRouter`, `IdentityRegistry` (ERC-8004-style). Foundry tests, including attack tests. EVM target `paris` (no `PUSH0`) |
| [`frontend/`](frontend/README.md) | The app: React + TypeScript + viem. **Demo mode** on a faithful simulated chain, or **chain mode** on the deployed contracts |
| [`docs/architecture.md`](docs/architecture.md) | Layers, ports and adapters, the agent loop, data flow |
| [`docs/threat-model.md`](docs/threat-model.md) | Attacks, what stops each one, and what is out of scope |
| [`docs/demo-script.md`](docs/demo-script.md) | The 3-minute demo, click by click |
| [`docs/production.md`](docs/production.md) | Production runbook: what runs where, launch checklist, alerts, incidents |
| [`docs/audit-scope.md`](docs/audit-scope.md) | Audit scope, test evidence, and pre-audit findings with fixes |
| [`docs/deploy.md`](docs/deploy.md) | Deploying to Aevum (Node, Foundry or Remix) and verifying on the explorer |
| [`docs/strategy.md`](docs/strategy.md) | Challenge criteria, positioning, plan, open decisions |
| [`docs/illustrations.md`](docs/illustrations.md) · [`delivery`](docs/illustrations-delivery.md) · [`recolour`](docs/illustrations-recolour.md) | Illustration brief, what was delivered, and the recolour to the neutral palette |
| [`design/`](design) | Design canvas, UI references (Accrue, OKX), illustration proofs |

`docs/screens.md`, `docs/flows.md` and `docs/features.md` describe the first concept and are **superseded** by the app and the docs above.

## Run it

```bash
cd frontend && npm install
npm run dev                 # demo mode at http://localhost:5173, nothing to configure
```

Demo mode starts from a seeded scenario: switch with `?scenario=fresh|onboarded|busy|quiet|attention`, or with the rail on desktop, which also has time travel to run out the 72-hour recovery.

**Chain mode** (real contracts):

```bash
DEPLOYER_PRIVATE_KEY=0x… npm run deploy -- --write-env   # testnet-only key; writes frontend/.env.local
npm run dev
```

See [`docs/deploy.md`](docs/deploy.md) for Foundry and Remix, and [`frontend/.env.example`](frontend/.env.example) for every setting.

## What's verified

| Check | Command | Covers |
|---|---|---|
| Types | `npm run typecheck` | app, server function, tests |
| Unit + integration | `npm test` | 132 tests: rules engine, intake, the app in jsdom, the backend (accounts, store, API) and the server agent on in-process Postgres, plus randomised invariants on the simulated chain |
| Real contracts | `npm run test:chain` | 25 conformance checks (the **same** suite as the simulated ledger) plus randomised invariants, against the compiled Solidity on a local EVM |
| Real browser, real chain | `npm run smoke:chain` | onboarding, agent funded and registered, payee registers, dry run, owner pays, **agent pays on its own**, public receipt |
| Wallet picker | `npm run smoke:connectkit` | ConnectKit connect, on-chain onboarding, reload, then sign again without a picker |
| Contracts | `forge test` (in `contracts/`) | the Foundry suite |

## Status and what needs a person

Built: contracts; both app modes; agent in the browser **or** on the server (scheduled, leased, pluggable KMS signer); Sign-In with Ethereum accounts with a Postgres store; dry run before paying; email intake with fraud flags; ConnectKit; security headers and rate limits; error reporting; deploy tooling; production runbook and audit scope.

Needs the owner: a funded testnet deployer key; a Postgres `DATABASE_URL` and the server settings in [`docs/production.md`](docs/production.md); decisions on audit findings F-1 and F-2 (contract changes); an independent audit before real funds; legal review.

## License

MIT, see [LICENSE](LICENSE). Third-party notices in [NOTICE](NOTICE).
