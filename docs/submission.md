# DoraHacks submission: copy and paste

Final answers for the DoraHacks build page (Aevum Builder Challenge #1).

**Project name:** Lanner

**One-liner:** Quantum-resistant guardrails for AI invoice payments. Every payee is confirmed with ML-DSA-65 (NIST FIPS 204), and an AI agent pays only inside on-chain limits you sign, so a stolen key or a scam email can't redirect your stablecoins.

**Demo video:** https://vimeo.com/1254484841

**Live demo:** https://lanner.nora-gh.workers.dev (simulated ledger and wallet in the browser; the real policy engine runs)

**Code:** https://github.com/Amberesaiae/lanner

**Network:** Aevum testnet, chain 44005, RPC https://rpc-test.qday.info

**Contracts (verified on https://explorer-test.qday.info):**
- PayeeRegistry `0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed`
- Router `0x5CD6c7332Ef056675b4de053eA419bC9311dC15d` (listed on the explorer as `SpritePayRouter`, its name before the rename)
- IdentityRegistry `0xC3c723dD4873A60f52c33C4179dD9906097D95a8`
- Stablecoin tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483`

**On-chain proof:** `docs/aevum-proof.tsv` has 13 real testnet transactions, each with status 1, plus 3 rejections.

**Problem:** Stablecoin payments go to the wrong wallet and cannot be undone, an AI agent that holds a key can drain it, and today's ECDSA-only payee checks have no answer to future quantum attacks.

**Solution:**
- Quantum-resistant Confirmation of Payee: the payee signs a canonical statement (chain, payee, payout wallet, nonce, time) with ML-DSA-65 (FIPS 204). The owner and receipt screens verify it, and `PayeeProofs.anchor` binds its hashes on-chain to the payee's wallet (contract in the repo, deploy script ready).
- Payees register one payout wallet. Only the owner of that wallet can change it.
- Owners sign limits: per invoice, per day, and an expiry. The router contract enforces them on-chain.
- A first payment to a new payee is held for the owner to approve.
- Every payment leaves a receipt anyone can verify.

**Tech:** Solidity 0.8.24, a Rust policy engine and CLI, a React app, a Cloudflare Worker, and a post-quantum signing proof (`/contracts` route).

**Presenter name:** Lamptey Isaiah
