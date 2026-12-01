# SpritePay — Claude's illustration file vs what we have now

*Comparison pass, 2026-12-01. No images generated or edited in this pass.*

**Sources.** Claude's file = `docs/illustrations.md` on branch
`claude/relaxed-pascal-qginky` (fetched live via the vault PAT route and
verified byte-identical to the study copy in `app-study/docs/`; the branch's
`illustrations-delivery.md` and `illustrations-section6-decisions.md` likewise
match the local copies in `design/app-art/`). "Originally delivered" = the
app-art delivery of 2026-12-01 (fix pass included). "Our current candidate" =
the final set (`design/illustrations/**`), the recreations
(`design/app-art-v2/`), and the in-app moments.

**Rafael's rules override Claude's file where they conflict:**
(a) tiered system — tokens for objects, characters only where a person/agent
moment earns it · (b) NO characters in success states or empty states —
object-led always · (c) line art is dead; the robot agent is dead — the boy
is the agent · (d) the prop system — the device shows the action, the coin
shows the asset.

**Verdict key:** KEEP OURS = our current candidate serves the slot ·
AMEND OURS = our candidate serves it after the stated change ·
ADOPT CLAUDE'S = Claude's specified piece/concept beats ours for this slot.

---

## §1 + §3 — Existing pieces (re-exports and the slots they serve)

