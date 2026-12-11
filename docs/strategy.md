# SpritePay — Positioning and plan for the Aevum Builder Challenge

Written 1 Dec 2026 from the organisers' own pages (sources at the end). **Submissions close 11 Dec, 08:00 UTC. Demo Day is 15 Dec, 06:00 UTC.** That is 10 days.

## 1. The short version

1. **Our claim is narrow and ours:** *Confirmation of Payee for crypto invoices. You can't pay the wrong wallet, because the contract has no destination field and only the payee's own wallet can change where they're paid.* That is one of the challenge's named tracks, and a fraud problem businesses already have.
2. **Several rivals are already building "an AI agent pays invoices inside spending caps"** (seen in the organisers' Q&A: a vault with allowlist and caps, "AgentPay", "Aegis Pay" with scoped sessions, "Signatory" with batch signing). Caps alone won't set us apart. The payee-owned custody chain, the look-alike detection and the public receipts will.
3. **Our biggest scoring risk is not design, it's the demo.** The app and contracts are built and tested, but nothing is deployed on Aevum, nothing is verified on the explorer, no agent is running, and the repo has no LICENSE. Those are the first jobs, ahead of any new feature.
4. **ConnectKit is installed** (1.9.2, with wagmi 2.19.5). It helps the onboarding score a little. It does not touch the heavy criteria. Details in §7.

## 2. What the challenge asks for

- **Deliver:** one working stablecoin payment flow with tUSD8 on Aevum Testnet. Public GitHub repo with a permissive licence (MIT or Apache 2.0), evidence of Aevum integration (our own contracts count), a live deployment, project documentation, and a demo video. All traffic must be on Aevum; Base doesn't count.
- **Build window:** 16 Nov–11 Dec. "Adding tUSD8 to an existing product" doesn't count. Third-party libraries are fine if credited: keep licence headers, list dependencies and licences in the README or a `NOTICE` file.
- **Top 5** present a 3–5 minute **live** demo on 15 Dec. At least one team member must attend live; a recorded video can't replace that.
- **Tracks:** Invoice Payments, Payroll and Vesting, Crowdfunding, **Confirmation of Payee**, Decentralized Payments, Digital Ownership, Native AI Assistants, or another business payment tool. We fit three: Confirmation of Payee, Invoice Payments, Native AI Assistants.
- **Prizes:** $800 / $500 / $200 in USDT, plus a fast track to the QDay mainnet builder programme.

## 3. How we score today, criterion by criterion

Weights are from qday.io (seven criteria, 100 points). The wording in the third column is DoraHacks's.

| # | Criterion (pts) | What judges read | Where we are | What closes the gap |
|---|---|---|---|---|
| 1 | **UX and presentation (15)** | Intuitive onboarding, responsive, clear status, plain-language errors; a confident pitch | **Strong.** Plain-language errors, loading and empty states, responsive, accessible. Onboarding is a single injected wallet | Real wallet picker with WalletConnect (ConnectKit); test on the real RPC's latency; a one-line pitch |
| 2 | **Clear demo (10)** | Reproducible walkthrough with agent actions and edge cases on testnet; visible tx hashes and explorer links | **Weak today.** Receipts and explorer links exist in code, but nothing runs on Aevum. No live agent | Deploy, verify, run a live agent, script the demo, set the explorer URL |
| 3 | **Documentation (10)** | README with architecture flowcharts, env spec, **testnet addresses**, reproduction steps; integration depth, constraints, roadmap | **Partial.** Good frontend README and `.env.example`; no addresses; older docs still describe the first design | One README that matches the code, with a diagram, addresses, a threat model and a "what this does not do" section |
| 4 | **Innovation (20)** | Non-derivative; creative agentic mechanics | **Our best card, if we say it clearly.** Redirect-by-construction, rotation by the current wallet, 72-hour vetoable recovery, address-poisoning look-alike diff | Make the attack-and-fail the centre of the demo (see §6) |
| 5 | **Technical quality and platform integration (15)** | "Smart accounts, scoped session keys, spending limits, identity primitives"; tests, retries, edge cases | **Mixed.** Spending limits, expiry, pause and revoke: yes. Identity: our own registry (the official ERC-8004 registry isn't open). Smart accounts and session keys: no. Tests: strong (88 + 21 on real contracts) | Explain *why* the router is a scoped agent wallet in disguise; decide on ERC-4337 (§5); retries and async confirmations in the agent worker |
| 6 | **Real-world utility (15)** | Defined audience, genuine demand, business model, path to mainnet | **Not yet written down** | A short market page: invoice-redirection fraud is the pain; sell to finance teams; a roadmap to mainnet in Q1 2027. Any statistic must be cited from a source I have verified (I have not fetched one yet) |
| 7 | **Safety, trust and controls (15)** | Least privilege, expiry, spend caps, **prompt-injection** resistance, clear review and approval, instant revocation, on-chain audit trail | **Our strongest criterion.** Everything is there except the *proof* | Demonstrate it live: an injected "new bank details" invoice, a look-alike wallet, a paused agent, a revoke |

## 4. Hard requirements: what's missing right now

| Requirement | Status |
|---|---|
| Public GitHub repo | **Confirm** it is public. |
| Permissive licence | **Missing.** No `LICENSE` file. Add MIT or Apache 2.0. |
| Credits for third parties | **Missing.** No `NOTICE`. List viem, wagmi, ConnectKit (BSD-2-Clause), React, Hugeicons, the fonts (Bricolage Grotesque, Instrument Sans, Geist Mono) and their licences. Confirm the illustration set's licence. |
| Contracts deployed on Aevum | **Not done.** |
| Verified source on the explorer | **Not done.** The explorer is Blockscout. |
| Live deployment pointed at Aevum | **Partly.** A Vercel demo-mode site exists but is behind Vercel sign-in and runs on the simulated chain. |
| Demo video | **Not done.** |
| Project documentation | **Partial** (§3, row 3). |
| Someone free for the live Demo Day on 15 Dec | **Unknown.** |

## 5. The platform reality, and the ERC-4337 decision

What Aevum Testnet offers, per QDay's own pages: chain 44005, RPC `https://rpc-test.qday.info`, explorer `https://explorer-test.qday.info` (Blockscout), native tQDAY (18 decimals), tUSD8 at `0x456569838f1d43009A91ebA4263147Afd7233483` (6 decimals). Foundry, Hardhat, Remix and viem all work unmodified. Post-quantum signatures are **not** live: accounts are ordinary ECDSA today and the ML-DSA-65 precompile addresses are "provisional".

QDay says smart accounts (ERC-4337), a stablecoin paymaster, agent wallets with session keys and an x402 facilitator are **live on testnet**, but "step-by-step documentation, contract addresses and endpoints are still to be published", and the SDK is not due until Q1 2027. A participant reports a bundler answering at `bundler.qday.info` for EntryPoint v0.7; I have not verified it.

**A participant asked the organisers directly** whether a self-deployed vault *without* ERC-4337, native session keys or ERC-8004 would be eligible and count toward the technical and safety criteria. **The question has no visible answer.**

**Recommendation:**
- Build on our own contracts now. They are tested and they fit the "spending limits, identity primitives, least privilege" wording.
- In the docs, state plainly that the router is a *scoped agent permission* (one agent, per-invoice and daily caps, expiry, instant revoke) and that a smart-account version is the roadmap once Aevum publishes addresses.
- **Ask the organisers on DoraHacks and Discord now.** If they say native smart accounts are expected, we decide then. Starting a 4337 integration against undocumented endpoints 10 days out is a real risk, so I would not begin without that answer.

## 6. Positioning

**One line:** *Pay any invoice without ever being able to pay the wrong wallet.*

**What we claim, and can prove on testnet**
1. The payment contract has **no destination parameter**. Redirecting a payment isn't blocked; it can't be expressed.
2. A payee's payout wallet changes only with a signature from the **current** wallet, or through a **72-hour public recovery that the current wallet can veto**.
3. An invoice that names a different wallet than the registered one is **held for a person**, and the review screen shows the two addresses side by side with the differing characters marked. This is what an address-poisoning look-alike (same first and last digits) looks like.
4. The agent works inside **signed limits** (per invoice, per day, expiry), can be **paused or revoked instantly**, and every payment leaves a **receipt anyone can read from the chain** with no login.

**What we do not claim**
- No post-quantum security (Aevum accounts are ECDSA today).
- No "AI" magic: the safety comes from the contract, not from the model. That is the point for the prompt-injection criterion.
- No native smart-account or session-key integration yet.

**Against the rivals we've seen:** they cap spending. We make the *destination* un-attackable and give the payee custody over it. Judges who read the Q&A will have seen several "vault with caps" ideas, so lead with the part nobody else has.

**The demo, in five minutes (this is the whole pitch)**
1. A payee registers a wallet. A routine invoice is paid by the agent; show the receipt and the explorer link.
2. An "email" says *"we changed our bank details"* and the invoice carries a look-alike wallet. The agent **holds** it. Show the diff.
3. Pay the held invoice anyway: the money still lands in the **registered** wallet. The attack fails on-chain.
4. The real payee confirms a new wallet by signing with their current one. Next payment follows it, after a person approves.
5. Pause the agent, then revoke it: it can't pay. A stranger opens the public receipt with no login.

For (2) to be convincing as an *AI* demo, the agent should read the email text with a model and be visibly fooled, with the contract stopping it anyway. That needs an LLM key (§11).

## 7. family.co and ConnectKit

**What family.co is:** a self-custody Ethereum wallet for iOS, now with Aave branding in its docs. Its website is near-white, near-black pills, one custom heading face. Its reputation is for onboarding and micro-interactions. It publishes **ConnectKit**, a React wallet-connection library.

**What we take from them (ideas)**
- **"Analyzing → Safe" before you send.** They simulate a transaction and warn about harmful ones. We should run `simulateContract` on the real router before "Pay now" and show the result. This is cheap and speaks directly to the safety criterion's "clear transaction review and approval steps".
- **Readable activity.** Our rows already say things in plain words; extend it to a payment timeline.
- **Live status** with animated transitions on the tracker.

We are **not** adopting their palette. It would replace the lime and deep green you chose.

**ConnectKit: what it is and what it costs**
- `connectkit` 1.9.2, BSD-2-Clause, last released March 2026. Peers: `wagmi 2.x` (not 3.x), `viem 2.x`, `react 17 || 18`, `@tanstack/react-query ≥5`. It depends on `styled-components` 5, `framer-motion` 6 and `@aave/account`.
- **Gives us:** a wallet picker with QR and mobile deep links, WalletConnect, Sign-In-With-Ethereum, themes, translations.
- **Needs from you:** a WalletConnect (Reown) **project id** to enable WalletConnect. Without it, only browser wallets work.
- **Cost:** a noticeably larger bundle, and our app's wallet code moves from our own `InjectedWallet` to wagmi.
- **How I'd integrate it safely:** behind our existing `WalletAccess` interface, so nothing else changes and the 21 conformance tests still apply. Style it with ConnectKit's `customTheme` using our tokens. Lazy-load it so the demo build doesn't pay for it.
- **Honest value:** it improves the first thirty seconds for a judge on a phone (criterion 1, 15 points). It does nothing for the 20-point and 15-point criteria that decide the ranking. So it is worth doing, but after the demo and deployment work.

## 8. Foundry, Hardhat and Remix: what each is for here

| Tool | Role | Notes |
|---|---|---|
| **Foundry (`forge`)** | **Deploy and verify.** It is the challenge's named tooling, and our 19 contract tests are Foundry tests. | Needs a `script/Deploy.s.sol` (none yet). Verify on Blockscout: `forge verify-contract --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api <addr> src/…:Name`. Recent Foundry treats `forge create` as a dry run unless `--broadcast` is given. `forge` isn't installed in this environment, so deployment has to run on your machine or in CI with your key. |
| **Hardhat** | Already used as our **local test EVM** (the 21 real-contract checks and the browser smoke test). Not needed for deployment. | Optional: a `hardhat-verify` custom-chain entry as a second verification route. |
| **Remix** | The **judge-friendly path.** A zero-install way to open, read and deploy our contracts through MetaMask. | Add an "Open in Remix" link in the README. Good as the fallback if `forge` verification misbehaves: Blockscout's own docs cover Remix verification. |

**A real risk to fix before deploying:** `foundry.toml` compiles for `evm_version = "shanghai"`, which emits `PUSH0`. Aevum is an L2 built on a Chain Development Kit, and I can't confirm from QDay's pages that it supports `PUSH0`. Compile for **`paris`** (no `PUSH0`) to be safe, and re-run all the tests. Also, one participant reported Blockscout showing no compiler versions on this explorer, so `forge verify` may not work. If it doesn't, publish the source in the repo and verify through Remix/Sourcify, and say so in the docs.

## 9. Ten-day plan (ordered by points gained per hour)

| When | Work | Criteria |
|---|---|---|
| **1–2 Dec** | `LICENSE` (MIT), `NOTICE`. Compile for `paris`; re-test. Write `script/Deploy.s.sol`. Get tQDAY and tUSD8. **Deploy to Aevum and verify.** Put addresses in the README and in Vercel env. Open the Vercel site to the public. Ask the organisers the §5 question | 2, 3, hard reqs |
| **2–4 Dec** | **Agent worker** (a Node process holding the agent key): reads ready invoices, evaluates the same rules, calls `pay`, retries, handles async confirmation. Shared storage for invoices so a payee in another browser works (Supabase is connected here; a `Repository` adapter) | 2, 5, 7 |
| **4–5 Dec** | **Attack demo**: a model-read "email", look-alike wallet, hold, safe payment, revoke. Pre-flight check ("Analyzing → Safe") before paying | 4, 7, 2 |
| **5–6 Dec** | ConnectKit integration behind `WalletAccess`; WalletConnect if you supply a project id. Mobile pass on the real RPC | 1 |
| **7–8 Dec** | Docs: one README with a flow diagram, addresses, env spec, threat model, constraints, roadmap, market page. Update or remove the older docs that no longer match | 3, 6 |
| **9–10 Dec** | Rehearse the 5-minute demo on testnet; record the video; **submit on 10 Dec** (a day's buffer before the 11 Dec 08:00 UTC deadline) | 1, 2 |
| **11–15 Dec** | Judging, then Demo Day prep and live attendance | — |

## 10. Risks

- **Faucet access.** Several builders report the web faucet requires a mainnet balance and the Discord faucet needs an account over 30 days old. If we can't get tQDAY and tUSD8, we can't deploy. Ask now, and try the community faucet mentioned in the Q&A.
- **PUSH0 / compiler support** (§8).
- **Verification may not work** on the explorer (§8).
- **The 72-hour recovery can't be shown live** on a real testnet. Options: request a recovery a few days early and show it pending and vetoed; or add a constructor parameter for the delay and deploy a short-delay instance for the demo. The second changes audited-and-tested contract code, so I wouldn't do it without your say.
- **tUSD8 behaviour.** We use plain `approve` and `transferFrom`. I haven't confirmed that the real token has no transfer hooks or fees.
- **Rubric ambiguity.** DoraHacks and QDay's own site differ on the starter kit, and a participant says one lists an eighth criterion ("Ecosystem contribution"). The detail page I read lists seven. **I could not open the starter kit (Google Drive).** If you can share it, it has the full rubric.
- **Time.** Ten days, one person plus me. The agent worker and shared storage are the biggest items; if they slip, the demo falls back to owner-approved payments, which still show the safety story but not the agent.

## 11. Decisions I need from you

1. Is the repo public, and may I add an **MIT** licence?
2. Who holds the **deployer key**, and can you get tQDAY and tUSD8 from a faucet? (I can't sign or fund transactions from here.)
3. **Supabase** for shared invoice data and the agent worker's queue: yes or no?
4. An **LLM** to read invoice text in the demo (needs an API key you provide): yes or no?
5. Do you have a **WalletConnect project id**, or should ConnectKit run browser-wallets only?
6. Who is **free on 15 Dec at 06:00 UTC** for the live demo?
7. Post the **eligibility question** to the organisers: smart accounts and session keys, mandatory or recommended?

## Sources

- QDay challenge page: https://qday.io/builder-challenge
- DoraHacks details (criteria, requirements): https://dorahacks.io/hackathon/qday/detail
- DoraHacks Q&A (rivals, faucet, eligibility questions): https://dorahacks.io/hackathon/qday/qa
- Aevum getting-started guide: https://qday.io/news/aevum-testnet-getting-started
- Platform status ("live" vs "coming soon"): https://qday.io/build
- ConnectKit overview: https://family.co/docs/connectkit (peer dependencies and licence read from the npm registry)
- Blockscout verification docs: https://docs.blockscout.com/devs/verification

**Not verified:** the starter kit; ConnectKit's install and theming pages beyond the overview; the bundler at `bundler.qday.info`; whether Aevum supports `PUSH0`; any fraud statistic; the competing projects' real implementations (only their Q&A posts).
