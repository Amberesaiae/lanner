import type { Address, Snapshot } from '../../domain/types';
import { emptySnapshot, type Repository } from '../../ports/repository';
import { decodeSnapshot, encodeSnapshot } from './codec';

/**
 * The business's data on the SpritePay backend (`/api/business`), behind the same port as localStorage.
 * Sign-in is Sign-In with Ethereum: the owner's wallet signs a one-time message; the server sets an
 * HttpOnly session cookie. Saves carry a version, so a second device can't silently overwrite the first.
 */
export class RemoteRepository implements Repository {
  private version = 0;
  private current: Snapshot = emptySnapshot();
  private subs = new Set<(s: Snapshot) => void>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private base = '/api', private chainId: number, private fetcher: typeof fetch = (...a) => fetch(...a)) {}

  private async call<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
    const res = await this.fetcher(`${this.base}${path}`, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...init });
    const body = (await res.json().catch(() => ({}))) as T;
    return { status: res.status, body };
  }

  /** The address the server has a session for, if any. */
  async session(): Promise<Address | null> {
    const r = await this.call<{ address?: Address }>('/auth/session');
    return r.status === 200 && r.body.address ? r.body.address : null;
  }

  /** Make sure the server session belongs to `address`; asks the wallet to sign once when it doesn't. */
  async signIn(address: Address, signMessage: (message: string) => Promise<`0x${string}`>) {
    if ((await this.session())?.toLowerCase() === address.toLowerCase()) return;
    const { createSiweMessage } = await import('viem/siwe');
    const { body } = await this.call<{ nonce?: string; error?: string }>('/auth/nonce', { method: 'POST' });
    if (!body.nonce) throw new Error(body.error ?? 'Could not start sign-in');
    const message = createSiweMessage({
      address, chainId: this.chainId, domain: location.host, nonce: body.nonce, uri: location.origin, version: '1',
      statement: 'Sign in to SpritePay. This does not move funds or approve anything.',
    });
    const signature = await signMessage(message);
    const r = await this.call<{ error?: string }>('/auth/verify', { method: 'POST', body: JSON.stringify({ message, signature }) });
    if (r.status !== 200) throw new Error(r.body.error ?? 'Sign-in failed');
  }

  async load(): Promise<Snapshot> {
    const r = await this.call<{ snapshot?: unknown; version?: number }>('/business');
    if (r.status === 401) { this.version = 0; this.current = emptySnapshot(); return this.current; }
    if (r.status !== 200) throw new Error('Could not load your business');
    this.version = r.body.version ?? 0;
    this.current = decodeSnapshot(JSON.stringify(r.body.snapshot));
    return this.current;
  }

  /** Saves are serialised; a 409 reloads the server copy and tells subscribers. */
  save(s: Snapshot): Promise<void> {
    this.current = s;
    // A failed save rejects its own caller only; it must not stall every save after it.
    const run = this.queue.catch(() => undefined).then(async () => {
      if (!s.owner) return;
      const r = await this.call<{ version?: number; error?: string }>('/business', { method: 'PUT', body: JSON.stringify({ snapshot: JSON.parse(encodeSnapshot(this.current)), version: this.version }) });
      if (r.status === 200) { this.version = r.body.version!; return; }
      if (r.status === 409) { const fresh = await this.load(); this.subs.forEach((f) => f(fresh)); return; }
      if (r.status === 401) return; // signed out elsewhere: the next action asks to sign in again
      throw new Error(r.body.error ?? 'Could not save');
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  subscribe(cb: (s: Snapshot) => void) {
    this.subs.add(cb);
    // Another device may have changed things: re-read when this tab comes back into focus.
    const onFocus = async () => {
      const before = this.version;
      const s = await this.load().catch(() => null);
      if (s && this.version !== before) cb(s);
    };
    window.addEventListener('focus', onFocus);
    return () => { this.subs.delete(cb); window.removeEventListener('focus', onFocus); };
  }

  async clear() {
    await this.call('/auth/session', { method: 'DELETE' });
    this.version = 0; this.current = emptySnapshot();
  }
}
