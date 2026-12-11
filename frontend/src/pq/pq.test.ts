import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { bind, type PayeeStatement, type PqApi } from './core';
import { checkProof, type StoredProof } from './proofs';

// Known answer shared with crates/lanner-pq-wasm (tests::known_answer).
const SEED = new Uint8Array(32).fill(7);
const ST: PayeeStatement = {
  chainId: 44005,
  payee: '0x1111111111111111111111111111111111111111',
  payoutWallet: '0x2222222222222222222222222222222222222222',
  nonce: 3,
  issuedAt: 1765400000000,
};
const KAT_KEY_HASH = '0xbe210bfd8691cea81a1f3960179ba192743fa6b40eb9052fce6038472d762282';
const KAT_STATEMENT_HASH = '0x536cc0173615b65720d7aa9f6b15bac6224559eb4f395c7faf54b00b01b5910f';

let api: PqApi;
beforeAll(async () => {
  const bytes = readFileSync(resolve(__dirname, '../../public/wasm/lanner-pq.wasm'));
  const { instance } = await WebAssembly.instantiate(bytes, {});
  api = bind(instance);
});

describe('lanner-pq wasm', () => {
  it('reproduces the Rust known answer', () => {
    const kp = api.keygen(SEED);
    expect(kp.secretKey).toBe(`0x${'07'.repeat(32)}`);
    expect(api.keyHash(kp.publicKey)).toBe(KAT_KEY_HASH);
    expect(api.statementHash(ST)).toBe(KAT_STATEMENT_HASH);
    expect(api.sign(kp.secretKey, ST)).toBe(api.sign(kp.secretKey, ST)); // deterministic
  });

  it('round-trips and rejects tampering', () => {
    const kp = api.keygen(SEED);
    const sig = api.sign(kp.secretKey, ST);
    expect(sig.length).toBe(2 + 3309 * 2);
    expect(api.verify(kp.publicKey, ST, sig)).toBe(true);
    expect(api.verify(kp.publicKey, { ...ST, payoutWallet: '0x3333333333333333333333333333333333333333' }, sig)).toBe(false);
    const flipped = (sig.slice(0, -1) + (sig.endsWith('0') ? '1' : '0')) as `0x${string}`;
    expect(api.verify(kp.publicKey, ST, flipped)).toBe(false);
    expect(api.verify('0x00', ST, sig)).toBe(false);
    const other = api.keygen(new Uint8Array(32).fill(8));
    expect(api.verify(other.publicKey, ST, sig)).toBe(false);
  });

  it('checkProof requires the signed wallet to be the wallet being paid', () => {
    const kp = api.keygen(SEED);
    const proof: StoredProof = {
      statement: ST,
      publicKey: kp.publicKey,
      signature: api.sign(kp.secretKey, ST),
      statementHash: api.statementHash(ST),
      keyHash: api.keyHash(kp.publicKey),
      anchor: { kind: 'none' },
    };
    expect(checkProof(api, null, ST.payoutWallet, 44005).status).toBe('none');
    expect(checkProof(api, proof, ST.payoutWallet.toUpperCase().replace('0X', '0x'), 44005).status).toBe('verified');
    expect(checkProof(api, proof, '0x4444444444444444444444444444444444444444', 44005).status).toBe('failed');
    expect(checkProof(api, proof, ST.payoutWallet, 1).status).toBe('failed');
  });
});
