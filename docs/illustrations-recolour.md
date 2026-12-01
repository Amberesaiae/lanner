# Illustration recolour brief: the neutral palette

**Why.** The app no longer uses deep green (`#124D42`) anywhere, and no green-tinted grounds. Surfaces are neutral greys and white, hero cards are near-black, lime is the only accent, and amber means "a person should look". The current pieces were drawn for the old green palette, so their deep-green fills and red-brown outlines now look out of place.

**Scope.** Recolour only. Keep every shape, pose, angle and composition. Same file names, same sizes (the 3× widths in `docs/illustrations.md` §1), PNG plus WebP in `frontend/public/art/` and `frontend/public/art/webp/`. Dropping the files in replaces them, with no code change.

**Not in scope.** The agent mascot (`agent*.png`): the owner is designing a new one. Leave those four files alone.

---

## 1. Palette (from `frontend/src/styles.css`)

| Role in the art | Old | New |
|---|---|---|
| Main dark fill (bodies, card faces, shield, wallet) | deep green `#124D42` | **near-black `#111413`** |
| Secondary dark (shading on dark fills) | `#1C5F52` | **`#1D2120`** |
| Outline | dark red-brown | **ink `#0D0F0E`** (1 tone, no brown anywhere) |
| Accent (the one bright element) | lime `#91FF2C` | **lime `#91FF2C`** (unchanged) |
| Highlight edge (the white rim on one side) | cream | **white `#FFFFFF`** |
| Light fills (paper, receipts, faces) | cream / pale lime `#F7FFF0` | **`#FAFAF9`**, shade `#ECEEEC` |
| "A person should look" (held, unsigned, warnings) | marigold `#F5A300` | **amber `#FFB020`**, shade `#FF9F00` |
| Neutral metal / greys | green-greys `#C9DBCD` | **`#D9DCD9`**, `#9A9F9C` |

Rules:
- **No deep green, no green-tinted greys, no brown, no red.** A green hue may appear only as the lime accent.
- **Lime is used sparingly:** one lime element per piece (the coin face, the check, the active part), as now.
- **Amber only where it means something** (held, unsigned, pending, warning), as now.

## 2. Grounds to check against

Proof every piece on all four app grounds and attach the sheet:

| Ground | Hex | Where it appears |
|---|---|---|
| Canvas | `#F5F6F4` | every screen background |
| White | `#FFFFFF` | cards, sheets |
| Near-black | `#111413` | balance card, agent card, wallet block, share card |
| Lime | `#91FF2C` | paid screen, primary buttons |

With near-black now the main dark fill, pieces shown **on** near-black (the Agent card, the custody sheet) need the white highlight edge and ink outline to keep their silhouette. Add a thin `#2A2F2D` rim if a shape disappears.

## 3. Pieces

| Piece | Where it shows | What to change |
|---|---|---|
| `coin-hero`, `coin-stack`, `coin-flight` | Welcome 1, Paid screen | Coin edge/rim stripes deep green → near-black; face stays lime; S stays near-black |
| `logo-mark`, `splash-mark` | Splash, receipt header, share card | S in near-black on lime (mark) / lime S on `#111413` (splash) |
| `shield` | Welcome 3 | Shield body → near-black, lime rim; check badge stays amber+white |
| `email-blocked` | Fraud-check, Welcome 3 alternative | Shield → near-black; email card `#FAFAF9`; stamp band amber |
| `receipt` | Receipts empty state, Welcome 4 | Paper `#FAFAF9`, lines `#D9DCD9`; check seal amber → **lime** (a paid receipt is good news, not "look") |
| `paid-seal` | Public receipt hero, share card | Lime seal, near-black check |
| `wallet`, `wallet-empty`, `wallet-off` | Setup, low-balance, connect errors | Wallet body → near-black; coin lime; plug/spark amber |
| `key` | Spending-limits sheet | Keep amber (owner's decision: custody moments) |
| `linked-rings`, `linked-rings-light` | Custody sheet | One ring lime, one near-black; the "light" variant: near-black ring gets a white rim for dark grounds |
| `rotate-wallet` | Review: wallet changed recently | Rings as above; arrow ink |
| `lookalike-pair` | Review: "Looks the same. It isn't." | Cards near-black, address text white; the differing middle characters amber; magnifier lime rim |
| `recovery-lock` | Review: change pending | Lock body near-black; sand amber; chain `#9A9F9C` |
| `allowance-tap` | Review: not enough to spend | Tap/gauge near-black; coin lime; low-level marker amber |
| `hourglass` | Payee tracker | Frame near-black; sand amber |
| `request`, `payees-empty` | Invoices empty, Payees sheet | Cards `#FAFAF9` with ink outline; one lime element |
| `signature-pen` | Payee invite | Pen body near-black; nib lime; ink stroke near-black (no green) |
| `identity-badge`, `identity-badge-empty` | Agent card | Card near-black, `#1` white; empty version at 40% opacity on `#D9DCD9` |
| `all-clear` | Home: nothing needs you | Lime check on a white disc, ink outline |
| `network-off`, `link-broken`, `config-error` | Error screens | Line art in ink; the single solid element amber (plug, stamp, wrench knob) |
| `raised-hand`, `veto-hand` | Payee: stop a recovery | Hand near-black; palm lime |
| `avatars/avatar-1…6` | Payee avatars (optional) | Backgrounds → `#ECEEEC`; clothing away from green |
| `coin-flip.svg`, `coin-flip-cream.svg` | Animated coin | Replace `#124D42` and any green-greys in the SVG with the table above |
| `agent`, `agent-paused`, `agent-expired`, `agent-revoked` | Agent | **Skip: new mascot coming** |

Also in `frontend/public/`: `favicon.svg`, `favicon-32.png`, `apple-touch-icon-180.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` and `og-image.png`. Same S on lime; any deep-green background becomes `#111413`.

## 4. Delivery checklist

1. Same file names; PNG at the existing size plus WebP (≤ 80 KB) in `art/webp/`.
2. Transparent background, no ground, no baked shadow, no text except where the piece already has it (`lookalike-pair`, `email-blocked`, `identity-badge`).
3. A proof sheet on the four grounds in §2, saved to `design/proofs/recolour-*.png`.
4. A quick search of each file's palette: no pixel cluster near `#124D42`, no browns (hue 20–40°, saturation > 40%, lightness < 35%).
5. List any piece that only works on one ground.

## 5. How to check it in the app

```bash
cd frontend && npm run dev
```

Open `/welcome?scenario=fresh` (coin, shield, receipt), `/home?scenario=busy` (all-clear, notices), `/invoices` → a held invoice (look-alike pair, rotate, recovery lock), `/receipts` → a receipt (paid seal, share card), and a broken link such as `/pay/x` (link-broken).
