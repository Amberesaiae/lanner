> **Superseded.** This describes the first concept. The built app, [architecture](architecture.md) and [threat model](threat-model.md) are current; details here (approver role, EIP-3009 payments, post-quantum receipt seal) were not built.

# SpritePay — Screens

Every screen the app needs, grouped by who uses it. Priority: 🟢 hackathon must-have · 🟡 nice to have · ⚪ later.

Global elements on every business screen: top bar (logo, network badge "Aevum Testnet", tUSD8 balance, connected wallet, agent status pill — *Active / Paused*), left nav (Dashboard, Invoices, Approvals, Payees, Agent, Receipts, Settings).

---

## 0. Public & onboarding

### 0.1 Landing page 🟢
- **Purpose:** explain SpritePay in 10 seconds and start the demo.
- **Content:** headline, the one-line promise, 3-step "how it works", a short "the AI got tricked and it didn't matter" demo clip, buttons **I'm a business** / **I'm getting paid**.
- **Actions:** Connect wallet → Business onboarding or Payee view.

### 0.2 Connect wallet 🟢
- Wallet picker (MetaMask, WalletConnect); 🟡 email login with embedded wallet.
- **States:** wrong network → "Switch to Aevum Testnet (44005)" button; no tUSD8 → link to faucet.

### 0.3 Business onboarding 🟢
- **Step 1:** business name, email for alerts.
- **Step 2:** register the agent — mint ERC-8004 agent identity, bind the agent's working wallet.
- **Step 3:** sign the **spending intent** (see 4.2) — defaults shown in plain words.
- **Step 4:** done → Dashboard.
- **States:** each step shows a pending tx → confirmed with explorer link.

---

## 1. Business — overview

### 1.1 Dashboard 🟢
- **Cards:** tUSD8 balance · paid this month · waiting for approval (count, red if > 0) · agent spend today vs daily cap (progress bar).
- **Lists:** "Needs your attention" (held payments, top 5) · recent activity feed (who paid what, agent or human, with receipt links).
- **Actions:** Create invoice request, Review approvals, Pause agent.
- **Empty state:** "No invoices yet — invite your first payee."

---

## 2. Invoices

### 2.1 Invoices list 🟢
- **Table:** invoice #, payee (name + verified badge), amount, due date, status, paid by (🤖 Agent / 👤 Name).
- **Statuses:** `Awaiting payee signature` · `Ready` · `Scheduled` · `Held for review` · `Paid` · `Rejected` · `Expired`.
- **Filters:** status, payee, date. 🟡 search.
- **Actions:** New invoice, open invoice.

### 2.2 Invoice detail 🟢
- **Header:** amount, status, due date.
- **Payee block:** name, ERC-8004/verified badge, **signed wallet** (shortened + copy), "signed on <date>".
- **Agent decision block:** what the agent decided and *why* in one sentence (e.g. "Held: wallet differs from the one this payee used last time").
- **Timeline:** created → payee signed → agent checked → approved/held → paid → receipt.
- **Actions (by status):** Approve & pay, Reject, Cancel, View receipt.

### 2.3 Create invoice request 🟢
- Business requests an invoice from a payee (or payee submits one — see 6.2).
- **Fields:** payee (pick or invite by email/link), amount (tUSD8), description, due date. 🟡 attach PDF.
- **Result:** shareable payee link + QR.

### 2.4 Upload invoice (AI read) 🟡
- Drag a PDF; the agent extracts payee, amount, due date; user confirms fields.
- Flags mismatches against known payee data.

---

## 3. Approvals (human queue)

### 3.1 Approval queue 🟢
- **List of held payments**, each with a coloured **reason chip:**
  - 🔴 `Wallet changed` (highest risk)
  - 🟠 `New payee`
  - 🟠 `Over per-invoice limit`
  - 🟡 `Daily cap reached`
  - 🟡 `Suspicious invoice text` (agent flagged possible injection)
- **Actions:** open, bulk approve 🟡.

### 3.2 Review held payment 🟢 *(the hero screen of the demo)*
- **Side-by-side:** "Wallet on file" vs "Wallet on this invoice" with differences highlighted.
- **Agent explanation:** what it saw and why it held.
- **Evidence:** invoice text, payee signature status, ERC-8004 identity check.
- **Actions:** **Approve & sign** (human signs EIP-3009) · **Reject** · **Contact payee** (copy link to re-verify).
- **Safety copy:** "Approving sends money to the wallet the payee signed. SpritePay can never send it anywhere else."

---

## 4. Agent

