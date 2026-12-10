import { decide, type RuleContext } from './rules';
import { sameAddress } from './invoice';
import type { Intent, Invoice, PayeeChain, WalletEvent } from './types';

export interface PayeeView { chain: PayeeChain; history: WalletEvent[]; /** Owner approved this payee on-chain, so the agent may pay them. */ approved?: boolean }

export interface EngineContext {
  now: number;
  recentChangeMs: number;
  intent: Intent | null;
  paused: boolean;
  spentToday: bigint;
  balance: bigint;
  allowance: bigint;
  payees: Record<string, PayeeView | undefined>; // keyed by lower-case identity
  /** Can the agent in this app submit payments itself? False on a real chain without an agent key. */
  agentCanPay: boolean;
}

export interface EngineResult {
  invoices: Invoice[];
  /** Routine invoices the agent should pay now, in order. */
  pay: Invoice[];
  changed: boolean;
}

const OPEN = new Set(['awaiting-payee', 'ready', 'held']);

/**
 * Re-evaluates every open invoice against the chain. Pure: no I/O, no clock. Moves invoices between
 * awaiting-payee / ready / held and lists the ones the agent may pay. Called after every refresh.
 */
export function reconcile(invoices: Invoice[], c: EngineContext): EngineResult {
  const paidBefore = new Set(invoices.filter((i) => i.status === 'paid' && i.payee).map((i) => i.payee!.toLowerCase()));
  let spent = c.spentToday;
  let allowance = c.allowance;
  let balance = c.balance;
  const pay: Invoice[] = [];
  let changed = false;

  const order = [...invoices].filter((i) => OPEN.has(i.status)).sort((a, b) => a.dueAt - b.dueAt);
  const next = new Map<string, Invoice>();

  for (const inv of order) {
    const view = inv.payee ? c.payees[inv.payee.toLowerCase()] : undefined;
    let out = inv;

    if (!inv.payee || !view?.chain.registered) {
      if (inv.status !== 'awaiting-payee') out = { ...inv, status: 'awaiting-payee', hold: undefined };
    } else {
      const ctx: RuleContext = {
        invoice: inv, payee: view.chain, history: view.history, paidBefore: view.approved ?? paidBefore.has(inv.payee.toLowerCase()),
        intent: c.intent, paused: c.paused, spentToday: spent, balance, allowance, now: c.now, recentChangeMs: c.recentChangeMs,
      };
      const d = decide(ctx);
      if (d.pay) {
        out = { ...inv, status: 'ready', hold: undefined, confirmationRequested: undefined };
        if (c.agentCanPay) {
          pay.push(out);
          spent += inv.amount; allowance -= inv.amount; balance -= inv.amount;
        }
      } else if (inv.status !== 'held' || inv.hold?.reason !== d.reason) {
        out = { ...inv, status: 'held', hold: { reason: d.reason, at: c.now } };
      }
      // A confirmation request is answered once the registered wallet is the one on the invoice.
      if (out.confirmationRequested && sameAddress(out.claimedWallet, view.chain.payoutWallet)) out = { ...out, confirmationRequested: undefined };
    }
    if (out !== inv) { changed = true; next.set(inv.id, out); }
  }

  return { invoices: changed ? invoices.map((i) => next.get(i.id) ?? i) : invoices, pay, changed };
}

/** Which hold a contract revert should become when the agent’s own payment attempt fails. */
export function holdFromRevert(code: string): import('./types').HoldReason {
  switch (code) {
    case 'ExceedsPerInvoiceCap': return 'over-limit';
    case 'ExceedsDailyCap': return 'daily-cap';
    case 'InsufficientAllowance':
    case 'InsufficientBalance': return 'funds';
    case 'PayeeNotRegistered': return 'unregistered';
    case 'PayeeNotApproved': return 'new-payee';
    case 'RecoveryPending': return 'recovery-pending';
    default: return 'agent-inactive';
  }
}
