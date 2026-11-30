import type { Agent, HoldReason, Invoice, Payee } from './types';

export type Decision = { pay: true } | { pay: false; reason: HoldReason; why: string };

/**
 * The agent's rules from docs/flows.md F4. All must pass to auto-pay.
 * The router enforces the caps on-chain too; this is the agent's own pre-check.
 */
export function decide(args: {
  invoice: Invoice;
  payee: Payee;
  agent: Agent;
  spentToday: number;
  now?: number;
}): Decision {
  const { invoice, payee, agent, spentToday } = args;
  const now = args.now ?? Date.now();

  if (!payee.signedWallet) return { pay: false, reason: 'new-payee', why: 'The payee has not signed a wallet yet.' };
  if (invoice.requestedWallet.toLowerCase() !== payee.signedWallet.toLowerCase())
    return {
      pay: false,
      reason: 'wallet-changed',
      why: 'The wallet on this invoice is not the wallet the payee signed.',
    };
  if (!payee.paidBefore) return { pay: false, reason: 'new-payee', why: 'First payment to this payee.' };

  const limits = agent.limits;
  if (!limits || agent.paused || agent.revoked || new Date(limits.expiry).getTime() < now)
    return { pay: false, reason: 'over-limit', why: 'The agent is paused or its limits have expired.' };
  if (invoice.amount > limits.perInvoice)
    return { pay: false, reason: 'over-limit', why: `Over the ${limits.perInvoice} per-invoice limit.` };
  if (spentToday + invoice.amount > limits.perDay)
    return { pay: false, reason: 'daily-cap', why: 'This would pass the daily limit.' };
  return { pay: true };
}
