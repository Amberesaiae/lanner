> **Superseded.** This describes the first concept. The built app, [architecture](architecture.md) and [threat model](threat-model.md) are current; details here (approver role, EIP-3009 payments, post-quantum receipt seal) were not built.

# SpritePay — Features

🟢 hackathon must-have (by Dec 11) · 🟡 nice to have · ⚪ later (real launch)

## 1. Accounts & wallets
- 🟢 Connect existing wallet; network check for chain 44005
- 🟡 Email/social login with embedded wallet
- 🟡 Business team roles (Owner, Approver, Viewer)
- ⚪ Passkeys, account recovery
- ⚪ KYC/KYB

## 2. Sending & receiving
- 🟢 One-signature payment (EIP-3009 / EIP-2612)
- 🟢 Gasless via rate-limited relayer with daily cap
- 🟢 Payee link + QR
- 🟡 Batch payments
- 🟡 Recurring payments
- ⚪ Multi-token, multi-chain

## 3. Invoices
- 🟢 Create / request invoice
- 🟢 Payee signs wallet + invoice (EIP-712 PayeeLine)
- 🟢 Status tracking
- 🟡 PDF upload, AI extraction
- 🟡 Search & history
- ⚪ Accounting export (CSV, QuickBooks, Xero)

## 4. AI agent
- 🟢 Reads invoice, applies decision rules, auto-pays routine ones
- 🟢 Owner-signed spending intent (per invoice, per day, expiry)
- 🟢 ERC-8004 identity + `setAgentWallet`
- 🟡 Plain-language commands
- 🟡 Explains each decision
- ⚪ Agent-to-agent payments (x402)

## 5. Safety & controls
- 🟢 Funds only to payee-signed wallet (enforced on-chain)
- 🟢 Human queue for new payee / changed wallet / over limit
- 🟢 Pause, revoke, rotate agent key
- 🟡 Pre-signed EIP-3009 cancel window
- 🟡 Email/Telegram alerts
- ⚪ Sanctions screening
- ⚪ Contract audit

## 6. Receipts
- 🟢 On-chain receipt event per payment
- 🟢 Public receipt page + explorer link
- 🟡 PDF receipt
- 🟡 Post-quantum ML-DSA-65 seal
- ⚪ Tax/audit reports

## 7. On/off-ramp
- ⚪ Card/bank on-ramp, bank off-ramp, local-currency view (via partners)
