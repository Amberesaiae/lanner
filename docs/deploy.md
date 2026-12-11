# Deploying SpritePay to Aevum Testnet

Three contracts: `PayeeRegistry`, `SpritePayRouter(token, registry)` and `IdentityRegistry`. The router pays the challenge's **tUSD8** (`0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals) unless you point it at another token.

All builds target **`evm_version = paris`** (no `PUSH0`), so the bytecode runs on any EVM fork Aevum is on. The Foundry config and the in-repo solc-js compiler use the same target; a scan of all four contracts finds zero `PUSH0` opcodes.

**Use a throwaway, testnet-only wallet.** Fund it with tQDAY from the faucet. Never paste the key into a chat, a ticket or a commit; `.env*` files are ignored by git.

## Option A: Node (no Foundry needed)

```bash
cd frontend && npm ci
DEPLOYER_PRIVATE_KEY=0x… npm run deploy -- --write-env
```

It refuses to send anything if the RPC's chain id isn't 44005 or the deployer has no gas, deploys the three contracts, reads back the router's wiring, writes `deployments/44005.json`, prints the `VITE_*` lines (and writes `frontend/.env.local` with `--write-env`), and prints the verification commands below with the real addresses. Override with `RPC_URL`, `CHAIN_ID`, `TOKEN_ADDRESS`. `npm run deploy -- --local` targets a local node with a mock token (tested this way).

## Option B: Foundry

```bash
cd contracts
forge install foundry-rs/forge-std --no-git   # once; lib/ is not committed
forge script script/Deploy.s.sol:Deploy \
  --rpc-url https://rpc-test.qday.info --private-key $DEPLOYER_PRIVATE_KEY --broadcast \
  --verify --verifier blockscout --verifier-url https://explorer-test.qday.info/api
```

## Verify on the explorer (if you used Option A)

From `contracts/`:

```bash
forge verify-contract --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api <REGISTRY> src/PayeeRegistry.sol:PayeeRegistry
forge verify-contract --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api <ROUTER> src/SpritePayRouter.sol:SpritePayRouter --constructor-args $(cast abi-encode "constructor(address,address)" <TOKEN> <REGISTRY>)
forge verify-contract --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api <IDENTITY> src/IdentityRegistry.sol:IdentityRegistry
```

Without Foundry: on the Blockscout contract page, choose *Verify & publish → Solidity (single file / standard JSON)*, compiler 0.8.x matching `pragma`, optimizer on with 200 runs, EVM version **paris**.

## Option C: Remix (for judges reproducing by hand)

1. Open remix.ethereum.org, create the three files from `contracts/src/`.
2. Solidity compiler tab → *Advanced configurations*: EVM version **paris**, optimizer 200.
3. Deploy & run → *Injected Provider* (wallet on chain 44005). Deploy `PayeeRegistry`, then `SpritePayRouter` with `(0x456569838f1d43009A91ebA4263147Afd7233483, <registry>)`, then `IdentityRegistry`.

## Point the app at it

Put the printed `VITE_*` lines in `frontend/.env.local` (local) or the Vercel project's environment variables (hosted), then rebuild. `VITE_DATA_SOURCE=demo` switches back to the seeded simulation at any time.
