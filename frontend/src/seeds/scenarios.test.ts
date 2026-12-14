import { describe, expect, it } from 'vitest';
import { parseConfig, SCENARIO_IDS } from '../config';
import { createServices } from '../services';
import { SCENARIO_LIST } from './scenarios';
import { lookalike } from './lookalike';
import { deriveAddress } from '../adapters/chain/demo';
import { toInvoiceRef } from '../domain/invoice';

class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, v); }
}
const cfg = (extra: Record<string, string> = {}) => parseConfig({ VITE_DEMO_LATENCY_MS: '0', ...extra });

describe('scenarios', () => {
  it('has a scenario for every id in config', () => expect(SCENARIO_LIST.map((s) => s.id).sort()).toEqual([...SCENARIO_IDS].sort()));

  for (const s of SCENARIO_LIST) {
    it(`${s.id}: builds, and its invoices agree with the chain`, async () => {
      const svc = await createServices(cfg({ VITE_DEMO_SCENARIO: s.id }), { storage: new MemStorage(), search: '' });
      const snap = await svc.repo.load();
      expect(svc.demo!.scenario).toBe(s.id);
      const owner = snap.owner;
      for (const i of snap.invoices.filter((x) => x.status === 'paid')) {
        expect(await svc.chain.isPaid(owner!, toInvoiceRef(i.id)), i.id).toBe(true);
        const r = await svc.chain.receipt(i.paid!.txHash);
        expect(r?.wallet).toBe(i.paid!.wallet);
      }
      for (const i of snap.invoices.filter((x) => x.status === 'held' || x.status === 'ready')) expect(i.payee).not.toBeNull();
      expect(new Set(snap.invoices.map((i) => i.id)).size).toBe(snap.invoices.length);
    });
  }

  it('fresh has no business yet; the others do', async () => {
    for (const s of SCENARIO_LIST) {
      const snap = await (await createServices(cfg({ VITE_DEMO_SCENARIO: s.id }), { storage: new MemStorage(), search: '' })).repo.load();
      expect(snap.businessName === null).toBe(s.id === 'fresh');
    }
  });

  it('onboarded: one look-alike hold, one invite waiting, history on-chain', async () => {
    const svc = await createServices(cfg({ VITE_DEMO_SCENARIO: 'onboarded' }), { storage: new MemStorage(), search: '' });
    const snap = await svc.repo.load();
    const held = snap.invoices.filter((i) => i.status === 'held');
    expect(held).toHaveLength(1);
    const reg = await svc.chain.payee(held[0]!.payee!);
    expect(reg.payoutWallet).not.toBe(held[0]!.claimedWallet);
    expect(held[0]!.claimedWallet!.slice(0, 6)).toBe(reg.payoutWallet!.slice(0, 6));
    expect(held[0]!.claimedWallet!.slice(-4)).toBe(reg.payoutWallet!.slice(-4));
    expect(snap.invoices.filter((i) => i.status === 'awaiting-payee')).toHaveLength(1);
    expect(await svc.chain.intentOf(snap.owner!)).not.toBeNull();
  });

  it('busy: recovery is pending and a rotation is recent', async () => {
    const svc = await createServices(cfg({ VITE_DEMO_SCENARIO: 'busy' }), { storage: new MemStorage(), search: '' });
    const snap = await svc.repo.load();
    const by = (r: string) => snap.invoices.find((i) => i.hold?.reason === r)!;
    expect((await svc.chain.payee(by('recovery-pending').payee!)).recovery).not.toBeNull();
    const hist = await svc.chain.walletHistory(by('recent-change').payee!);
    expect(hist.map((h) => h.kind)).toContain('rotated');
  });

  it('attention: paused agent, short allowance', async () => {
    const svc = await createServices(cfg({ VITE_DEMO_SCENARIO: 'attention' }), { storage: new MemStorage(), search: '' });
    const snap = await svc.repo.load();
    expect(await svc.chain.isPaused(snap.owner!)).toBe(true);
    expect(await svc.chain.allowanceOf(snap.owner!)).toBeLessThan(500_000_000n);
  });

  it('the scenario can be switched at runtime and survives a reload', async () => {
    const storage = new MemStorage();
    const a = await createServices(cfg({ VITE_DEMO_SCENARIO: 'quiet' }), { storage, search: '' });
    await a.demo!.switchScenario('busy');
    const b = await createServices(cfg({ VITE_DEMO_SCENARIO: 'quiet' }), { storage, search: '' });
    expect(b.demo!.scenario).toBe('busy');
    expect((await b.repo.load()).invoices.some((i) => i.hold?.reason === 'new-payee')).toBe(true);
  });

  it('?scenario= overrides what is stored', async () => {
    const storage = new MemStorage();
    await createServices(cfg(), { storage, search: '' });
    const svc = await createServices(cfg(), { storage, search: '?scenario=quiet' });
    expect(svc.demo!.scenario).toBe('quiet');
  });

  it('look-alikes keep the head and tail but change the middle', () => {
    const a = deriveAddress('x');
    const l = lookalike(a);
    expect(l.slice(0, 6)).toBe(a.slice(0, 6));
    expect(l.slice(-4)).toBe(a.slice(-4));
    expect(l.slice(6, -4)).not.toBe(a.slice(6, -4));
    expect(l).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });
});

describe('demo agent acts on open', () => {
  it('busy: a routine invoice inside the limits is queued for the agent, holds stay held', async () => {
    const svc = await createServices(cfg({ VITE_DEMO_SCENARIO: 'busy' }), { storage: new MemStorage(), search: '' });
    const snap = await svc.repo.load();
    const ready = snap.invoices.filter((i) => i.status === 'ready');
    expect(ready).toHaveLength(1);
    expect(ready[0]!.amount).toBeLessThan(1_000_000_000n); // under the 1,000 per-invoice cap
    expect(snap.invoices.filter((i) => i.status === 'held').length).toBeGreaterThanOrEqual(5);
  });
});
