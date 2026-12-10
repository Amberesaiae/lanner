# Lanner a11y + design-token review

Scope: `frontend/src/styles.css` (393 lines), `styles/lists.css`, `styles/payee.css`, `ui/*`, `screens/*`. Read-only audit. Ratios computed with the WCAG 2.1 relative-luminance formula. Targets: text 4.5:1 (large text 3:1), UI components/focus 3:1.

## 1. Contrast (computed)

| Pair | Ratio | Verdict |
|---|---|---|
| ink #111 on canvas #fff6d6 | 17.45 | pass |
| ink on yellow #f5c518 | 11.58 | pass |
| fg2 #5c5546 on canvas / white / sand2 | 6.83 / 7.39 / 5.98 | pass |
| **fg3 #8a8171 on canvas** | **3.55** | FAIL text |
| **fg3 on white / paper** | **3.85 / 3.77** | FAIL text |
| fg3 on sand2 (disabled .btn) | 3.11 | exempt (disabled) |
| **fg3 on board #f7d154 (body bg)** | **2.60** | FAIL |
| amber-ink #7a5200 on amber-bg #fff1c2 / #fff0cc / canvas | 6.13 / 6.13 / 6.40 | pass |
| #7a6000 on canvas | 5.54 | pass |
| #9a6200 on canvas (`.li .s.new`, `.chk.no b`) | 4.71 | pass, barely |
| ink on warn #e07b00 (hold chip/avatar) | 6.30 | pass |
| yellow on black; sand on black; #d8cfb6 on black | 11.58 / 13.33 / 12.16 | pass |
| fg2 on board #f7d154 | 5.00 | pass |
| **amber-line #d9a400 on paper (non-text border)** | **2.23** | FAIL 3:1 if border is the only cue (`.av.face.new`, `.av.new`) |
| **dashed #b89a2e on canvas (`.ls-grp.dashed`, `.ls-hint`)** | **2.52** | decorative only; OK if content not conveyed by it |
| line #ead9a0 on white (card edge) | 1.41 | decorative separators; acceptable, but input borders must be 3:1 |
| sand border #f5d76e on white (`.btn.line`, `select.sel`) | 1.42 | FAIL 3:1 for `select.sel` and any input border |

Dark-mode candidates (proposed tokens): quiet #b9ae8f on page #15130d 8.41, on paper #1f1c13 7.71; ink #f6efd9 on page 16.15, on paper 14.81; page-ink on yellow 11.39; yellow on page 11.39, on paper 10.44; cream button with dark text 16.15. All pass.

## 2. Findings, ranked

### P0
1. **fg3 is used for real text and fails AA.** 10 uses in `styles.css` plus `styles/lists.css`, and one inline in `screens/Welcome.tsx:89`. Most visible: inactive tab labels `.tab { color: var(--fg3) }` (`styles.css:164`, 11px, 3.77:1 on the tab bar) and `.t-lbl` footer copy. Fix: darken `--fg3` to roughly #6f6757 (about 5.0:1 on canvas) or alias fg3 to fg2 for text; keep a lighter value only for disabled/decorative.
2. **Form control borders under 3:1** (`select.sel` `styles.css:282`, `.field input` and LimitsSheet inline `input` style, `.btn.line`). 1.42:1 against white. Use a border of at least #a8964a (3:1) or add a visible background difference.
3. **Sheet `x` close button is 32x32** (`.x`, `styles.css:224`). Below 44px (WCAG 2.5.5 AAA, but the project already uses 44 elsewhere, and 2.5.8 AA asks 24px; still flag as platform guideline miss on iOS/Android). Pad the hit area with `::after { inset: -6px }` or raise to 44.
4. **Modal sheet has no focus management.** `ui/primitives.tsx:146-157` handles Escape and `role="dialog" aria-modal`, but does not move focus into the sheet, trap Tab, or restore focus to the opener; content behind stays tabbable. Add focus-on-open to the title/close button, a trap (or `inert` on siblings), and restore on close.
5. **Toasts vanish on a timer** (`ui/shell.tsx:17-26`, 2.6s say, 4s rich/with action, 4.2s errors). The rich toast carries an action link/button that a keyboard or screen-reader user cannot reach in 4s (WCAG 2.2.1). Pause on hover/focus, extend when an action is present, or move the action into the page.

