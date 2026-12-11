// Binds the lanner-policy-wasm module (crates/lanner-policy-wasm) to the policy.ts API.
// Same exports, same shapes; input policy.ts would reject makes these throw, so
// index.ts keeps answering 400 "invalid input". No imports: runs in Workers and Node.
import type { Decision, DecideInput, RouterError, RouterInput } from "./policy.ts";

interface Exports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(ptr: number, cap: number): void;
  decide(ptr: number, len: number): bigint;
  router_guard(ptr: number, len: number): bigint;
}

export function bind(mod: WebAssembly.Module) {
  const x = new WebAssembly.Instance(mod, {}).exports as unknown as Exports;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const call = (fn: "decide" | "router_guard", input: unknown) => {
    const bytes = enc.encode(JSON.stringify(input));
    const ptr = x.alloc(bytes.length);
    new Uint8Array(x.memory.buffer, ptr, bytes.length).set(bytes);
    const packed = BigInt.asUintN(64, x[fn](ptr, bytes.length));
    x.dealloc(ptr, bytes.length);
    const outPtr = Number(packed >> 32n);
    const outLen = Number(packed & 0xffffffffn);
    const out = JSON.parse(dec.decode(new Uint8Array(x.memory.buffer, outPtr, outLen)));
    x.dealloc(outPtr, outLen);
    if ("invalid" in out) throw new Error(`invalid input: ${out.invalid}`);
    return out;
  };
  return {
    decide: (c: DecideInput): Decision => call("decide", c),
    routerGuard: (r: RouterInput): { ok: true } | { ok: false; error: RouterError } => call("router_guard", r),
  };
}
