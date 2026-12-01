# SpritePay — Illustration Inventory Audit

*Compiled 2026-12-01. Audit only — nothing generated, edited or pushed.*
*Scope: `~/workspace/dorahacks-qday/design/` recursively + the app-art delivery pushed to the app branch (per `app-art/README-DELIVERY.md`).*

**Counting method:** one count per distinct piece. PNG+WebP pairs count once.
Transparent cut-outs count as format variants of their piece, not new assets.
`media-generation-*` raw files, `.json` handles, rejected variants and proofs are
**not** counted as assets (675 image files exist on disk in total; most are raws,
duplicates and proofs). The same token piece re-exported into `app-art/` counts
once, under the v3 set.

## Summary

| | Count |
|---|---|
| **Distinct production assets** (excl. Register-D vectors) | **65** |
| ✅ Already match the final register (A) | **17** |
| ❌ Would need recreation to match A | **42** (+4 conditional: B3 slides, if still served) |
| Other non-matching production (superseded marketing/splash) | 2 |
| Archive / dead sets (retire, not recreate) | 56 pieces |
| Brand assets (logo/icons — separate system, not illustrations) | 9 |

### Recreation count by set

| Set | Pieces needing recreation |
|---|---|
| v3 flat-token set (B) | 13 |
| App-art new pieces — P0 + P1 (B + C) | 19 |
| Coin character / mascot (C) | 4 |
| Payee avatars (E) | 6 |
| **Total** | **42** |

### The big non-matching sets

1. **App-art delivery (19 new pieces + 12 re-exported tokens)** — the largest
   production surface; shipped in the app. Mixed B (flat token) and C (line).
2. **v3 token set (13)** — the Pearly flat-token family the whole app-art
   delivery was built on.
3. **Avatars (6)** — neutral medallion portraits, their own register.
4. **Coin character (4)** — ink-outline stick-limb line character.

---

## Register A — Final full-illustration register ✅ MATCHES

*Flat filled colour, soft shading, no outline — the girl/boy world.*

| Asset | Location | Depicts |
|---|---|---|
| girl-illus-v2 | illustrations/characters/ | The Girl reclined, phone showing coin + check ("you got paid") |
| prop-hello | illustrations/characters/ai-mascot-illus/ | Boy waving, device up, coin on screen |
| prop-working | illustrations/characters/ai-mascot-illus/ | Boy mid-stride, coin travelling dashed path |
| prop-checking | illustrations/characters/ai-mascot-illus/ | Boy checking coin in verification ring |
| prop-paused | illustrations/characters/ai-mascot-illus/ | Boy, device lowered/blank, coin still in palm |
| prop-paid | illustrations/characters/ai-mascot-illus/ | Boy, check on screen, coin arrived in ring |
| scene-held-coin | illustrations/characters/ai-mascot-illus/ | Coin stopped at barrier, marigold stamp |
| moment-limits-expired | illustrations/characters/ai-mascot-illus/ | Boy, quiet device + run-out hourglass |
| moment-recovery | illustrations/characters/ai-mascot-illus/ | Girl guarding big hourglass, stop hand to shadow hand |
| moment-receipts-empty | illustrations/characters/ai-mascot-illus/ | Girl peering into open empty box |
| moment-wallet-registered | illustrations/characters/ai-mascot-illus/ | Girl leaning on oversized bifold wallet (v2 art) |
| slide1-paid | illustrations/onboarding-final/ | Girl receiving the one oversized S-coin |
| slide2-agent | illustrations/onboarding-final/ | Boy working while girl relaxes (v2 art) |
| slide3-attack | illustrations/onboarding-final/ | Marigold envelope crumpled on solid slab, girl strides past (v4 art) |
| slide4-receipt | illustrations/onboarding-final/ | Girl holding oversized stiff receipt high (v2 art) |
| og-image | marketing/ | Composite: slide-3 art + lockup + headline |
| buidl-banner | marketing/ | Composite: slide-1 art + lockup + headline + demo line |

