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
