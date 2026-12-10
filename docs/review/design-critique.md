# Lanner design critique (390x844, demo mode)

Method: Playwright screenshots of Home (busy), Invoices, Review (INV-1010), Agent, Receipts, Public receipt, Payee invite (`/pay/INV-1010`, redirected to the status tracker because the wallet was already signed), Sent. Screens are in the scratchpad (`shots/*.png`). Source paths are under `frontend/src`.

## Overall
Strong, ownable identity: full-bleed Lanner yellow, black ink, Bricolage display figures with a greyed `.00`, Blobatar faces everywhere, a hero 3D torii-coin. It does not read as generic fintech. No green found in tokens or screenshots (checks use ink/yellow; "held" uses amber `--warn`). Weakest areas: Web3 legibility is thin outside Review and Receipts (addresses hidden, no chain/block context), a few overlaps and an icon-only primary action, and secondary text contrast on yellow/cream.

Hackathon scorecard (my read): Innovation 4/5 (payee-signed wallets, before/now diff, on-chain daily cap). UX 3.5/5. Safety communication 4/5 on Review, 3/5 elsewhere.

---
## 1. Home
Works: the balance is the eye anchor (huge `26,340` + muted `.00`), "Pays only to 7 payee-signed wallets" states the safety thesis in the hero, the cap bar with a segmented meter is distinctive, and the wallet chip under the name is a good Web3 cue.

