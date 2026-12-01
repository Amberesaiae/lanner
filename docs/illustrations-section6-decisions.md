# illustrations.md §6 — decisions (Rafael: "address all", 2026-12-01)

Resolved with best-practice defaults so nothing stays open. Rafael can flip any of these with one word.

1. **Key colour — KEEP marigold.** The key only appears in custody moments (rotate wallet, recovery, agent authority) — exactly the moments the app's semantic colour law reserves marigold for: "a person needs to look." Recolouring it lime would make a custody action read as routine success and break consistency with the v3 set and the recovery-lock piece. Marigold stays.
2. **Served format — WebP primary, PNG fallback.** Both are delivered for every piece. WebP runs 8–80 KB against PNG's up-to-473 KB; serve WebP via `<picture>` with PNG fallback for old browsers.
3. **Lookalike-pair register — Register A (token), as built.** It sits beside the other token pieces in the custody sheet family; a Register B editorial version would be the only mixed register on that surface. Stands.
4. **Photography — none in the app art.** Photos stay where they already live: the welcome photo slide and marketing surfaces. Every in-app state stays illustration, per the app's own grammar (photography is banned inside the product).
5. **Unused bundle assets — retire from the app, keep in design archive.** The sky scenes and the MyStack replication set are not in `frontend/public/` and ship nothing to users; they stay under `design/` as archive/reference. No deletion — they are the record of the art programme and the demo/marketing pool.

## Fix pass (same instruction — every flagged flaw from the first delivery)
- agent-paused / agent-expired / agent-revoked: regenerated anchored to the v3 agent's exact construction (first versions redesigned the robot).
- allowance-tap: regenerated as a real tap + low gauge dispensing one coin (first version read as an hourglass gauge).
- splash-mark: regenerated from the settled logo-mark shape (first version simplified the S skeleton).
- avatars: regenerated to brief — older grey-haired man in cell 4, balanced 3 women / 3 men.
- coin-flight: trail redrawn as a straight payment path arriving into the coin (was an orbit curve).
- dream2-shield scene: rings redrawn as smooth interlocked rings, small coin now carries the S (was chain links + blank coin).
- Logo files re-tinted programmatically to the exact scheme hexes — lime #91FF2C, deep #124D42, wordmark paper #FBFDF6 — measured back exact (app icon lime median 145/255/44). Files in `design/illustrations/logo/v2-tint/`.
