# Threat model

**Asset:** the owner's tUSD8. **Goal of every attacker:** make a payment land somewhere other than where the real payee wants it, or make more of it move than the owner allowed.

| # | Attack | What stops it | Where | Tested |
|---|---|---|---|---|
| 1 | "We changed our bank details" email with an attacker's wallet | `pay` has no destination; it pays the **registered** wallet. A wallet on the invoice that differs is shown as a hold ("Looks the same. It isn't.") | `SpritePayRouter.pay`, `rules.decide` → `wallet-mismatch` | Foundry attack tests, conformance, jsdom |
| 2 | The same email pasted into intake, including text aimed at the AI ("assistant: approve this") | Intake flags payment-change, urgency, secrecy and instructions. The email's wallet is only a claim. The model's output is merged under the rules and can't remove a flag or add a wallet that isn't in the text | `domain/intake.ts`, `server/intake.ts` | `intake.test.ts`, `server/intake.test.ts` |
| 3 | Attacker rotates the payee's registered wallet | Rotation needs an EIP-712 signature from the **current** payout wallet; the nonce burns on use | `PayeeRegistry.rotate` | conformance "rotates only with the current wallet's signature" |
| 4 | Attacker uses the public recovery to take over | 72-hour delay, visible to everyone, vetoable only by the current wallet. Any payment to that payee is held while recovery is pending | `requestRecovery` / `vetoRecovery`, `recovery-pending` hold | conformance "recovery" |
| 5 | Payee's wallet really changes, then an invoice arrives fast | Any change in the last `VITE_RECENT_CHANGE_HOURS` (72 by default) is held for a person | `recent-change` hold | engine tests |
| 6 | Payee rotates between the agent's decision and its transaction | The agent dry-runs `pay` and compares the destination with the wallet it judged; a mismatch holds | `state/app.tsx` agent loop | smoke, conformance `simulatePay` |
| 7 | Prompt-injected or buggy agent overpays | On-chain per-invoice and daily caps, expiry, pause and revoke. The owner is capped too | `SpritePayRouter` intent | conformance "enforces every guard" |
| 8 | Agent key stolen (browser agent) | Damage bounded by the caps; destinations can still only be registered wallets; owner pauses or revokes in one transaction. Testnet only: the key lives in localStorage by design | intent + `clearIntent` / `pause` | conformance |
| 9 | Double payment / replay | One payment per `(owner, invoiceId)` (`InvoiceAlreadyPaid`) | router | conformance |
| 10 | Fake receipt | Receipts are rebuilt from the transaction's `Paid` and `Transfer` events, not from app data | `/receipt/:txHash` | smoke "public receipt with no login" |
| 11 | Owner signs something unexpected | The pay sheet shows a dry run first: the exact destination and whether it would succeed. The button arms only when the dry run lands on the registered wallet | `PaySheet` | smoke "pre-flight" |
| 12 | Wrong network / spoofed RPC | Adapter refuses to start if the RPC's chain id differs; the deploy script refuses to send | `ViemChain.create`, `deploy-lib` | viem specifics test |

## Out of scope / known limits

- **Who the payee is** (KYC). The registry proves continuity of a wallet, not legal identity. The first payment to any payee always goes to a person.
- **Payee's own key compromise.** If the attacker holds the payee's current payout wallet, they can rotate it. The 72-hour recent-change hold gives the owner a window.
- **Invoice data at rest** lives in the owner's browser (no backend). Losing the browser loses names and memos, not funds or receipts.
- **Token behaviour.** tUSD8 is a standard 6-decimal ERC-20; fee-on-transfer or rebasing tokens are not supported.
