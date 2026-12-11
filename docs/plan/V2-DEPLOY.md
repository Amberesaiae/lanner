# V2 deploy: PayeeProofs + SpritePayRouterV2 (chain 44005)

Deploys two new contracts against the **existing** PayeeRegistry `0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed` and tUSD8 token
`0x456569838f1d43009A91ebA4263147Afd7233483` (defaults in `contracts/script/DeployV2.s.sol`, overridable with `REGISTRY` / `TOKEN`).
v1 contracts (`SpritePayRouter.sol`, `PayeeRegistry.sol`) are unchanged.

Run on your own machine, from `contracts/` (the key stays in your shell; never commit it):

```sh
forge script script/DeployV2.s.sol:DeployV2 \
  --rpc-url https://rpc-test.qday.info \
  --private-key $DEPLOYER_PRIVATE_KEY \
  --broadcast --legacy
```

The script logs both addresses. Then verify each (solc 0.8.24, paris, optimizer 200 come from foundry.toml):

```sh
forge verify-contract <PAYEE_PROOFS_ADDR> src/PayeeProofs.sol:PayeeProofs \
  --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api/ \
  --constructor-args $(cast abi-encode "constructor(address)" 0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed)

forge verify-contract <ROUTER_V2_ADDR> src/SpritePayRouterV2.sol:SpritePayRouterV2 \
  --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api/ \
  --constructor-args $(cast abi-encode "constructor(address,address)" 0x456569838f1d43009A91ebA4263147Afd7233483 0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed)
```

Afterwards, record the addresses in `deployments/44005.json` (e.g. `contracts.payeeProofs`, `contracts.routerV2`).
Payers must `token.approve(routerV2, ...)` and set a fresh intent on the v2 router (state is not shared with v1).

## Statement format (matches crates/lanner-pq)

`statementHash = keccak256("LANNER-PAYEE-V1" || chainId u64 BE || payee 20B || payoutWallet 20B || nonce u64 BE || issuedAt ms u64 BE)` (79 bytes);
`pqKeyHash = keccak256(ML-DSA-65 public key)`. The payee identity (the account that called `register`, not the payout wallet) calls
`anchor(pqKeyHash, statementHash)`.

Note: lanner-pq's doc comment names the last event field `at`; the contract emits `index` (1-based anchor counter) and stores the
timestamp, returned by `latestOf(payee) -> (pqKeyHash, statementHash, anchoredAt, index)`.

## payTo semantics

`payTo(owner, invoiceId, payee, amount, expectedWallet)`: all `pay()` guards, then reverts `WalletChanged(expected, actual)` unless
`registry.payoutWalletOf(payee) == expectedWallet`. Emits v1 `Paid` plus `PaidTo(invoiceId, payee, wallet indexed, amount, paidBy)`.
Gas (warm, test): v1.pay 35,516; v2.pay 35,734; v2.payTo 40,506.
