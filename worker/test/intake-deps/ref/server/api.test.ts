// @vitest-environment jsdom
import { describe, expect, it, beforeAll } from 'vitest';
import { verifyMessage } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { parseSiweMessage } from 'viem/siwe';
import { setDb } from './db';
import { testDb } from './testdb';
import * as auth from './auth';
import { RemoteRepository } from '../src/adapters/repo/remote';
import type { Snapshot } from '../src/domain/types';

process.env.SESSION_SECRET = 'y'.repeat(40);
process.env.APP_DOMAIN = location.host; // jsdom: localhost
process.env.CHAIN_ID = '44005';
auth.setSignatureClient({ verifySiweMessage: async ({ message, signature }: { message: string; signature: `0x${string}` }) => verifyMessage({ address: parseSiweMessage(message).address!, message, signature }) } as never);

/** A browser talking to the real API handlers in-process, with a cookie jar. */
async function browser() {
  const routes: Record<string, Record<string, (r: Request) => Promise<Response>>> = {
    '/api/auth/nonce': await import('../api/auth/nonce'),
    '/api/auth/verify': await import('../api/auth/verify'),
    '/api/auth/session': await import('../api/auth/session'),
    '/api/business': await import('../api/business'),
  } as never;
  let cookie = '';
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url, location.origin);
    const h = routes[u.pathname]?.[init.method ?? 'GET'];
    if (!h) return new Response('{}', { status: 404 });
    const res = await h(new Request(u, { ...init, headers: { ...(init.headers as object), cookie, origin: location.origin } }));
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!.endsWith('=') ? '' : set.split(';')[0]!;
    return res;
  }) as typeof fetch;
  return new RemoteRepository('/api', 44005, fetcher);
}

describe('remote store through the real API', () => {
  beforeAll(async () => { setDb(await testDb()); });

  it('signs in with a wallet signature, saves, and a second device sees it', async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const a = await browser();
    expect(await a.session()).toBeNull();
    await a.signIn(owner.address, (message) => owner.signMessage({ message }));
    expect((await a.session())?.toLowerCase()).toBe(owner.address.toLowerCase());
    const s: Snapshot = { version: 2, owner: owner.address, businessName: 'Kofi & Co.', agentAddress: null, invoices: [{ id: 'INV-1', payee: null, payeeName: 'Ada', memo: 'Logo', amount: 5_000_000n, dueAt: 1, createdAt: 1, claimedWallet: null, status: 'awaiting-payee' }] };
    await a.load();
    await a.save(s);

    const b = await browser();
    expect((await b.load()).invoices).toEqual([]); // not signed in: sees nothing
    await b.signIn(owner.address, (message) => owner.signMessage({ message }));
    const got = await b.load();
    expect(got.businessName).toBe('Kofi & Co.');
    expect(got.invoices[0]!.amount).toBe(5_000_000n);
  });

  it('keeps each owner to their own data', async () => {
    const [x, y] = [privateKeyToAccount(generatePrivateKey()), privateKeyToAccount(generatePrivateKey())];
    const ax = await browser(); await ax.signIn(x.address, (m) => x.signMessage({ message: m })); await ax.load();
    await ax.save({ version: 2, owner: x.address, businessName: 'X', agentAddress: null, invoices: [] });
    const ay = await browser(); await ay.signIn(y.address, (m) => y.signMessage({ message: m }));
    expect((await ay.load()).businessName).toBeNull();
  });

  it('signs out', async () => {
    const o = privateKeyToAccount(generatePrivateKey());
    const r = await browser(); await r.signIn(o.address, (m) => o.signMessage({ message: m }));
    await r.clear();
    expect(await r.session()).toBeNull();
  });
});