*Variants (not counted): 7 transparent cut-outs of the boy/girl/held-coin pieces
in `ai-mascot-illus/transparent/` + 2 proof sheets.*

---

## Register B — Pearly flat-token register ❌ DOES NOT MATCH A

*Flat fills, thin contour, striped extruded edge, floating object tokens.*

### B1 — v3 token set (13) — `illustrations/v3/` (+ transparent cut-outs)

| Asset | Depicts |
|---|---|
| 14-coin-hero | S-coin hero token |
| 15-coin-stack | Stack of S-coins |
| 16-coin-flight | Coin on dashed flight path |
| 17-wallet | Bifold wallet token |
| 18-linked-rings | Interlocked rings (identity link) |
| 19-key | Marigold key |
| 20-hourglass | 72h hourglass |
| 21-raised-hand | Raised veto hand |
| 22-request | Payment request token |
| 23-signature-pen | Signature pen |
| 24-receipt | Receipt token |
| 25-agent | Robot agent token |
| 26-shield | Layered shield |

### B2 — App-art new pieces in token register (12) — `app-art/`

*Pushed to the app branch as the illustration delivery. (The delivery's own
"Register A" label = this token register — not the final illustration register.)*

| Asset | Depicts |
|---|---|
| lookalike-pair | Two lookalike address cards under magnifier |
| email-blocked | "New bank details" email crossed by marigold stamp, shield |
| rotate-wallet | Wallet rotation / key custody |
| identity-badge | ERC-8004 identity badge |
| identity-badge-empty | Faded badge — "no identity yet" state |
| paid-seal | Paid seal / stamp |
| all-clear | All-clear state |
| payees-empty | Empty payees state |
| veto-hand | Deep hand, lime palm (recoloured raised-hand) |
| recovery-lock | Recovery lock |
| allowance-tap | Tap with marigold gauge dispensing one coin |
| wallet-empty | Empty wallet state |

*Also in app-art, as re-exports of B1 (counted there, not here): coin-hero,
coin-stack, coin-flight, wallet, linked-rings (+ linked-rings-light variant),
key, hourglass, raised-hand, request, signature-pen, receipt, agent, shield.*

### B3 — Earlier onboarding token slides (4) — `illustrations/onboarding-v3/`

| Asset | Depicts |
|---|---|
| ob2-coin | Coin slide art |
| ob3-rings | Rings slide art |
| ob4-agent | Agent slide art |
| ob5-receipt | Receipt slide art |

*Superseded by the Register-A onboarding-final slides — recreate only if the
app still serves these; otherwise retire.*

---

## Register C — Line art ❌ DOES NOT MATCH A

*Ink outlines, unfilled or lightly filled.*

### C1 — App-art line pieces (7) — `app-art/`

| Asset | Depicts |
|---|---|
| wallet-off | Wallet disconnected (marigold plug) |
| network-off | Network off (marigold spark) |
| link-broken | Broken link |
| config-error | Configuration error (lime knob) |
| agent-paused | Robot agent, closed eyes + pause bars |
| agent-expired | Robot agent + hourglass |
| agent-revoked | Robot agent, antenna light off, empty key hook |

### C2 — Coin character / mascot (4) — `illustrations/characters/mascot/`

*Settled "no-S face" version; for small in-app inclusions, NOT the AI mascot.*

| Asset | Depicts |
|---|---|
| mascot-hero | Coin character tilted, striding, waving |
| mascot-guard | Coin character tilted, arms crossed low at rim |
| mascot-inspector | Coin character reading invoice card |
| mascot-asleep | Coin character resting on its edge, eyes closed |

*(+ mascot-sheet.png — the 2×2 source sheet.)*

### C3 — Dead line sets (archive — see below)

Line boy states (5) and folio boy states (5) — listed under Archive.