### P1
6. **Small touch targets** (<44px): `.btn.sm` 36 (`:78`), `.seg button` 36 (`:89`), `.chip` 28 (only if interactive), `.ls-chip` 34 and `.ls-pill` 40 (`lists.css`), `.home-head .addr` 22px (`:313`), `.wc-tag` 22, `.toast.rich a/button` ~28 (padding 6px 2px), `.sent-link` text only, Welcome slide dots (hit area is 6px padding around a dot; check dot size), `.rail .mini` (desktop demo only, ignore). Set `min-height: 44px` or extend hit area via pseudo-element; `.addr` is the worst.
7. **Centre mascot tab** (`ui/shell.tsx:69-74`, `styles.css:289-293`). Good: `aria-label="Lanner AI"`, image `alt=""`, `aria-current`. Issues: (a) the visible label and `aria-label` match, fine, but the inner text is then redundant; drop `aria-label` or keep, both OK; (b) the 64px circle overlaps content via `margin-top:-30px`, so the focus ring (`outline: 2px solid black; offset 2px`) is drawn on the whole link box and can be clipped by `.tabbar` (`overflow: visible` set at `:293`, good) yet the 4px canvas halo + 1.5px ink ring make the ring nearly invisible. Give `.tab.ai:focus-visible .mascot` an explicit 3px yellow/ink double ring. (c) Hover/active-only difference between on/off is the ring thickness (5.5 vs 7.5px): not colour, so fine, but add `aria-current` already present: OK.
8. **Focus ring is black only** (`:focus-visible` `styles.css:34`). On dark surfaces (`.band`, `.toast`, `.splash`, `.aic`, ink buttons, sheet over `.dim`) a black outline has near 1:1 contrast. Use a two-tone ring: `outline: 2px solid var(--focus); box-shadow: 0 0 0 4px var(--focus-halo)`. In dark mode this is mandatory. `.field input:focus` removes outline and substitutes a 45% yellow glow (`:233`), effective border only `--black` 1px; yellow glow 45% on white is about 1.5:1, so rely on the border and make it 2px.
9. **Blobatar faces** (`ui/WalletFace.tsx`): `animate="always"` runs breathe/bob/saccade/blink loops on every list row. The library's `motion.css` already ends with `@media (prefers-reduced-motion: reduce)` that disables `.mo-root, .mo-breathe, .mo-bob, .mo-eyes, .mo-eye` animations, and the app also has a global `* { animation:none !important }` (`styles.css:240`). So reduced-motion is covered. Gaps: (a) `animate='always'` on long lists is a performance/vestibular concern for users who have not set the OS flag; prefer `hover` in lists (Invoices, Receipts, payee sheet) and `always` only for hero/sent states; (b) text alternative: `WalletFace` itself has no label. `Avatar` wrapper (`primitives.tsx:75`) puts `aria-label={name}` on a plain `div` with no role, which most screen readers ignore. Add `role="img"` (decorative faces next to the name should be `aria-hidden="true"`, otherwise the name is read twice). Toast face (`shell.tsx:43`) same.
10. **`aria-label` on non-interactive divs without role**: `ui/wallet.tsx:11` (`wc-addr`), `:77` (`wc-ne` "n characters differ"), `ui/web3.tsx:22` (`w3-row`). Add `role="img"`/`role="group"` or convert to visually-hidden text. The `wc-ne` value is important safety info (address look-alike warning) and must be announced; use `role="status"` or visible text.
11. **Welcome slide dots** (`Welcome.tsx:51-53`): `role="tab"` with `aria-selected` but no `aria-controls`, no arrow-key handling, all dots tabbable. Either implement roving tabindex + arrow keys or make them plain buttons with `aria-current`. Same for `Seg` in `primitives.tsx:113` (role="tab" without tablist keyboard model; verify the wrapper has role=tablist).
12. **Tab bar `backdrop-filter` + 92% alpha** (`:163`): text contrast on the bar depends on what scrolls beneath; computed against paper only. Make it opaque (`--paper`) or at least 98%.
13. **Status communicated by colour**: `.sd` step dots, `.av.hold/new` (colour + dashed outline), `.chip.hold` vs `.chip.soft`. Chips have text, fine; check `.sd` and `.legend i` (8px dots) always have adjacent text.

