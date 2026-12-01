import type { Snapshot } from '../../domain/types';
import { emptySnapshot } from '../../ports/repository';

const replacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? { $big: v.toString() } : v);
const reviver = (_k: string, v: unknown) => (v && typeof v === 'object' && '$big' in (v as object) ? BigInt((v as { $big: string }).$big) : v);

export const encodeSnapshot = (s: Snapshot) => JSON.stringify(s, replacer);
export function decodeSnapshot(raw: string | null): Snapshot {
  if (!raw) return emptySnapshot();
  try {
    const s = JSON.parse(raw, reviver) as Snapshot;
    return s?.version === 2 && Array.isArray(s.invoices) ? s : emptySnapshot();
  } catch {
    return emptySnapshot();
  }
}

