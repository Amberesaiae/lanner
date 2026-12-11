// Where quantum-safe payee confirmations live in this browser, and the check the owner/receipt screens run.
// Demo mode: the "anchor" is simulated (stored here, marked simulated). Chain mode: anchored via PayeeProofs when configured.
import type { Hex, PayeeStatement, PqApi } from './core';

export const PQ_SECRET_KEY_PREFIX = 'lanner.pq.secretKey.'; // + payee address; stays on this device
export const PQ_PROOFS_KEY = 'lanner.pq.proofs.v1'; // map payee -> StoredProof

export type AnchorState =
  | { kind: 'simulated'; at: number }
  | { kind: 'onchain'; txHash: Hex; contract: Hex }
  | { kind: 'none' };

export interface StoredProof {
  statement: PayeeStatement;
  publicKey: Hex;
  signature: Hex;
  statementHash: Hex;
  keyHash: Hex;
  anchor: AnchorState;
}

const store = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage);
const norm = (a: string) => a.toLowerCase();

function readAll(): Record<string, StoredProof> {
  try {
    return JSON.parse(store()?.getItem(PQ_PROOFS_KEY) ?? '{}') as Record<string, StoredProof>;
  } catch {
    return {};
  }
}

export function getProof(payee: string): StoredProof | null {
  return readAll()[norm(payee)] ?? null;
}

export function saveProof(p: StoredProof): void {
  const all = readAll();
  all[norm(p.statement.payee)] = p;
  store()?.setItem(PQ_PROOFS_KEY, JSON.stringify(all));
}

export type PqCheck = { status: 'none' } | { status: 'verified'; proof: StoredProof } | { status: 'failed'; reason: string };

/** Runs ML-DSA verify and checks the signed wallet is the wallet being paid. */
export function checkProof(api: PqApi, proof: StoredProof | null, payingWallet: string, chainId: number): PqCheck {
  if (!proof) return { status: 'none' };
  if (!api.verify(proof.publicKey, proof.statement, proof.signature)) return { status: 'failed', reason: 'signature does not verify' };
  if (norm(proof.statement.payoutWallet) !== norm(payingWallet)) return { status: 'failed', reason: 'signed wallet is not the wallet being paid' };
  if (proof.statement.chainId !== chainId) return { status: 'failed', reason: 'signed for another network' };
  if (api.statementHash(proof.statement) !== proof.statementHash) return { status: 'failed', reason: 'proof id does not match' };
  return { status: 'verified', proof };
}