### P2
14. `.dim` backdrop (`:220`) is not `aria-hidden` and has no click-to-close keyboard equivalent besides Esc; fine, but confirm it is not focusable.
15. `ErrorState` uses `<h1>` inside screens that may already have one (`shell.tsx:~120`); keep one h1 per view. `Loading` uses `role="status"` with `aria-label`, fine. `EmptyState` uses `h2` with no preceding h1 on tab screens.
16. `Agent.tsx:42` image `alt="Lanner AI"` sits beside a heading that likely says the same; make it `alt=""` to avoid duplication.
17. Decorative art (`alt=""`) is correct throughout (`primitives.tsx:178`, `Welcome`, `Review`, `Payee`, `Sheets`). Good.
18. `.float` gated by `prefers-reduced-motion: no-preference` (`:239`) and global reduce kill-switch at `:240`: good. Note the global `* { transition:none !important }` also removes the toast/sheet fade; acceptable. `.spin` indicators are also stopped by the kill-switch, so a spinner becomes static; `.spin-sm` has its own slowed variant at `:145` which is overridden by `animation: none !important`. Prefer `animation-duration: 2.4s` for spinners instead of `none` so progress remains perceivable.
19. `<html lang="en">` and viewport meta are correct (no `user-scalable=no`). Type sizes: 11px tab labels, 11.5px `.sh`, 11px `.wc-tag` are small; allow 12px minimum and ensure layout survives 200% zoom/text resize (tabbar height is fixed `--tab-h:92px`).
20. Keyboard flow: native `button`/`Link` used throughout (good); `.li`, `.ls-row`, `.lr` are real buttons. The Rail (desktop demo) precedes the device in DOM order; add a skip link or `aria-label` on the aside, low priority. `.toast` renders after content so SR order is fine. `:focus-visible` rules exist for lists.css components; `.btn`, `.seg button`, `.tab`, `.ib` rely on the global rule only (fine).

## 3. Token inventory (hardcoded vs tokens)

Counts across the three stylesheets (excluding `:root`): `#fff` 24, `#3d3300` 14, `#111`/`#111111` 14, `#7a6000` 3, `rgba(17,17,17,.x)` about 12 shadows/scrims, `#fff6d6` 2 plus `rgba(255,246,214,0)` in `.foot` gradient (`:57`), `#fff1c2` 2 (dupe of `--amber-bg`), `#fff0cc`/`#fff3d6`/`#fff3cf`/`#f1e5bd` one-offs, `#9a6200` 2, `#b89a2e` 2, `#e3c766` (device ring), `#d8cfb6`, `rgba(255,255,255,.7/.88/.45/.16)` overlays, `rgba(245,197,24,.45)` focus glow, `#111` in `.sent-ring`/`.sent-link`. TSX inline: `Payee.tsx:34` `#fff1c2`, `Welcome.tsx:43` black gradients, `LimitsSheet`/`Sheets`/`Agent` use tokens (good). `adapters/chain/connectkit.tsx:98-120` has a separate green-lime ConnectKit theme (`#91FF2C`, `#FAFAF9`) that does not match the brand and will not follow dark mode.

Problems: (1) `--black`, `--ink`, `--black2` are the same hue used for two roles (text vs filled surface), which blocks dark mode; (2) `--white` means "card surface" but also literal white text on dark (`color:#fff`), so a flip would break; (3) `--canvas`/`--paper`/`--board` are three near-identical cream pages with unclear roles; (4) names describe colour not role (`sand`, `sand2`).

## 4. Proposed role-token map

Layer 1 (primitives, never used in components) and Layer 2 (roles, used everywhere). Dark values per the brief.

