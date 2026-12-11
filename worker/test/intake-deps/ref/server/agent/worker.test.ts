import { describe, expect, it } from 'vitest';
import { SimulatedLedger } from '../../src/adapters/chain/ledger';
import { DemoChain, deriveAddress } from '../../src/adapters/chain/demo';
import type { Invoice, Snapshot } from '../../src/domain/types';
import { testDb } from '../testdb';
import { loadBusiness, saveBusiness } from '../store';
import { runAgentOnce } from './worker';

const U = (n: number) => BigInt(n) * 1_000_000n;
const DAY = 86_400_000;

async function world() {
  const ledger = new SimulatedLedger();
  const base = new DemoChain({ ledger, network: { chainId: 1, name: 't', nativeSymbol: 'X' }, token: { address: deriveAddress('token'), symbol: 'tUSD8', decimals: 6 }, latencyMs: 0 });
  const [owner, agent, payee, wallet] = ['w-owner', 'w-agent', 'w-payee', 'w-wallet'].map(deriveAddress) as [`0x${string}`, `0x${string}`, `0x${string}`, `0x${string}`];
  ledger.mint(owner, U(10_000));
  const o = base.actAs(owner);
  await o.approve(U(5_000));
  await o.setIntent({ agent, maxPerInvoice: U(500), maxPerDay: U(1_000), expiry: ledger.now() + 30 * DAY });
  await base.actAs(payee).registerPayee(wallet);
  ledger.advance(10 * DAY); // registration is old news
  const inv = (id: string, x: Partial<Invoice> = {}): Invoice => ({ id, payee, payeeName: 'Ada', memo: 'Logo', amount: U(100), dueAt: 1, createdAt: 1, claimedWallet: null, status: 'awaiting-payee', ...x });
  const snap = (invoices: Invoice[]): Snapshot => ({ version: 2, owner, businessName: 'Kofi', agentAddress: agent, invoices });
  return { ledger, base, owner, agent, payee, wallet, inv, snap, chain: base.actAs(owner), agentPort: base.actAs(agent) };
}

