# Innovation research: what we could use, and what to leave out

Researched 10 Dec 2026, 23:00–23:30 UTC, with web search. Every claim has its source. "Recommendation" marks my
judgement. Deadline for the Aevum Builder Challenge: **11 Dec 2026, 08:00 UTC**.

## 1. The one that fits QDay best: post-quantum signatures

**What QDay says about itself.** QDay calls itself "the trust layer behind every agentic transaction", with "a
migration path to post-quantum signatures built in": classical ECDSA, then hybrid ECDSA + ML-DSA-65, then native
post-quantum signing. Native PQ accounts are on the roadmap for a testnet in Q2 2027 and mainnet in Q4 2027.
Source: https://qday.io/ (roadmap section). The Aevum getting-started page says accounts on Aevum today are standard
ECDSA, and the ML-DSA-65 precompile addresses on the wiki are "provisional until they are confirmed at launch".
Source: https://qday.io/news/aevum-testnet-getting-started. QDay's own agentic-payments post says hybrid ECDSA +
ML-DSA-65 is "in progress on Aevum Testnet". Source: https://qday.io/news/agentic-payments.

**The wider market is moving now.** In the week before this research:
- Polygon put native ML-DSA verification on devnet and plans an ML-DSA-65 precompile, chosen partly because Apple's
  Secure Enclave supports it (3 Dec 2026). https://polygon.technology/blog/polygon-post-quantum-readiness
- Crossmint published a post-quantum plan: PQ signers on EVM chains in January 2027 through smart accounts, "at a high
  gas cost today" (8 Dec 2026). https://www.crossmint.com/announcement/post-quantum-readiness-plan
