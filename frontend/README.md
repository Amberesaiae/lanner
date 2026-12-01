# SpritePay web

The SpritePay app: React 18 + TypeScript + Vite, Hugeicons, one stylesheet. Built from `design/canvas/spritepay-canvas.html`.

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173, demo mode, no setup needed
npm run typecheck
npm test               # 110 unit + integration tests (simulated chain, no network)
npm run test:chain     # the same ChainPort suite against YOUR compiled contracts on a local EVM
npm run smoke:chain    # the built app in chain mode, in a real browser, real transactions
npm run smoke:connectkit  # the same with the ConnectKit wallet picker
npm run deploy         # deploy the contracts (see ../docs/deploy.md)
npm run build
npm run abi            # regenerate src/adapters/chain/abi.generated.ts from ../contracts/src
```

## Two ways to run, one codebase

Choose with `VITE_DATA_SOURCE` (see `.env.example`, every value is validated at startup and a bad one produces a readable screen, not a blank page).

| | `demo` (default) | `chain` |
|---|---|---|
| Chain | `SimulatedLedger`: the three contracts' rules in TypeScript, same revert names | your deployed contracts through `window.ethereum` |
| Wallet | simulated people (`owner`, a payee per invoice, the agent) | ConnectKit picker (browser wallets via EIP-6963, Coinbase, WalletConnect with a project id) or bare `window.ethereum` (`VITE_WALLET_UI=injected`); switches network for you |
| Agent | runs in the browser with its own simulated account and pays routine invoices | `VITE_AGENT_MODE=browser` (default): a testnet key this browser keeps; the owner funds its gas, it registers its identity and pays routine invoices after a dry run. `external`: routine invoices wait for an agent running elsewhere |
| Data | seeded **scenario**, kept in `localStorage`, synced across tabs | empty; your own |

Required for `chain`: `VITE_RPC_URL`, `VITE_TOKEN_ADDRESS`, `VITE_ROUTER_ADDRESS`, `VITE_PAYEE_REGISTRY_ADDRESS`. Token symbol and decimals are read from the token contract, never configured. Nothing is hard-coded: networks, limits defaults, the "recent change" window, polling, storage key and explorer all come from config.

### Switchable seed data

Five scenarios in `src/seeds/scenarios.ts`, each a real history on the simulated chain plus app data:

`fresh` (onboarding) · `onboarded` (a look-alike wallet hold, an invite waiting) · `busy` (every kind of hold, a pending recovery) · `quiet` (all paid) · `attention` (paused agent, low allowance, expiring limits)

Pick one with `VITE_DEMO_SCENARIO`, with `?scenario=busy` in the URL, or from the demo rail on desktop (it also has time travel: +1 hour, +1 day, +72 hours to run out the recovery delay). Addresses are derived from labels, never typed in.

## Architecture

```
src/config        validated env → AppConfig (the only place defaults live)
src/domain        pure logic: types, token-unit amounts, agent rules, the reconcile engine, hold copy, notices
src/ports         ChainPort and Repository: the only two things the app depends on
src/adapters      ChainPort: simulated ledger · viem + real contracts · Repository: localStorage
src/seeds         the scenarios
src/services.ts   wires config → adapters
src/state         app store (refreshes from the chain, runs the agent), selectors, review view-model, invite hooks
src/ui, screens   components and one file per flow
```

Rules that shape it:

- **Money is `bigint` base units.** Decimals come from the token.
- **The app mirrors the contracts, not a story about them.** `SpritePayRouter.pay` has no destination: it pays the payee's *registered* wallet, and the caps apply to the owner too. A wallet on an invoice that differs from the registered one is a hold, and "re-sign" is a real rotation signed by the *current* payout wallet (or the 72-hour recovery, which only that wallet can veto). The payee's identity (who sends transactions) can differ from their payout wallet.
- **One conformance suite, two adapters.** `src/adapters/chain/conformance.ts` mirrors `contracts/test/SpritePay.t.sol` and runs against the simulated ledger *and* the real compiled contracts on a local Hardhat node. `abi.generated.ts` is generated from the Solidity and a test fails if it drifts.
- **The agent's decisions are a pure function** (`domain/rules.ts`, `domain/engine.ts`), unit-tested for every hold reason.
- **Receipts come from the chain.** `/receipt/:txHash` reads the `Paid` and `Transfer` events, so it works for someone with no login and no app data.

## Tests

| Layer | What | Where |
|---|---|---|
| Domain | amounts, invoice refs, rules, reconcile engine, notices, review model, diff, config | `src/**/*.test.ts` |
| Ledger | 21-check conformance suite on the simulated chain | `adapters/chain/demo.test.ts` |
| Scenarios | every seed builds and agrees with its own chain | `seeds/scenarios.test.ts` |
| App | onboarding, look-alike pay, agent auto-pay, holds, empty and error states, in jsdom | `src/app.dom.test.tsx` |
| Real EVM | the same 21 checks against compiled `contracts/src` | `npm run test:chain` |
| Real browser | onboarding → request → payee registers → owner pays → public receipt, in chain mode | `npm run smoke:chain` (needs Playwright + Chromium) |

## Not done (and why)

- **No shared backend.** Invoice details live in the business's browser and travel to the payee inside the invoice link. In chain mode the business names the payee's account address when it creates the request. A hosted database behind the `Repository` port removes that limit.
- **Browser agent is testnet-grade.** Its key sits in localStorage. Exposure is bounded by the on-chain intent (caps, expiry, pause, revoke, registered destinations only); a production agent would hold its key in a server or a smart account session key.
- **No gasless payments, email login, PDF upload.**
- **Aevum values** live in `.env.local`, written by `npm run deploy -- --write-env`. The real token's revert messages for low allowance or balance are matched loosely (`/allowance/`, `/balance/`).
