// Lazy browser loader for the ML-DSA-65 wasm (public/wasm/lanner-pq.wasm, ~300 KB). Fetched on first use only.
import { bind, type PqApi } from './core';

export * from './core';
export * from './proofs';

let pending: Promise<PqApi> | null = null;

export function loadPq(): Promise<PqApi> {
  pending ??= (async () => {
    const url = `${import.meta.env.BASE_URL}wasm/lanner-pq.wasm`;
    const bytes = await (await fetch(url)).arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return bind(instance);
  })().catch((e) => {
    pending = null;
    throw e;
  });
  return pending;
}
