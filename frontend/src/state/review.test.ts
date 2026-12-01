import { describe, expect, it } from 'vitest';
import { deriveNotices } from '../domain/notices';
import { reviewModel } from './review';
import type { ChainView } from './app';
import type { Address, Invoice } from '../domain/types';

const A = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address;
const U = (n: number) => BigInt(n) * 1_000_000n;
const fmt = { amount: (u: bigint) => String(u / 1_000_000n), symbol: 'T', countdown: () => '3 hours', relative: () => '2h ago' };
const NOW = 1_800_000_000_000;
const view = (o: Partial<ChainView> = {}, payee: ChainView['payees'][string] = undefined): ChainView => ({
  chainNow: NOW, balance: U(1000), allowance: U(5000), paused: false, spentToday: 0n, agentId: 1n, agentGas: null, agentHere: true, recoveryDelayMs: 1,
  intent: { agent: A(9), maxPerInvoice: U(500), maxPerDay: U(1000), expiry: NOW + 30 * 86_400_000 },
  payees: { [A(1)]: payee ?? { chain: { registered: true, payoutWallet: A(100), lastChangedAt: NOW, nonce: 0n, recovery: null }, history: [{ kind: 'registered', wallet: A(100), previous: null, at: NOW - 1000, txHash: '0x1' }] } }, ...o,
});
const inv = (reason: NonNullable<Invoice['hold']>['reason'], o: Partial<Invoice> = {}): Invoice => ({
  id: 'INV-1', payee: A(1), payeeName: 'Ama Mensah', memo: 'm', amount: U(100), dueAt: NOW, createdAt: NOW, claimedWallet: null, status: 'held', hold: { reason, at: NOW }, ...o,
});

describe('reviewModel', () => {
  it('wallet mismatch leads with the diff and asks the payee to confirm', () => {
    const m = reviewModel(inv('wallet-mismatch', { claimedWallet: A(101) }), view(), fmt);
    expect(m.headline[0]).toBe('Looks the same.');
    expect(m.wallets?.kind).toBe('pair');
    expect(m.primary.action).toBe('ask-confirm');
    expect(m.secondary.map((s) => s.action)).toContain('pay-registered');
  });
  it('after the owner asked, it waits instead of asking twice', () => {
    expect(reviewModel(inv('wallet-mismatch', { claimedWallet: A(101), confirmationRequested: true }), view(), fmt).primary.action).toBe('wait');
  });
  it('a pending recovery blocks paying', () => {
    const pv = { chain: { registered: true, payoutWallet: A(100), lastChangedAt: NOW, nonce: 0n, recovery: { newWallet: A(7), executableAt: NOW + 1 } }, history: [] };
    const m = reviewModel(inv('recovery-pending'), view({}, pv), fmt);
    expect(m.primary.action).toBe('wait');
    expect(m.recovery?.newWallet).toBe(A(7));
  });
  it('a recent change offers to pay the new wallet and shows before/after', () => {
    const pv = { chain: { registered: true, payoutWallet: A(100), lastChangedAt: NOW, nonce: 1n, recovery: null }, history: [{ kind: 'rotated' as const, wallet: A(100), previous: A(99), at: NOW - 1000, txHash: '0x2' as const }] };
    const m = reviewModel(inv('recent-change'), view({}, pv), fmt);
    expect(m.primary.action).toBe('pay');
    expect(m.wallets).toMatchObject({ kind: 'pair', onFile: { address: A(99) }, other: { address: A(100) } });
  });
  it('limit holds route to the limits sheet, never to a payment that would revert', () => {
    for (const r of ['over-limit', 'daily-cap', 'funds'] as const) expect(reviewModel(inv(r), view(), fmt).primary.action).toBe('raise-limits');
  });
  it('paused agent offers resume', () => expect(reviewModel(inv('agent-inactive'), view({ paused: true }), fmt).primary.action).toBe('resume'));
  it('new payee offers approval with the amount', () => expect(reviewModel(inv('new-payee'), view(), fmt).primary.label).toBe('Approve and pay 100'));
});

describe('deriveNotices', () => {
  const f = { amount: (u: bigint) => String(u / 1_000_000n), symbol: 'T' };
  it('is empty when all is well', () => expect(deriveNotices(view(), f)).toEqual([]));
  it('says so when there are no limits', () => expect(deriveNotices(view({ intent: null }), f).map((n) => n.id)).toEqual(['no-limits']));
  it('flags pause, expiry, allowance and balance', () => {
    const v = view({ paused: true, allowance: U(10), balance: U(10), intent: { agent: A(9), maxPerInvoice: U(500), maxPerDay: U(1000), expiry: NOW + 86_400_000 } });
    expect(deriveNotices(v, f).map((n) => n.id).sort()).toEqual(['allowance', 'balance', 'expiring', 'paused']);
  });
  it('flags an agent that cannot pay its own gas, only when gas applies', () => {
    const E = 10n ** 18n;
    expect(deriveNotices(view({ agentGas: E / 1000n }), f, { agentGasMin: E / 500n, nativeSymbol: 'tQDAY' })[0]).toMatchObject({ id: 'agent-gas', tone: 'hold' });
    expect(deriveNotices(view({ agentGas: E }), f, { agentGasMin: E / 500n })).toEqual([]);
    expect(deriveNotices(view({ agentGas: null }), f, { agentGasMin: E })).toEqual([]);
  });
  it('flags expired limits', () => expect(deriveNotices(view({ intent: { agent: A(9), maxPerInvoice: 1n, maxPerDay: 1n, expiry: NOW - 1 } }), f).map((n) => n.id)).toContain('expired'));
});
