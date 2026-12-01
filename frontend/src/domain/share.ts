import type { Address, Invoice } from './types';
import { sameAddress } from './invoice';

/** What travels in an invoice link so the payee needs no account or backend. Display data only: never trusted for money. */
export interface InvitePayload {
  id: string;
  owner: Address;
  business: string;
  payeeName: string;
  memo: string;
  amount: string; // base units
  dueAt: number;
  claimedWallet: Address | null;
  payee: Address | null;
}

const b64 = {
  enc: (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))),
};

export function encodeInvite(i: Invoice, owner: Address, business: string): string {
  const p: InvitePayload = { id: i.id, owner, business, payeeName: i.payeeName, memo: i.memo, amount: i.amount.toString(), dueAt: i.dueAt, claimedWallet: i.claimedWallet, payee: i.payee };
  return b64.enc(JSON.stringify(p));
}

export function decodeInvite(token: string | null | undefined): InvitePayload | null {
  if (!token) return null;
  try {
    const p = JSON.parse(b64.dec(token)) as InvitePayload;
    const ok = typeof p.id === 'string' && /^0x[0-9a-fA-F]{40}$/.test(p.owner) && typeof p.business === 'string' && /^\d+$/.test(p.amount) && Number.isFinite(p.dueAt);
    return ok ? p : null;
  } catch {
    return null;
  }
}

export const inviteToInvoice = (p: InvitePayload): Invoice => ({
  id: p.id, payee: p.payee, payeeName: p.payeeName, memo: p.memo, amount: BigInt(p.amount), dueAt: p.dueAt, createdAt: Date.now(),
  claimedWallet: p.claimedWallet, status: 'awaiting-payee',
});

export const inviteMatches = (p: InvitePayload, owner: Address | null) => sameAddress(p.owner, owner);
