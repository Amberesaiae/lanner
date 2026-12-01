# SpritePay

**Safe invoice payments that humans and AI agents can both use — and scammers can't redirect.**

Built for the Aevum Builder Challenge #1 (QDay × PQA Labs) on Aevum Testnet (EVM chain `44005`) with the test stablecoin `tUSD8` (ERC-20, EIP-2612 permit, EIP-3009).

## What it does

1. **A payee sends an invoice and signs it with their own wallet.** That signature locks in where the money goes.
2. **An AI payables agent pays routine invoices** on its own, inside a spending intent the owner signed.
3. **Anything unusual goes to a human** — a new payee, a changed wallet, or an amount over the limit.
4. **Every payment leaves an on-chain receipt** anyone can verify.

The core promise: even if the agent is fooled by a fake *"we changed our bank details"* email, money can only ever reach the wallet the real payee signed.

## Docs

| Doc | What's in it |
|---|---|
| [docs/screens.md](docs/screens.md) | Every UI/UX screen, its contents, states and actions |
| [docs/flows.md](docs/flows.md) | Every user and system flow, with diagrams |
| [docs/features.md](docs/features.md) | Feature list by priority (hackathon vs launch) |
| [design/canvas](design/canvas/spritepay-canvas.html) | The design canvas (open the file in a browser) |
| [frontend/](frontend/README.md) | The app: React + TypeScript. Demo mode on a simulated chain, or chain mode against the deployed contracts |
| [docs/strategy.md](docs/strategy.md) | Challenge criteria, where we stand, positioning, 10-day plan, risks and open decisions |
| [docs/illustrations.md](docs/illustrations.md) | Illustration brief: what to re-export, what to draw, where each piece appears |

## Roles

| Role | Who | What they can do |
|---|---|---|
| **Owner** | Business admin | Sign the agent's spending intent, add approvers, pause/revoke the agent |
| **Approver** | Finance team member | Approve or reject held payments |
| **Payee** | Freelancer / supplier | Sign their wallet on an invoice, track payment, view receipts |
| **Agent** | AI payables agent (ERC-8004 identity) | Read invoices, pay routine ones within the intent, hold the rest |
| **Public** | Anyone | Verify a receipt |

## Safety model (summary)

| Attack | What stops it |
|---|---|
| Fake "new bank details" email | Payment can only go to the payee-signed wallet; a changed wallet always goes to a human |
| Prompt-injected agent tries to overpay | Per-invoice and daily caps enforced on-chain by the owner's signed intent |
| Agent key stolen | Owner pauses or revokes the agent; key can be rotated via ERC-8004 `setAgentWallet` |
| Replayed payment | EIP-3009 nonce derived from the invoice; used once only |
| Fake receipt | Receipts are on-chain events (optionally sealed with ML-DSA-65) |
