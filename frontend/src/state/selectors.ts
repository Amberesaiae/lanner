import { summarisePayees } from '../domain/invoice';
import type { Invoice, PayeeSummary, Snapshot } from '../domain/types';

const WEEK = 7 * 86_400_000;

export const needsYou = (s: Snapshot): Invoice[] => s.invoices.filter((i) => i.status === 'held').sort((a, b) => a.dueAt - b.dueAt);
export const waitingOnPayee = (s: Snapshot): Invoice[] => s.invoices.filter((i) => i.status === 'awaiting-payee');
export const queued = (s: Snapshot): Invoice[] => s.invoices.filter((i) => i.status === 'ready');
export const paidInvoices = (s: Snapshot): Invoice[] => s.invoices.filter((i) => i.status === 'paid').sort((a, b) => b.paid!.at - a.paid!.at);
export const paidThisWeek = (s: Snapshot, now: number): number => paidInvoices(s).filter((i) => now - i.paid!.at < WEEK).length;
export const invoiceById = (s: Snapshot, id: string): Invoice | undefined => s.invoices.find((i) => i.id === id);
export const payees = (s: Snapshot): PayeeSummary[] => summarisePayees(s.invoices);
export const sumAmount = (list: Invoice[]): bigint => list.reduce((n, i) => n + i.amount, 0n);
