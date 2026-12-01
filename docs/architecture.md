# Architecture

## Contracts (`contracts/src`)

| Contract | Responsibility | Key rule |
|---|---|---|
| `PayeeRegistry` | Who gets paid | `register(wallet)` once per payee identity. `rotate(newWallet, sig)` needs an EIP-712 `Rotate(payee,newWallet,nonce)` signature from the **current** payout wallet. `requestRecovery` starts a 72-hour public delay; only the current wallet can `vetoRecovery`. |
| `SpritePayRouter` | Moving tUSD8 | `pay(owner, invoiceId, payee, amount)`: **no destination parameter**, the wallet is read from the registry at execution. Caller must be the owner or the owner's intent agent; per-invoice and per-day caps (owner included), expiry, pause, one payment per `(owner, invoiceId)`. |
| `IdentityRegistry` | Agent identity (ERC-8004-style) | An agent registers itself with its own wallet and gets an incrementing id. |

Compiled for `paris` (no `PUSH0`) by both Foundry and the in-repo solc-js build; `abi.generated.ts` is generated from the Solidity, and a test fails if it drifts.

## App layers (`frontend/src`)

```mermaid
flowchart TB
  subgraph UI
    screens[screens/*] --> state[state: AppProvider · selectors · review model]
  end
  state --> domain[domain: pure rules · engine · amounts · intake · notices]
  state --> ports{{ports: ChainPort · Repository}}
  ports --> demo[DemoChain → SimulatedLedger]
  ports --> viem[ViemChain → deployed contracts]
  viem --> wallets[WalletAccess: ConnectKit/wagmi · injected · local key]
  ports --> repo[LocalRepository: localStorage, cross-tab]
  config[config: validated VITE_*] --> services[services.ts] --> ports
```

- **config** is the only place defaults live; every `VITE_*` value is validated and a bad one renders a readable screen.
- **domain** is pure and unit-tested: `rules.decide` (the ordered hold reasons), `engine.reconcile`, `intake.parseEmail` / `mergeDrafts`, `notices`.
- **ports**: `ChainPort` is everything the app needs from a chain (reads, owner/payee/agent writes, `simulatePay`, gas). One **conformance suite** runs against both adapters, so the simulated demo can't drift from the contracts.
- **services** wire config to adapters and lazy-load them: the demo bundle never ships viem's wallet stack, and chain mode never ships the seeds.

## The agent loop (`state/app.tsx`)

```mermaid
flowchart LR
  tick[new block · focus · poll · other tab] --> read[read chain: intent, caps, spend, balances, payees, history]
  read --> sync[mark invoices paid on-chain elsewhere]
  sync --> decide[engine.reconcile → hold reasons / pay list]
  decide -->|held| person[Review screen]
  decide -->|routine| sim[agent.simulatePay]
  sim -->|destination ≠ judged wallet| person
  sim -->|ok| pay[agent.pay with its own key]
  pay --> read
```

- **Who is the agent?** Demo: a simulated account. Chain mode (`VITE_AGENT_MODE=browser`): a testnet key this browser generates and keeps. The owner funds its gas and it registers its own identity. With `external`, the owner names an agent that runs elsewhere, and routine invoices wait.
- The agent pays only when its account equals the wallet the owner authorised **and** it has gas.
- Before every payment the agent dry-runs it and compares the destination the chain reports with the wallet the rules judged. A rotation between the two holds the payment.

## Data

- **On-chain**: who is registered where, wallet history (events), intents, spend, payments. Receipts (`/receipt/:txHash`) are rebuilt from `Paid` and `Transfer` events, with no login.
- **Local** (`Repository`): the business's invoices and names. An invite link carries the invoice details to the payee (`?d=` payload). A hosted repository can replace it behind the same port.

## Optional server

`frontend/api/intake.ts` (Vercel Function) asks Claude to read a pasted email. It is off unless `VITE_INTAKE_API` and `ANTHROPIC_API_KEY` are set. Its output is merged **under** the browser rules: rule flags can only be added to, and a wallet counts only if it appears verbatim in the email, and then only as a claim.
