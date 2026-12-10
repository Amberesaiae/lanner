import type { Snapshot } from '../../domain/types';
import { emptySnapshot, type Repository } from '../../ports/repository';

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

/** Off-chain data in localStorage. Other tabs hear about changes through the `storage` event. */
export class LocalRepository implements Repository {
  constructor(private key: string, private storage: Storage = localStorage) {}

  async load() {
    try {
      return decodeSnapshot(this.storage.getItem(this.key));
    } catch {
      return emptySnapshot();
    }
  }
  async save(s: Snapshot) {
    try {
      this.storage.setItem(this.key, encodeSnapshot(s));
    } catch {
      /* private mode or quota: the app keeps working in memory for this session */
    }
  }
  async clear() {
    try { this.storage.removeItem(this.key); } catch { /* ignore */ }
  }
  subscribe(cb: (s: Snapshot) => void) {
    const on = (e: StorageEvent) => { if (e.key === this.key) cb(decodeSnapshot(e.newValue)); };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }
}

/** In-memory repository for tests. */
export class MemoryRepository implements Repository {
  private s: Snapshot = emptySnapshot();
  private subs = new Set<(s: Snapshot) => void>();
  async load() { return this.s; }
  async save(s: Snapshot) { this.s = s; this.subs.forEach((f) => f(s)); }
  async clear() { this.s = emptySnapshot(); }
  subscribe(cb: (s: Snapshot) => void) { this.subs.add(cb); return () => this.subs.delete(cb); }
}
