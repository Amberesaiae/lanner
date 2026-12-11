// Inputs outside the documented contract: how policy.ts and the WASM build each react.
// Not a pass/fail suite; it lists the behavior gap for docs/archive/WASM-PLAN.md.
import { readFileSync } from "node:fs";
import * as ts from "../worker/src/policy.ts";
import { bind } from "../worker/src/policy-wasm-core.ts";

const root = new URL("..", import.meta.url).pathname;
const wasm = bind(new WebAssembly.Module(readFileSync(`${root}target/wasm32-unknown-unknown/release/lanner_policy_wasm.wasm`)));
const base = JSON.parse(readFileSync(`${root}crates/lanner-policy/fixtures/decide.json`, "utf8"))[0].input;
const rbase = JSON.parse(readFileSync(`${root}crates/lanner-policy/fixtures/router.json`, "utf8"))[0].input;
const d = (name: string, patch: Record<string, unknown>, drop?: string) => {
  const i = { ...base, ...patch };
  if (drop) delete i[drop];
  return { name, kind: "decide", i };
};
const r = (name: string, patch: Record<string, unknown>) => ({ name, kind: "router", i: { ...rbase, ...patch } });
const cases = [
  d("intent null + amount 'abc'", { intent: null, amount: "abc" }),
  d("amount ''", { amount: "" }),
  d("amount ' 5 '", { amount: " 5 " }),
  d("amount '0x10'", { amount: "0x10" }),
  d("amount '-1'", { amount: "-1" }),
  d("amount '+5'", { amount: "+5" }),
  d("amount as number 500", { amount: 500 }),
  d("amount 2^128", { amount: (1n << 128n).toString() }),
  d("now 1.5", { now: 1.5 }),
  d("now -1", { now: -1 }),
  d("now as string", { now: "1700000000000" }),
  d("history kind 'frozen'", { history: [{ kind: "frozen", at: 0 }] }),
  d("missing paidBefore", {}, "paidBefore"),
  d("missing claimedWallet", {}, "claimedWallet"),
  d("extra field", { extra: 1 }),
  r("caller 'OWNER'", { caller: "OWNER" }),
  r("amount '' (router)", { amount: "" }),
  r("missing invoicePaid", { invoicePaid: undefined }),
];
const run = (f: () => unknown) => {
  try { return JSON.stringify(f()); } catch (e) { return `throws (${String((e as Error).message).slice(0, 70)})`; }
};
for (const c of cases) {
  const a = run(() => (c.kind === "decide" ? ts.decide(c.i) : ts.routerGuard(c.i)));
  const b = run(() => (c.kind === "decide" ? wasm.decide(c.i) : wasm.routerGuard(c.i)));
  console.log(`${a === b ? "same" : "DIFF"} | ${c.name} | ts: ${a} | wasm: ${b}`);
}
