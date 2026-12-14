# Lanner

<img src="frontend/public/icon-512.png" alt="Lanner falcon logo" width="96" />

**Quantum-resistant guardrails for AI invoice payments: stablecoin payables an AI agent can run, and a scammer can't redirect.**

[![MIT](https://img.shields.io/badge/license-MIT-f5c518)](LICENSE) ![Solidity 0.8.24](https://img.shields.io/badge/solidity-0.8.24-111) ![Rust](https://img.shields.io/badge/rust-policy%20engine-111) ![Aevum 44005](https://img.shields.io/badge/aevum-testnet%2044005-f5c518) ![Contracts verified](https://img.shields.io/badge/contracts-verified-111) ![ML-DSA-65](https://img.shields.io/badge/ML--DSA--65-FIPS%20204-f5c518)

**[Live demo](https://lanner.nora-gh.workers.dev)** · **[Demo script](docs/demo-script.md)** · **[On-chain proof](docs/aevum-proof.tsv)** · **[Submission answers](docs/submission.md)**

Built for the Aevum Builder Challenge #1 (QDay × PQA Labs) on QDay Aevum Testnet (EVM, chain `44005`), paying in the challenge's test stablecoin tUSD8 (6 decimals).

- Live demo: https://lanner.nora-gh.workers.dev (demo mode: simulated wallet and chain; add `?scenario=busy` for a populated dashboard)
- Contracts: deployed and source-verified on the Aevum explorer (addresses below)
- On-chain proof: 13 transactions on Aevum, listed below with explorer links; payments checked by the Rust CLI
- Quantum-resistant Confirmation of Payee: payees sign their payout wallet with ML-DSA-65 (NIST FIPS 204), checked in the app and the CLI and anchored on-chain by `PayeeProofs`

## Problem

Invoice fraud works by changing where money goes: a "we changed our bank details" email, a swapped wallet address, an agent that trusts the wrong message. Payment rails let the payer pick any destination, so one fooled person or one fooled AI agent loses the money.

Lanner takes the destination out of the payer's hands. A payee registers their payout wallet on-chain. The router's `pay` function has no destination parameter: it reads the payout wallet from the registry when the payment executes. Only the current payout wallet can sign a change, or a 72-hour public recovery that the current wallet can veto. An AI agent can pay invoices on the owner's behalf, inside caps the owner sets on-chain.

## Quantum-resistant Confirmation of Payee

ECDSA wallet signatures are what a future quantum attacker would forge first. Lanner backs each payout wallet with a second, post-quantum signature:

- The payee signs a canonical 79-byte statement (`LANNER-PAYEE-V1`, chain id, payee, payout wallet, rotation nonce, time) with **ML-DSA-65 (NIST FIPS 204)** (`crates/lanner-pq`, and `crates/lanner-pq-wasm` in the browser).
- The payee's wallet anchors `keccak256(publicKey)` and `keccak256(statement)` with `PayeeProofs.anchor`, binding the ECDSA and post-quantum halves.
- The owner and receipt screens and `lanner pq verify` recompute the statement from on-chain facts and verify the signature; the app shows the payee as PQ-confirmed only when it checks out.

`PayeeProofs` is in `contracts/src` with a deploy script (`docs/plan/V2-DEPLOY.md`) but is not deployed yet, so the live demo marks anchors as simulated. Details: [docs/architecture.md](docs/architecture.md#quantum-resistant-confirmation-of-payee).

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI["Lanner app<br/>React + viem, TypeScript hold rules"]
        PQW["lanner-pq-wasm<br/>ML-DSA-65 sign / verify"]
    end
    subgraph Cloudflare["Cloudflare Worker (lanner)"]
        API["/api/decide, /api/router-guard, /api/audit<br/>hold rules, parity-tested against lanner-policy"]
        D1[("D1<br/>hash-chained audit log")]
    end
    subgraph Rust["Rust engine (crates/)"]
        Agent["lanner-agent<br/>scoped signer: pay only"]
        Chain["lanner-chain + lanner-abi<br/>alloy over JSON-RPC"]
        Policy["lanner-policy / lanner-domain"]
        PQ["lanner-pq<br/>ML-DSA-65 (FIPS 204)"]
        Intake["lanner-intake<br/>Groq, then Gemini"]
    end
    subgraph Aevum["QDay Aevum Testnet (44005)"]
        Router["LannerRouter<br/>pay(owner, invoiceId, payee, amount)"]
        Registry["PayeeRegistry<br/>payout wallet custody"]
        Identity["IdentityRegistry<br/>agent identity"]
        Proofs["PayeeProofs<br/>PQ anchor (not deployed yet)"]
        Token["tUSD8"]
    end
    UI -->|owner txs| Router
    UI --> PQW -.->|anchor| Proofs
    API --> D1
    Agent --> Policy
    Agent --> Chain -->|pay under intent| Router
    Agent -.-> Identity
    PQ -.->|verify against anchor| Proofs
    Intake -.->|invoice draft only| Policy
    Router -->|payoutWalletOf| Registry
    Router -->|transferFrom owner → registered wallet| Token
```

The full diagram, component table, payment sequence and what runs where are in [docs/architecture.md](docs/architecture.md).

| Path | What |
|---|---|
| `contracts/` | `PayeeRegistry`, `LannerRouter`, `IdentityRegistry` (ERC-8004-style), plus `PayeeProofs` (ML-DSA-65 anchor) and `LannerRouterV2` (`payTo`), both not deployed yet; Foundry tests (25, including attack tests). EVM target `paris` |
| `deployments/44005.json` | The one record of the network and the deployed addresses. Scripts read it |
| `frontend/` | The app (React, TypeScript, viem, wagmi). Demo mode on a simulated ledger, or chain mode on the deployed contracts |
| `worker/` | The Cloudflare Worker behind the live demo: static app, policy API (`policy.ts`, parity-tested against `lanner-policy`; a `lanner-policy-wasm` drop-in is built), D1 audit log, `POST /api/intake` (Groq first, Gemini fallback; open to everyone, rate-limited) and `GET /api/agent/status`. The paying agent is the browser key each owner authorises on-chain; the Worker never signs |
| `crates/` | The Rust engine: wire types, hold rules, chain adapter, sign-in, storage, intake, post-quantum payee confirmation, Axum server |
| `scripts/aevum-proof.sh` | Reruns the on-chain flows below and records every transaction |
| `docs/` | Architecture, threat model, privacy note, deploy guide, audit scope, demo script, [roadmap and business](docs/business.md) |

### Rust engine crates

| Crate | Role |
|---|---|
| `lanner-types` | Wire types shared by every crate: newtypes, camelCase serde, amounts as decimal strings |
| `lanner-policy` | Hold rules (`decide`) and the router's pay guards, pure, in integer minor units |
| `lanner-policy-wasm` | wasm32 build of `lanner-policy` that the Cloudflare Worker calls, JSON in and JSON out |
| `lanner-domain` | Reconciliation, invoice refs, email intake rules, address diffs, notice codes |
| `lanner-chain` | Read and write port over the deployed contracts (alloy), Aevum or Anvil, plus the in-memory ledger |
| `lanner-store` | Optimistic-concurrency store and the hash-chained audit log, with in-memory and SQLite/D1 backends |
| `lanner-auth` | Sign-in: SIWE (EIP-4361) messages verified for EOAs and ERC-1271 contract wallets, single-use nonces, HMAC session tokens |
| `lanner-server` | Axum server for local and Docker runs, serving the same routes as the Worker |
| `lanner-pq` | Post-quantum payee confirmation with ML-DSA-65 (FIPS 204) signatures |
| `lanner-verify` | Receipts from raw logs, deployed bytecode against this source, and the audit hash chain |
| `lanner-cli` | The `lanner` command: evaluate, reconcile, verify receipts/contracts/audit, `pq`, and `lanner agent run-once` |
| `lanner-abi` | `alloy::sol!` bindings for the contracts from pinned ABIs, and revert decoding |
| `lanner-agent` | One agent pass: read the chain, record outside payments, re-judge, dry-run, pay; the agent signer signs only `pay` and its own identity registration |
| `lanner-intake` | The `/api/intake` model step: Groq first, one Gemini retry, typed status mapping |

`cargo test --workspace` passes 312 tests.

## Core flows

1. **Payee registers a payout wallet.** The payee calls `PayeeRegistry.register(wallet)`. Nobody else can set it.
2. **Owner pays an invoice.** `LannerRouter.pay(owner, invoiceId, payee, amount)` pulls tUSD8 from the owner straight to the payee's registered wallet. The router never holds funds. Paying a payee yourself approves them for the agent.
3. **Agent pays under an intent.** The owner signs an on-chain intent: agent address, per-invoice cap, daily cap, expiry. The agent pays approved payees within it. Over-cap, replayed, paused, expired or unknown-payee payments revert.
4. **Payout wallet rotation.** The current payout wallet signs an EIP-712 message to move to a new wallet. The next payment lands in the new wallet with no change on the payer's side. The app holds payments to recently changed wallets for a person.
5. **Hold rules off-chain.** Before paying, the app asks the policy (`/api/decide`) whether the agent may pay or must hand the invoice to a person, and logs each decision to a hash-chained audit log.

## Proof of Aevum usage

Deployed from `0x958232900a32ADcCffe161Fd2cAf744c84B8D306`. Source is verified on the explorer (Blockscout), and `lanner verify-contracts` reports a full bytecode match for all three against `contracts/` (solc 0.8.24). The contracts have no owner or admin: anyone can register as a payee, and each owner sets only their own intent.

| Contract | Address |
|---|---|
| PayeeRegistry | [`0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed`](https://explorer-test.qday.info/address/0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed) |
| LannerRouter | [`0x5CD6c7332Ef056675b4de053eA419bC9311dC15d`](https://explorer-test.qday.info/address/0x5CD6c7332Ef056675b4de053eA419bC9311dC15d) |
| IdentityRegistry | [`0xC3c723dD4873A60f52c33C4179dD9906097D95a8`](https://explorer-test.qday.info/address/0xC3c723dD4873A60f52c33C4179dD9906097D95a8) |
| tUSD8 (challenge token) | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |

Note: the router was deployed before the project took the name Lanner, so the explorer lists it as `SpritePayRouter`. The bytecode is the same as `contracts/src/LannerRouter.sol` apart from the contract name in the metadata. Redeploying would give it the new name on-chain.

Flows run by `scripts/aevum-proof.sh` on 11 Dec 2026. Every receipt has status 1. Owner = deployer, merchant payee `0xc4a37dF211979D275446e3CB6C1ec67C7EE13D0d`, agent `0x5a7F582bd212Ab4033BC6DE5Ab4091e6B56576C6`, payout wallets A `0x332622c4FFa742327b4245E5c2e0bF844adDA3F8` and B `0xB206860eC178Ad68a180D700977BB482211902fd`.

The last column is `lanner verify-receipt <tx> --contracts contracts` from the Rust CLI: it reads the receipt, decodes the `Paid` event and the invoice id, and checks the router's on-chain code against the source. The first run keyed invoices by a hash, which isn't the app's invoice encoding, so the CLI can't decode those three; the second run (INV-1001, INV-1002, INV-1005) uses the app's encoding and all three verify.

| # | Step | Transaction | CLI |
|---|---|---|---|
| 1 | fund agent gas (0.01 tQDAY) | [`0x68de6e7e…dbaf72`](https://explorer-test.qday.info/tx/0x68de6e7e776e5887546cb73855493f0844cf82a1fcb0df63ca429db3eedbaf72) |  |
| 2 | fund merchant gas (0.01 tQDAY) | [`0x513eb3f1…7d1868`](https://explorer-test.qday.info/tx/0x513eb3f174523cd16f972a99623e8bfbf117b7b32a969c421da1a13e517d1868) |  |
| 3 | merchant registers payout wallet A | [`0x3906421f…201f16`](https://explorer-test.qday.info/tx/0x3906421fd05a9452dbae54257815e6d0c9e36ef56dd875b3530348c1a2201f16) |  |
| 4 | agent registers identity | [`0xbb6e69f4…5403c0`](https://explorer-test.qday.info/tx/0xbb6e69f4225755c9cf200545ec2ec0b54fdeb507b1b385bdb2c031f4475403c0) |  |
| 5 | owner approves router for 1 tUSD8 | [`0x9e1e03ec…1faa7e`](https://explorer-test.qday.info/tx/0x9e1e03ec496107271e6efb2edccede87328ab9614efc1c3d5f9f8841f71faa7e) |  |
| 6 | owner sets agent intent (0.5/invoice, 1/day, 30d) | [`0xc33d078b…76cbce`](https://explorer-test.qday.info/tx/0xc33d078bee4a3e37857775163747ad63e4801c242912895cca05fbac0876cbce) |  |
| 7 | owner pays invoice 0.10 tUSD8 (first run, hashed invoice key) | [`0x7a32748f…02f207`](https://explorer-test.qday.info/tx/0x7a32748fd235ff8c9409ba708db5076a4c56b29e4a082f09391766d0e102f207) |  |
| 8 | agent pays invoice 0.25 tUSD8 under intent (first run, hashed invoice key) | [`0xbc440d66…053acb`](https://explorer-test.qday.info/tx/0xbc440d663b3ab253df09e2887817d2b105243ce2f54ec65a94a64a107c053acb) |  |
| 9 | payout wallet A signs rotation to wallet B | [`0xaee118e2…b730fa`](https://explorer-test.qday.info/tx/0xaee118e27bc8ec1e68eeede9dbc23c6ff08b009b946336bd929a631462b730fa) |  |
| 10 | agent pays invoice 0.05 tUSD8 after rotation, lands in wallet B (first run, hashed invoice key) | [`0xaa84e6ac…a5a8b4`](https://explorer-test.qday.info/tx/0xaa84e6acffe64610f3a43d3585eff369f7e2536c7c0bc5b5a6c5818daea5a8b4) |  |
| 11 | owner pays invoice INV-1001 0.10 tUSD8 (approves payee) | [`0x627f7bc4…412d06`](https://explorer-test.qday.info/tx/0x627f7bc473067b60627e047d39818b3774cbab0fb343f820dddcd4f6f7412d06) | verified |
| 12 | agent pays invoice INV-1002 0.25 tUSD8 under intent | [`0xee1d2f6d…8f8387`](https://explorer-test.qday.info/tx/0xee1d2f6d86ec479edb016e3d61eaa07bf33d271c65dedc711280db87b68f8387) | verified |
| 13 | agent pays invoice INV-1005 0.05 tUSD8, lands in wallet B | [`0xf92fab54…946d81`](https://explorer-test.qday.info/tx/0xf92fab54759df3488cb4c8281097c6593febb69deda70768855b4acc40946d81) | verified |

Afterwards wallet A held 0.35 tUSD8 (the two payments before rotation) and wallet B held 0.45 tUSD8 (every payment after it), though the payer never named either wallet.

The script also checks that the router refuses bad agent payments, by simulating them against the live contracts (`eth_call`, no transaction sent):

| Attempt | Result |
|---|---|
| agent over per-invoice cap (0.75 > 0.5) | `reverted: ExceedsPerInvoiceCap(750000 [7.5e5], 500000 [5e5])` |
| agent replays paid invoice INV-1002 | `reverted: InvoiceAlreadyPaid` |
| agent pays an unregistered address | `reverted: PayeeNotRegistered` |

## Setup

Requirements: Node 20+, Foundry, jq, and Rust (stable) for `crates/`.

```bash
# contracts
cd contracts && forge install foundry-rs/forge-std --no-git && forge test

# app, demo mode (nothing to configure)
cd frontend && npm install && npm run dev

# Rust engine (some tests start a local Anvil chain, read contracts/out and run Node reference scripts)
cd contracts && forge build && cd ..
for d in crates/lanner-auth/tests/ref crates/lanner-chain/parity crates/lanner-domain/parity crates/lanner-server/parity; do (cd $d && npm ci); done
cargo test --workspace   # 312 tests; checked with Foundry 1.5.1
```

Environment variables (names only; see `frontend/.env.example` for every app setting):

| Where | Variables |
|---|---|
| Deploy (`contracts/script/Deploy.s.sol`) | `RPC_URL`, `DEPLOYER_PRIVATE_KEY`, `TOKEN`, `VERIFIER_URL` |
| Proof script | `DEPLOYER_PRIVATE_KEY`, `AGENT_PRIVATE_KEY`, `AGENT_ADDRESS`, `MERCHANT_PRIVATE_KEY`, `MERCHANT_ADDRESS`, `PAYOUT_A_PRIVATE_KEY`, `PAYOUT_A_ADDRESS`, `PAYOUT_B_ADDRESS`, optional `RPC_URL`, `AGENT_METADATA_URI`, `INVOICE_START` |
| App, chain mode | `VITE_DATA_SOURCE=chain`, `VITE_RPC_URL`, `VITE_TOKEN_ADDRESS`, `VITE_ROUTER_ADDRESS`, `VITE_PAYEE_REGISTRY_ADDRESS`, `VITE_IDENTITY_REGISTRY_ADDRESS`, `VITE_DEPLOY_BLOCK` |
| Worker secrets | `SESSION_SECRET`, `GROQ_API_KEY`, `GEMINI_API_KEY`; optional `GROQ_MODEL`, `GROQ_URL`, `GEMINI_MODEL`, `GEMINI_BASE_URL`, `INTAKE_PER_MIN` |

Deploy and rerun the proof (testnet-only keys):

```bash
cd contracts
TOKEN=$(jq -r .token.address ../deployments/44005.json) forge script script/Deploy.s.sol:Deploy \
  --rpc-url "$RPC_URL" --private-key "$DEPLOYER_PRIVATE_KEY" --broadcast \
  --verify --verifier blockscout --verifier-url "$VERIFIER_URL"
cd .. && ./scripts/aevum-proof.sh check && ./scripts/aevum-proof.sh all
```

## Known limits

- **Router v2 `payTo` isn't deployed.** The deployed router has no `payTo(expectedWallet)`, so the agent checks the destination itself: it dry-runs the payment and refuses to sign if the registered wallet differs from the one it judged.
- **No KMS signer.** The agent signs with a local key; a key-management-service signer isn't built.

## Live demo status

Checked on 11 Dec 2026 with headless Chrome:

- Works: landing, account creation (simulated wallet) through to setup, and the dashboard, invoices, agent, receipts and payer pages with `?scenario=busy`. No console errors. `GET /api/healthz` and `GET /api/audit` respond, and `/api/decide` and `/api/router-guard` validate input.
- Not wired: the deployed build runs in demo mode, so its payments are simulated, not on Aevum (the on-chain proof is above). The UI never calls `/api/intake`, and the Worker answers it with 404: the handler is ported in `worker/src/intake.ts` but `worker/src/index.ts` doesn't route it yet. Real sign-in needs the Postgres-backed `/api/business`, which isn't ported to the Worker.

## Tech

Solidity 0.8.24 and Foundry · React 18, TypeScript, Vite, viem, wagmi, ConnectKit · Cloudflare Workers, D1, R2 · Rust (alloy, axum, tokio, rusqlite, ml-dsa) with the policy compiled to WASM · Groq and Gemini for email intake · EIP-712, EIP-1271, ERC-6492, SIWE, ML-DSA-65 (FIPS 204).

## License

MIT, see [LICENSE](LICENSE). Third-party credits are in [NOTICE](NOTICE).
