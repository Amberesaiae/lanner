# SpritePay — Illustration brief

What the app needs drawn, replaced or re-exported. Written from what the code in `frontend/` actually renders today, not from the old design canvas, so every row names a real screen and a real file.

**How a piece gets into the app:** drop `name.png` (or `.svg`) into `frontend/public/art/` and render it with `<Art name="name" width={N} />`. Nothing else changes. Decorative pieces use `alt=""` because the meaning is already in the text next to them.

---

## 1. Fix first: resolution

The 13 pieces in `frontend/public/art/` were downsized to **420 px on the long edge** when they were imported from the asset bundle. The app shows some of them much larger, so they are soft on phones.

| Piece | Shown at (CSS px) | Needed at 3× | Current file |
|---|---|---|---|
| `coin-hero` | 330 wide (Welcome 1) | **1000 px** wide | 420 × 378 |
| `shield` | 260 wide (Welcome 3) | **800 px** wide | 359 × 420 |
| `agent` | 240 wide (Welcome 2), 88 (Agent) | **750 px** wide | 308 × 420 |
| `coin-stack` | 240 wide (Paid) | **750 px** wide | 335 × 420 |
| `receipt` | 230 wide (Welcome 4), 150 (empty state) | **700 px** wide | 302 × 420 |
| `linked-rings` | 150 wide (custody sheet) | **480 px** wide | 420 × 344 |
| `request` | 150 wide (Invoices empty) | **480 px** wide | 336 × 420 |
| `wallet` | 104 wide (Setup) | **330 px** wide | 330 × 420 |
| `key` | 92 wide (limits sheet) | **300 px** wide | 370 × 420 |
| `signature-pen` | 110 wide (Get paid), 68 (invite) | **340 px** wide | 318 × 420 |
| `hourglass` | 64 wide (tracker) | **200 px** wide | 237 × 420 |
| `logo-mark` | 104 wide (splash) | **320 px** wide | 282 × 420 |

**Action:** re-export all of them from the original sources (the 2.2–4 MB renders in `spritepay-assets.zip → 02-illustrations-v3-transparent/`, or the layered files) at the widths above. Keep the aspect ratio. Target ≤ 150 KB each; WebP or AVIF is fine, tell us and we switch the `Art` component's extension.

`coin-flight` and `raised-hand` are in the folder but **not used by any screen**. Keep them, or tell us where they should go (see §4, "veto hand").

---

## 2. Rules every piece follows

- **Transparent background, no ground, no baked shadow.** The app adds a soft shadow in CSS (`filter: drop-shadow(0 16px 18px …)`). If a piece has its own shadow we will remove ours.
- **Palette** (tokens in `frontend/src/styles.css`): lime `#91FF2C` primary · deep `#124D42` · ink `#0A2A24` · mist `#C9DBCD` · canvas `#F7FFF0` · paper `#FBFDF6`.
- **Marigold `#F5A300` means "a person needs to look"** (held, new, unsigned). It is not a decorative accent any more. Use it only on objects that carry that meaning.
- **No red, anywhere.** Risk is shown with marigold, dashed outlines and shape, never red.
- **Construction:** flat-token style as in the current set: thick dark outline, a white edge highlight on one side, slight tilt, one object per piece.
- **Three registers, never mixed on one screen:** (A) the glossy/flat-token objects; (B) flat editorial vector for promo sheets; (C) thin outline plus exactly one solid lime element, for trust moments (keys, signing, verification).
- **Contrast on deep green.** Some pieces sit on `#124D42` (the agent card, the custody sheet). Their outline must stay visible there. `linked-rings` currently uses a dark red-brown outline that nearly disappears on deep green: please add a light variant or a lighter outline.
- **Marigold key:** the `key` is marigold, which now reads as "attention". It appears in the limits sheet, where nothing is wrong. Decide: recolour it lime/deep, or keep gold and accept the mixed signal.

---

## 3. What exists and where it is used

| File | Screen / component | Source file to change |
|---|---|---|
| `coin-hero` | Welcome 1 · Create-account sheet | `screens/Welcome.tsx` |
| `agent` | Welcome 2 · Agent card · Home button (cropped head) | `screens/Welcome.tsx`, `screens/Agent.tsx`, `ui/shell.tsx` |
| `shield` | Welcome 3 · public receipt | `screens/Welcome.tsx`, `screens/PublicReceipt.tsx` |
| `receipt` | Welcome 4 · Receipts empty state | `screens/Welcome.tsx`, `screens/Receipts.tsx` |
| `wallet` | Setup | `screens/Setup.tsx` |
| `key` | Spending-limits sheet | `screens/LimitsSheet.tsx` |
| `request` | Invoices empty state | `screens/Invoices.tsx` |
| `signature-pen` | Get paid (link entry) · payee invite | `screens/Payee.tsx` |
| `hourglass` | Payee payment tracker | `screens/Payee.tsx` |
| `coin-stack` | Payee "You received" | `screens/Payee.tsx` |
| `linked-rings` | "Only the payee can change where they're paid" sheet | `screens/Sheets.tsx` |
| `logo-mark` | Splash · favicon | `screens/Welcome.tsx`, `index.html` |

---

## 4. New pieces needed

