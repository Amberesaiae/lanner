# Lanner — demo video script (about 2:45)

Record on `https://lanner.nora-gh.workers.dev/?scenario=busy` (no login needed) plus one browser tab on the explorer.
Speak slowly. One idea per scene. Show, then say.

---

## 0:00–0:15 · The hook
**Screen:** Welcome screen with the mascot.

> "Small businesses in Ghana pay dozens of supplier bills a month, and AI agents can now pay them automatically.
> But would you hand a robot your bank account? Neither would I.
> Lanner lets an AI agent pay your bills, but only within limits that live on the blockchain, where the agent can't break them."

## 0:15–0:45 · The owner sets the rules
**Screen:** Log in → Agent screen. Point at per-invoice cap, daily cap, expiry.

> "I'm the owner. I tell my agent: at most 0.5 tUSD8 per invoice, 1 per day, and this permission expires next month.
> These aren't settings in an app. They're written into a smart contract on Aevum, so even if the agent is hacked or confused, the chain says no."

**Cut to explorer:** the verified IdentityRegistry contract.
> "Here it is on Aevum's explorer, verified source code."

## 0:45–1:15 · A normal bill gets paid
**Screen:** Invoices → open one under the cap → Review → Pay → the yellow "Sent" screen.

> "An invoice arrives. Lanner reads it, checks it against my rules, and pays it in tUSD8.
> Every payment has a receipt anyone can check."

**Show** the public receipt and its explorer link.

## 1:15–1:40 · The chain says NO
**Screen:** An invoice over the cap → blocked reason shown.

> "Now a bill for more than my limit. The agent can't pay it. Not because the app hid a button, but because the contract rejects it.
> We tested that on the real testnet: our proof file lists 13 real transactions and the rejections."

**Flash** `docs/aevum-proof.tsv` for 2 seconds.

## 1:40–2:15 · The payee is protected too (the quantum-safe part)
**Screen:** Payee link `/pay/INV-1010/status` → "Add quantum-safe confirmation" → proof id → back to owner's Review: "Quantum-safe confirmation verified".

> "The biggest invoice scam is: 'we changed our bank details, pay this new wallet.'
> In Lanner the supplier registers their payout wallet on-chain, and the new router refuses to pay if it changed.
> And because Aevum is built for the quantum era, the supplier can also sign their wallet with ML-DSA, a post-quantum signature, compiled from Rust to WebAssembly and checked right here in the browser.
> In this demo the on-chain record is simulated; the contract for it is written and tested."

## 2:15–2:35 · Under the hood (fast)
**Screen:** `/contracts` page, then a quick scroll of the repo README.

> "Under the hood: three verified contracts on Aevum, a Rust engine whose one policy runs on-chain, on our server and in the browser, and over 500 automated tests.
> It works in light and dark mode, with no login needed to try it."

## 2:35–2:45 · Close
**Screen:** Home screen with the yellow vault card and the mascot.

> "Lanner: let AI pay your bills, with limits it can't break.
> Try it now at lanner.nora-gh.workers.dev."

---

## Recording tips
- 1080p, browser zoom 110%, hide bookmarks. Phone-width window (about 420px) looks best.
- Rehearse the clicks once. Cut out every pause longer than a second.
- Captions help judges watching without sound.
- Do NOT claim real money, mainnet, or that the quantum proof is anchored on-chain. Honesty scores.
- If the Worker is redeployed first, you can also say "the live site runs the same Rust policy."

---

## Shot list for the screen recording (silent; voiceover added later)

Each shot holds still about 1 second before and after every click, so the voiceover can be fitted. Mouse moves slowly. No typing on camera unless noted.

| # | Time | URL / action | Hold on |
|---|------|--------------|---------|
| 1 | 0:00–0:15 | `/?scenario=busy` welcome; swipe the onboarding dots slowly | mascot + heading |
| 2 | 0:15–0:35 | Click **Log in** → Home → tab **Agent** | per-invoice cap, daily cap, expiry |
| 3 | 0:35–0:45 | New tab: explorer-test.qday.info/address/0xC3c723dD4873A60f52c33C4179dD9906097D95a8 → **Contract** tab | green-free "verified" badge area, source code |
| 4 | 0:45–1:05 | Back to app → **Invoices** → open an invoice under the cap → Review | amount, payee, wallet, checks |
| 5 | 1:05–1:15 | Click **Pay** → yellow **Sent** screen → open the receipt | receipt + explorer link |
| 6 | 1:15–1:40 | Invoices → open an invoice over the cap | blocked reason |
| 7 | 1:40–1:45 | GitHub: `docs/aevum-proof.tsv` | the table of tx hashes |
| 8 | 1:45–2:05 | `/pay/INV-1010/status` → **Add quantum-safe confirmation** → wait for proof id | proof id + "simulated demo chain" line |
| 9 | 2:05–2:15 | `/invoices/INV-1010` | "Quantum-safe confirmation verified" |
| 10 | 2:15–2:30 | `/contracts` → slow scroll | three verified contracts, compiler line |
| 11 | 2:30–2:35 | Toggle dark mode, one screen | dark Home |
| 12 | 2:35–2:45 | Back to light Home | vault card + mascot, end on still frame 3 s |

Setup: Chrome, window 430×932 (or device toolbar "iPhone 14 Pro"), zoom 100%, 60 fps, hide bookmarks and extensions, clear localStorage before take 1 so the demo starts fresh. Shots 8–10 need the latest branch deployed (or a local `npx vite` build).

Presenter controls (scenario picker, time travel, screen jumps) are hidden by default. Open `?presenter=1` once to show them (remembered), `?presenter=0` to hide. Use them off-camera to reach the "held invoice" state; keep the video on the clean phone view.