### 4.1 Agent overview 🟢
- **Identity:** ERC-8004 agent ID, agent wallet, owner, registry link.
- **Status:** Active / Paused, with big **Pause** and **Revoke** buttons.
- **Usage:** today's spend vs cap, this period's spend, number paid / held.

### 4.2 Spending intent (limits) 🟢
- Plain-language form that becomes one EIP-712 signature:
  - Max per invoice (e.g. 500 tUSD8)
  - Max per day (e.g. 2,000 tUSD8)
  - Only to already-verified payees ✅ (locked on)
  - Expires on <date>
- **Preview:** "Your agent can pay up to 500 tUSD8 per invoice and 2,000 per day, only to payees who signed their own wallet, until 31 Dec."
- **Action:** Sign new intent (replaces old one).

### 4.3 Agent activity log 🟢
- Every agent decision: invoice, decision (`Paid` / `Held`), reason, tx link, time.
- 🟡 filter by decision.

### 4.4 Ask the agent 🟡
- Chat box: "Pay all of Ama's approved invoices", "Why did you hold #104?".
- The agent can only propose; actions route through the same rules.

---

## 5. Payees (business view)

### 5.1 Payees list 🟢
- Name, verified wallet, verified badge, total paid, last paid, invoices open.
- **Action:** Invite payee.

### 5.2 Payee detail 🟢
- Wallet history (every wallet this payee has signed, with dates — a change is highlighted).
- Invoices and receipts for this payee.

### 5.3 Invite payee 🟢
- Email or copy link / QR. Link opens Payee onboarding (6.1).

---

## 6. Payee (freelancer / supplier)

### 6.1 Payee onboarding 🟢
- Opens from invite link. "<Business> wants to pay you."
- Connect wallet (🟡 or create one by email).
- **Sign your payout wallet** — one EIP-712 signature, explained: "This tells SpritePay the only wallet your money may go to."

### 6.2 Payee invoice view / submit 🟢
- See the requested invoice (or create one: amount, description, due date).
- **Sign invoice** button (binds wallet + invoice hash + amount + expiry).
- **Status tracker:** Signed → Being checked → Approved → **Paid** (with amount and time).

### 6.3 Payee dashboard 🟡
- All invoices across businesses, total received, receipts.

### 6.4 Payment received 🟢
- Success screen / notification: "You received 450 tUSD8 from <Business>", time taken, receipt link.
- Demo extra: "Traditional wire: ~$25–50 + days. SpritePay: ~6 seconds."

---

## 7. Receipts

### 7.1 Receipts list 🟢
- All payments with receipt ID, payee, amount, paid by, tx link.

### 7.2 Public receipt page 🟢
- Shareable URL, no login.
- **Shows:** payer, payee, amount, invoice hash, paid by (agent ID or human), time, tx hash, explorer link.
- **Verify badge:** "Verified on Aevum Testnet". 🟡 "Post-quantum sealed (ML-DSA-65)" with a Verify seal button.
- 🟡 Download PDF.

---

## 8. Settings

### 8.1 Team & roles 🟡
- Add members as Owner / Approver / Viewer.

### 8.2 Alerts 🟡
- Email / Telegram on: payment held, agent paused, daily cap reached.

### 8.3 Network & tokens 🟢
- Shows chain 44005, tUSD8 address, contracts, faucet link.

---

## 9. System states (apply everywhere)

| State | What the user sees |
|---|---|
| Wallet not connected | Prompt with Connect button |
| Wrong network | Banner + "Switch to Aevum Testnet" |
| Tx pending | Spinner + "Waiting for confirmation…" + explorer link |
| Tx failed | Plain reason (e.g. "Wallet doesn't match the payee's signature") + retry |
| Agent paused | Grey banner on every page: "Agent paused — all payments need a human" |
| Signature rejected in wallet | "You cancelled the signature. Nothing was sent." |
| Relayer daily cap hit | "Gasless limit reached today — pay with your own gas or try tomorrow" |
| Empty lists | One-line explanation + primary action |

---

## Screen count

| Area | 🟢 Must | 🟡 Nice | Total |
|---|---|---|---|
| Public & onboarding | 3 | 0 | 3 |
| Dashboard | 1 | 0 | 1 |
| Invoices | 3 | 1 | 4 |
| Approvals | 2 | 0 | 2 |
| Agent | 3 | 1 | 4 |
| Payees (business) | 3 | 0 | 3 |
| Payee | 3 | 1 | 4 |
| Receipts | 2 | 0 | 2 |
| Settings | 1 | 2 | 3 |
| **Total** | **21** | **5** | **26** |

**Hackathon cut:** if time is tight, merge 5.1/5.2 into the invoice detail, and 7.1 into the dashboard feed — that leaves ~17 screens.
