import type { Invoice, Payee } from './types';
import { dueLabel, relative, short } from './format';
import type { Verify } from '../ui/primitives';

/** How an invoice row describes itself: avatar badge, one plain line, right-hand note. */
export function describe(inv: Invoice, payee: Payee): { verify: Verify; line: string; tone: '' | 'hold' | 'new'; note: string } {
  switch (inv.status) {
    case 'held':
      if (inv.reason === 'wallet-changed')
        return { verify: 'hold', tone: 'hold', line: 'Wallet differs from last time', note: dueLabel(inv.dueAt) };
      if (inv.reason === 'new-payee')
        return { verify: 'new', tone: 'new', line: 'First payment to this payee', note: dueLabel(inv.dueAt) };
      if (inv.reason === 'over-limit') return { verify: 'new', tone: 'new', line: 'Over your per-invoice limit', note: dueLabel(inv.dueAt) };
      return { verify: 'new', tone: 'new', line: 'Daily limit reached', note: dueLabel(inv.dueAt) };
    case 'awaiting-signature':
      return { verify: 'none', tone: '', line: 'Waiting for their signature', note: dueLabel(inv.dueAt) };
    case 'resign-requested':
      return { verify: 'new', tone: 'new', line: 'Asked to sign their wallet again', note: dueLabel(inv.dueAt) };
    case 'rejected':
      return { verify: 'none', tone: '', line: 'Rejected', note: inv.id };
    case 'paid':
      return {
        verify: 'signed',
        tone: '',
        line: payee.signedWallet ? `${short(payee.signedWallet)} · signed` : inv.id,
        note: inv.paidAt ? relative(inv.paidAt) : '',
      };
  }
}

export function reasonHeadline(inv: Invoice, payeeName: string): string {
  switch (inv.reason) {
    case 'wallet-changed':
      return `${payeeName} changed wallets`;
    case 'new-payee':
      return `First payment to ${payeeName}`;
    case 'over-limit':
      return 'Over your per-invoice limit';
    default:
      return 'Daily limit reached';
  }
}
