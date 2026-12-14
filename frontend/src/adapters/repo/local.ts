import type { Address, Snapshot } from '../../domain/types';
import { emptySnapshot, type Repository } from '../../ports/repository';

import { decodeSnapshot, encodeSnapshot } from './codec';
export { decodeSnapshot, encodeSnapshot };

/** Off-chain data in localStorage. Other tabs hear about changes through the `storage` event. */
export class LocalRepository implements Repository {
  private activeOwner: Address | null = null;
  /**
   * scopedByOwner (real-wallet mode): each wallet's data lives under its own key,
   * `${key}.${owner}`. Nothing loads before a wallet connects, a fresh wallet
   * starts empty, and one wallet can never read another's snapshot. Demo mode
   * stays unscoped: its seed is the point.
   */
  constructor(private key: string, private storage: Storage = localStorage, private scopedByOwner = false) {}

  private keyFor(owner: Address) { return `${this.key}.${owner.toLowerCase()}`; }
  private activeKey() { return this.scopedByOwner ? (this.activeOwner ? this.keyFor(this.activeOwner) : null) : this.key; }

  async useOwner(owner: Address) {
    if (!this.scopedByOwner) return this.load();
    this.activeOwner = owner;
    try {
      if (!this.storage.getItem(this.keyFor(owner))) {
        // One-time migration: a pre-scoping snapshot belongs to its recorded owner only.
        const legacy = decodeSnapshot(this.storage.getItem(this.key));
        if (legacy.owner?.toLowerCase() === owner.toLowerCase()) this.storage.setItem(this.keyFor(owner), encodeSnapshot(legacy));
      }
    } catch { /* storage blocked: session-only */ }
    return this.load();
  }
  forgetOwner() { this.activeOwner = null; }

  async load() {
    const k = this.activeKey();
    if (!k) return emptySnapshot();
    try {
      return decodeSnapshot(this.storage.getItem(k));
    } catch {
      return emptySnapshot();
    }
  }
  async save(s: Snapshot) {
    const k = this.scopedByOwner ? (s.owner ? this.keyFor(s.owner) : null) : this.key;
    if (!k) return;
    if (this.scopedByOwner && s.owner) this.activeOwner = s.owner;
    try {
      this.storage.setItem(k, encodeSnapshot(s));
    } catch {
      /* private mode or quota: the app keeps working in memory for this session */
    }
  }
  async clear() {
    const k = this.activeKey();
    try { if (k) this.storage.removeItem(k); } catch { /* ignore */ }
  }
  subscribe(cb: (s: Snapshot) => void) {
    const on = (e: StorageEvent) => { if (e.key && e.key === this.activeKey()) cb(decodeSnapshot(e.newValue)); };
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