- **P0 none.**
- **P1 Two yellow-on-yellow zones compete.** The hero card sits on a cream canvas, then the nav FAB is also yellow with a black ring, so the primary CTA "Request payment" (black) and the FAB fight for attention. Fix: make the FAB ring thinner or drop its shadow; keep black reserved for the one primary action per screen. See `.tab` FAB rule in `styles.css`.
- **P1 Small meta text on yellow fails contrast.** "Vault balance", "Cap enforced on-chain · resets at midnight UTC", "237.00 of 5,000 used" use a muted brown on `--yellow`/white at ~11-12px. Fix: on `--yellow` surfaces use `color: var(--ink)` with `opacity:.8` minimum, 12px min; on the white inner card use `--fg2` (#5c5546) not `--fg3` (#8a8171, about 3.5:1).
- **P1 "4,230" figure is smaller than its role.** It is the second most important number (can-spend-today) but visually reads like a label row. Fix: 32px/700 Bricolage, with the used/cap in mono right-aligned on its own line, so the wrapped "used" under "770.00 of 5,000" disappears. The wrap is ugly at 390px: shorten to `770 / 5,000 used`.
- **P2 Held list uses a lock-badge on every avatar** (same icon on all rows). It adds noise; show the badge only when the reason is wallet-related (changed/differs/pending), and use a different glyph for "over limit"/"first payment".
- **P2 Tape ("On-chain tape") is below the fold** on busy. It is the best Web3 moment and should peek: move it above "Needs your signature" in `quiet`/`fresh` scenarios, or add a 1-line ticker (last tx hash + block) under the hero.

## 2. Invoices
Works: summary band mirrors Home hero, filter chips, Blobatars with clear reason lines, mono invoice ids right-aligned under tabular amounts.

- **P1 Summary band is flat.** "5 / 1 / 6" in the band are 32px, but "Held 5" duplicates the chip "Held 5". Fix: drop count from the chip or make the band tappable to set the filter (aria-pressed) so one control serves both. `screens/Invoices.tsx`.
- **P1 Held rows all show the same amber reason style.** Severity is invisible: "Over your per-invoice limit" is a policy block, "Wallet differs from the one on file" is a possible fraud signal. Fix: add a 3px left border on `.ls-row` with `--warn` for wallet-mismatch, `--amber-line` for others; sort mismatch first.
- **P2 "?" avatar for unsigned payee** is a dashed grey circle: good, but give it a "wallet pending" ghost Blobatar outline so the empty state is on-brand.
- **P2 Amount column**: add `font-variant-numeric: tabular-nums` to `.ls-row` amounts (check `styles/lists.css`) so 210.00 / 1,860.00 decimals align; currently the decimals align only by luck of right alignment, but the `.00` is not dimmed here as on the hero, so figure typography is inconsistent. Reuse the dim-decimal span.

## 3. Review (the key safety screen)
Works: the headline "Yaw changed wallets recently." is plain and calm; BEFORE/NOW black cards with distinct Blobatars (pink triangle vs cyan square) and diff-highlighted hex are the best Web3 + safety moment in the app. The checkbox row proves the signature.

- **P0 Sticky CTA overlaps content.** The checklist card "Payee registered this wallet: Yes" is cut off by the floating "Approve and pay 210.00" button, and there is no bottom padding, so the remaining checks (and any risk copy) are unreachable-looking. Fix: add `padding-bottom: calc(var(--tab-h) + 96px)` to the Review scroll container and give the CTA bar a cream gradient backdrop (`background: linear-gradient(transparent, var(--canvas) 30%)`). File: `screens/Review.tsx` + the CTA bar rule in `styles.css`.
- **P0 The primary action is the same weight whether the risk is "changed wallets" or "over limit".** For wallet-change holds the safest design is friction: label the button "Approve new wallet and pay 210.00" and disable until the user has seen the hex (scrolled into view). Minimal fix: change copy in `Review.tsx`.
- **P1 The hero torii-coin (about 200px tall) pushes the evidence below the fold.** The diff should be above the fold at 844px. Fix: cap the illustration at 96px or remove it on Review; keep it for Welcome/Payee.
- **P1 Hex rows**: the diff highlight is yellow on black, but identical segments are also yellow-tinted ("9ddd6ab1" vs "0x") so it is hard to tell what actually differs. Fix: identical chars in `rgba(255,255,255,.55)`, differing chars in `--yellow` bold with a 2px underline.
- **P2 "≠" badge** is good; add `aria-label="Different wallet"`.

## 4. Agent (Lanner AI)
Works: black identity card with the yellow eagle mark, agent wallet row in mono, limits as a readable list.

- **P1 Agent address is truncated and low contrast** (`0x4571d2...c726e2` in grey on black, approx 3:1). The agent is an on-chain identity (ERC-8004-style "Identity #1"); show its Blobatar next to the yellow mark so agent and humans share one visual language, and brighten the address to `#e9dfb0`. `screens/Agent.tsx`.
- **P1 Stat tiles "6" and "5" lack units.** "Paid this week: 6" -> add the total ("6 · 1,420.00") in mono beneath. The "Held for you 5" tile in amber is good but not tappable-looking; add a chevron.
- **P1 "Revoke" is the weakest button on the screen** (pale sand, low contrast) although it is the most consequential safety control. Fix: outline in `--warn`, text `--amber-ink`, and confirm sheet; keep Pause black. Pause/Revoke pair also sits close to the FAB: add 16px margin above the tab bar.
- **P2 Limits list chevrons have no hint that the values are signed on-chain.** Add a footnote "Changes are signed by your wallet" with a lock icon, echoing Home's cap line.

## 5. Receipts
Works: hero total with dimmed decimals, 3-up stat tiles, segmented control, the "To Kwame's signed wallet" line with a check and short hash is a perfect trust microcopy.

- **P1 Short hash `0x31a...38a ↗` is tiny (about 11px) and grey.** It is the proof; make it a pill: `.ls-tx { font: 12px/1 var(--f-mono); padding: 4px 8px; border-radius: 999px; background: var(--amber-bg) }` (`styles/lists.css`).
- **P1 Stat tiles "2 / 4 / 4" mix semantics** (by agent / by you / payees). The third is not like the others; style as a text row or give it the Blobatar stack (overlapping 3 faces) so it reads as people, a signature Web3 flourish.
- **P2 The hero repeats the Invoices band style** exactly; vary by adding a tiny sparkline of daily payouts (yellow-on-yellow ink stroke) to avoid fintech sameness.
- **P2 Row two-line cards are tall** (about 130px). Collapse the "To ... signed wallet" line into the first row's meta for density; keep it expanded on tap.

## 6. Payee invite (`/pay/:id`, shown at status stage)
Works: timeline with yellow check nodes and an amber "now" node is clear; recipient wallet card with the payee's own Blobatar is delightful; "Wallet signed" pill.

- **P1 Dead lower half.** About 200px of empty cream below the footer note. Fix: place "Demo: open this as Kofi & Co." as a secondary button at bottom and vertically distribute (`min-height:100dvh; justify-content:space-between`) in `styles/payee.css`.
- **P1 The 3D torii sits at the top right clipped against the amount**, and competes with the figure. Move it behind the amount at 30% opacity or shrink to 72px.
- **P1 The wallet card hides the full address** (`0x0F0b0B...88fddB`). For a payee this is the one thing they must verify: show the full address wrapped in mono, with first-4/last-4 bolded, plus a "Not you? This isn't my wallet" link.
- **P2 Step 4 "Paid" circle is grey with a number** while others use checks: fine, but the connecting line below step 3 should be dashed to show "pending".
- Note: the pre-sign invite state (`/pay/<unsigned id>`) was not captured since the redirect shows the tracker for signed invoices; test with Stella Okoro's invoice in `onboarded` to review the connect/sign step.

## 7. Public receipt
Works: the strongest shareable artefact. Verified pill, huge amount, Kofi -> Kwame Blobatar pair, "reads straight from the chain" footer.

- **P0 The share/copy button has no label** (an outlined bar with only a copy icon, and its `aria-label` is "Copy receipt link"). Visually it reads as a broken button. Fix: add text: `<Icon/> Copy receipt link` (`screens/PublicReceipt.tsx` line about 72, class `cp`).
- **P1 Chain context is missing.** Add rows: Block number, Network (Aevum Testnet), Gas/fees, and an "Open in explorer" link. A real Web3 receipt shows the full hash with copy and a block time. The hash row is truncated `0x31ad...b38a`.
- **P1 Hero metadata** `tUSD8 · 10 Dec 2026, 17:47` in mono at ~12px on yellow is faint; bump to 13px / ink.
- **P2 Paid by "Lanner AI, within limits"** should show the agent's mark and a "Policy: 5,000/day" chip; this is the innovation story on the artefact people will actually share.
- **P2 Add an OG-image-friendly layout** (a 1.91:1 crop of the hero) for social sharing.

## 8. Sent
Works: full-bleed yellow moment, face-to-face Blobatar pair with a dashed arrow (in transit), the segmented 3-step bar and checklist. Emotionally the best screen.

- **P1 Dead centre / bottom gap**: the large yellow field between the faces and the checklist feels empty. Animate the dashed arrow (stroke-dashoffset) and show a live "Block #n confirming" mono line to fill the space with on-chain feel.
- **P1 "Sending" pill and "INV-1010" label are tiny.** Fine as chrome, but the pill should pulse (opacity 1 -> .6) while pending.
- **P1 On completion the screen should turn into the receipt** (confetti-free: stamp the receipt hash in a black pill and offer "View on-chain receipt"). Verify this state is covered; only the Sending state was captured.
- **P2 "Back to vault" outline button on yellow** has a thin 1.5px border: bump to 2px black for the same weight as the Home secondary button.

---
## Cross-cutting
- **Brand/green:** no green tokens in `styles.css` (`--yellow #f5c518`, `--warn #e07b00`, amber family). Keep it that way; add a Stylelint/grep CI check for hues 80-160.
- **Figure typography:** hero figures (Bricolage 800, dim `.00`) are excellent. Apply the same `<Amount>` component to list rows, Sent, Public receipt and Agent tiles so decimals are always dim and `font-variant-numeric: tabular-nums` is on; currently list amounts are plain bold.
- **Contrast:** `--fg3` (#8a8171) on cream is about 3.5:1; use it only for decorative text. Mono meta on yellow needs `--ink`.
- **Web3 feel:** Blobatars are the signature; extend to the agent (Agent screen), a three-face stack for "payees", and the wallet chip (Home) so the chip shows the user's own wallet face. Add one persistent chain indicator (network + latest block) in the header on Home/Receipts.
- **Originality:** torii-coin, faces-as-identity, "payee-signed wallets" language. Risk of sameness: the repeating yellow hero card on Home/Invoices/Receipts. Give each a distinct internal motif (cap meter / invoice stack / receipt sparkline).
- **Safety communication:** the Review diff is the hero; repeat its logic in Payee (full address + "not mine" escape) and Agent (Revoke prominence).
- **Touch targets:** chips and the copy icon (16px) in Public receipt are below 44px; pad to 44x44 hit area.

## Top 5 fixes before demo
1. Review: bottom padding + backdrop so the CTA does not cover the checklist; shrink the hero art so the diff is above the fold.
2. Public receipt: labelled copy button; add block/network/explorer rows.
3. Contrast pass on muted text over yellow (`--fg3` and mono meta).
4. Payee: full wallet address + "not my wallet" escape; fill the empty lower half.
5. Shared `<Amount>` with dim decimals and tabular nums across all lists.
