import { describe, expect, it } from 'vitest';
import { reconcile, type EngineContext, type PayeeView } from './engine';
import type { Address, Invoice } from './types';

const A = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address;
const U = (n: number) => BigInt(n) * 1_000_000n;
const NOW = 1_800_000_000_000;
const D = 86_400_000;

const view = (o: Partial<PayeeView['chain']> = {}, history: PayeeView['history'] = []): PayeeView => ({
  chain: { registered: true, payoutWallet: A(100), lastChangedAt: NOW - 30 * D, nonce: 0n, recovery: null, ...o }, history,
});
const inv = (id: string, o: Partial<Invoice> = {}): Invoice => ({
  id, payee: A(1), payeeName: 'P', memo: 'm', amount: U(100), dueAt: NOW + D, createdAt: NOW, claimedWallet: null, status: 'awaiting-payee', ...o,
});
const paid = (id: string, payee = A(1)): Invoice => inv(id, { payee, status: 'paid' });
const ctx = (o: Partial<EngineContext> = {}): EngineContext => ({
  now: NOW, recentChangeMs: 72 * 3_600_000, intent: { agent: A(9), maxPerInvoice: U(500), maxPerDay: U(1000), expiry: NOW + 30 * D },
  paused: false, spentToday: 0n, balance: U(10_000), allowance: U(10_000), payees: { [A(1)]: view() }, agentCanPay: true, ...o,
});
const status = (r: ReturnType<typeof reconcile>, id: string) => r.invoices.find((i) => i.id === id)!;

describe('reconcile', () => {
  it('leaves an invoice waiting until the payee has registered', () => {
    const r = reconcile([inv('A')], ctx({ payees: {} }));
    expect(status(r, 'A').status).toBe('awaiting-payee');
    expect(r.changed).toBe(false);
  });
  it('lets the agent pay a routine invoice', () => {
    const r = reconcile([paid('P0'), inv('A')], ctx());
    expect(status(r, 'A').status).toBe('ready');
    expect(r.pay.map((i) => i.id)).toEqual(['A']);
  });
  it('queues but does not pay when this app has no agent key', () => {
    const r = reconcile([paid('P0'), inv('A')], ctx({ agentCanPay: false }));
    expect(status(r, 'A').status).toBe('ready');
    expect(r.pay).toEqual([]);
  });
  it('holds the first payment to a payee', () => {
    expect(status(reconcile([inv('A')], ctx()), 'A').hold?.reason).toBe('new-payee');
  });
  it('holds a wallet that differs from the registry, however close it looks', () => {
    const r = reconcile([paid('P0'), inv('A', { claimedWallet: A(101) })], ctx());
    expect(status(r, 'A')).toMatchObject({ status: 'held', hold: { reason: 'wallet-mismatch' } });
  });
  it('releases a mismatch hold once the claimed wallet is the registered one (but a fresh rotation still holds)', () => {
    const held = inv('A', { status: 'held', hold: { reason: 'wallet-mismatch', at: 1 }, claimedWallet: A(100), confirmationRequested: true });
    const r = reconcile([paid('P0'), held], ctx());
    expect(status(r, 'A').status).toBe('ready');
    expect(status(r, 'A').confirmationRequested).toBeUndefined();
    const recent = reconcile([paid('P0'), held], ctx({ payees: { [A(1)]: view({}, [{ kind: 'rotated', wallet: A(100), previous: A(99), at: NOW - D, txHash: '0x1' }]) } }));
    expect(status(recent, 'A').hold?.reason).toBe('recent-change');
  });
  it('holds while a recovery is pending', () => {
    const r = reconcile([paid('P0'), inv('A')], ctx({ payees: { [A(1)]: view({ recovery: { newWallet: A(7), executableAt: NOW + D } }) } }));
    expect(status(r, 'A').hold?.reason).toBe('recovery-pending');
  });
  it('applies the per-invoice and daily caps, counting what it is about to pay', () => {
    const r = reconcile([paid('P0'), inv('BIG', { amount: U(501), dueAt: NOW + 1 }), inv('A', { amount: U(400), dueAt: NOW + 2 }), inv('B', { amount: U(400), dueAt: NOW + 3 }), inv('C', { amount: U(400), dueAt: NOW + 4 })], ctx());
    expect(status(r, 'BIG').hold?.reason).toBe('over-limit');
    expect(r.pay.map((i) => i.id)).toEqual(['A', 'B']);
    expect(status(r, 'C').hold?.reason).toBe('daily-cap');
  });
  it('holds when the allowance or balance is short', () => {
    expect(status(reconcile([paid('P0'), inv('A')], ctx({ allowance: U(50) })), 'A').hold?.reason).toBe('funds');
    expect(status(reconcile([paid('P0'), inv('A')], ctx({ balance: U(50) })), 'A').hold?.reason).toBe('funds');
  });
  it('holds everything while paused, revoked or expired', () => {
    for (const o of [{ paused: true }, { intent: null }, { now: NOW + 31 * D }]) expect(status(reconcile([paid('P0'), inv('A')], ctx(o)), 'A').hold?.reason).toBe('agent-inactive');
  });
  it('never touches paid or rejected invoices', () => {
    const r = reconcile([paid('X'), inv('Y', { status: 'rejected' })], ctx());
    expect(r.changed).toBe(false);
  });
  it('is stable: running it twice changes nothing the second time', () => {
    const a = reconcile([paid('P0'), inv('A', { claimedWallet: A(101) })], ctx());
    expect(reconcile(a.invoices, ctx()).changed).toBe(false);
  });
});
