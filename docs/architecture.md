# Architecture

Lanner lets an AI agent pay supplier invoices in stablecoins without being able to redirect them. Three layers keep it honest:

1. **Quantum-resistant Confirmation of Payee.** A payee signs a canonical statement about its payout wallet with ML-DSA-65 (NIST FIPS 204). The hashes are anchored on-chain from the payee's own wallet, so the payout wallet is backed by both an ECDSA and a post-quantum signature.
2. **Signed on-chain limits.** The owner signs an intent (agent, per-invoice cap, per-day cap, expiry). `LannerRouter.pay` has no destination parameter: it reads the payout wallet from `PayeeRegistry` at execution time.
3. **Deterministic hold rules.** Before the agent signs, the policy engine holds first-time payees, recently changed wallets and over-cap invoices for a person, and every decision goes into a hash-chained audit log.

The language model only reads supplier emails into an invoice draft. It has no key, no tool and no `to` field.

## System overview

```mermaid
flowchart LR
  subgraph Browser["Browser: frontend/ (React, viem, wagmi)"]
    UI["Screens + AppProvider<br/>owner, payee and receipt flows"]
    RULES["domain/: hold rules, reconcile<br/>(TypeScript twin of lanner-policy)"]
    BAGENT["Browser agent loop<br/>(chain mode, own testnet key)"]
    PQW["lanner-pq-wasm<br/>ML-DSA-65 keygen, sign, verify"]
  end

  subgraph Worker["Cloudflare Worker: worker/"]
    API["/api/decide · /api/router-guard<br/>/api/audit · /api/healthz"]
    POLTS["policy.ts (live)<br/>parity-tested against lanner-policy"]
    POLW["policy-wasm.ts + lanner-policy-wasm<br/>(drop-in, built, not yet wired)"]
    WINT["intake.ts handler<br/>(ported, not yet routed)"]
    D1[("D1: audit_log<br/>hash-chained")]
    R2[("R2: lanner-media")]
  end

  subgraph Rust["Rust workspace: crates/"]
    CLI["lanner-cli<br/>lanner agent run-once · verify · pq"]
    AGENT["lanner-agent<br/>read, reconcile, dry-run, pay"]
    SIGNER["AgentSigner<br/>signs only pay + own identity"]
    POL["lanner-policy<br/>decide, router guards"]
    DOM["lanner-domain<br/>reconcile, intake rules"]
    CHAIN["lanner-chain (alloy)<br/>ChainRead / ChainWrite"]
    ABI["lanner-abi<br/>sol! bindings, revert decoding"]
    STORE["lanner-store<br/>SQLite / D1, audit chain,<br/>pending_payments"]
    PQ["lanner-pq<br/>ML-DSA-65 statements"]
    VERIFY["lanner-verify<br/>receipts, bytecode, audit chain"]
    SERVER["lanner-server (Axum)<br/>same routes as the Worker"]
    INTAKE["lanner-intake<br/>model step"]
    AUTH["lanner-auth<br/>SIWE, ERC-1271, sessions"]
  end

  LLM["Groq openai/gpt-oss-120b<br/>then one Gemini retry"]

  subgraph Aevum["QDay Aevum Testnet · chain 44005 · rpc-test.qday.info"]
    REG["PayeeRegistry<br/>payout wallet custody, EIP-712 rotate"]
    RTR["LannerRouter<br/>pay(owner, invoiceId, payee, amount)"]
    IDN["IdentityRegistry<br/>agent identity (ERC-8004-style)"]
    PRF["PayeeProofs<br/>PQ anchor (in repo, not deployed)"]
    RV2["LannerRouterV2<br/>payTo(expectedWallet) (in repo, not deployed)"]
    TOK["tUSD8 (ERC-20, 6 decimals)"]
  end

  UI --> RULES
  RULES --> BAGENT
  UI -->|"owner txs: setIntent, approve, pay"| RTR
  UI -->|"register, rotate"| REG
  BAGENT -->|"simulate, then pay"| RTR
  UI --> PQW
  PQW -.->|"anchor(pqKeyHash, statementHash)"| PRF

  API --> POLTS
  API --> D1
  POLW -.-> POL

  CLI --> AGENT
  AGENT --> DOM --> POL
  AGENT --> STORE
  AGENT --> SIGNER --> CHAIN
  CHAIN --> ABI
  CHAIN -->|"JSON-RPC"| RTR
  CHAIN -->|"reads"| REG
  SIGNER -.->|"register_agent"| IDN
  CLI --> PQ
  CLI --> VERIFY
  PQ -.->|"check against anchored hashes"| PRF
  SERVER --> POL
  SERVER --> INTAKE --> LLM
  SERVER --> AUTH
  SERVER --> STORE
  WINT -.-> LLM

  RTR -->|"payoutWalletOf(payee)"| REG
  RTR -->|"transferFrom(owner → registered wallet)"| TOK
```

