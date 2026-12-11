import { describe, expect, it, beforeAll } from 'vitest';
import { verifyMessage } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createSiweMessage, parseSiweMessage } from 'viem/siwe';
import { issueNonce, verifyLogin } from './auth';
import { HttpError, rateLimit } from './http';
import { sign, verify, readCookie } from './session';
import { businessesForAgent, loadBusiness, saveBusiness } from './store';
import { testDb } from './testdb';
import type { Db } from './db';
import type { Invoice, Snapshot } from '../src/domain/types';

process.env.SESSION_SECRET = 'x'.repeat(40);
const DOMAIN = 'app.spritepay.test', CHAIN = 44005;
// Offline EOA check with the same semantics as the RPC-backed verifySiweMessage.
const client = { verifySiweMessage: async ({ message, signature }: { message: string; signature: `0x${string}` }) => verifyMessage({ address: parseSiweMessage(message).address!, message, signature }) } as never;

const login = async (db: Db, opts: { domain?: string; chainId?: number; nonce?: string; signer?: ReturnType<typeof privateKeyToAccount> } = {}) => {
  const acct = opts.signer ?? privateKeyToAccount(generatePrivateKey());
  const message = createSiweMessage({ address: acct.address, chainId: opts.chainId ?? CHAIN, domain: opts.domain ?? DOMAIN, nonce: opts.nonce ?? (await issueNonce(db)), uri: `https://${DOMAIN}`, version: '1' });
  return { acct, message, signature: await acct.signMessage({ message }) };
};
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return e instanceof HttpError ? e.status : 500; } };

describe('sessions', () => {
  it('signs and verifies, rejects tampering and expiry', () => {
    const t = sign({ address: '0x' + 'a'.repeat(40) as `0x${string}`, chainId: 1, exp: Math.floor(Date.now() / 1000) + 60 });
    expect(verify(t)?.address).toBe('0x' + 'a'.repeat(40));
    expect(verify(t.slice(0, -2) + 'AA')).toBeNull();
    expect(verify(t, Date.now() + 120_000)).toBeNull();
    expect(readCookie(`a=1; sp_session=${t}; b=2`)).toBe(t);
  });
});

describe('Sign-In with Ethereum', () => {
  let db: Db;
  beforeAll(async () => { db = await testDb(); });
  it('logs in with a valid signature and burns the nonce', async () => {
    const l = await login(db);
    const r = await verifyLogin(db, l.message, l.signature, { domain: DOMAIN, chainId: CHAIN, client });
    expect(r.session.address).toBe(l.acct.address.toLowerCase());
    expect(await status(verifyLogin(db, l.message, l.signature, { domain: DOMAIN, chainId: CHAIN, client }))).toBe(401);
  });
  it('refuses another domain, another chain, an unknown nonce and a wrong signer', async () => {
    let l = await login(db, { domain: 'evil.test' });
    expect(await status(verifyLogin(db, l.message, l.signature, { domain: DOMAIN, chainId: CHAIN, client }))).toBe(401);
    l = await login(db, { chainId: 1 });
    expect(await status(verifyLogin(db, l.message, l.signature, { domain: DOMAIN, chainId: CHAIN, client }))).toBe(401);
    l = await login(db, { nonce: 'neverissued12345' });
    expect(await status(verifyLogin(db, l.message, l.signature, { domain: DOMAIN, chainId: CHAIN, client }))).toBe(401);
    l = await login(db);
    const other = await privateKeyToAccount(generatePrivateKey()).signMessage({ message: l.message });
    expect(await status(verifyLogin(db, l.message, other, { domain: DOMAIN, chainId: CHAIN, client }))).toBe(401);
  });
});

describe('business store', () => {
  const owner = '0x' + '1'.repeat(40);
  const inv = (id: string, extra: Partial<Invoice> = {}): Invoice => ({ id, payee: ('0x' + '2'.repeat(40)) as `0x${string}`, payeeName: 'Ada', memo: 'Logo', amount: 1_250_000n, dueAt: 1, createdAt: 1, claimedWallet: null, status: 'awaiting-payee', ...extra });
  const snap = (invoices: Invoice[], extra: Partial<Snapshot> = {}): Snapshot => ({ version: 2, owner: owner as `0x${string}`, businessName: 'Kofi & Co.', agentAddress: ('0x' + '3'.repeat(40)) as `0x${string}`, invoices, ...extra });

  it('round-trips a business with bigint amounts, and versions every save', async () => {
    const db = await testDb();
    expect((await loadBusiness(db, owner)).version).toBe(0);
    const v1 = await saveBusiness(db, owner, snap([inv('INV-1'), inv('INV-2', { status: 'held', hold: { reason: 'new-payee', at: 5 } })]), 0);
    const r = await loadBusiness(db, owner);
    expect(r.version).toBe(v1);
    expect(r.snapshot.businessName).toBe('Kofi & Co.');
    expect(r.snapshot.invoices.map((i) => i.id).sort()).toEqual(['INV-1', 'INV-2']);
    expect(r.snapshot.invoices.find((i) => i.id === 'INV-1')!.amount).toBe(1_250_000n);
    await saveBusiness(db, owner, snap([inv('INV-2')]), v1);
    expect((await loadBusiness(db, owner)).snapshot.invoices.map((i) => i.id)).toEqual(['INV-2']);
    expect(await businessesForAgent(db, '0x' + '3'.repeat(40))).toEqual([owner]);
  });
  it('refuses a stale version (two devices) instead of overwriting', async () => {
    const db = await testDb();
    await saveBusiness(db, owner, snap([inv('INV-1')]), 0);
    expect(await status(saveBusiness(db, owner, snap([]), 0))).toBe(409);
    expect((await loadBusiness(db, owner)).snapshot.invoices).toHaveLength(1);
  });
  it('validates what it stores', async () => {
    const db = await testDb();
    expect(await status(saveBusiness(db, owner, snap([inv('INV-1'), inv('INV-1')]), 0))).toBe(400);
    expect(await status(saveBusiness(db, owner, snap([inv('bad id!')]), 0))).toBe(400);
    expect(await status(saveBusiness(db, owner, snap([inv('INV-1', { amount: 0n })]), 0))).toBe(400);
    expect(await status(saveBusiness(db, owner, snap([inv('INV-1', { status: 'stolen' as never })]), 0))).toBe(400);
    expect(await status(saveBusiness(db, owner, snap([], { owner: ('0x' + '9'.repeat(40)) as `0x${string}` }), 0))).toBe(403);
  });
});

describe('rate limit', () => {
  it('allows the limit, then refuses until the window resets', () => {
    for (let i = 0; i < 3; i++) rateLimit('k', 3, 1000, 0);
    expect(() => rateLimit('k', 3, 1000, 10)).toThrow(HttpError);
    expect(() => rateLimit('k', 3, 1000, 2000)).not.toThrow();
  });
});
