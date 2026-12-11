// Parity harness: same inputs through worker/src/policy.ts and the WASM build, diff the outputs.
// Usage: node parity/parity.ts [wasmPath] [randomN] [seed]
import { readFileSync } from "node:fs";
import * as ts from "../worker/src/policy.ts";
import { bind } from "../worker/src/policy-wasm-core.ts";

const root = new URL("..", import.meta.url).pathname;
const wasmPath = process.argv[2] ?? `${root}target/wasm32-unknown-unknown/release/lanner_policy_wasm.wasm`;
const N = Number(process.argv[3] ?? 20000);
let seed = Number(process.argv[4] ?? 44005) >>> 0;
const wasm = bind(new WebAssembly.Module(readFileSync(wasmPath)));

// mulberry32
const rnd = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
const U128_MAX = (1n << 128n) - 1n;
const amount = () => pick([
  () => String(int(0, 10)),
  () => String(int(0, 20000)),
  () => String(U128_MAX - BigInt(int(0, 3))),
  () => (U128_MAX / 2n + BigInt(int(-2, 2))).toString(),
  () => String(BigInt(int(0, 2 ** 30)) * BigInt(int(0, 2 ** 30)) * BigInt(int(0, 2 ** 30))),
])();
const T0 = 1_700_000_000_000;
const time = () => pick([T0, T0 + int(-5, 5), int(0, 2 ** 52), T0 + int(-400_000_000, 400_000_000)]);
const addr = () => pick(["0x00000000000000000000000000000000000000a1", "0x00000000000000000000000000000000000000A1", "0x00000000000000000000000000000000000000b2", ""]);
const intent = () => (rnd() < 0.1 ? null : { maxPerInvoice: amount(), maxPerDay: amount(), expiry: time() });
const decideInput = (): ts.DecideInput => ({
  now: time(),
  recentChangeMs: pick([0, 1, 259_200_000, int(0, 2 ** 40)]),
  paused: rnd() < 0.1,
  intent: intent(),
  registered: rnd() < 0.9,
  payoutWallet: rnd() < 0.1 ? null : addr(),
  recovery: rnd() < 0.1,
  claimedWallet: rnd() < 0.5 ? null : addr(),
  history: Array.from({ length: int(0, 4) }, () => ({ kind: pick(["registered", "rotated", "recovered"] as const), at: time() })),
  paidBefore: rnd() < 0.85,
  amount: amount(),
  spentToday: amount(),
  balance: amount(),
  allowance: amount(),
});
const routerInput = (): ts.RouterInput => ({
  now: time(),
  caller: pick(["owner", "agent", "agent", "other"] as const),
  intent: intent(),
  paused: rnd() < 0.1,
  amount: amount(),
  payeeRegistered: rnd() < 0.9,
  payeeApproved: rnd() < 0.85,
  invoicePaid: rnd() < 0.1,
  spentToday: amount(),
});

type Out = { ok: true; v: string } | { ok: false; e: string };
const run = (f: () => unknown): Out => {
  try {
    return { ok: true, v: JSON.stringify(f()) };
  } catch (e) {
    return { ok: false, e: String((e as Error).message ?? e) };
  }
};
const stats: Record<string, { cases: number; match: number; mismatches: unknown[] }> = {};
const check = (suite: string, kind: "decide" | "router", input: unknown, expected?: unknown) => {
  const s = (stats[suite] ??= { cases: 0, match: 0, mismatches: [] });
  s.cases++;
  const a = run(() => (kind === "decide" ? ts.decide(input as ts.DecideInput) : ts.routerGuard(input as ts.RouterInput)));
  const b = run(() => (kind === "decide" ? wasm.decide(input as ts.DecideInput) : wasm.routerGuard(input as ts.RouterInput)));
  const same = a.ok === b.ok && (a.ok ? a.v === (b as { v: string }).v : true);
  const fixtureOk = expected === undefined || (a.ok && a.v === JSON.stringify(expected));
  if (same && fixtureOk) s.match++;
  else s.mismatches.push({ input, ts: a, wasm: b, ...(expected === undefined ? {} : { expected }) });
};

const fixtures = (f: string) => JSON.parse(readFileSync(`${root}crates/lanner-policy/fixtures/${f}`, "utf8"));
for (const c of fixtures("decide.json")) check("fixtures/decide.json", "decide", c.input, c.expected);
for (const c of fixtures("router.json")) check("fixtures/router.json", "router", c.input, c.expected);
for (let i = 0; i < N; i++) check("random decide", "decide", decideInput());
for (let i = 0; i < N; i++) check("random router", "router", routerInput());

let bad = 0;
for (const [name, s] of Object.entries(stats)) {
  bad += s.mismatches.length;
  console.log(`${name.padEnd(22)} cases=${s.cases} match=${s.match} mismatch=${s.mismatches.length}`);
  for (const m of s.mismatches.slice(0, 5)) console.log("  ", JSON.stringify(m));
}
process.exit(bad ? 1 : 0);
