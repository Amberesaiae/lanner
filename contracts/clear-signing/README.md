# ERC-7730 clear-signing descriptors

[ERC-7730](https://ercs.ethereum.org/ERCS/erc-7730) descriptors are JSON files that tell a wallet how to show a
contract call or an EIP-712 message as plain words ("Pay invoice, 450.00 tUSD8, to payee …") instead of raw calldata.
Ledger supports v1, and the Ethereum Foundation runs a neutral registry for them (May 2026).

| File | Describes |
|---|---|
| `SpritePayRouter.json` | Router `0x5CD6…C15d` on chain 44005: `pay` ("Pay invoice"), `setIntent` ("Let an agent pay invoices"), `clearIntent`, `pause`, `unpause`, `approvePayee`, `revokePayee` |
| `PayeeRegistry.json` | Registry `0x1E78…93ed`: `register`, `rotate` ("Change your payout wallet"), `requestRecovery`, `vetoRecovery`, `finalizeRecovery` |
| `PayeeRegistry-rotate-eip712.json` | The EIP-712 `Rotate(address payee,address newWallet,uint256 nonce)` message the current payout wallet signs ("Move payouts from this wallet to a new wallet") |
| `build.mjs` | Regenerates the three files from `contracts/out` ABIs (so the embedded ABI is the compiled one) |
| `check.mjs` | Validator: every format key's selector exists in the compiled ABI, every field path is a real parameter, every state-changing function has a format, deployments match `deployments/44005.json`, the EIP-712 type string equals `_ROTATE_TYPEHASH` in the source and the domain matches |

```
node contracts/clear-signing/build.mjs
NODE_PATH=$PWD/frontend/node_modules node contracts/clear-signing/check.mjs   # exit 1 on any problem
```

## How a wallet uses them

1. The wallet sees a transaction to `(chainId 44005, 0x5CD6…C15d)` and looks up a descriptor whose `context.contract.deployments` match.
2. It takes the 4-byte selector, finds the `display.formats` key with that signature, decodes the calldata with the ABI.
3. It shows `intent` as the title and each `fields[]` entry with its `label` and `format`: `tokenAmount` divides by tUSD8's 6 decimals and adds the symbol (token taken from `metadata.constants.token`), `addressName` resolves a local/ENS name, `date` renders the `expiry` timestamp.
4. For the rotation signature, it matches the EIP-712 domain (`PayeeRegistry`, `1`, 44005, registry) and primary type `Rotate`.

## Honest limits

- **Invoice id shows as bytes.** `invoiceId` is a `bytes32` holding the ASCII id zero-padded (e.g. `INV-1001` → `0x494e562d31303031…00`). ERC-7730 v1 has no "bytes32 as ASCII" format, so it is `raw`: the wallet shows hex, not "INV-1001". The label says so.
- **"From X" in the rotation message is implicit.** `Rotate` has no `oldWallet` field; the signer *is* the current payout wallet, so the wallet shows "Move payouts … to newWallet" and the "from" is the signing account itself.
- **Chain 44005 support.** A hardware wallet only clear-signs on chains and descriptors it has accepted. The QDay Aevum testnet is unlikely to be in any wallet's set today; these files are ready, not live.
- **No audit.** The contracts are a hackathon build; `metadata.info.legalName` says so.
- `$schema` points at the v1 schema URL; the files were checked by `check.mjs` against our ABIs, not against the official JSON schema (no network schema validation was run).

## Submitting to the clear-signing registry (described, not done)

1. Fork the registry repo (the EF clear-signing registry / `LedgerHQ/clear-signing-erc7730-registry`), add `registry/lanner/calldata-SpritePayRouter.json`, `calldata-PayeeRegistry.json` and `eip712-PayeeRegistry-rotate.json` (their naming convention).
2. Run their linter (`erc7730 lint`, from the `python-erc7730` package) and fix any schema findings.
3. Open a PR with links to the verified source on Blockscout (`explorer-test.qday.info`) and proof of control of the deployer address if they ask for it.
4. Reviewers check that labels are truthful; once merged, supporting wallets pick it up on their next registry sync.
