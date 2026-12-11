# Lanner and the standards

One page: what Lanner borrows, from where, and what it does not claim.

| Standard | Lanner piece | Status | Honest limit |
|---|---|---|---|
| **AP2** (Agent Payments Protocol) intent mandate | `SpritePayRouter.setIntent(agent, maxPerInvoice, maxPerDay, expiry)` plus `pause`, `approvePayee`. `lanner mandate --owner A` prints it as an AP2-shaped `IntentMandate` JSON (agent, per-transaction and per-day limits in tUSD8 with decimals, ISO expiry, merchant constraint = payee-registered wallets only, chainId, contract, evidence block). | Shipped (CLI + tests) | Vocabulary only. The authority is the on-chain intent, enforced by the contract on every `pay`. The JSON is unsigned and grants nothing; no AP2 credential provider, no signed mandate, no AP2 transport. |
| **ERC-8004** trustless agents | `IdentityRegistry` (agent identity, same shape as the ERC-8004 identity registry) | Deployed `0xC3c7…95a8` | Our own registry, not QDay's (closed for this challenge). No reputation or validation registries. |
| **ERC-7730** clear signing | `contracts/clear-signing/*.json`: router, registry, EIP-712 rotation; `check.mjs` validates against compiled ABIs | Written + validated | Not submitted to the registry; no wallet clear-signs chain 44005 today; invoice id shows as hex bytes. |
| **EIP-712** typed data | `PayeeRegistry.rotate` requires the current payout wallet's signature over `Rotate(address payee,address newWallet,uint256 nonce)`, domain `PayeeRegistry`/`1`/chainId/registry | Deployed | Nonce per payee burns each signature; the message has no expiry field. |
| **EIP-1271 / ERC-6492** | Rotation accepts a smart-contract payout wallet's `isValidSignature`, and a counterfactual (6492) wallet is deployed first | Deployed | Not exercised with a production Safe on Aevum. |
| **x402** | Not used | Roadmap | Invoices are not per-request API payments, and there is no published facilitator endpoint on Aevum. |
| **ERC-4337** session keys / paymaster | Not used | Roadmap | No supported bundler/paymaster on Aevum. The router *is* the scoped session: one agent, per-invoice cap, daily cap, expiry, pause, revoke. |

## The mandate, concretely

```
lanner mandate --owner 0x958232900a32ADcCffe161Fd2cAf744c84B8D306 --rpc https://rpc-test.qday.info
```

reads `intentOf`, `isPaused`, `spentToday` from the router at `deployments/44005.json` and prints `status`
(`active` / `paused` / `expired` / `none`), the limits, today's spend and remainder, and an `evidence` block
(router, calls, block number). Re-running it is the check: if the owner clears or pauses the intent, the next
read says so. Reads are at the latest block; the block number is sampled just before the calls, not pinned.
