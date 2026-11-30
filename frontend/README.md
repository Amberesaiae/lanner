# SpritePay web

The SpritePay app, built from `design/canvas/spritepay-canvas.html` (the design source of truth).

Vite · React 18 · TypeScript · React Router · Hugeicons (`@hugeicons/react`, free set). No UI framework: the design system is one stylesheet (`src/styles.css`).

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests: agent rules, wallet diff, store, formatting
npm run typecheck
npm run build      # dist/, ~76 kB gzipped JS
```

On desktop the app sits in a phone-sized frame next to a **demo rail** that jumps between flows and resets the data. On a phone it is full screen.

## What works today

Everything runs on a **simulated chain** (see below) and persists to `localStorage`.

| Flow | Screens | Route |
|---|---|---|
| Business onboarding (F1) | Welcome carousel, sign-in sheet, setup stepper, spending-limits sheet | `/welcome`, `/setup` |
| Agent pays or holds (F4/F5) | Home, Invoices, Review held payment (3 variants), Agent, Receipts | `/home` `/invoices` `/invoices/:id` `/agent` `/receipts` |
| Payee signs their wallet (F2/F3) | Invite, payment tracker, paid | `/pay/:id` `/pay/:id/status` `/pay/:id/paid` |
| Public proof (7.2) | Receipt page, no login | `/receipt/:id` |

Try the loop: **Invoices → Northline** (wallet-changed, look-alike address) → *Ask to re-sign* → open `/pay/INV-1042` as the payee and sign → back in Review, *Approve and pay* → public receipt. Or sign `/pay/INV-1043` as a new payee: the agent holds it (first payment), you approve, the payee sees *Paid*.

The agent's rules live in `src/lib/agent.ts` and mirror `docs/flows.md` F4. The router's own caps are enforced on-chain; the app never lets an approval pay anything but the payee-signed wallet.

## The one seam to the chain

All chain calls go through `ChainPort` in `src/lib/chain.ts`:

| Method | Contract call |
|---|---|
| `connect()` | wallet connect + chain 44005 check |
| `registerAgent()` | `IdentityRegistry.register` + `setAgentWallet` |
| `signIntent(limits)` | `SpritePayRouter.setIntent` (EIP-712) |
| `signPayeeLine()` | payee's EIP-712 `PayeeLine` signature |
| `settle()` | `SpritePayRouter.pay`, always to the payee-signed wallet |

`demoChain` simulates latency and returns deterministic fake hashes. To go live, implement `ChainPort` with viem against the deployed addresses and set `chain` to it. Nothing else in the app changes. **Not done yet:** the Aevum RPC URL and deployed contract addresses, the relayer, email login, WalletConnect, PDF upload, post-quantum seal.

## Layout

```
src/lib      types, agent rules, address diff, formatting, chain port, demo seed
src/state    reducer + provider + selectors (all business logic is pure and tested)
src/ui       primitives, wallet blocks, shell (tab bar, rail, toast), Hugeicons map
src/screens  one file per flow
public/art   the SpritePay illustrations
```
