// Typed binding for crates/lanner-pq-wasm (ML-DSA-65, FIPS 204). JSON in, JSON out; no bindgen.
// Pure: takes an already-instantiated module, so the browser loader and vitest share it.

export type Hex = `0x${string}`;

/** The payee statement, exactly the lanner-pq `Statement` JSON. */
export interface PayeeStatement {
  chainId: number;
  payee: Hex;
  payoutWallet: Hex;
  nonce: number;
  issuedAt: number;
}

export interface PqKeyPair {
  publicKey: Hex;
  /** The 32-byte ML-DSA seed. It is the whole secret. */
  secretKey: Hex;
}

export interface PqApi {
  keygen(seed: Uint8Array): PqKeyPair;
  sign(secretKey: Hex, statement: PayeeStatement): Hex;
  verify(publicKey: Hex, statement: PayeeStatement, signature: Hex): boolean;
  /** keccak256 of the canonical statement bytes: the `statementHash` that gets anchored. Also the proof id. */
  statementHash(statement: PayeeStatement): Hex;
  /** keccak256 of the public key: the `pqKeyHash` that gets anchored. */
  keyHash(publicKey: Hex): Hex;
}

interface Exports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(ptr: number, cap: number): void;
  pq(ptr: number, len: number): bigint;
}

const toHex = (b: Uint8Array): Hex => `0x${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;

export function bind(instance: WebAssembly.Instance): PqApi {
  const x = instance.exports as unknown as Exports;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const call = (req: object): Record<string, unknown> => {
    const input = enc.encode(JSON.stringify(req));
    const ptr = x.alloc(input.length);
    new Uint8Array(x.memory.buffer, ptr, input.length).set(input);
    const packed = x.pq(ptr, input.length);
    x.dealloc(ptr, input.length);
    const outPtr = Number(packed >> 32n);
    const outLen = Number(packed & 0xffffffffn);
    const text = dec.decode(new Uint8Array(x.memory.buffer, outPtr, outLen).slice());
    x.dealloc(outPtr, outLen);
    const out = JSON.parse(text) as Record<string, unknown>;
    if (typeof out.error === 'string') throw new Error(`lanner-pq: ${out.error}`);
    return out;
  };
  return {
    keygen: (seed) => call({ op: 'keygen', seed: toHex(seed) }) as unknown as PqKeyPair,
    sign: (secretKey, statement) => call({ op: 'sign', secretKey, statement }).signature as Hex,
    verify: (publicKey, statement, signature) => {
      try {
        return call({ op: 'verify', publicKey, statement, signature }).ok === true;
      } catch {
        return false; // malformed key or signature verifies nothing
      }
    },
    statementHash: (statement) => call({ op: 'statementHash', statement }).hash as Hex,
    keyHash: (publicKey) => call({ op: 'keyHash', publicKey }).hash as Hex,
  };
}