describe('server agent worker', () => {
  it('pays a routine invoice to the registered wallet and records it in the database', async () => {
    const w = await world(); const db = await testDb();
    // The owner paid this payee once themself: that is what lets the agent pay them (F-2).
    await w.chain.pay({ owner: w.owner, ref: '0x' + '01'.padEnd(64, '0') as `0x${string}`, payee: w.payee, amount: U(1) });
    await saveBusiness(db, w.owner.toLowerCase(), w.snap([w.inv('INV-1', { status: 'paid', paid: { txHash: '0x1', at: 1, by: 'owner', wallet: w.wallet } }), w.inv('INV-2')]), 0);
    const r = await runAgentOnce({ db, chain: w.chain, agent: w.agentPort, holder: 'run-1', recentChangeMs: 72 * 3_600_000, gasMin: null, log: () => {} });
    expect(r).toMatchObject({ businesses: 1, paid: 1, failed: 0 });
    expect(w.ledger.balanceOf(w.wallet)).toBe(U(101));
    const after = (await loadBusiness(db, w.owner.toLowerCase())).snapshot.invoices.find((i) => i.id === 'INV-2')!;
    expect(after).toMatchObject({ status: 'paid', paid: { by: 'agent', wallet: w.wallet } });
  });

  it('holds first payments and anything over the cap for a person; never pays twice', async () => {
    const w = await world(); const db = await testDb();
    await saveBusiness(db, w.owner.toLowerCase(), w.snap([w.inv('INV-1'), w.inv('INV-9', { amount: U(900) })]), 0);
    const r1 = await runAgentOnce({ db, chain: w.chain, agent: w.agentPort, holder: 'a', recentChangeMs: 1, gasMin: null, log: () => {} });
    expect(r1.paid).toBe(0);
    const s = (await loadBusiness(db, w.owner.toLowerCase())).snapshot.invoices;
    expect(s.find((i) => i.id === 'INV-1')!.hold?.reason).toBe('new-payee');
    expect(w.ledger.balanceOf(w.wallet)).toBe(0n);
    const r2 = await runAgentOnce({ db, chain: w.chain, agent: w.agentPort, holder: 'b', recentChangeMs: 1, gasMin: null, log: () => {} });
    expect(r2.paid).toBe(0);
  });

  it('only works on businesses that authorised its own address', async () => {
    const w = await world(); const db = await testDb();
    await saveBusiness(db, w.owner.toLowerCase(), { ...w.snap([w.inv('INV-2')]), agentAddress: deriveAddress('someone-else') }, 0);
    const r = await runAgentOnce({ db, chain: w.chain, agent: w.agentPort, holder: 'x', recentChangeMs: 1, gasMin: null, log: () => {} });
    expect(r.businesses).toBe(0);
  });

  it('skips a business another run holds a lease on', async () => {
    const w = await world(); const db = await testDb();
    await w.ledger.approvePayee(w.owner, w.payee);
    await saveBusiness(db, w.owner.toLowerCase(), w.snap([w.inv('INV-1', { status: 'paid', paid: { txHash: '0x1', at: 1, by: 'owner', wallet: w.wallet } }), w.inv('INV-2')]), 0);
    await db.query("insert into agent_leases (owner, holder, until) values ($1, 'other', now() + interval '1 minute')", [w.owner.toLowerCase()]);
    const r = await runAgentOnce({ db, chain: w.chain, agent: w.agentPort, holder: 'me', recentChangeMs: 1, gasMin: null, log: () => {} });
    expect(r).toMatchObject({ skipped: 1, paid: 0 });
    expect(w.ledger.balanceOf(w.wallet)).toBe(0n);
  });
});

describe('worker hardening (B7, B9)', () => {
  it('records the payment in the audit log and keeps the lease fresh while it works', async () => {
    const w = await world(); const db = await testDb();
    await w.ledger.approvePayee(w.owner, w.payee);
    await w.chain.pay({ owner: w.owner, ref: '0x' + '01'.padEnd(64, '0') as `0x${string}`, payee: w.payee, amount: U(1) });
    await saveBusiness(db, w.owner.toLowerCase(), w.snap([w.inv('INV-1', { status: 'paid', paid: { txHash: '0x1', at: 1, by: 'owner', wallet: w.wallet } }), w.inv('INV-2')]), 0);
    const r = await runAgentOnce({ db, chain: w.chain, agent: w.agentPort, holder: 'run-9', recentChangeMs: 72 * 3_600_000, gasMin: null, leaseMs: 5_000, log: () => {} });
    expect(r.paid).toBe(1);
    const acts = (await db.query<{ action: string }>('select action from audit_log order by id')).map((x) => x.action);
    expect(acts).toContain('payment');
    expect(await db.query('select 1 from agent_leases')).toHaveLength(0); // released at the end
  });

  it('stops a business whose lease was taken over mid-run, instead of racing', async () => {
    const w = await world(); const db = await testDb();
    await w.ledger.approvePayee(w.owner, w.payee);
    await saveBusiness(db, w.owner.toLowerCase(), w.snap([w.inv('INV-2')]), 0);
    const logs: string[] = [];
    const steal = { ...w.chain, now: async () => { await db.query("update agent_leases set holder = 'thief', until = now() + interval '1 minute'"); return w.chain.now(); } } as never;
    const chain = Object.assign(Object.create(w.chain), { now: (steal as { now: () => Promise<number> }).now });
    const r = await runAgentOnce({ db, chain, agent: w.agentPort, holder: 'me', recentChangeMs: 1, gasMin: null, log: (e) => logs.push(e) });
    expect(r.failed).toBe(1);
    expect(logs).toContain('agent.business.error');
  });
});
