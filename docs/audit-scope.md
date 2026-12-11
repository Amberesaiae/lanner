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

Slither 0.11 with solc 0.8.24 (`--evm-version paris --optimize`), after the F-1/F-2 changes:

| Contract | Findings (excluding informational and expected `timestamp`) |
|---|---|
| `SpritePayRouter` | 0. Before F-3 Slither flagged `arbitrary-send-erc20` (`pay` pulls from the `owner` argument). That design is unchanged and intended, guarded by the caller check, approved payees (F-2) and caps; the detector no longer sees it because the transfer is now a low-level call. Reviewers should still look at it. |
| `PayeeRegistry` | 2. `incorrect-equality` on the ERC-1271 check (`== 0x1626ba7e`): **false positive**, ERC-1271 defines success as exactly that value. `reentrancy-no-eth` in `rotate`: state is written after the ERC-6492 factory call. **Mitigated**: every state-changing registry function holds a `nonReentrant` lock, the factory is only called when the wallet has no code, and the real-contract test "a factory call can't re-enter the registry" proves it. Reviewers should confirm. |
| `IdentityRegistry` | 0 (`shadowing-local` fixed by renaming the parameter) |

Also fixed from the Slither run: `Paid` is now emitted before the token call (checks-effects-interactions, `reentrancy-events`).

To reproduce on another machine:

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
| F-1 | **Fixed** — was High (availability) | `requestRecovery` can be called by anyone and **overwrites** a pending recovery, resetting its 72-hour timer. An attacker can block a legitimate recovery forever by re-requesting just before it matures. They can also keep a payee in "recovery pending" so every payment to that payee is held for a person. | **Fixed:** only the payee identity can request (`NotPayee`), and a pending recovery can't be replaced or restarted (`RecoveryPending`). Tests: Foundry A5, conformance "only the payee requests…". |
| F-2 | **Fixed** — was Medium | A compromised agent key can pay **any** registered payee, including one an attacker registers. Redirection of a *real* payee's money is impossible, but loss up to `maxPerDay` per day is possible until the owner pauses. The app's payee rules are off-chain. | **Fixed:** per-owner on-chain approved payees. The agent can only pay approved payees (`PayeeNotApproved`). The owner approves a payee by paying them once (the human approval of a first payment) or explicitly with `approvePayee`, and can `revokePayee`. Tests: Foundry A6, conformance "approved payees (F-2)", randomised invariants. |
| F-3 | **Fixed** — was Medium (portability) | `pay` required `transferFrom` to return `true`, so USDT-style tokens that return nothing would always fail. | **Fixed:** a low-level `_safeTransferFrom` accepts `true` or no return data, refuses `false` and calls to addresses without code, and passes the token's own revert reason through. Tests: Foundry `testToken_noReturnValuePays_falseReturnReverts`, real-contract tests with `test/mocks/OddERC20.sol`. |
| F-4 | **Fixed** — was Low | `_recover` accepted high-`s` (malleable) signatures and any `v`. | **Fixed:** only canonical signatures (low `s`, `v` of 27 or 28), as in OpenZeppelin `ECDSA`. Tests: Foundry `testRotate_rejectsHighSAndBadV`, real-contract test. **ERC-1271 added:** a smart-contract payout wallet (Safe, account-abstraction wallet) approves its rotation through `isValidSignature`, checked with a `staticcall`. A refusal, a missing implementation or a revert fails the check. Tests: Foundry `testRotate_smartWalletPayout_erc1271`, real-contract tests with `test/mocks/MockSmartWallet.sol` (approve, stranger, refuse, non-1271 contract, smart-wallet veto). **ERC-6492 added:** a signature from a wallet that isn't deployed yet deploys it through its factory, then ERC-1271 decides; wrong key, a factory that deploys another address, and re-entry are refused. Tests: Foundry `testRotate_undeployedSmartWallet_erc6492`, real-contract tests with `MockSmartWalletFactory`. |
| F-5 | Low (by design, document) | The daily cap uses UTC day buckets, so up to `2 × maxPerDay` can move across midnight. | Document it, or switch to a rolling 24-hour window. |
| F-6 | Info | `setIntent` replaces the intent without resetting the day's spend: a lowered cap applies at once; a raised one is available at once. | Document it; the app already shows the change before signing. |
| F-7 | Info | The `Paid` event is the receipt; it doesn't include `owner`, so the app reads it from the `Transfer` log. | Add `owner` to `Paid` in the next version. |

## Questions for the auditor

1. Is the 72-hour recovery with current-wallet veto sufficient, given F-1's fix?
2. Rotation accepts ERC-1271 signatures, and ERC-6492 signatures from undeployed wallets (the registry calls the factory the signature names, under a reentrancy lock). Is an arbitrary factory call from the registry acceptable, given it holds no funds and no privileged roles?
3. Aevum specifics: block timestamp guarantees, and any non-standard precompiles or opcodes in the testnet fork.
