# Accrue — design grammar (extracted 2026-11-30)

Source: 42 screenshots Rafael captured from the Accrue app (his design line for the QDay build), catalogued in `CATALOGUE.md`. Colours are pixel-sampled from the screenshots, not eyeballed. This grammar is written BEFORE any design work, per the anchor-first rule.

## 1. Two worlds, one system

- **Dark core (the app itself):** warm near-black ground, everything sits directly on it. Screens: Home, Cards, Grow, Rewards, Profile, sheets.
- **Light world (onboarding + feature marketing):** full-bleed pastel grounds or photography; one bold claim per page; the *real product UI floated on top as a cream specimen card*. The light world sells, the dark world operates — and they share type, pills and the orange.

## 2. Colour (sampled)

| Role | Value | Where |
|---|---|---|
| Ground | `#141311` | every dark screen |
| Card surface | `#201F1D` | Home/Cards/Grow cards |
| Profile surface | `#271D11` | settings family — noticeably warmer/browner |
| Pale yellow | `#F6EC8B` | verify banner, Send-money ground, promo strips |
| Cream | `#FFF9F1` | light-world specimen cards |
| Object orange | `#E34901` (sampled from renders) | glossy 3D objects run deep burnt orange; UI accents, selected pills and icon strokes read a brighter orange of the same family |
| Text | white / warm grey secondary | grey is never blue-grey |
| Accents | success green (portfolio line), gold (coins, seals) | used sparingly, semantically |

Rules: one accent family (orange) does all interactive work; yellow is a *surface*, not an accent; green appears only as data (gains).

## 3. Type

- **App grotesque:** heavy weight, tight tracking, sentence case — "Verify your account", "Ready to sail?", balances set huge and centred.
- **Display condensed:** tall, slightly quirky condensed face reserved for marketing/rewards — "SHARE ACCRUE EARN UP TO $50", "They get free transfers too". Never used for functional UI.
- **Body:** humanist sans, warm grey, short lines, plain words.
- Numbers are typography, not data: the balance is the biggest thing on Home.

## 4. Layout & components

- Wide side margins; cards at ~24px radius; one idea per section; long scroll pages built from stacked cards.
- **Pill CTAs, full width:** white pill + black text = primary on dark; black pill + white text = primary on light; orange pill = the single hero action on Home only ("Send across Africa"). Floating variant over content (card detail).
- **Circular quick actions:** dark-amber circles, orange glyph, orange label beneath (Add cash / Cash out / Accounts / More).
- **Segmented pills** for ranges and filters (1D/1W/1M/1Y; History/Schedules/Ongoing) — selected state filled (orange on dark ground, white inside cards).
- **Bottom sheets:** dark, large top radius, ✕ in a grey circle, one white pill CTA pinned at the foot. Promos, passkey, account creation all use it.
- **Bottom nav:** 4 tabs (Home / Cards / Grow / Rewards), line icons, active tab = filled white icon. Persistent **sparkle FAB with a rainbow gradient ring** bottom-right (assistant entry) — the one multicolour element in the dark world. Profile swaps it for a white "?" help FAB.
- **Status pills:** orange text on dark-amber pill for values ("No stamps", "@isaiahamber", "Starter", "English (US)").
- **Settings:** grouped rows on deep-brown cards, chunky two-tone line icons (white stroke, brown fill), grey chevrons.

## 5. Illustration — three registers, strictly assigned

1. **Glossy 3D objects (the product world):** one orange object per feature — Visa card, gift box, treasure chest, life-ring, piggy bank, paper plane, scroll. Studio light, slight tilt, soft shadow; gold coins as props. Also used at small size as list/empty-state art.
2. **Flat editorial vector (promos):** bold shapes, orange/blue/cream palette, hand-drawn energy — first-deposit and referral sheet headers.
3. **Line art (trust & functional moments):** thin cream outlines with exactly one solid orange element — the key in the passkey icon, the seal on verify, the face-scan on identity. Verification and security NEVER get the glossy treatment.
- **Photography** is for people: portrait medallions in Rewards, full-bleed heroes in the light world.
- **Chrome liquid metal** is the brand register: the splash logo (three stacked arcs), balloon letters — used only at brand moments.
- **Local art on card faces:** the Ghana card carries an illustrated Black Star Square; the Egypt card, pyramids. The product localises its money objects.

## 6. Motion feel — INFERRED, unverified

No video reference exists. Stills imply: carousel onboarding with progress dots, sheets sliding over dimmed screens, feature-page cards tilting in shallow 3D. Treat all motion as an open design decision, not an extracted fact.

## 7. Voice

- One claim per screen, plain words, benefit first: "Pay your family abroad in minutes. Not days." / "A real USD & EUR account in your name."
- Verification is always *unlocking* ("Unlocks instant withdrawals"), never compliance. Security is "stronger and easier", never scary.
- A light voyage motif runs through it: "Ready to sail?", the compass, "Travelling? Spend like a local."
- Social proof is woven in, not bannered: "4.4★ from 6,000+ reviews", "Over 400k trusting users + you ❤️", "Earn $100 Like Michael".

## 8. What we take into the QDay build (adapt, don't copy)

- Take the *register*: warm-black ground, one orange family, pill CTAs, cream specimen cards for light moments, claim-per-screen voice, three illustration registers with strict assignments.
- Our objects must be our own: Accrue's family is travel/money objects; ours should be verification objects (the seal, the matching pair, the open ledger) in the same glossy register.
- One deliberate inversion: in Accrue, verification is a quiet line-art moment. In our product the name-match **is** the product — it gets the hero register, not the quiet one.
- Excluded from this grammar: the Bitrefill webview screens (third-party UI embedded in Accrue).
