# Aevum Builder Challenge #1: the full rules and criteria, and where Lanner stands

Read live on 10 Dec 2026, 23:50 UTC from the three official sources. Where they differ, **the DoraHacks page wins**
(the starter kit says so itself).

- qday.io challenge page: https://qday.io/builder-challenge
- DoraHacks detail page: https://dorahacks.io/hackathon/qday/detail (133 builds submitted, 867 hackers at time of reading)
- Starter kit docs: https://aevum-starter-kit.vercel.app/docs and https://github.com/qday-io/aevum-starter-kit
- Not readable from here: the starter-kit PDF on Google Drive, the DoraHacks Q&A and announcements (blocked to automated
  readers). Check those by hand in a browser.

## 1. Is a "fully production-ready app" required?

**No, not as a pass/fail rule. Yes, in effect, for a top-3 score.**

What the rules *require* is narrow:
- qday.io: "Each team delivers **one complete stablecoin payment flow** running on Aevum Testnet."
- DoraHacks: "Participants deliver **one end-to-end flow** – including a smart contract, a simple interface or script,
  verified source code, and a short demo."
- Live deployment: "A working demo, a prototype interface, or a packaged Docker image that runs the app."
- qday.io FAQ: "Your demo can be one complete application, or two parts: an API plus interaction with the testnet."

What the *judging* rewards is production quality, all 100 points of it: retries, asynchronous confirmations,
idempotency, edge cases, contract security best practice, least privilege, safe key storage, privacy, audit trails, a
business model, a distribution plan, and a roadmap to mainnet. A prototype passes the bar; a production-grade app wins.

So the right target is: **one flow that works for real on Aevum, built and documented as if it were going to
production**, with the business-model and mainnet story written down. Not more features.

## 2. Hard requirements (all must be true at submission)

| # | Requirement | Source | Lanner today |
|---|---|---|---|
| R1 | Public GitHub repo, clean readable code, opens logged out | all three | Repo exists; **confirm it's public**; README still says "SpritePay" |
| R2 | Permissive licence (MIT / Apache-2.0); credit reused code; dependencies and licences in README or NOTICE | qday.io FAQ, kit | `LICENSE` and `NOTICE` exist; check NOTICE covers Blobatar, ml-dsa (if added), fonts, art |
| R3 | **Aevum integration evidence**: contracts on Aevum testnet, QDay dapps, ERC-8004 | DoraHacks | **Missing: nothing deployed** |
| R4 | **All settlement and transaction traffic on Aevum testnet (44005)**; other chains don't count | qday.io FAQ, kit | Code targets 44005; no traffic yet |
| R5 | **Live deployment** (working demo, prototype interface, or Docker image) that works without login | qday.io, kit | Vercel demo exists in simulated mode behind Vercel login; **no live chain deployment; no Dockerfile** |
| R6 | Project documentation: problem, architecture, core workflows, technologies | qday.io, DoraHacks | Many docs; needs one coherent README |
| R7 | **Demo video** | **DoraHacks submission form: "Demo Video Required"** | **Missing.** (Earlier notes said no video was needed; the DoraHacks page now lists it as required.) |
| R8 | "Verified source code" | DoraHacks intro | Explorer verification **doesn't work yet** (kit). Substitute: addresses + link to the exact deployed commit |
| R9 | Contract addresses with explorer links, exact commit, a few tx hashes | kit checklist | Missing |
| R10 | Core building during 16 Nov – 11 Dec; not an existing product with tUSD8 added | qday.io FAQ | Fine (git history) |
| R11 | Test tokens only; no tokens issued or promised | all | Fine |
| R12 | No keys, `.env` or API keys in repo **or history** | kit | **Check history** before submitting |
| R13 | All team members listed and registered on DoraHacks | kit | Confirm |
| R14 | Submit before **11 Dec 08:00 UTC**; portal slows near the end | all | Plan: submit by 06:30 |
| R15 | Top 5: live 3–5 min demo on a video call; at least one member live; a recording can't replace it | qday.io FAQ | Name the presenter |

## 3. Judging criteria, word for word (DoraHacks) with the kit's extra wording

| Criterion | Pts | Sub-criteria (DoraHacks) | Kit adds |
|---|---|---|---|
| User experience and presentation | 15 | **Intuitive interface and onboarding:** clean, accessible, responsive (desktop/mobile); first-time users complete actions quickly; clear status feedback; plain-language errors. **Compelling narrative and delivery:** concise, confident pitch: problem, user journey, product value. | "Fast onboarding… works across devices." |
| Demo clear and well-structured | 10 | **Reliable end-to-end execution:** reproducible walkthrough showing the core flow, **agent actions and edge cases** working reliably on testnet. **Verifiable on-chain activity:** visible tx hashes, explorer links, verifiable state changes. | "…how failures are handled." |
| Comprehensive documentation | 10 | **Turnkey setup and architecture:** README with **architectural flowcharts, env var specs, testnet addresses, step-by-step reproduction**. **Integration depth:** how each platform technology is integrated, **API examples, known constraints, future roadmap**. | "API references, integrations, assumptions, limitations." |
| Innovation and originality | 20 | **Fresh problem-solving:** distinct, non-derivative, beyond templates, sample tracks and **existing hackathon submissions**. **Creative agentic mechanics:** novel autonomous agents, agentic payment primitives, or emerging on-chain business models. | "New idea, architecture or business model." |
| Technical quality and platform integration | 15 | **Idiomatic platform integration:** smart accounts, scoped session keys, spending limits, identity primitives. **Resilience and code excellence:** clean, structured, tested; **retries, asynchronous confirmations, edge cases, smart contract security best practices**. | "budgets, expiry… idempotency and async failures." |
| Real-world utility and market potential | 15 | **Workflow fit and user demand:** well-defined audience, genuine demand, fits real merchant or agent operations. **Path to scale and monetization:** viable **business model**, sensible **distribution plan**, realistic roadmap to production and **mainnet**. | "A clear audience that would pay." |
| Safety, trust and controls | 15 | **Proactive risk parameters:** least privilege, **session expiration, spend caps** against compromised keys, runaway spending, **prompt injection**. **Auditability and user sovereignty:** clear review and approval steps, **instant revocation**, **full user data privacy**, **verifiable on-chain audit trails**. | "safe key storage… verifiable receipts, easy revoke." |

