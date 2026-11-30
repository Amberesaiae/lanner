import { describe, expect, it } from 'vitest';
import { decide } from './agent';
import { createOnboardedSeed } from './seed';

const base = () => {
  const s = createOnboardedSeed();
  const payee = { ...s.payees.find((p) => p.id === 'ama')! };
  const invoice = { ...s.invoices.find((i) => i.id === 'INV-1039')!, status: 'ready' as never, amount: 300, requestedWallet: payee.signedWallet! };
  return { s, payee, invoice };
};

describe('agent decide (docs/flows.md F4)', () => {
  it('pays a routine invoice inside the limits', () => {
    const { s, payee, invoice } = base();
    expect(decide({ invoice, payee, agent: s.agent, spentToday: 0 }).pay).toBe(true);
  });
  it('holds a new payee', () => {
    const { s, payee, invoice } = base();
    const d = decide({ invoice, payee: { ...payee, paidBefore: false }, agent: s.agent, spentToday: 0 });
    expect(d).toMatchObject({ pay: false, reason: 'new-payee' });
  });
  it('holds when the invoice wallet is not the signed wallet', () => {
    const { s, payee, invoice } = base();
    const d = decide({ invoice: { ...invoice, requestedWallet: '0x0000000000000000000000000000000000000001' }, payee, agent: s.agent, spentToday: 0 });
    expect(d).toMatchObject({ pay: false, reason: 'wallet-changed' });
  });
  it('holds over the per-invoice limit and past the daily cap', () => {
    const { s, payee, invoice } = base();
    expect(decide({ invoice: { ...invoice, amount: 501 }, payee, agent: s.agent, spentToday: 0 })).toMatchObject({ reason: 'over-limit' });
    expect(decide({ invoice: { ...invoice, amount: 400 }, payee, agent: s.agent, spentToday: 1700 })).toMatchObject({ reason: 'daily-cap' });
  });
  it('holds everything while paused, revoked or expired', () => {
    const { s, payee, invoice } = base();
    expect(decide({ invoice, payee, agent: { ...s.agent, paused: true }, spentToday: 0 }).pay).toBe(false);
    expect(decide({ invoice, payee, agent: { ...s.agent, revoked: true }, spentToday: 0 }).pay).toBe(false);
    expect(decide({ invoice, payee, agent: s.agent, spentToday: 0, now: Date.now() + 90 * 86400000 }).pay).toBe(false);
  });
});