| Role token | Light (current source) | Dark | Replaces |
|---|---|---|---|
| `--page` | #fff6d6 (`--canvas`) | #15130d | `--canvas`, `.foot` gradient start, `#fff6d6` |
| `--paper` | #fffdf4 / #fff (cards) | #1f1c13 | `--paper`, `--white` as surface |
| `--paper-2` | #f7e7ae (`--sand2`) | #2a2619 | `--sand2`, chips, seg track, skeleton base |
| `--ink` | #111111 | #f6efd9 | `--ink`, `--black` as text |
| `--quiet` | #5c5546 (`--fg2`) | #b9ae8f | `--fg2` |
| `--quiet-2` | #6f6757 (fixed fg3, 5:1) | #9a9076 (6:1 on page) | `--fg3` |
| `--line` | #ead9a0 | #3a3523 | `--line` |
| `--line-strong` | #a8964a (3:1 vs paper) | #6d6445 | input/select borders, `.btn.line` |
| `--yellow` | #f5c518 | #f5c518 | unchanged |
| `--on-yellow` | #111111 | #15130d | text/icons on yellow (fixed dark in both modes) |
| `--amber` | #e07b00 (`--warn`) | #f0a030 | hold/warn fill |
| `--amber-bg` | #fff1c2 | #3a2d0c | `--amber-bg`, `#fff0cc`, `#fff3d6` |
| `--amber-line` | #8a6a00 (3:1 on amber-bg) | #d9a400 | `--amber-line` |
| `--amber-ink` | #7a5200 | #f2c768 | `--amber-ink`, `#7a6000`, `#9a6200`, `#3d3300` |
| `--solid` | #111111 | #f6efd9 | ink buttons, `.band`, `.toast`, `.ls-pill`, `.qa b` black2 |
| `--on-solid` | #ffffff | #15130d | text on `--solid` (replaces literal `#fff`, 24 uses) |
| `--solid-2` | #262626 | #e4dcc2 | `--black2` |
| `--on-solid-quiet` | #f5d76e (`--sand`) | #6b6247 | secondary text on solid (`.band-k`, `.toast small #d8cfb6`) |
| `--focus` | #111111 | #f6efd9 | focus ring; add `--focus-halo: var(--yellow)` |
| `--scrim` | rgba(17,17,17,.45) | rgba(0,0,0,.6) | `.dim` |
| `--shadow` | rgba(17,17,17,.25) | rgba(0,0,0,.5) | all card shadows |
| `--glass` | rgba(255,253,244,.92) | rgba(31,28,19,.92) | `.tabbar` |

Notes on the `--solid` flip: ink buttons (`.btn.ink`, `.ls-pill`, `.band`, `.toast`, `.splash`, `.ib` on dark) invert to cream with dark text; yellow accents on a `--solid` surface (`.qa b`, `.chip.dark`, `.legend`) become `--on-solid` text on `--yellow` or switch to `--solid-2`, because yellow on cream is only 1.4:1. `.aic-pause` (yellow dashed on black) needs `--ink` in dark mode. Yellow buttons keep dark text in both modes. `--board` (body bg) should become `--page` too; it is only visible on desktop outside the device.

Implementation sketch:

```css
:root { color-scheme: light dark; --page:#fff6d6; --paper:#fffdf4; --ink:#111; --quiet:#5c5546; /* ... */ }
@media (prefers-color-scheme: dark) { :root:not([data-theme=light]) { --page:#15130d; --paper:#1f1c13; --ink:#f6efd9; --quiet:#b9ae8f; --solid:#f6efd9; --on-solid:#15130d; /* ... */ } }
:root[data-theme=dark] { /* same block */ }
```

Also: art PNG/WebP assets (`/art/*.png`, falcon mascot) have baked light backgrounds or shadows; check on `--page` dark. Blobatar `--mo-head/--mo-eye` colours are set by the library; verify faces keep 3:1 against `--paper` dark. Update `<meta name="theme-color">` per scheme, and map the ConnectKit theme (`connectkit.tsx:97-120`) to the role tokens via a `useTheme` mode.

## 5. Migration order
1. P0 fixes 1-5 (no token work needed; fg3 value change is one line).
2. Introduce role tokens as aliases of current values (zero visual diff), replace literal `#fff`/`#111`/`#3d3300`/`#7a6000`/`rgba(17,17,17,*)` with roles.
3. Split `--white` (surface) vs `--on-solid` (text on solid) and `--black` vs `--solid`; this is the step that makes the flip possible.
4. Add dark block, run an axe/contrast pass on both schemes, fix art and ConnectKit.
5. P1 touch targets and focus ring two-tone; add a lint (stylelint `color-no-hex` outside `:root`/theme files) to hold the line.
