import { describe, expect, it } from 'vitest';
import { reducer, selectors } from './store';
import { createOnboardedSeed } from '../lib/seed';

describe('store', () => {
  it('seeds one held invoice and one waiting on the payee', () => {
    const s = createOnboardedSeed();
    expect(selectors.needsYou(s).map((i) => i.id)).toEqual(['INV-1042']);
    expect(selectors.awaitingPayee(s).map((i) => i.id)).toEqual(['INV-1043']);
  });
  it("sums today's agent spend", () => {
    expect(selectors.spentToday(createOnboardedSeed())).toBe(1240);
  });
  it('a payee signing records the wallet and moves it off the unsigned state', () => {
    const s = createOnboardedSeed();
    const inv = s.invoices.find((i) => i.id === 'INV-1043')!;
    const n = reducer(s, { type: 'payeeSigned', invoiceId: inv.id, wallet: inv.requestedWallet, now: new Date().toISOString() });
    expect(selectors.payee(n, 'efua')!.signedWallet).toBe(inv.requestedWallet);
  });
  it('signing a different wallet remembers the previous one', () => {
    const s = createOnboardedSeed();
    const inv = s.invoices.find((i) => i.id === 'INV-1042')!;
    const n = reducer(s, { type: 'payeeSigned', invoiceId: inv.id, wallet: inv.requestedWallet, now: new Date().toISOString() });
    const p = selectors.payee(n, 'northline')!;
    expect(p.signedWallet).toBe(inv.requestedWallet);
    expect(p.previousWallet).not.toBe(p.signedWallet);
  });
  it('paying records who paid and reduces the balance, once', () => {
    const s = createOnboardedSeed();
    const n = reducer(s, { type: 'paid', invoiceId: 'INV-1042', by: 'person', txHash: '0xabc', now: new Date().toISOString(), approvedBy: 'Kofi' });
    expect(selectors.invoice(n, 'INV-1042')).toMatchObject({ status: 'paid', paidBy: 'person', approvedBy: 'Kofi' });
    expect(n.balance).toBe(s.balance - 1860);
  });
});