---

## Register D — SVG / vector ❌ DOES NOT MATCH A (different medium)

| Asset | Location | Depicts |
|---|---|---|
| coin-front / coin-front-cream | svg-coins/ | S-coin front, vector |
| coin-back | svg-coins/ | Coin back / striped edge |
| coin-defs | svg-coins/ | Shared SVG definitions |
| coin-flip / coin-flip-cream | svg-coins/ (+ copies in app-art/) | Self-animating flipping coin |
| spritepay-coin-lime / -cream | svg-coins/ | Static vector coin |
| spritepay-coins-animated | svg-coins/ | Animated SVG coin set |
| coin-flip.gif / coins-animated.gif | svg-coins/ | GIF exports of the flip |
| Coin.svelte | svg-coins/ | Reusable coin component |

*Note: these are code/vector by design — "recreation" here would mean replacing
them with raster Register-A art or restyling the vectors, a different decision
from redrawing illustrations.*

---

## Register E — Other ❌ DOES NOT MATCH A

### E1 — Production

| Asset | Location | Depicts / register |
|---|---|---|
| avatar-1 … avatar-6 | app-art/avatars/ | Six neutral payee portrait medallions (flat portrait style, own register) |
| splash-mark | app-art/ | Liquid-chrome S on deep ground (glossy chrome) |
| og-image (app-art version) | app-art/ | Lime ground, deep S, "Verified payment" — superseded by marketing/og-image |

### E2 — Archive / rejected (see below)

Glossy and dreamy-sky scene sets, MyStack replication frames, specimen slides,
early test pieces.

---

## Archive — dead / superseded sets (retire, do NOT recreate) — 56 pieces

| Set | Location | Pieces | Why dead |
|---|---|---|---|
| Line-art boy (AI mascot v1) | illustrations/characters/ai-mascot/ | 5 states + sheet | Line route killed 2026-12-01; replaced by Register-A boy |
| Folio boy states | illustrations/characters/ai-mascot-illus/ (state-*.webp, scene-held-final) | 5 | Paper-folio prop rejected; replaced by prop-system states |
| Dreamy-sky / glossy onboarding scenes | illustrations/onboarding/ | 7 (ob1-coin-dawn, ob1-coin-glossy, ob2-rings-glossy, ob2-rings-sky, ob3-agent-cream, ob3-agent-glossy, ob4-receipt-night) | Sky/glossy register rejected 2026-12-01 |
| MyStack replication set | illustrations/replicate-set/ | 8 frames (+3 MP4) | Replication exercise; retired from app per delivery §6 |
| Specimen onboarding slides | onboarding-slides/ | 5 HTML slides + assets | UI-card specimens rejected 2026-11-30 |
| Early test pieces 01–13 | illustrations/ (root) | 13 (seal treatments, pearly/glossy/colour-theory tests) | Direction tests; 4 are glossy/gold-azure (E), 9 token tests (B) |
| Token set duplicates | illustrations/ (root 14–26), illustrations/v2/ | 26 | Earlier versions of the B1 v3 set — duplicates, not distinct assets |
| Character test archive | illustrations/characters/ (root media-generation files) | ~14 test images | Girl/boy/sprite direction tests incl. killed sprout + droplet concepts |

*Not counted anywhere: `analysis/` (reference screenshots), `COLOUR-SCHEME-v2.png`
(scheme graphic), replicate-build/ (HTML capture working files), proofs.*

---

## Brand assets — separate system (not illustrations, not in the counts)

| Asset | Location |
|---|---|
| logo-mark / logo-lockup-stacked / logo-app-icon (settled + v2-tint set) | illustrations/logo/, illustrations/logo/v2-tint/ |
| logo-mark / splash-mark copies | app-art/ |
| favicon.svg, favicon-32, apple-touch-icon-180, icon-192, icon-512, icon-maskable-512 | app-art/icons/ |