Note: "Native AI Assistants" is a track, and "agent actions" appear in the Demo criterion. A working agent on testnet
is expected, not optional, for a high Demo and Innovation score.

## 4. Production-readiness checklist mapped to the criteria

Status: ✅ done and tested · 🟡 partly · ❌ missing.

| Area | Item | Criterion | Status |
|---|---|---|---|
| Chain | Contracts deployed on 44005, addresses in README and config | R3, Demo, Docs | ❌ |
| Chain | Shanghai/paris bytecode (no Cancun opcodes) | Technical | ✅ `paris` |
| Chain | Legacy (type 0) transactions where the kit advises | Technical | 🟡 check deploy script and agent |
| Chain | `eth_getLogs` chunked at 1,000 blocks | Technical | ✅ (tonight's fix) |
| Chain | HTTPS polling, no WebSocket | Technical | ✅ |
| Chain | One real end-to-end payment with tx hashes | R9, Demo | ❌ |
| Contracts | Least-privilege agent: per-invoice cap, daily cap, expiry, pause, revoke | Safety, Technical | ✅ |
| Contracts | No destination parameter; payee-signed wallet; 72 h vetoable recovery | Innovation, Safety | ✅ |
| Contracts | Pay-once per invoice; reentrancy guards; tests | Technical | ✅ (Foundry tests; `forge` not run in this session) |
| Contracts | Amount checked, not only `isPaid` (kit warning) | Safety | 🟡 confirm receipt checks compare amount |
| Agent | Runs on a schedule, holds on any failed rule, retries, async confirmation with timeouts, lease, idempotent runs | Technical, Demo | ✅ in code (tonight's B7); ❌ not running live |
| Agent | Prompt-injection resistance: model only drafts; rules and contract decide | Safety | ✅ design; show it in demo |
| Agent | Key storage: server key in env/secret store, not browser `localStorage`, for the live deployment | Safety ("safe key storage") | 🟡 server mode exists; browser mode stores key in `localStorage` — use server mode live |
| Backend | Sessions (SIWE), CSRF/same-origin, rate limits, body caps, audit log of real actions | Safety, Technical | ✅ (tonight) |
| Backend | Shared rate-limit store for serverless | Technical | 🟡 per-instance only |
| Backend | Security headers + CSP | Safety | ✅ restored |
| Privacy | What data is stored, where, who can read it; public receipts show only what's on-chain | Safety ("full user data privacy") | ❌ write a privacy note |
| Ops | CI running tsc, vitest, cargo, forge | Technical | ❌ |
| Ops | Error reporting wired | Technical | ❌ (`installErrorReporting` not called) |
| Ops | Health endpoint | Technical | ✅ `/api/health` |
| Deploy | Public URL, no login wall, chain mode on Aevum | R5 | ❌ |
| Deploy | Docker image as a second "live deployment" path | R5 | ❌ optional |
| UX | Responsive, accessible, dark mode, plain errors, empty/success states | UX | ✅ / 🟡 see `docs/handoff/UI-REMAINING.md` |
| UX | Wallet onboarding: injected + WalletConnect | UX | 🟡 needs WalletConnect project id |
| Docs | README: problem, diagram, env table, addresses, reproduction, API examples, constraints, roadmap, credits | Docs | 🟡 content exists across files; README outdated ("SpritePay") |
| Docs | Business model + distribution plan + mainnet roadmap | Utility | ❌ |
| Docs | Threat model | Safety | ✅ `docs/threat-model.md` (check it matches) |
| Demo | ≤3 min video on Aevum; live 3–5 min rehearsed | R7, R15 | ❌ |

## 5. What this changes in the plan

`docs/plan/WINNING-PLAN.md` stays right on order, with three corrections:

1. **The demo video is required** on the DoraHacks form. It moves from "insurance" to must-have.
2. **"Production-ready" means hardening and proof, not new features**: deploy, run the agent live in server mode,
   one real payment set with hashes, CI, error reporting, a privacy note, business model and mainnet roadmap.
3. **Innovation must beat 133 other submissions**, judged against "existing hackathon submissions". The post-quantum
   payee proof (`docs/plan/RUST.md` §3.2) is the strongest differentiator we have that fits QDay; treat it as the one
   feature worth adding, and only in parallel with deployment.

## 6. Things to check by hand

- The starter-kit PDF (Google Drive) for any criterion detail not on the web pages.
- DoraHacks Q&A and announcements for late rule changes (e.g. whether ERC-4337 or ERC-8004 use is expected).
- The DoraHacks submission form fields (video length or format, deployment link, team list).
