# EVM write path: ready (lanner-chain, feature `evm`)

`lanner_chain::evm::EvmChain` implements `ChainRead` and `ChainWrite` over the deployed contracts.
Proof: the full conformance suite (27 cases plus 3 seeded random sequences) passes on a fresh Anvil
(`--hardfork shanghai`) per test, through real signed transactions; `tests/erc1271.rs` covers contract-wallet
signatures. Read-only live checks against Aevum pass with the real deployment file.

## Use it

```toml
lanner-chain = { path = "../lanner-chain", features = ["evm"] }
tokio = { version = "1", features = ["rt-multi-thread", "macros", "time"] }
```

```rust
use lanner_chain::{evm::{parse_key, EvmChain, EvmConfig}, ChainRead, ChainWrite, InvoiceRef, PayArgs, Address};

// Chain id, RPC URL, deploy block and every address come from the deployment record. Nothing is baked in.
let cfg = EvmConfig::from_deployment(&std::fs::read_to_string("deployments/44005.json")?)?;
// Key from the environment; never print it. The first key is the acting account.
let key = parse_key(&std::env::var("AGENT_PRIVATE_KEY")?)?;
let chain = EvmChain::connect(cfg, vec![key]).await?;   // refuses a node on another chain, refuses plain http to a remote host

let pay = PayArgs { owner, invoice: InvoiceRef::from_id("INV-1042").unwrap(), payee, amount: Amount(1_000_000) }; // 1.000000 tUSD8. Amounts, addresses, tx hashes and reverts are lanner-types values.
let wallet = chain.simulate_pay(chain.account(), pay).await?;   // dry run: the wallet the money would reach, or the Revert
let tx = chain.pay(pay).await?;                                    // returns after the receipt: tx.hash, tx.at (chain ms)
let receipt = chain.receipt(tx.hash).await?;                       // PaymentReceipt read back from the Paid + Transfer logs
```

Owner setup before an agent can pay: `approve(Amount)` (token allowance to the router), `set_intent(Intent{agent, max_per_invoice, max_per_day, expiry_ms})`,
`approve_payee(payee)`; the payee calls `register_payee(wallet)`. All the other port calls (pause, rotation, recovery, `register_agent`, `send_native`) work the same way.

## What a write does

1. `eth_call` at `pending` (dry run). A refusal returns `ChainError::Revert(Revert::…)` decoded from the router, registry, identity, OZ-5 ERC-20 or `Error(string)` data. No gas spent.
2. Gas limit `eth_estimateGas × 1.25`; gas price `eth_gasPrice × 1.2`, capped by `EvmConfig::max_gas_price` if set.
3. Legacy (type 0, EIP-155) tx, signed locally, sent with `eth_sendRawTransaction`. Nonce kept per account in-process, re-read from the `pending` count after any failed send.
4. Polls the receipt (`poll_interval`, `receipt_timeout`, default 1 s / 120 s). A mined-but-reverted tx is replayed on the parent block to name the revert.

Logs (`wallet_history`, `find_payment`) are read in windows of `max_log_range` (default 1,000, Aevum's limit) from `deploy_block`; wallet history keeps a per-payee cursor.

## Checks

```sh
cargo test -p lanner-chain                       # ledger + Anvil conformance + ERC-1271 (needs Foundry: anvil, forge)
LANNER_DEPLOYMENT=/workspace/lanner-submission/deployments/44005.json \
  cargo test -p lanner-chain --test evm_live -- --ignored   # live, read-only
```
