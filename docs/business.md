# Roadmap and business

Short and provisional. Market numbers come only from [research §4](research/innovation-2026-12-10.md#4-evidence-for-the-utility-score-cite-these-nothing-else); nothing here is measured demand.

## The problem in numbers (sourced)

- Address poisoning: 270M attempts against 17M victims on Ethereum and BSC (Jul 2022 to Jun 2024), at least $83.8M lost in 6,633 incidents, attackers favour stablecoins (Tsuchiya et al., USENIX Security 2025).
- Business email compromise: $55.5B exposed losses worldwide, Oct 2013 to Dec 2023 (FBI IC3 PSA I-091124-PSA).
- Banking already requires payee checks: EU Verification of Payee mandatory from 9 Oct 2025, 2,785 PSPs joined by early Nov 2025. Stablecoin payments have no equivalent; the GENIUS Act does not address payee verification.

## Who pays

- **SMB accounts-payable teams** paying contractors and suppliers in stablecoins: the owner side carries the fraud loss, so it pays.
- **Agencies** paying many freelancers across borders.
- **Marketplaces** paying out to sellers or creators, where one changed wallet is a support and loss event.

## Pricing hypothesis (untested)

- Payee side free: registering and confirming a wallet costs nothing, so payees have no reason to refuse.
- Owner pays either a per-invoice fee or a monthly seat.
- The agent (scheduled payer, model-read email intake) is metered: runs and model calls counted per owner. Intake already runs rules first and caps model calls per owner per day (`INTAKE_PER_DAY`).

## Distribution

- Wallets: show the registry check at send time.
- Accounting tools: invoice import from existing AP and bookkeeping tools, so Lanner sits in the flow teams already use.
- Hardware wallets: ERC-7730 clear-signing metadata so Ledger shows "pay invoice X to registered payee Y" instead of raw calldata.

## Mainnet roadmap

1. QDay mainnet deployment once it is live; until then Aevum Testnet only.
2. Verify ML-DSA on-chain through a precompile when one is live (today the post-quantum confirmation is checked off-chain).
3. Router v2 with `payTo`, paying the registered wallet by payee id rather than by address.
4. KMS-backed signer for the server agent instead of an env private key.
5. External audits of the contracts and the agent before real funds (scope: [audit-scope.md](audit-scope.md)).

## Risks

- No validated demand or pricing yet; the numbers above size the problem, not the market.
- Payees must register for the guarantee to hold; adoption on the payee side is the cold-start problem.
- Funds still move under ECDSA; "quantum-safe" applies only to the payee's proof of where to be paid.
- Smart-contract and agent-key risk until audited and moved to KMS.
- Regulation of stablecoin payments is moving; we rely on issuers' compliance, not our own licence.
- Model-read intake can be wrong or manipulated; rules keep every flag and the on-chain registry decides the wallet.