- An NSA advisory told national-security systems to speed up the move to PQ cryptography (linked from Polygon's post).
- EIP-8355 proposes ML-DSA-44/65/87 verification precompiles (July 2026). https://eips.ethereum.org/EIPS/eip-8355
- A systematisation paper on post-quantum stablecoins: ML-DSA-65 public key 1,952 B, signature 3,309 B, "no deployed EVM
  precompile", about 52.9k calldata gas for the signature alone. https://arxiv.org/html/2610.02435v1
- Dash will let masternode owners pre-set "the one PQ-safe address the collateral may ever be sent to" (5 Dec 2026).
  https://www.dash.org/blog/dash-post-quantum-cryptography — this is close to Lanner's idea: a fixed destination
  that only the owner's key can change.

**Rust is the natural tool for this.** Mature pure-Rust ML-DSA crates exist:
- `ml-dsa` (RustCrypto), FIPS 204 final, Apache-2.0/MIT, about 3.5M recent downloads, **not independently audited**.
  https://crates.io/crates/ml-dsa
- `fips204` (IntegrityChain), `no_std`, no `unsafe`, constant-time within an attempt, ships a WASM example.
  https://github.com/integritychain/fips204
- `libcrux-ml-dsa` (Cryspen), arithmetic formally verified with hax/F\*. https://crates.io/crates/libcrux-ml-dsa
- `mldsa65-wasm` npm packages built on RustCrypto's crate show the browser route works. https://github.com/UneBaguette/mldsa.wasm

**Recommendation: "Quantum-safe Confirmation of Payee".** The payee already proves wallet ownership with an ECDSA
signature (PayeeRegistry). Add a second, post-quantum proof: in the browser, a Rust→WASM module generates an ML-DSA-65
key for the payee and signs the statement "payee P is paid at wallet W, on chain 44005, nonce N". Anyone can verify it
(the business's review screen, the public receipt, the CLI) with the same Rust code. The hash of the PQ public key and
of the signed statement is anchored on Aevum by a small new contract, so the binding is on-chain even though the
signature check is off-chain today. When QDay's ML-DSA-65 precompile goes live, the same statement can be verified
on-chain. This is exactly QDay's own "hybrid ECDSA + ML-DSA-65" step, applied to the most fraud-prone thing in B2B
payments: where the money goes. Nobody in the organisers' Q&A (strategy.md §1) claims anything like it.

Honest limits to state: the PQ key lives in the browser (no hardware support yet), verification is off-chain until the
precompile exists, the ECDSA wallet is still the account that moves funds, and the crates are unaudited.

## 2. Agent payment standards: borrow the vocabulary, not the plumbing

| Standard | What it is (Nov–Dec 2026) | Use for Lanner? |
|---|---|---|
| **AP2** (Agent Payments Protocol) | Google's permission-layer protocol: signed "mandates" record what a user authorised an agent to spend, for how much, until when. v0.2 (Apr 2026) adds "Human Not Present" payments; donated to the FIDO Alliance. Gemini now pays through it. Rail-agnostic, moves no money. Sources: https://ap2-protocol.org/, https://www.meshpay.com/blog/agentic-payment-protocols-compared, https://aiagentinterviews.com/blog/agent-payments-november-2026-ap2-ucp-x402-mpp | **Yes, as a format.** Our signed limits *are* an open payment mandate, enforced on-chain instead of by a merchant. Export them as an AP2-shaped JSON object and say so. Cheap, and it speaks the judges' language for "agentic mechanics". |
| **x402** | HTTP 402 pay-per-request; x402 Foundation under the Linux Foundation; 99.6% of value in USDC (Sep 2026). QDay says its facilitator is live on Aevum testnet but has no published endpoints. Sources: https://docs.x402.org/core-concepts/facilitator, https://protofire.io/guides/agentic-payment-protocols/, https://qday.io/build | **No.** Invoices are not per-request API payments, and the starter kit says there's no supported endpoint. Mention it as roadmap only. |
| **ERC-4337 session keys / stablecoin paymaster** | QDay lists them as live on testnet; the starter kit says there's "no officially supported bundler or paymaster" and to write limits into your own contract. Source: https://github.com/qday-io/aevum-starter-kit | **No for tonight.** Our router *is* a scoped session for one agent (per-invoice cap, daily cap, expiry, pause, revoke). Say that. |
| **ERC-8004** trustless agents | Identity, reputation and validation registries for agents. https://eips.ethereum.org/EIPS/eip-8004. The starter kit says QDay's registry isn't open for this challenge. | We already have our own `IdentityRegistry` in the same shape. Keep it, name the link. |
| **Visa Intelligent Commerce / Mastercard Agent Pay** | Card-network agent credentials; Visa runs a B2B invoice pilot with BILL and Billtrust. https://www.insidedeeptech.com/agentic-payments-ai-agent-payment-ecosystem-full-guide/ | Utility evidence only: the incumbents think agent-paid invoices are real. |

## 3. Under-used stablecoin primitives we can actually ship

| Primitive | Facts | Recommendation |
|---|---|---|
| **EIP-3009** `transferWithAuthorization` / `receiveWithAuthorization` | Pay by signature; a relayer pays gas; random 32-byte nonces so many invoices can be outstanding; `receiveWithAuthorization` can only be submitted by the payee, which stops front-running. Stable's docs derive the nonce from invoice metadata so each payment maps to one invoice and can't be paid twice. tUSD8 supports EIP-3009 and EIP-2612 (starter kit). Sources: https://eips.ethereum.org/EIPS/eip-3009, https://docs.stable.xyz/en/how-to/pay-with-invoice, https://tomcn.uk/news/2026-10-20-eip-3009-vs-eip-2612-vs-permit2-gasless-usdc | **Roadmap, not tonight.** It bypasses our router (a signed `to` address *is* a destination field), so it would weaken the core claim. Only safe if `to` is the router or the registered wallet checked by a contract. Write it up as "gasless for the payer, without a destination field". |
| **ERC-7730 Clear Signing** | JSON descriptors so wallets show human-readable intent instead of calldata. EF launched a neutral registry in May 2026; Ledger supports v1. https://blog.ethereum.org/2026/05/12/clear-signing-announcement, https://ercs.ethereum.org/ERCS/erc-7730 | **Yes, cheap.** Write `contracts/clear-signing/SpritePayRouter.json` so a Ledger shows "Pay invoice INV-1010, 450.00 tUSD8, to the payee's registered wallet". About 45 min. Strong for Safety ("clear review and approval steps"). |
| **Transaction simulation before signing** | Already in the router path (`simulatePay`). | Show it in the demo: "Checked on Aevum: this payment would land in Efua's registered wallet." |
| **Paymaster gas in stablecoin** | Circle's paymaster takes USDC for gas, ERC-4337 only, 10% surcharge. https://developers.circle.com/paymaster | Roadmap. |

## 4. Evidence for the Utility score (cite these, nothing else)

- **Address poisoning:** 270M attack attempts against 17M victims on Ethereum and BSC, July 2022–June 2024; at least
  $83.8M lost in 6,633 incidents; attackers favour stablecoins. Tsuchiya et al., USENIX Security 2025.
  https://www.usenix.org/system/files/usenixsecurity25-tsuchiya.pdf. CMU's write-up (Jan 2026) quotes the author:
  "In practice, this is really a usability problem."
  https://cylab.cmu.edu/news/2026/01/07-blockchain-address-poisoning.html
- **Business email compromise:** $55.5B exposed losses worldwide, Oct 2013–Dec 2023 (FBI IC3 PSA I-091124-PSA).
  https://www.ic3.gov/PSA/2024/PSA240911
- **Regulators already require payee checks in banking:** the EU Instant Payments Regulation made Verification of Payee
  mandatory for euro-area PSPs from 9 Oct 2025; by early Nov 2025, 2,785 PSPs had joined the scheme.
  https://www.ecb.europa.eu/paym/retail/instant_payments/html/instant_payments_regulation.en.html,
  https://www.europeanpaymentscouncil.eu/news-insights/news/epcs-verification-payee-scheme-european-success-story.
  The EPC calls payee/IBAN matching "an effective risk mitigation measure… especially invoice fraud".
  Stablecoin payments have no equivalent. Lanner is that equivalent, and stronger: it doesn't warn, it can't send elsewhere.
- **US law:** the GENIUS Act (P.L. 119-27, July 2025) regulates payment-stablecoin issuers (reserves, redemption,
  reporting). It does not address payee verification. https://www.congress.gov/crs-product/IN12553

## 5. What I would not claim

- "Quantum-safe payments." Funds still move under ECDSA. Say "a quantum-safe proof of where the payee wants to be paid".
- "Uses QDay's x402 / paymaster / session keys." Not integrated.
- "AP2-compliant." We use AP2's mandate shape; nobody has certified it.
- Any fraud number not in §4.
