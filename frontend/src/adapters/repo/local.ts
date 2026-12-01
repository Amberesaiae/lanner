import type { Snapshot } from '../../domain/types';
import { emptySnapshot, type Repository } from '../../ports/repository';

import { decodeSnapshot, encodeSnapshot } from './codec';
export { decodeSnapshot, encodeSnapshot };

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
