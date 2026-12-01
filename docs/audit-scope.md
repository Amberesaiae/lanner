# Audit scope and pre-audit findings

## In scope

| Contract | Lines | What it guards |
|---|---|---|
| `contracts/src/SpritePayRouter.sol` | 151 | Moves tUSD8 from an owner to the payee's registered wallet. Intent (agent, per-invoice cap, daily cap, expiry), pause, one payment per `(owner, invoiceId)` |
| `contracts/src/PayeeRegistry.sol` | 195 | Payout wallet per payee. EIP-712 rotation signed by the current wallet, 72-hour vetoable recovery |
| `contracts/src/IdentityRegistry.sol` | 54 | ERC-8004-style agent ids |

Out of scope: `MockERC20.sol` (tests only). Compiler: Solidity ^0.8.24, `evm_version = paris`, optimizer 200 runs.

## What already exists for auditors

- Foundry suite `contracts/test/SpritePay.t.sol`, including attack tests.
- **Conformance suite** (`frontend/src/adapters/chain/conformance.ts`): 25 behavioural checks run against the compiled contracts on a local EVM (`npm run test:chain`).
- **Randomised invariants** (`frontend/src/adapters/chain/invariants.ts`): random sequences of pays (owner, agent, attacker), forged and real rotations, pauses and time jumps. After every step they check:
  - money only reaches the wallet registered at that moment;
  - no invoice is paid twice;
  - the per-invoice and daily caps hold;
  - attackers move nothing;
  - balances reconcile exactly.
  These run on the real contracts in `npm run test:chain`.
- Threat model: [`threat-model.md`](threat-model.md).

## Static analysis

Slither could not be run in this environment (the compiler download host is blocked). Run on a machine with network access:

```bash
pip install slither-analyzer solc-select
solc-select install 0.8.24 && solc-select use 0.8.24
cd contracts && forge install foundry-rs/forge-std --no-git
slither . --filter-paths "lib|test" --exclude-dependencies
```

## Pre-audit findings (self-review)

Not yet fixed: each changes contract behaviour and needs the owner's sign-off.

| # | Severity | Finding | Recommendation |
|---|---|---|---|
| F-1 | **High** (availability) | `requestRecovery` can be called by anyone and **overwrites** a pending recovery, resetting its 72-hour timer. An attacker can block a legitimate recovery forever by re-requesting just before it matures. They can also keep a payee in "recovery pending" so every payment to that payee is held for a person. | Don't overwrite a pending recovery (revert `RecoveryPending`), and/or require a bond from the requester that is slashed on veto. At minimum, make only the payee identity able to request. |
| F-2 | **Medium** | A compromised agent key can pay **any** registered payee, including one an attacker registers. Redirection of a *real* payee's money is impossible, but loss up to `maxPerDay` per day is possible until the owner pauses. The app's payee rules are off-chain. | Optional per-owner on-chain payee allowlist (`approvePayee(payee)`), checked in `pay` for agent calls (not owner calls). Keeps the agent unable to invent new payees. |
| F-3 | **Medium** (portability) | `if (!token.transferFrom(...)) revert` fails on tokens that return no value (USDT-style). tUSD8 is standard, so this is fine today. | Use a SafeERC20-style low-level call that accepts empty return data. |
| F-4 | Low | `_recover` does not reject high-`s` signatures (malleability). The signature commits to the nonce, which is burned on use, so a malleated copy can't be replayed. | Reject `s > secp256k1n/2` and `v ∉ {27, 28}` (OpenZeppelin `ECDSA.recover` semantics). Also consider ERC-1271 so smart-contract wallets can rotate. |
| F-5 | Low (by design, document) | The daily cap uses UTC day buckets, so up to `2 × maxPerDay` can move across midnight. | Document it, or switch to a rolling 24-hour window. |
| F-6 | Info | `setIntent` replaces the intent without resetting the day's spend: a lowered cap applies at once; a raised one is available at once. | Document it; the app already shows the change before signing. |
| F-7 | Info | The `Paid` event is the receipt; it doesn't include `owner`, so the app reads it from the `Transfer` log. | Add `owner` to `Paid` in the next version. |

## Questions for the auditor

1. Is the 72-hour recovery with current-wallet veto sufficient, given F-1's fix?
2. Should rotation accept ERC-1271 signatures (smart-contract payout wallets)?
3. Aevum specifics: block timestamp guarantees, and any non-standard precompiles or opcodes in the testnet fork.
