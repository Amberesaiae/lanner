# Lanner: remaining UI work (handoff)

Written 10 Dec 2026, 23:30 UTC, for the agent taking over the UI. Branch: `claude/optimistic-knuth-8mpkzi`.
App: `frontend/` (React 18 + TypeScript + Vite). Run it with `cd frontend && npm ci && npx vite`, then open
`/?scenario=busy` (other scenarios: `fresh`, `onboarded`, `quiet`, `attention`; the choice is stored in localStorage).
Checks that must stay green: `npx tsc --noEmit -p .` and `npx vitest run` (155 tests today).

Sources for this list: `docs/review/design-critique.md`, `docs/review/a11y-and-tokens.md`, the subagent reports, and
what was left unverified. Design reference: the canvas at https://claude.ai/artifact/YQ3wx64RaqLPZsvoEgN1Mf.

## Rules you must keep

- **Colour:** Lanner yellow `#f5c518` is the brand and the action colour. **No green anywhere.** Use the role tokens in
  `src/styles/theme.css` (`--page`, `--paper`, `--ink`, `--quiet`, `--line`, `--solid`, `--band`, `--amber-*`,
  `--focus`). Do not add hex values in components; the legacy names (`--canvas`, `--white`, `--black`, `--fg2`, `--fg3`)
  are aliases and still work.
- **Dark mode exists.** Every change must be checked in light and dark (`data-theme="dark"` on `<html>`, or the
  Light/Dark/System toggle on the Agent screen).
- **Faces:** every person and wallet is a Blobatar seeded from the **wallet address** (`ui/WalletFace.tsx`,
  `ui/primitives.tsx` `Avatar`). **No outline or disc behind normal faces.** Only `hold` (amber tint and ring) and `new`
  (dashed amber outline) carry a cue.
- **Centre tab:** the Lanner AI falcon is 44px and rises about 10px above the bar (`styles.css`, `.tab.ai`). Don't
  make it bigger.
- **Illustrations** are centred (`.art { margin-inline: auto }`), except inline hero art (`.py-hero .art`).
- **Touch targets** 44px minimum. **Focus ring** is two-tone (`--focus`). Don't remove either.
- Copy is plain English, short sentences, no jargon ("payee-signed wallet", not "attested EOA").

## P0: do first

| # | Screen / file | Problem | Done when |
|---|---|---|---|
| 1 | All screens | **Nothing has been looked at in dark mode except Home, Invoices, Request sheet, Agent.** | Screenshots at 390×844 of every route in light and dark, reviewed. Fix any text that disappears, yellow-on-yellow, or white boxes left over. |
| 2 | `screens/Review.tsx` | Not checked in dark mode or after the layout fix (art hidden when the wallet diff shows, warning above the button, larger bottom padding). | In `?scenario=attention`, open a held invoice with a changed wallet: the checklist is fully visible above the sticky footer, the "wallet changed" warning shows, both faces differ. Same in dark. |
| 3 | `screens/Sent.tsx` | Only the "Sending" state was ever screenshotted. | The "Sent" state shows the success art centred, amount, payee face, tx hash with copy and explorer link. |
| 4 | Empty states: `Invoices.tsx`, `Receipts.tsx`, Sheets payee list | Never seen rendered after the centring change. | Each empty state shows centred art, a title, one line, and one action. There's no zero-invoice scenario: add one (e.g. `?scenario=empty`) in `src/seeds/scenarios.ts` or test with a fresh onboarding. |
| 5 | `screens/Payee.tsx` (`/pay/:id`) | The unsigned invite step was never captured (the demo payee was already signed). The new full address, "This isn't my wallet" link and "What happens next" block are unseen. | Screenshot the invite before signing, after signing, and the tracker. The full address wraps cleanly in mono, copy works, the escape link only shows while connected. |
| 6 | `screens/PublicReceipt.tsx` | Copy buttons now have labels and a Network row; not seen. No block number (data doesn't carry it). | Receipt reads well signed-out on a phone, light and dark. If `blockNumber` is added to `PaymentReceipt` (in `src/domain/types.ts` and the chain adapters), show it as a row. |
| 7 | `adapters/chain/connectkit.tsx` (lines ~98–120) | ConnectKit has its own lime theme: it ignores Lanner tokens and dark mode. | Map ConnectKit `customTheme` to the role tokens (yellow accent, ink text, paper surfaces), and switch it with the theme. |

## P1: next

| # | Screen / file | Problem | Done when |
|---|---|---|---|
| 8 | `screens/Invoices.tsx` | Held rows have reason tags, but aren't sorted by severity. | Order: wallet changed / look-alike → over limit / no funds → waiting on payee → routine. |
| 9 | `screens/Receipts.tsx` | No payee stack in the header (Invoices has `.ls-stack`). | Same overlapping faces as Invoices, max 4, with "+N". |
| 10 | `screens/Agent.tsx` | Critique asked for stat tiles (paid today, held, allowance left) and full-address emphasis. Revoke was made `line`; check it reads as dangerous enough without being red. | Three tiles under the hero using tabular numbers; Revoke clearly secondary-destructive. |
| 11 | Every list row | Blobatar runs `animate="always"` in every row: noisy and costs CPU on long lists. | Animate only the header face and the face on the screen in focus (Review, Sent, Payee). Rows use `animate` off or `hover`. Reduced motion already stops animation. |
| 12 | `styles.css`, `styles/*.css` | A few hard-coded colours may remain after tokenisation. | `grep -nE "#[0-9a-fA-F]{3,6}" src/styles.css src/styles/*.css` returns only `theme.css` and art-specific values. |
| 13 | Yellow surfaces in dark (`.vault`, `.py-paid`, `.pr-hero`) | Untested; elements inside them may pick up dark-mode ink. | Text on yellow is dark in both modes; small meta text on yellow passes 4.5:1. |
| 14 | Illustrations in dark | PNG art was made for a cream page; some have light halos. | Check each `public/art/*.png` on `#15130d`. If one has a halo, add a soft shadow or a paper disc behind that art only. |

## P2: polish

- Payee screen lower half was empty; it now has "What happens next". Check it doesn't push the primary action below the
  fold on a 667px-tall phone (iPhone SE).
- Toasts: action toasts last 10 s. Check the toast never covers the centre tab.
- Welcome slides: arrow keys move between slides (new). Check focus is visible on the dots in both themes.
- Spinners: under reduced motion they show "Working…" or "…". Check this on the Sent screen.
- Home: a small "Network: Aevum · chain 44005" or block indicator near the on-chain tape (critique suggestion), only if
  it fits without crowding.

## Don't touch

- `contracts/`, `frontend/server/`, `frontend/api/`, `src/domain/rules.ts`, `src/agent/` (backend work, separate owner).
- `crates/` (Rust).
- Don't change test expectations to make tests pass unless the copy change is intended; say so in the commit.

## How to report back

One commit per screen. In each message, list what you checked (light, dark, 390px, 667px tall) and paste no secrets.
