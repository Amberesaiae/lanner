import type { Hold, HoldReason, Intent, Invoice, PayeeChain, WalletEvent } from './types';
import { sameAddress } from './invoice';

export interface RuleContext {
  invoice: Invoice;
  payee: PayeeChain;
  /** Wallet events for this payee, newest last. */
  history: WalletEvent[];
  /** Has the business paid this payee before? (off-chain, from paid invoices) */
  paidBefore: boolean;
  intent: Intent | null;
  paused: boolean;
  spentToday: bigint;
  /** Owner's token balance and the router's allowance. */
  balance: bigint;
  allowance: bigint;
  now: number;
  recentChangeMs: number;
}

export type Decision = { pay: true } | { pay: false; reason: HoldReason };

/**
 * The agent's checks (docs/flows.md F4), in the order a person would want to hear about them.
 * All must pass for the agent to pay on its own. The router enforces the caps on-chain too.
 */
export function decide(c: RuleContext): Decision {
  const hold = (reason: HoldReason): Decision => ({ pay: false, reason });
  if (!c.intent || c.paused || c.now > c.intent.expiry) return hold('agent-inactive');
  if (!c.payee.registered || !c.payee.payoutWallet) return hold('unregistered');
  if (c.invoice.amount > c.allowance || c.invoice.amount > c.balance) return hold('funds');
  if (c.payee.recovery) return hold('recovery-pending');
  if (c.invoice.claimedWallet && !sameAddress(c.invoice.claimedWallet, c.payee.payoutWallet)) return hold('wallet-mismatch');
  const lastMove = [...c.history].reverse().find((e) => e.kind !== 'registered');
  if (lastMove && c.now - lastMove.at < c.recentChangeMs) return hold('recent-change');
  if (!c.paidBefore) return hold('new-payee');
  if (c.invoice.amount > c.intent.maxPerInvoice) return hold('over-limit');
  if (c.spentToday + c.invoice.amount > c.intent.maxPerDay) return hold('daily-cap');
  return { pay: true };
}

export const toHold = (reason: HoldReason, at: number): Hold => ({ reason, at });

/** Reasons a person can still resolve by paying the registered wallet (the router never pays anywhere else). */
export const payableByOwner = (reason: HoldReason): boolean =>
  reason !== 'unregistered' && reason !== 'recovery-pending' && reason !== 'funds';