Each one fills a state the app really reaches. Today those states use text, a small icon, or nothing. Priority: **P0** = a shipped state with no art, **P1** = polish, **P2** = later.

### P0 — states that ship today without an illustration

| Name | Where it appears | What it must say | Brief | Shown at |
|---|---|---|---|---|
| `wallet-off` | Connect failures: no wallet found, wrong account connected | "Your wallet isn't here" | The `wallet` object with a loose cable or a dashed outline, a small marigold plug. Register C (line + one lime element) | 120 px |
| `network-off` | Wrong network · RPC unreachable (`ErrorState`, boot) | "Can't reach the network" | A plug and socket just apart, marigold spark between. Register C | 120 px |
| `link-broken` | Invalid invoice link · receipt not found | "This link isn't valid" | A torn invoice or receipt with a question mark stamp. Register A | 120 px |
| `config-error` | Boot screen when `.env` is wrong | "Configuration needs attention" | A small wrench over a settings panel. Register C. Internal-facing, can be simple | 96 px |
| `agent-paused` | Agent screen when paused, expired or revoked | The agent is not working right now | Three variants of `agent`: **paused** (eyes closed, two pause bars on the visor), **expired** (small hourglass floating beside it), **revoked** (antenna light off, key removed). Same pose and outline as `agent` | 88 px |
| `recovery-lock` | Review ("A wallet change is pending") · payee tracker notice | "A 72-hour wait is running; only the current wallet can stop it" | Hourglass fused with a padlock and a chain link; marigold sand. Register A | 140 px, 64 px |
| `allowance-tap` | Review ("Not enough to spend") · Home allowance notice | "The router may spend less than this invoice" | A coin tray with a tap or gauge nearly empty. Register A | 140 px, 48 px |
| `wallet-empty` | Home "Balance is low" notice | Not enough funds | The `wallet` object open and empty, one coin rolling away | 48–120 px |

### P1 — makes the hero moments land

| Name | Where | Brief | Shown at |
|---|---|---|---|
| `lookalike-pair` | Review, "Looks the same. It isn't." | Two near-identical wallet cards under a magnifier; the middle characters are marigold on one. This is the product's key idea, so it deserves a proper hero. Register A | 200 px |
| `email-blocked` | Welcome 3 (replaces the UI mock) | An email card reading "we changed our bank details" with a ruled-out stamp, and the shield behind it. Needs alt text, because it carries meaning | 260 px |
| `rotate-wallet` | Payee: "Confirm the new wallet" | The two `linked-rings`, one lime and one deep, swapping places with a curved arrow | 140 px |
| `identity-badge` | Agent screen ("Identity #n" / "No identity yet") | An ID card with a robot face and a number; a faded version for "No identity yet" | 88 px |
| `paid-seal` | Public receipt hero | A round seal that looks stamped, lime with a deep check. Replaces `shield` there; the shield stays on Welcome 3 | 58 px |
| `all-clear` | Home: "Nothing needs you" | A small coin or robot with a check, calm | 48 px |
| `payees-empty` | Payees sheet with no payees | Two profile cards with an arrow between them | 120 px |
| `veto-hand` | Payee "That wasn't me, stop it" | Use the existing `raised-hand`; recolour to deep with a lime palm so it doesn't read as a warning | 64 px |

### P2 — brand and platform

| Piece | Spec |
|---|---|
| **App icon set** | `favicon.svg`, `favicon-32.png`, `apple-touch-icon-180.png`, `icon-192.png`, `icon-512.png`, and a **maskable** 512 with the mark inside the central 80% safe zone. Today `index.html` points at `logo-mark.png`, which is not a proper icon. |
| **Open Graph image** | 1200 × 630, for receipt and invoice link previews: lime ground, big S, "Verified payment" line. |
| **Splash mark** | The chrome liquid-metal S (Accrue's splash idea) as an SVG or PNG on `#124D42`; the app uses the flat mark now. One brand moment only. |
| **Animated coin** | A flip/float loop for the "You received" screen. The asset bundle has `05-svg-coins/Coin.svelte` and `coin-flip.svg`; a React port or a Lottie export would do. Must respect `prefers-reduced-motion`. |
| **Illustrated avatars** | Optional: 6 neutral medallions for payees without a photo; the app uses initials today. |

---

## 5. Delivery checklist (per piece)

1. Name in kebab-case as in the tables above; one file per piece (variants get a suffix: `agent-paused.png`, `agent-expired.png`, `agent-revoked.png`).
2. Transparent PNG/WebP at the "needed at 3×" width; SVG for Register C line art.
3. No ground, no baked shadow, no text inside the image (text is set in code, so spelling stays exact and translatable).
4. Checked on **canvas `#F7FFF0`**, **white**, **lime `#91FF2C`** and **deep green `#124D42`**: attach a proof sheet.
5. Note any piece that must be seen on one ground only.
6. List which pieces carry meaning and need alt text.

## 6. Open decisions for the owner

- Recolour the `key` (see §2), or keep it gold?
- Output format: PNG, WebP or AVIF?
- Should `lookalike-pair` be Register A (glossy object) or a bigger editorial illustration, since it carries the product's main claim?
- Do we want photography anywhere (Accrue uses it for people)? Nothing in the app needs it today.
- Retire the unused assets in the bundle (sky onboarding scenes, MyStack set)? The app doesn't use them.
