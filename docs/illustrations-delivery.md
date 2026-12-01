# Illustration delivery — response to docs/illustrations.md

All pieces produced against the brief in `docs/illustrations.md`, in the
app's own UI/UX (reviewed from the running build: Welcome carousel, Agent
card on deep, custody sheet, payee tracker). Files land in
`frontend/public/art/` (drop-in for `<Art name="…" />`), icons and the OG
image in `frontend/public/`, proofs in `design/proofs/`.

## §1 — Re-exports (done)

All 12 pieces + `logo-mark` re-exported from the transparent originals at
the 3× widths in the brief, as PNG (drop-in) **and** WebP in
`frontend/public/art/webp/` (every WebP ≤ 80 KB; switch the `Art`
extension if you prefer them).

Two honest exceptions: `coin-hero` (878 px source) and `coin-stack`
(680 px) are at their full source resolution, ≈2.7× at display size —
the originals do not contain more pixels. Everything else is full 3×.

`coin-flight` and `raised-hand` are re-exported too, still unused;
`raised-hand` also returns recoloured as `veto-hand` (§4 P1).

## §2 — Rule fixes

- **`linked-rings-light`** added: the original's exact geometry with the
  dark red-brown outline/extrusion swapped to cream — fully visible on
  `#124D42` (proof-deep). Use it on deep grounds; the original stays for
  light grounds.
- **`key`**: left marigold. That is §6's open owner decision, not changed
  unilaterally.

## §4 — New pieces (all delivered)

P0: `wallet-off`, `network-off`, `link-broken`, `config-error`
(Register C line style, one solid element each: marigold plug, marigold
spark, lime knob), `agent-paused` (closed eyes + pause bars),
`agent-expired` (hourglass beside), `agent-revoked` (antenna light off,
empty key hook), `recovery-lock`, `allowance-tap`, `wallet-empty`.

P1: `lookalike-pair` (Register A; both cards read `0x7F3A9C`, the middle
characters marigold on one, under a magnifier), `email-blocked`
("We changed our bank details." crossed by a marigold stamp band, shield
behind), `rotate-wallet`, `identity-badge` + `identity-badge-empty`
(faded variant for "No identity yet"), `paid-seal`, `all-clear`,
`payees-empty`, `veto-hand` (deep hand, lime palm).

P2: icon set in `frontend/public/` — `favicon.svg` (true vector trace of
the mark), `favicon-32.png`, `apple-touch-icon-180.png`, `icon-192.png`,
`icon-512.png`, `icon-maskable-512.png` (mark inside the central safe
zone); `og-image.png` (1200×630, lime ground, deep S, "Verified
payment"); `splash-mark.png` (liquid-chrome S on `#124D42`, kept on its
ground — it is a splash image, not a cut-out); `coin-flip.svg` +
`coin-flip-cream.svg` (the self-animating SVG coin from the asset
bundle — inline it for React; check its CSS against
`prefers-reduced-motion` when porting); six neutral payee avatars in
`frontend/public/art/avatars/`.

## §5 — Checklist notes