Solid arrows are wired at `main`. Dashed arrows are built and tested but not live in the deployed demo (see [What runs where](#what-runs-where)).

## Components

| Component | Path | Role |
|---|---|---|
| `PayeeRegistry` | `contracts/src/PayeeRegistry.sol` | Who gets paid. `register(wallet)` once per payee identity. `rotate(newWallet, sig)` needs an EIP-712 `Rotate(payee,newWallet,nonce)` signature from the **current** payout wallet. `requestRecovery` starts a 72-hour public delay that only the current wallet can veto. |
| `LannerRouter` | `contracts/src/LannerRouter.sol` | Moves tUSD8. `pay(owner, invoiceId, payee, amount)` has **no destination parameter**. Caller must be the owner or the owner's active agent; per-invoice and per-day caps, expiry, pause, approved payees, one payment per `(owner, invoiceId)`. The router never holds funds. |
| `IdentityRegistry` | `contracts/src/IdentityRegistry.sol` | Agent identity (ERC-8004-style): an agent registers itself with its own wallet and gets an incrementing id. |
| `PayeeProofs` | `contracts/src/PayeeProofs.sol` | On-chain anchor for the post-quantum payee confirmation: a registered payee sends `anchor(keccak256(pqPublicKey), keccak256(statement))`. No admin, no upgrade, no funds. Deploy steps: `docs/plan/V2-DEPLOY.md`. |
| `LannerRouterV2` | `contracts/src/LannerRouterV2.sol` | Adds `payTo(expectedWallet)` so the chain itself rejects a payment whose registered wallet moved after judgment. Not deployed; the agent does the same check with a dry run today. |
| `frontend/` | React 18, TypeScript, Vite, viem, wagmi, ConnectKit | Owner, payee and public receipt screens. Demo mode runs on a simulated ledger; chain mode talks to the deployed contracts. Runs the TypeScript hold rules locally and, in chain mode, a browser agent with its own testnet key. `/contracts` shows the deployment and the PQ proof. |
| `worker/` | Cloudflare Worker, D1, R2 | Serves the built app and the policy API (`/api/decide`, `/api/router-guard`, `/api/audit`, `/api/healthz`). Every decision is appended to a hash-chained D1 audit log. Never signs. |
| `lanner-types` | `crates/lanner-types` | Wire types shared by every crate; amounts as decimal strings. |
| `lanner-policy` | `crates/lanner-policy` | Hold rules (`decide`) and the router's pay guards. Pure, integer minor units. |
| `lanner-policy-wasm` | `crates/lanner-policy-wasm` | `wasm32` build of `lanner-policy` with a 4-function C ABI, for the Worker. |
| `lanner-domain` | `crates/lanner-domain` | Reconciliation, invoice refs, email intake rules, address diffs, notice codes. |
| `lanner-abi` | `crates/lanner-abi` | `alloy::sol!` bindings from the pinned contract ABIs, plus revert decoding. |
| `lanner-chain` | `crates/lanner-chain` | Read and write port over the contracts (alloy) on Aevum or Anvil, plus an in-memory ledger for tests. |
| `lanner-agent` | `crates/lanner-agent` | One agent pass; see [Agent payment path](#agent-payment-path). |
| `lanner-store` | `crates/lanner-store` | Optimistic-concurrency store, hash-chained audit log, `pending_payments`; in-memory and SQLite/D1 backends. |
| `lanner-pq` / `lanner-pq-wasm` | `crates/lanner-pq*` | ML-DSA-65 statements, signing and checks; the wasm build runs in the browser. |
| `lanner-intake` | `crates/lanner-intake` | The `/api/intake` model step: Groq first, one Gemini retry, strict JSON schema, typed status mapping. |
| `lanner-auth` | `crates/lanner-auth` | SIWE (EIP-4361) for EOAs and ERC-1271 wallets, single-use nonces, HMAC sessions. |
| `lanner-server` | `crates/lanner-server` | Axum server for local and Docker runs with the Worker's routes plus `/api/intake`. |
| `lanner-verify` | `crates/lanner-verify` | Receipts from raw logs, deployed bytecode against source, audit hash chain. |
| `lanner-cli` | `crates/lanner-cli` | The `lanner` command: `evaluate`, `reconcile`, `verify-*`, `pq keygen/sign/verify`, `agent run-once`. |

## End-to-end payment flow

```mermaid
sequenceDiagram
  participant S as Supplier email
  participant M as Intake model (Groq → Gemini)
  participant P as Policy (lanner-policy)
  participant A as Agent (lanner-agent)
  participant R as LannerRouter
  participant G as PayeeRegistry
  participant T as tUSD8
  S->>M: untrusted text
  M-->>P: invoice draft (JSON only, unknown keys stripped)
  P->>P: hold rules: first-time payee, wallet changed, over cap
  alt held
    P-->>A: hand to a person
  else routine
    A->>R: eth_call pay(...) dry run
    R->>G: payoutWalletOf(payee)
    A->>A: abort if destination ≠ judged wallet
    A->>R: pay(owner, invoiceId, payee, amount)
    R->>R: caller is active agent, not paused, not expired, payee approved, no replay, within caps
    R->>G: payoutWalletOf(payee)
    R->>T: transferFrom(owner, registered wallet, amount)
    R-->>A: Paid event → receipt
  end
```

## Agent payment path

`lanner agent run-once` (`crates/lanner-agent`: `once.rs`, `cycle.rs`, `signer.rs`):

1. **Read** the owner's intent, pause flag, `spent_today`, tUSD8 balance and allowance, the agent's gas, and each payee's registered wallet and recent changes.
2. **Reconcile** every invoice through the policy and pin the wallet each payee had at judgment time.
3. **Pending check**: refuse if `pending_payments` (SQLite) still holds an unresolved tx for the same `(owner, invoice)`, so a crash never double-pays.
4. **Dry run** `pay` with `eth_call`; abort with `DestinationMoved` if the registered wallet changed since judgment.
5. **Sign and send** with `AgentSigner`, whose `ChainWrite` refuses every method except `pay` and its own `register_agent`. Record the tx as pending, wait for the receipt, mark it confirmed or failed.

The browser agent in `frontend/src/state/app.tsx` follows the same read, reconcile, dry-run, pay loop with its own testnet key.

## Quantum-resistant Confirmation of Payee

- **Statement** (79 bytes): `"LANNER-PAYEE-V1" || chainId || payee || payoutWallet || nonce || issuedAt`, signed with ML-DSA-65 (FIPS 204).
- **Anchor**: the payee's wallet calls `PayeeProofs.anchor(keccak256(publicKey), keccak256(statement))`. `msg.sender` is the ECDSA half; the hashes bind the post-quantum half.
- **Check**: `lanner pq verify` and the browser (`frontend/src/pq`, `lanner-pq-wasm`) recompute the statement from on-chain facts and verify the signature. It is evidence on top of the registry, not a replacement for it.
- **Status**: signing and verification run in the app and CLI. `PayeeProofs` is in the repo with a deploy script; until it is deployed the demo marks anchors as simulated.

## What runs where

| Piece | Live demo (`lanner.nora-gh.workers.dev`) | Local / CLI |
|---|---|---|
| App | Demo mode: simulated wallet and ledger | Demo or chain mode against Aevum |
| Hold rules | In the browser (TypeScript) and on the Worker (`policy.ts`) | `lanner-policy` via CLI and `lanner-server` |
| Audit log | D1, hash-chained | SQLite via `lanner-store` |
| Intake | Not routed on the Worker | `lanner-server` `/api/intake` with `lanner-intake` |
| Agent | Browser agent (chain mode only) | `lanner agent run-once` |
| PQ proofs | In-browser ML-DSA-65, anchor simulated | `lanner pq` and `PayeeProofs` once deployed |
| Contracts | `PayeeRegistry`, `LannerRouter`, `IdentityRegistry` on chain 44005 | Same, plus Anvil for tests |

Deployed addresses live in `deployments/44005.json`. The router at `0x5CD6c7332Ef056675b4de053eA419bC9311dC15d` appears on the explorer as `SpritePayRouter`, its name before the rename; the bytecode matches `contracts/src/LannerRouter.sol`.

## Trust boundaries

- Only the contracts survive a compromised browser, agent or server: no destination parameter, caps, expiry, pause, approved payees, replay protection.
- Off-chain rules are stricter than the contracts (they also hold new payees and recent wallet changes) but are advisory.
- The model is untrusted input: its output is a draft merged under the deterministic rules.
- Keys: the owner key stays in the wallet; the agent key is scoped to `pay`; the Worker holds no signing key.

See also: [`docs/flows.md`](flows.md), [`docs/threat-model.md`](threat-model.md), [`docs/cloudflare.md`](cloudflare.md), [`docs/architecture/FLOOR-PLAN.md`](architecture/FLOOR-PLAN.md).
