// Worker entry for the WASM policy. Drop-in for ./policy (see docs/archive/WASM-PLAN.md).
// The Workers runtime hands a `.wasm` module import over as a compiled WebAssembly.Module.
// The bundler rewrites "../wasm/policy.wasm" to "./policy.wasm", the name of the uploaded module part.
import mod from "../wasm/policy.wasm";
import { bind } from "./policy-wasm-core.ts";

export type { DecideInput, RouterInput } from "./policy.ts";
export const { decide, routerGuard } = bind(mod);