- Kebab-case names as briefed; one file per piece; transparent PNG/WebP,
  no ground, no baked shadow, no text inside the image except where the
  brief itself is text: `lookalike-pair`, `email-blocked`,
  `identity-badge` (a generic `#1` is baked in — matches the demo's
  Identity #1).
- **Alt text needed** (meaning-carrying): `lookalike-pair`,
  `email-blocked`. Everything else is decorative next to its label.
- **Grounds** (proofs attached on canvas/white/lime/deep):
  - Deep-ground pieces: `agent-paused/expired/revoked`,
    `linked-rings-light`, `email-blocked`.
  - Light-ground pieces: `veto-hand` and the Register C set
    (`wallet-off`, `network-off`, `config-error`) — their deep-green
    line work disappears on deep.
  - Lime-faced pieces (`coin-hero`, `coin-stack`, `paid-seal`,
    `logo-mark`) read by outline + the deep S/check on a lime ground;
    avoid lime grounds for them.
  - Everything else verified on all four grounds.

## §6 — Still the owner's calls

Key colour · PNG vs WebP as the served format · photography (none used)
· retiring the unused bundle assets. `lookalike-pair` was briefed and
built as Register A.

---

## Addendum — fix pass + §6 decisions (2026-12-01, Rafael: "address all")

Every flaw flagged in the first delivery was redone, re-cut and re-proofed:

- **agent-paused / agent-expired / agent-revoked** — regenerated with the v3 agent attached as the character anchor. The robot now matches the shipped agent exactly (paper head, extruded side, chest stripe, arm bands); only the state cue differs. The first versions' square-visor redesign is gone.
- **allowance-tap** — regenerated as a real tap with a low marigold gauge dispensing one S-coin into a tray. The hourglass reading is gone.
- **splash-mark** — regenerated from the settled logo-mark shape; both leaf terminals and the separation cuts are present, in liquid chrome on #124D42.
- **avatars** — regenerated to brief: balanced 3 women / 3 men, avatar-4 is the older grey-haired, grey-bearded man. Avatar-1's pale hair was recoloured deep brown mechanically, and all six medallions carry a clean circular alpha mask.
- **coin-flight** — trail redrawn as a straight dashed payment path arriving into the coin (was an orbit curve). Minor: the hollow dashes carry a faint dark outline.
- **dream2-shield onboarding scene** — rings are now smooth interlocked rings and the small coin carries the S (was chain links + a blank coin). In the repo under `design/onboarding-scenes/`.
- **Logo** — mark, lockup and app icon re-tinted programmatically to the exact scheme hexes (lime #91FF2C, deep #124D42, wordmark paper #FBFDF6), measured back exact. `frontend/public/art/logo-mark.png` and the app icons now use the retinted mark; full logo set in the repo under `design/logo-v2-tint/`.

### §6 decisions (resolved, best-practice defaults)
1. **Key colour: keep marigold.** The key appears only at custody moments (rotate, recovery, agent authority) — exactly what marigold means in the app's semantic colour law.
2. **Served format: WebP primary, PNG fallback** (both delivered for every piece).
3. **Lookalike-pair: Register A**, as built — it lives with the other token pieces.
4. **Photography: none in app art.** Photos stay on the welcome slide and marketing surfaces only.
5. **Unused bundle assets: retired from the app, kept in the design archive.** The sky scenes and MyStack set ship nothing to users (not in `frontend/public/`); they remain under `design/` as the programme record.

---

## Addendum — system alignment: recreations, amendments, retirements (2026-12-01)

The illustration set was audited against Claude's original brief
(`docs/illustrations.md`) and Rafael's later system rulings: the robot is
retired, line art (Register C) is dead, and no character may appear in a
success or empty state. The full audit is in
`docs/illustrations-comparison.md`. What changed in this delivery:

### Swapped in

- **Seven recreations** (`app-art-v2`) replace the line/robot versions at
  the same paths: `wallet-off`, `network-off`, `link-broken`,
  `config-error` — redrawn object-led in the v3 flat-token register;
  `agent-paused`, `agent-expired`, `agent-revoked` — the boy (the agent's
  settled character), waist-up at slot scale, dark device in all three,
  state cue only (cream pause bars · run-out hourglass · empty marigold
  key ring).
- **Four amendments:** `identity-badge` + `identity-badge-empty` — same
  card, clip and `#1`, the robot face replaced with the boy's face;
  `all-clear` — redrawn object-led, the S-coin with a check badge, no
  character; **`agent` slot — the gap is filled:** the boy working bust
  now serves `agent.png` / `webp/agent.webp` (Welcome 2, Agent card,
  Home-button head crop). The robot `agent` is retired from all three
  surfaces.
- **`receipts-empty-object`** (PNG in `frontend/public/art/`, WebP in
  `webp/`) — the object-led, scene-scale receipts empty state (open empty
  receipt box, token register). Not wired to a slot; the `receipt` token
  still serves the Receipts empty state at small sizes.

### Retired from in-app use (archive only)

- **`moment-receipts-empty`** (the girl leaning into the box) — a
  character in an empty state. Superseded in-app by the `receipt` token
  and at scene scale by `receipts-empty-object` above.
- **`moment-wallet-registered`** (the girl against her wallet) —
  registration confirmed is a success state, and it carries a character.
  The Setup slot stays served by the `wallet` token.
- Both pieces remain in the design archive on main
  (`design/illustrations/`) as programme record; ship neither to users.

### Retired — B3 token onboarding slides

`ob2-coin`, `ob3-rings`, `ob4-agent`, `ob5-receipt` are retired from any
served surface, superseded by the onboarding-final scene set
(slides 1–4). Recreate only if a served surface still references them —
none is known to.

### OG wiring decision

Two OG files, two surfaces:

- **Marketing OG** (`design/marketing/og-image.png` on main — slide-3 art,
  lockup, headline, ink field) serves the **BUIDL page and the site**.
- **Claude's flat "Verified payment" card** (the `og-image.png` delivered
  with the P2 set: lime ground, big S, one message) serves **receipt and
  invoice link previews**, where a link renders at chat-thumbnail size
  and the flat card's single message is the legible one.
