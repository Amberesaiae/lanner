# lanner-policy → WASM: replacing worker/src/policy.ts

Local work on lanner main @ 6c6c05c. Nothing is pushed or deployed, and no Vercel function was touched.

## Decision

Keep `crates/lanner-policy` pure (unchanged). Add one thin crate, `crates/lanner-policy-wasm`, a `cdylib` with
**no wasm-bindgen**. It has a 4-function C ABI (`alloc`, `dealloc`, `decide`, `router_guard`), JSON text in and JSON text out,
and zero imports. Why not bindgen: the repo's deploy flow is the raw Cloudflare API with no wrangler and no bundler plugin.
A plain `.wasm` part with no JS glue to generate is the smallest thing that works there. The glue is 35 lines of TS.

The 14-crate plan (`docs/plan/RUST-ENGINE-REBUILD.md` §4.11) puts wasm-bindgen + wasm-pack in the browser. That is a later,
separate concern. Nothing here blocks it, and nothing here needs it.

## Files

| Path | Role |
|---|---|
| `crates/lanner-policy-wasm/src/lib.rs` | ABI + `decide_json` / `router_guard_json` |
| `crates/lanner-policy-wasm/tests/fixtures.rs` | byte-exact replies on all 348 fixtures; bad input flagged, not panicked |
| `worker/src/policy-wasm-core.ts` | `bind(WebAssembly.Module)` → `{ decide, routerGuard }`, same shapes as policy.ts; throws on invalid input |
| `worker/src/policy-wasm.ts` | Worker entry: `import mod from "./lanner_policy_wasm.wasm"`, re-exports the policy.ts types |
| `parity/parity.ts` | policy.ts vs WASM in Node: fixtures + seeded random (default 20k each) |
| `parity/invalid.ts` | lists how the two react to out-of-contract input |
| `parity/workerd-smoke/smoke.mjs` | real `index.ts` with the swapped import, in workerd (Miniflare 4) with a local D1 |

## Exports (what replaces policy.ts)

```ts
decide(c: DecideInput): Decision                       // {pay:true} | {pay:false, reason}
routerGuard(r: RouterInput): {ok:true} | {ok:false, error: RouterError}
```

Wire: `alloc(len)`, write the UTF-8 JSON, `decide(ptr,len)` / `router_guard(ptr,len)` → i64 `(ptr<<32)|len` of the reply, `dealloc` both.
The reply is the exact policy.ts JSON, or `{"invalid": "<serde msg>"}`, which the glue turns into a throw. `index.ts` already
maps a throw to `400 {"error":"invalid input"}`.

Key order is part of the contract. `index.ts` hashes `JSON.stringify(output)` into the D1 audit chain, so the reply must be
`{"ok":false,"error":…}`, not serde_json's sorted `{"error":…,"ok":false}`. The first parity run caught exactly this
(13/16 router fixtures, 19,142/20,000 random). The fix is an ordered `Guard` enum plus serde_json `preserve_order` in the wasm crate.

## The index.ts diff (not applied)

```diff
--- a/worker/src/index.ts
+++ b/worker/src/index.ts
@@ -8,7 +8,7 @@
 // (ConnectKit/wallet); this Worker never signs and never holds AGENT_PRIVATE_KEY.

-import { decide, routerGuard, type DecideInput, type RouterInput } from "./policy";
+import { decide, routerGuard, type DecideInput, type RouterInput } from "./policy-wasm.ts";

 // Minimal Workers runtime shapes (no @cloudflare/workers-types dependency).
```

The deploy also has to ship `lanner_policy_wasm.wasm` as a module part (`Content-Type: application/wasm`) next to the bundled
script, with the bundler leaving `*.wasm` external. The upload step in docs/cloudflare.md needs that one extra part.
`scripts/deploy-worker.mjs`, which `worker/package.json` references, is not in the repo, so I couldn't check it.

## Semantics: Rust vs TS

