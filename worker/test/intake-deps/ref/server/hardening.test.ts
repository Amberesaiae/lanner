import { describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { migrate, setDb, sslFor, getDb } from './db';
import { testDb } from './testdb';
import { recordAudit, saveBusiness } from './store';
import { sign, COOKIE } from './session';
import { reapStuckRuns, startRun } from './agent/worker';
import type { Snapshot } from '../src/domain/types';

process.env.SESSION_SECRET = 'z'.repeat(40);

const snap = (owner: string, invoices: Snapshot['invoices'] = []): Snapshot => ({ version: 2, owner: owner as `0x${string}`, businessName: 'B', agentAddress: null, invoices });
const inv = (id: string, status: 'ready' | 'paid' = 'ready') => ({ id, payee: null, payeeName: 'Ada', memo: 'm', amount: 5n, dueAt: 1, createdAt: 1, claimedWallet: null, status }) as never;

describe('B13 TLS host parse', () => {
  it('only a real local host skips TLS', () => {
    expect(sslFor('postgres://u:p@localhost:5432/db')).toBeUndefined();
    expect(sslFor('postgres://u:p@127.0.0.1/db')).toBeUndefined();
    expect(sslFor('postgres://u:localhost@db.example.com/x')).toEqual({ rejectUnauthorized: true });
    expect(sslFor('postgres://u:p@db.example.com/x?host=localhost')).toEqual({ rejectUnauthorized: true });
    expect(sslFor('garbage localhost')).toEqual({ rejectUnauthorized: true });
  });
});

describe('B6 migrations', () => {
  it('are idempotent and safe to run concurrently', async () => {
    const db = await testDb();
    await Promise.all([migrate(db), migrate(db), migrate(db)]);
    expect((await db.query('select n from schema_version')).length).toBeGreaterThan(5);
  });
  it('getDb hands out the injected pool', async () => {
    const db = await testDb(); setDb(db);
    expect(await getDb()).toBe(db);
  });
});

describe('B9 audit log', () => {
  it('a save records what changed, not just a count', async () => {
    const db = await testDb(); const o = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
    await saveBusiness(db, o, snap(o, [inv('A'), inv('B')]), 0);
    await saveBusiness(db, o, snap(o, [inv('A', 'paid'), inv('C')]), 1);
    const rows = await db.query<{ data: { added: string[]; removed: string[]; changed: { id: string; from: string; to: string }[] } }>("select data from audit_log where action = 'save' order by id");
    expect(rows[1]!.data).toMatchObject({ added: ['C'], removed: ['B'], changed: [{ id: 'A', from: 'ready', to: 'paid' }] });
  });
  it('recordAudit stores an action', async () => {
    const db = await testDb();
    await recordAudit(db, '0xAB', 'agent:x', 'payment', { invoice: 'A' });
    expect(await db.query("select owner, action from audit_log")).toEqual([{ owner: '0xab', action: 'payment' }]);
  });
});

describe('B7 runs', () => {
  it('reaps stuck runs and lets a failed occurrence be retried, but not a finished one', async () => {
    const db = await testDb();
    expect(await startRun(db, 'e1')).toBe(true);
    expect(await startRun(db, 'e1')).toBe(false); // still running: duplicate
    await db.query("update agent_runs set started_at = now() - interval '1 hour'");
    expect(await reapStuckRuns(db, 60_000, () => {})).toBe(1);
    expect(await startRun(db, 'e1')).toBe(true); // reaped = failed = retryable
    await db.query("update agent_runs set finished_at = now()");
    expect(await startRun(db, 'e1')).toBe(false);
  });
});

describe('B8 /api/intake', () => {
  const call = async (headers: Record<string, string>, body: string) => {
    const { POST } = await import('../api/intake');
    return POST(new Request('http://localhost/api/intake', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body }));
  };
  it('needs a session', async () => {
    expect((await call({}, '{"text":"x"}')).status).toBe(401);
  });
  it('caps the body for a signed-in user', async () => {
    process.env.ANTHROPIC_API_KEY = 'k';
    const cookie = `${COOKIE}=${sign({ address: '0x' + '1'.repeat(40) as never, chainId: 1, exp: Math.floor(Date.now() / 1000) + 60 })}`;
    const res = await call({ cookie }, JSON.stringify({ text: 'x'.repeat(100_000) }));
    expect(res.status).toBe(413);
  });
});
