import { hexToString, stringToHex } from 'viem';
import type { Hex, Invoice, PayeeSummary } from './types';

/** The contracts key invoices by a bytes32. We use the human id, right-padded (matches the Foundry tests). */
export function toInvoiceRef(id: string): Hex {
  if (new TextEncoder().encode(id).length > 32) throw new Error('Invoice id is longer than 32 bytes');
  return stringToHex(id, { size: 32 });
}

export function fromInvoiceRef(ref: Hex): string {
  return hexToString(ref, { size: 32 }).replace(/\0+$/, '');
}

/** Next "INV-n" given the ids already in use (never reuses a number). */
export function nextInvoiceId(existing: string[], prefix = 'INV-'): string {
  let max = 1000;
  for (const id of existing) {
    const m = id.startsWith(prefix) ? Number(id.slice(prefix.length)) : NaN;
    if (Number.isFinite(m) && m > max) max = m;
  }
  return `${prefix}${max + 1}`;
}

export function summarisePayees(invoices: Invoice[]): PayeeSummary[] {
  const by = new Map<string, PayeeSummary>();
  for (const i of invoices) {
    if (!i.payee) continue;
    const k = i.payee.toLowerCase();
    const cur = by.get(k) ?? { address: i.payee, name: i.payeeName, invoiceCount: 0, paidBefore: false };
    cur.invoiceCount += 1;
    cur.paidBefore ||= i.status === 'paid';
    by.set(k, cur);
  }
  return [...by.values()];
}

export const isOpen = (i: Invoice) => i.status === 'awaiting-payee' || i.status === 'ready' || i.status === 'held';
export const sameAddress = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