On valid input, the two agree on every case tried (below). Field names are camelCase on both sides. Amounts are decimal strings
(u128 in Rust, BigInt in TS). Times are ms numbers (u64 in Rust). Reasons are kebab-case, router errors are PascalCase,
and the check order is identical.

On out-of-contract input, Rust is stricter. TS parses lazily and coerces; Rust validates the whole input first. From `node parity/invalid.ts`:

| Input | policy.ts | WASM |
|---|---|---|
| `amount: ""` | `{"pay":true}` (`BigInt("")` = 0n) | 400 |
| `amount: "-1"` | `{"pay":true}` (negative passes the funds check) | 400 |
| `amount: " 5 "`, `"0x10"` | pays (BigInt trims and parses hex) | 400 |
| `amount: 500` (number) | pays | 400 (must be a string) |
| amount ≥ 2^128 | `funds` | 400 |
| `intent: null` + `amount: "abc"` | `agent-inactive` (amount never parsed) | 400 |
| `now: 1.5`, `-1`, `"170…"` | compared as JS values | 400 (u64 only) |
| history `kind: "frozen"` | counted as a non-registered event | 400 |
| missing `paidBefore` / `invoicePaid` | treated as false | 400 |
| router `caller: "OWNER"` | treated like `agent` | 400 |
| router `amount: ""` | `ZeroAmount` | 400 |
| `amount: "+5"`, missing `claimedWallet`, extra fields | same | same |

These are not port bugs, and I left them as they are. Two of them (`""` and `"-1"` paying) are holes in policy.ts that the swap closes.
If byte-for-byte parity on garbage input is ever wanted, the fix belongs in policy.ts (validate first), not in Rust.

## Tests

1. `cargo test` in `lanner-policy`: golden (332 decide + 16 router fixtures) + proptest properties.
2. `cargo test` in `lanner-policy-wasm`: replies are byte-exact on all fixtures; malformed JSON returns `invalid` and does not panic.
3. `node parity/parity.ts [wasm] [N] [seed]`: policy.ts vs the built `.wasm` on the fixtures + N random decide + N random router
   inputs (seeded mulberry32; amounts include u128::MAX−k, half-max, and products near 2^90; timestamps ±5 ms around
   expiry and up to 2^52). Exits 1 on any difference, including key order.
4. `node parity/workerd-smoke/smoke.mjs`: bundles the real `index.ts` with the one-line swap, runs it in workerd with D1, POSTs
   every fixture to `/api/decide` and `/api/router-guard`, checks the response text, a 400 on bad input, and the audit rows.

## Milestones

1. **Done (local).** WASM builds for wasm32-unknown-unknown, Rust tests pass, zero parity mismatches, and the real index.ts runs in workerd.
2. Deploy wiring: add the `.wasm` module part to the Cloudflare API upload, and apply the one-line import swap. This needs Muse
   and the owner's go, because it deploys.
3. Shadow for a day (optional): run both in `/api/decide`, return the TS result, and log any disagreement to `audit_log`.
4. Delete `worker/src/policy.ts`: move its type declarations into `policy-wasm-core.ts`, and add a build step
   (`cargo build --release --target wasm32-unknown-unknown` → copy into `worker/src/`).
5. Later, if size matters: `wasm-opt -Oz` (not installed here), or drop serde_json error strings. Today it's 160,428 B raw / 62,859 B gzip.

## Rebuild

```sh
export PATH=$HOME/.cargo/bin:$PATH          # rustup 1.88.0; system rustc is 1.85 (proptest needs 1.88)
rustup target add wasm32-unknown-unknown
(cd crates/lanner-policy && cargo test)
(cd crates/lanner-policy-wasm && cargo test && cargo build --release --target wasm32-unknown-unknown)
node parity/parity.ts                       # Node 24 strips TS types natively
node parity/invalid.ts
(cd parity/workerd-smoke && npm i && node smoke.mjs)
```
