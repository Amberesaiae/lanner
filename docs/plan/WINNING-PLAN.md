# Lanner: plan to the deadline, criterion by criterion

Written 10 Dec 2026, 23:40 UTC. **Submissions close 11 Dec, 08:00 UTC: about 8 h 20 min from now.** Submit by
**06:30 UTC** (the portal slows near the deadline). Demo Day for the top 5: 15 Dec, 06:00 UTC, live.

Full rules and production checklist: `docs/research/hackathon-criteria-full.md` (note: the DoraHacks form requires a demo video).
Companion documents: `docs/plan/RUST.md` (Rust build), `docs/research/innovation-2026-12-10.md` (research and
sources), `docs/handoff/UI-REMAINING.md` (UI work for the next agent), `docs/review/*` (the three reviews).

## 1. The honest position

- **The app is built and tested** (155 tests; contracts have Foundry tests). UI is strong and distinctive.
- **Nothing is deployed on Aevum and no real tUSD8 payment exists.** That is a hard requirement ("one complete stablecoin
  payment flow on Aevum Testnet", "live deployment", "evidence of Aevum integration"). Without it, the other work scores
  little. **Deployment is task one, and it needs you** (deployer key, faucet, Vercel); I can't sign or fund anything.
- **Innovation is our biggest criterion (20)** and today rests on one idea (you can't pay the wrong wallet). Strong, but
  rivals have "caps and allowlists". Tonight's best addition is a **post-quantum proof of the payee's wallet**, built
  in Rust, because it is the exact migration path QDay sells and nobody else has it.

## 2. Scorecard

| Criterion (pts) | What judges look for | Today | Gap | Tonight's actions | Realistic after |
|---|---|---|---|---|---|
| **Innovation (20)** | Non-derivative; creative agentic mechanics | Destination-free router, payee-owned wallet, 72 h vetoable recovery, look-alike detection, wallet faces | Needs a second "only us" idea that fits QDay | Quantum-safe Confirmation of Payee (ML-DSA-65 in Rust/WASM, anchored on Aevum); limits exported as an AP2-style mandate | 15–17 |
| **UX (15)** | Intuitive onboarding, clear status, plain errors, narrative | Strong: redesigned screens, Blobatar faces, dark mode, a11y fixes | Unverified screens in dark; real-RPC latency | UI handoff P0 items; test on the real RPC | 12–13 |
| **Technical (15)** | Smart accounts, scoped sessions, limits, identity; tests, retries, async | Limits/expiry/pause/revoke on-chain; own identity registry; server hardened; 155 tests; Rust crate | No deployment; Rust not in the product; no CI | Rust rules in the app via WASM; CI; explain router = scoped agent session | 11–12 |
| **Utility (15)** | Audience, demand, path to mainnet, business model | Not written | Market page | One page: who (SME finance teams paying suppliers in stablecoins), pain (cited §4 of research), EU VoP analogy, mainnet path with QDay Q1 2027, business model "later" | 10–11 |
| **Safety (15)** | Least privilege, expiry, caps, prompt-injection resistance, review, revoke, audit trail | Our strongest: contract can't express a redirect; holds; revoke; public receipts | Proof on testnet; clear signing | Live attack demo on Aevum; ERC-7730 descriptor; simulation shown before pay | 13–14 |
| **Demo (10)** | Reproducible walkthrough, agent actions, edge cases, tx hashes | Script exists (`docs/demo-script.md`), nothing on-chain | Everything | Record on Aevum with explorer links | 7–9 if deployed, 2–3 if not |
| **Docs (10)** | README with diagram, env, **addresses**, reproduction, constraints, roadmap | Good docs, no addresses | Addresses, commit, tx hashes, one coherent README | README pass after deploy | 8–9 |

Totals are guesses, not promises. The spread between "deployed" and "not deployed" is about 20 points.

## 3. Timeline (UTC)

Three tracks run at once. **You** hold keys and accounts; **subagents** do code; **I** integrate, check and document.

| Time | You | Code (subagents) | Me |
|---|---|---|---|
| 23:45–00:30 | Get tQDAY (faucet.qday.info for the first claim) and tUSD8 into a throwaway deployer wallet. Create/confirm the Vercel project for `frontend/`. | A: `lanner-wasm` + `rules.ts` swap (RUST.md §3.1). B: `lanner-pq` crate + KAT tests (§3.2). C: `PayeeProofs.sol` + tests + deploy-script entry. | Review each branch of work as it lands; keep tsc/vitest/cargo green. |
| 00:30–01:15 | **Deploy contracts:** `cd frontend && DEPLOYER_PRIVATE_KEY=… npm run deploy -- --write-env` (includes PayeeProofs once C lands, else deploy it in a second run). Send me the printed addresses (not the key). | A/B continue. D: ERC-7730 descriptor for the router. | Put addresses in config, README and Vercel env list. |
| 01:15–02:00 | Set Vercel env from the printed `VITE_*` lines and the server secrets in `.env.example`; deploy. Turn off Vercel login protection so judges can open it. | E: PQ UI on Payee, Review, public receipt. | Smoke-test the live URL against Aevum. |
| 02:00–03:00 | Run the **real flow** on Aevum: register a payee, sign limits, agent pays a routine invoice, look-alike invoice is held, revoke. Keep the tx hashes. | F: CI workflow; AP2-style mandate export. | Write the hashes and explorer links into the README. |
| 03:00–04:30 | Record the demo video (≤3 min) from the script. | Bug fixes from the real run only. | README final pass: diagram, env, addresses, commit, reproduction, constraints, roadmap, licences. |
| 04:30–05:30 | Rehearse the 3–5 min live pitch. | **Code freeze at 05:30.** | Final checks: repo public, logged-out access, no secrets in history. |
| 05:30–06:30 | **Submit on DoraHacks.** | — | Verify the submission links. |
| 06:30–08:00 | Buffer. | — | — |

**If deployment slips past 02:00:** drop E (PQ UI) and F; keep the PQ crate and CLI as "built, verified in the CLI,
UI next". Never trade the deployment for a feature.

## 4. The five-minute demo (updated)

1. **Problem, 20 s.** "$83.8M lost to look-alike wallets; banks in Europe must check the payee since Oct 2025;
   stablecoins have nothing." (Sources in the research doc §4.)
2. **Payee signs once, twice.** The payee connects, registers their wallet (ECDSA) and adds a quantum-safe signature
   (ML-DSA-65, generated and signed in the browser by Rust). Show the anchor tx on the explorer.
3. **The agent pays a routine invoice** inside signed limits. Show "Checked on Aevum" simulation, then the receipt and
   explorer link.
4. **The attack.** An email says "new bank details" with a look-alike wallet. The AI reads it, drafts the invoice and
   is fooled; the rules hold it. Two different faces, characters that differ highlighted. Approve anyway: the money
   still lands in the registered wallet, because the contract has no destination field.
5. **Controls.** Pause, revoke: the agent can't pay. A stranger opens the public receipt with no login and sees "wallet
   confirmed twice".
6. **Close, 15 s.** "Lanner is Confirmation of Payee for stablecoins, ready for QDay's post-quantum accounts."

## 5. The agent's credits (cost control)

I read "the agent has too much credits" as: the AI part costs too much to run. What it spends today:

- **Model calls:** `frontend/server/intake.ts` reads each email with `claude-opus-5-5`, `max_tokens: 16000`, effort low.
  Extracting an invoice from one email doesn't need the largest model or that many output tokens.
- **Gas:** the agent key pays tQDAY gas per payment (min 0.002, top-up 0.02, `config/index.ts`). Small, and only when
  it pays.
- **Chain reads:** the worker runs every 15 minutes; reads are now chunked (B4 fix), so RPC load is bounded.

Changes (about 30 min, server only):
1. Run the rules-only draft first (already exists) and call the model only when it can't find amount, payee and due date.
2. Use a smaller model for extraction (`claude-haiku-5-5`, or `claude-sonnet-5-5` if quality drops), and cap
   `max_tokens` at about 2,000. Keep the server-side fallback.
3. Cache by a hash of the email text, so a re-sent email costs nothing.
4. A per-business daily budget (`INTAKE_PER_DAY`, default 50) on top of the per-minute limiter added tonight.
5. Never let the model decide a payment. It only drafts; the rules and the contract decide. (Already true; say it in
   the pitch, it is the prompt-injection answer.)

**Business model: later.** For the docs, one line is enough: "Free for payees. Businesses pay a small fee per verified
payment, in stablecoin, which covers verification and agent costs. Not built yet."

## 6. What makes us not generic (check every claim against this)

- We don't cap spending: everyone does. **We remove the destination.**
- The payee, not the business, controls where they're paid, and a stranger can't change it without a 72-hour public
  window the payee can veto.
- A look-alike wallet grows a **different face** before anyone reads hex.
- The payee's wallet is confirmed **twice: by ECDSA today, and by ML-DSA-65 for QDay's post-quantum future.**
- The AI can be fooled; the money still can't be redirected. That is the point.

## 7. Decisions I need from you

1. **Deployer wallet and faucet:** can you fund a throwaway wallet with tQDAY and tUSD8 now?
2. **Vercel:** is the project yours, and can you turn off login protection?
3. **Post-quantum feature:** go or no-go for the full version (new contract + UI, about 4 h of code in parallel), or
   the safe version (crate + CLI only)?
4. **Model for intake:** may I switch extraction to a smaller model and cap tokens?
5. **Who presents live on 15 Dec, 06:00 UTC?**
