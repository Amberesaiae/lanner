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

/** Two-word status for list chips. The full sentence lives on the review screen. */
export const HOLD_CHIP: Record<HoldReason, string> = {
  'wallet-mismatch': 'Wallet differs', 'recent-change': 'Wallet changed', 'recovery-pending': 'Change pending', 'new-payee': 'New payee',
  'over-limit': 'Over limit', 'daily-cap': 'Daily cap', funds: 'Low funds', 'agent-inactive': 'Agent off', unregistered: 'No wallet yet',
};

export function invoiceChip(i: Invoice): { label: string; tone: Tone | 'paid' } {
  switch (i.status) {
    case 'held': return { label: HOLD_CHIP[i.hold?.reason ?? 'new-payee'], tone: HOLD_LINE[i.hold?.reason ?? 'new-payee'].tone };
    case 'awaiting-payee': return i.confirmationRequested ? { label: 'Asked to confirm', tone: 'new' } : { label: 'Waiting', tone: 'neutral' };
    case 'ready': return { label: 'Queued', tone: 'neutral' };
    case 'rejected': return { label: 'Rejected', tone: 'neutral' };
    case 'paid': return { label: i.paid?.by === 'agent' ? 'Agent paid' : 'You paid', tone: 'paid' };
  }
}

export function invoiceLine(i: Invoice): { line: string; tone: Tone } {
  switch (i.status) {
    case 'held': return HOLD_LINE[i.hold?.reason ?? 'new-payee'];
    case 'awaiting-payee': return { line: i.confirmationRequested ? 'Asked them to confirm their wallet' : 'Waiting for their payout wallet', tone: i.confirmationRequested ? 'new' : 'neutral' };
    case 'ready': return { line: 'Ready. Your agent pays this next', tone: 'neutral' };
    case 'rejected': return { line: 'Rejected', tone: 'neutral' };
    case 'paid': return { line: i.paid?.by === 'agent' ? 'Paid by your agent' : 'Paid by you', tone: 'neutral' };
  }
}