| Slot / screen | Claude specified → originally delivered | Our current candidate | Verdict | Rule conflicts |
|---|---|---|---|---|
| `coin-hero` — Welcome 1 · Create-account sheet | v3 S-coin token re-exported at 3× → delivered at 878 px (source ceiling, ≈2.7×) | Same delivered token; nothing better exists (slide1 is the same beat in scene form, wrong format for this slot) | **KEEP OURS** — note the resolution ceiling is a source limit, not a delivery miss | — |
| `shield` — Welcome 3 · Public receipt | v3 layered shield re-export → delivered | Same delivered token | **KEEP OURS** | — |
| `agent` — Welcome 2 · Agent card (88 px) · Home button (cropped head) | The **robot** token (v3 `25-agent`) re-export → delivered, robot matched to shipped agent in the fix pass | Robot is rule-dead. Boy candidates exist full-body (`prop-working`, `prop-hello`) but **no boy bust** for the 88 px card / head crop | **AMEND OURS** — retire the robot from all three surfaces; `prop-working` serves Welcome 2 meanwhile; a boy working bust must be produced (see Missing) | ⚠️ (c) — Claude's slot is built on the robot |
| `coin-stack` — Payee "You received" (Paid) | v3 coin-stack re-export → delivered at 680 px (source ceiling) | Same delivered token | **KEEP OURS** — object-led on a success screen, exactly what (b) wants | — |
| `receipt` — Welcome 4 · Receipts empty state | v3 receipt token re-export → delivered | Same delivered token. (Our girl scene for this empty state is retired by rule — see Extra pieces) | **KEEP OURS** — Claude's object-led instinct for the empty state is the one (b) now mandates | — |
| `linked-rings` + light variant — custody sheet ("Only the payee can change…") | Re-export + a light-outline variant for deep grounds → both delivered (`linked-rings-light` created to Claude's own §2 request) | Same delivered pair | **KEEP OURS** | — |
| `request` — Invoices empty state | v3 request token re-export → delivered | Same delivered token | **KEEP OURS** — object-led empty state ✓ (b) | — |
| `wallet` — Setup | v3 wallet token re-export → delivered | Same delivered token | **KEEP OURS** | — |
| `key` — Spending-limits sheet | v3 marigold key re-export; §2/§6 left the colour open → §6 decision: **keep marigold** (custody moments only) | Same delivered token | **KEEP OURS** — the §6 resolution already matches the app's marigold law | — |
| `signature-pen` — Get paid · payee invite | v3 pen token re-export → delivered | Same delivered token | **KEEP OURS** | — |
| `hourglass` — Payee payment tracker | v3 hourglass re-export → delivered | Same delivered token | **KEEP OURS** | — |
| `logo-mark` — Splash · favicon | Re-export → delivered, then re-tinted to exact scheme hexes in the fix pass (v2-tint set) | Same, measured exact (#91FF2C / #124D42 / #FBFDF6) | **KEEP OURS** | — |
| `coin-flight` — unused by any screen | "Keep them, or tell us where they should go" → re-exported with the trail redrawn as a straight dashed payment path (fix pass) | Same; sits in the design archive, ships nothing | **KEEP OURS** — our call to Claude's open question: retired from the app, kept in archive; the coin-on-a-path idea lives on in `prop-working` (Register A) | — |
| `raised-hand` — unused by any screen | Same open question → re-exported; also recoloured into `veto-hand` (P1) | Same | **KEEP OURS** — serves the app only through `veto-hand` | — |

## §4 P0 — States that ship today

| Slot / screen | Claude specified → originally delivered | Our current candidate | Verdict | Rule conflicts |
|---|---|---|---|---|
| `wallet-off` — Connect failures | Wallet + marigold plug, **Register C (line)** → delivered in line style | **app-art-v2 recreation**: the v3 wallet open and empty, cable to a marigold plug — Pearly token register, same meaning | **KEEP OURS (v2)** — the v2 piece supersedes the delivered line version; it says the same thing in a living register | ⚠️ (c) — Claude's Register C spec is dead; the delivered line piece with it |
| `network-off` — Wrong network · RPC unreachable | Plug + socket apart, marigold spark, **Register C** → delivered in line style | **app-art-v2 recreation**: plug/socket/spark as a clean token | **KEEP OURS (v2)** — supersedes the line delivery | ⚠️ (c) — as above |
| `link-broken` — Invalid invoice link · receipt not found | Torn receipt + ? stamp, Register A (token) → delivered in line style despite the spec | **app-art-v2 recreation**: torn receipt, ? stamp disc, flat token, striped edges — near-identical layout to the shipped original | **KEEP OURS (v2)** — v2 finally matches Claude's own Register A spec; the first delivery didn't | ⚠️ delivery drift, now closed |
| `config-error` — Boot screen, `.env` wrong | Wrench over settings panel, **Register C** → delivered in line style | **app-art-v2 recreation**: sliders panel + wrench token (lime knob kept) | **KEEP OURS (v2)** — supersedes the line delivery | ⚠️ (c) — as above |
| `agent-paused` / `agent-expired` / `agent-revoked` — Agent screen states | Three variants of the **robot** `agent` (eyes closed + pause bars / hourglass beside / antenna off + key removed) → delivered as robot, re-anchored in the fix pass | **app-art-v2 recreations — the boy**: paused (eyes closed, dark device, cream pause bars), expired (device in both hands, run-out hourglass at his shoulder), revoked (downcast, dark device, empty marigold key ring). Waist-up framing matched to the 88 px slot | **KEEP OURS (v2)** — same three meanings, same slot discipline; the agent is the boy now, and the trio also obeys (d): the dark device *is* the state | ⚠️ (c) — Claude's robot variants are dead, however well the fix pass matched them |
| `recovery-lock` — Review ("A wallet change is pending") · payee tracker | Hourglass fused with padlock + chain link, marigold sand, Register A → delivered | Same delivered token. (Our scene-scale version, `moment-recovery`, exists separately — it cannot serve a 64 px slot) | **KEEP OURS** | — |
| `allowance-tap` — Review ("Not enough to spend") · Home allowance notice | Coin tray with tap/gauge nearly empty → first delivery read as an hourglass; fix pass regenerated it as a real tap + low marigold gauge dispensing one S-coin | Same fix-pass token | **KEEP OURS** — the fix pass already closed this one | — |
| `wallet-empty` — Home "Balance is low" | Wallet open and empty, one coin rolling away → delivered | Same delivered token | **KEEP OURS** — object-led ✓ (b) | — |

## §4 P1 — Hero moments

| Slot / screen | Claude specified → originally delivered | Our current candidate | Verdict | Rule conflicts |
|---|---|---|---|---|
| `lookalike-pair` — Review, "Looks the same. It isn't." | Two near-identical wallet cards under a magnifier, middle characters marigold on one; Register A (owner decision, §6) → delivered | Same delivered piece | **KEEP OURS** — it carries the product's key idea and nothing since has beaten it | — |
| `email-blocked` — Welcome 3 (replaces the UI mock) | Email card "we changed our bank details" + ruled-out stamp, shield behind → delivered | Same delivered piece. (Slide 3 v4 tells the same story as a full scene, but for the onboarding surface, not this slot) | **KEEP OURS** | — |
| `rotate-wallet` — Payee: "Confirm the new wallet" | Linked-rings swapping places, curved arrow → delivered | Same delivered token | **KEEP OURS** | — |
| `identity-badge` + `identity-badge-empty` — Agent screen ("Identity #n" / "No identity yet") | ID card with a **robot face** and a number; faded variant → delivered exactly so (checked: robot face, `#1`, marigold clip) | Same delivered badge — its face is the dead robot | **AMEND OURS** — keep the card construction, clip and `#1`; replace the robot face with the boy's face (the identity *is* the agent's). Both variants | ⚠️ (c) — Claude's spec names the robot face |
| `paid-seal` — Public receipt hero | Round stamped seal, lime with deep check → delivered | Same delivered token | **KEEP OURS** — object-led on a receipt surface ✓ (b) | — |
| `all-clear` — Home: "Nothing needs you" | "A small coin or robot with a check, calm" → delivered as **the robot** with a check coin (checked) | Same delivered piece — a character, on a calm/success state | **AMEND OURS** — redraw object-led: the S-coin with a check badge, no character at all. Claude offered "coin **or** robot"; the coin branch is the one that survives | ⚠️ (b) + (c) — both halves of the delivered choice are now ruled out |
| `payees-empty` — Payees sheet, no payees | Two profile cards with an arrow between them → delivered | Same delivered token | **KEEP OURS** — object-led empty state ✓ (b) | — |
| `veto-hand` — Payee: "That wasn't me, stop it" | Use the existing `raised-hand`, recoloured deep with a lime palm → delivered exactly so | Same delivered piece | **KEEP OURS** | — |

## §4 P2 — Brand and platform

| Slot | Claude specified → originally delivered | Our current candidate | Verdict | Rule conflicts |
|---|---|---|---|---|
| App icon set — favicon.svg, 32, apple-touch 180, 192, 512, maskable 512 | Proper icon set; `index.html` pointed at `logo-mark.png` → delivered in full, from the re-tinted mark | Same delivered set | **KEEP OURS** | — |
| Open Graph image — receipt & invoice link previews | 1200×630, **lime ground, big S, "Verified payment"** → delivered as that flat card | Two candidates now: Claude's flat card (in app-art) **and** the marketing OG (slide-3 art + lockup + headline, ink field) | **AMEND OURS** — serve both, by surface: the marketing OG wins for the BUIDL page and site, but for the slot Claude actually specified — a link preview rendered at chat-thumbnail size — the flat card's single message ("Verified payment", one S) is genuinely more legible. **Adopt Claude's flat card for link previews** (it already exists; no new work), keep the marketing OG for BUIDL/site | — |
| Splash mark — Accrue-style chrome S on `#124D42` | One brand moment → delivered (regenerated from the settled mark in the fix pass) | Same delivered `splash-mark` | **KEEP OURS** — chrome is off-register for illustration but this is a single brand surface, as specified | — |
| Animated coin — "You received" screen | Flip/float loop; React port of `Coin.svelte` or a Lottie export; respect `prefers-reduced-motion` → `coin-flip.svg` + cream variant delivered | Same delivered SVGs, backed by the whole `svg-coins/` system | **KEEP OURS** — flagged only: Rafael's cross-project rule says animation = generated video, but video generation is blocked on this account and a small in-app loop is a UI element, not a marketing animation; the SVG loop is the pragmatic answer for this slot | ⚠️ standing animation rule (outside (a)–(d)) — noted, not blocking |
| Illustrated avatars — payees without a photo (optional) | 6 neutral medallions → delivered (fix pass: balanced 3 women / 3 men, older grey-haired man, clean alpha masks) | Same delivered set | **KEEP OURS** | — |

---

## Counts

| | |
|---|---|
| Slots compared | **35** |
| KEEP OURS | **31** |
| AMEND OURS | **4** (`agent`, `identity-badge`, `all-clear`, OG image) |
| ADOPT CLAUDE'S (standalone) | **0** — one adoption inside the OG amendment: Claude's flat "Verified payment" card for link previews |
| Slots with NOTHING rule-compliant | **1** (boy working bust — see below) |

The honest headline: Claude's file and our delivery agree almost everywhere —
the delivery *was* Claude's file, executed. Everything that has moved since
moved because Rafael's later rulings killed the robot, killed line art, and
banned characters from success/empty states. Where Claude's instinct was
object-led (`receipt` on the empty state, "coin **or** robot" for all-clear),
the rules proved him right against our own later character pieces.

## Amendment list (concrete, ordered)

1. **`identity-badge` + `identity-badge-empty`** — replace the robot face with
   the boy's face; keep card, clip, `#1`, striped edge. (Rule c.)
2. **`all-clear`** — redraw object-led: S-coin with a check badge, no
   character. (Rules b + c — take the "coin" branch of Claude's own brief.)
3. **`agent` slot** — retire the robot `agent.png` from Welcome 2, the Agent
   card and the Home button; serve Welcome 2 with `prop-working` meanwhile;
   produce the missing boy working bust (see Missing).
4. **OG wiring** — two files, two surfaces: marketing OG → BUIDL/site;
   Claude's flat "Verified payment" card (already in app-art) → receipt and
   invoice link previews.
5. **Swap in the app-art-v2 recreations** as the current delivery for the
   seven dead-register slots (`wallet-off`, `network-off`, `link-broken`,
   `config-error`, `agent-paused`, `agent-expired`, `agent-revoked`) — the
   line/robot versions currently on the branch are superseded.
6. **Retire from in-app use** (archive only): `moment-receipts-empty` (girl)
   and `moment-wallet-registered` — characters in an empty state and a
   success state. (Rule b.)
7. **Retire the B3 token onboarding slides** (`ob2-coin`, `ob3-rings`,
   `ob4-agent`, `ob5-receipt`) from any served surface — superseded by the
   onboarding-final scenes.

## Slots Claude specified that we have NOTHING for

- **Boy working/neutral bust** — the Agent card (88 px) and the Home-button
  head crop need the agent at bust scale in his working state. We have the
  boy full-body (prop set) and busts for paused/expired/revoked, but no
  neutral working bust; the robot `agent.png` currently filling the slot is
  rule-dead. This is the one genuine gap.
- Nothing else: every other slot in Claude's file has a delivered,
  rule-compliant candidate.

## Pieces we have that Claude never specified (keep / retire)

| Piece | Call | Why |
|---|---|---|
| `girl-illus-v2` | **KEEP** | Welcome/hero pool; her defining piece |
| `prop-hello / prop-working / prop-checking / prop-paused / prop-paid` | **KEEP** | The agent's working states at scene scale; `prop-working` is also the interim `agent`-slot cover |
| `scene-held-coin` | **KEEP** | The held-payment hero; feeds marketing |
| `moment-limits-expired` | **KEEP** | Scene-scale limits-expired state; complements the `key` token at small sizes |
| `moment-recovery` | **KEEP** | Scene-scale recovery story; the token `recovery-lock` serves the small slots |
| `moment-receipts-empty` (girl in the box) | **RETIRE** (archive) | Rule (b): a character in an empty state. Superseded by the `receipt` token in-app and by the object version below at scene scale. Claude's object-led call on this state was right |
| `moment-receipts-empty-object` (+ cut-out + proofs) | **KEEP** | The rule-(b)-compliant empty-state scene, if a scene-scale empty state is ever wanted |
| `moment-wallet-registered` (girl + wallet) | **RETIRE from in-app** (archive) | Rule (b): registration confirmed is a success state, and it has a character in it. The Setup slot is already served by the `wallet` token |
| Onboarding-final slides 1–4 | **KEEP** | The onboarding scene set and the marketing pool (slide 3 feeds the OG). Note: Claude's Welcome is token-based — adopting the scenes there is a product decision for Lord/Rafael, not an illustration gap |
| Marketing `og-image` + `buidl-banner` | **KEEP** | See the OG row: BUIDL/site surfaces |
| Coin character — `mascot-hero / guard / inspector / asleep` | **KEEP** | Settled small-inclusion character (no-S face). Never the agent, never for the `agent` slot |
| SVG coin system (`svg-coins/`) | **KEEP** | Powers the animated-coin slot; code asset, not an illustration slot |
| B3 token onboarding slides (4) | **RETIRE** | Superseded by onboarding-final; recreate only if a served surface still references them (none known) |
