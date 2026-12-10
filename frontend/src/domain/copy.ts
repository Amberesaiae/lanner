import type { HoldReason, Invoice } from './types';

export type Tone = 'neutral' | 'hold' | 'new';

/** One plain sentence per situation. Used by rows, notices and the review screen. */
export const HOLD_LINE: Record<HoldReason, { line: string; tone: Tone }> = {
  'wallet-mismatch': { line: 'Wallet differs from the one on file', tone: 'hold' },
  'recent-change': { line: 'Changed wallets recently', tone: 'hold' },
  'recovery-pending': { line: 'A wallet change is pending', tone: 'hold' },
  'new-payee': { line: 'First payment to this payee', tone: 'new' },
  'over-limit': { line: 'Over your per-invoice limit', tone: 'new' },
  'daily-cap': { line: 'Daily limit reached', tone: 'new' },
  funds: { line: 'Allowance or balance is too low', tone: 'new' },
  'agent-inactive': { line: 'Your agent is paused or out of limits', tone: 'new' },
  unregistered: { line: 'Waiting for their payout wallet', tone: 'neutral' },
};

export function invoiceLine(i: Invoice): { line: string; tone: Tone } {
  switch (i.status) {
    case 'held': return HOLD_LINE[i.hold?.reason ?? 'new-payee'];
    case 'awaiting-payee': return { line: i.confirmationRequested ? 'Asked them to confirm their wallet' : 'Waiting for their payout wallet', tone: i.confirmationRequested ? 'new' : 'neutral' };
    case 'ready': return { line: 'Ready. Your agent pays this next', tone: 'neutral' };
    case 'rejected': return { line: 'Rejected', tone: 'neutral' };
    case 'paid': return { line: i.paid?.by === 'agent' ? 'Paid by your agent' : 'Paid by you', tone: 'neutral' };
  }
}
