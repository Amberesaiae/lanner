import { sameAddress } from '../domain/invoice';
import type { Address, HoldReason, Invoice, WalletEvent } from '../domain/types';
import type { ChainView } from './app';

export type ReviewAction = 'ask-confirm' | 'pay' | 'raise-limits' | 'resume' | 'wait' | 'none';

export interface ReviewModel {
  reason: HoldReason | null;
  headline: [string, string?];
  sub: string;
  /** What to draw as wallet evidence. */
  wallets:
    | { kind: 'pair'; titles: [string, string]; tags: [string, string]; onFile: { address: Address; signed: boolean; label: string }; other: { address: Address; signed: boolean; label: string } }
    | { kind: 'single'; address: Address; label: string }
    | null;
  checks: { label: string; ok: boolean; value: string }[];
  primary: { action: ReviewAction; label: string };
  secondary: { action: 'pay-registered' | 'reject'; label: string }[];
  /** Pending wallet change the owner should know about. */
  recovery: { newWallet: Address; executableAt: number } | null;
}

const first = (name: string) => name.split(/\s+/)[0] ?? name;

/** Decides what the Review screen says and offers, from the invoice and the chain. Pure. */
export function reviewModel(inv: Invoice, v: ChainView, fmt: { amount(u: bigint): string; symbol: string; countdown(ms: number): string; relative(ms: number): string }): ReviewModel {
  const reason = inv.hold?.reason ?? null;
  const pv = inv.payee ? v.payees[inv.payee.toLowerCase()] : undefined;
  const wallet = pv?.chain.payoutWallet ?? null;
  const who = first(inv.payeeName);
  const registered = pv?.history.find((e) => e.kind === 'registered');
  const lastMove: WalletEvent | undefined = [...(pv?.history ?? [])].reverse().find((e) => e.kind !== 'registered');
  const signedChecks = [
    { label: 'Payee registered this wallet', ok: !!wallet, value: wallet ? 'Yes' : 'No' },
    { label: 'Agent identity', ok: v.agentId !== null, value: v.agentId !== null ? `#${v.agentId}` : 'Not registered' },
  ];
  const reject = { action: 'reject' as const, label: 'Reject invoice' };
  const base = { reason, recovery: pv?.chain.recovery ?? null, checks: signedChecks };

  switch (reason) {
    case 'wallet-mismatch': {
      const claimed = inv.claimedWallet!;
      return {
        ...base,
        headline: ['Looks the same.', 'It isn’t.'],
        sub: `This invoice asks for a different wallet than the one ${who} registered. Paying always goes to the registered one, so nothing has been sent.`,
        wallets: wallet ? { kind: 'pair', titles: ['On file', 'Invoice'], tags: ['Signed', 'Unsigned'], onFile: { address: wallet, signed: true, label: registered ? `Registered ${fmt.relative(registered.at)}` : 'Registered' }, other: { address: claimed, signed: false, label: `Asked for on ${inv.id}` } } : null,
        checks: [{ label: 'Wallet on the invoice is registered', ok: false, value: 'No' }, signedChecks[1]!],
        primary: inv.confirmationRequested ? { action: 'wait', label: `Waiting for ${who} to confirm` } : { action: 'ask-confirm', label: `Ask ${who} to confirm` },
        secondary: [{ action: 'pay-registered', label: `Pay the wallet on file instead` }, reject],
      };
    }
    case 'recent-change':
      return {
        ...base,
        headline: [`${who} changed`, 'wallets recently.'],
        sub: `The change was signed by their old wallet${lastMove ? `, ${fmt.relative(lastMove.at)}` : ''}. Approve to pay the new one.`,
        wallets: wallet && lastMove?.previous ? { kind: 'pair', titles: ['Before', 'Now'], tags: ['Signed', 'Signed'], onFile: { address: lastMove.previous, signed: true, label: 'Their old wallet' }, other: { address: wallet, signed: true, label: `Changed ${fmt.relative(lastMove.at)}` } } : wallet ? { kind: 'single', address: wallet, label: 'Pays to' } : null,
        primary: { action: 'pay', label: `Approve and pay ${fmt.amount(inv.amount)}` },
        secondary: [reject],
      };
    case 'recovery-pending': {
      const r = pv?.chain.recovery ?? null;
      return {
        ...base,
        headline: ['A wallet change', 'is pending.'],
        sub: r ? `Someone asked to move ${who}’s payout wallet. It takes effect in ${fmt.countdown(r.executableAt)} unless ${who}’s current wallet stops it. Wait before paying.` : 'Wait before paying.',
        wallets: wallet && r ? { kind: 'pair', titles: ['Current', 'Requested'], tags: ['Signed', 'Pending'], onFile: { address: wallet, signed: true, label: 'Where they’re paid today' }, other: { address: r.newWallet, signed: false, label: `Takes effect in ${fmt.countdown(r.executableAt)}` } } : null,
        primary: { action: 'wait', label: 'Wait for it to settle' },
        secondary: [reject],
      };
    }
    case 'over-limit':
      return { ...base, headline: ['Over your', 'per-invoice limit.'], sub: `${fmt.amount(inv.amount)} ${fmt.symbol} is more than your agent may pay in one invoice (${v.intent ? fmt.amount(v.intent.maxPerInvoice) : '0'}). The contract applies the limit to you too.`, wallets: wallet ? { kind: 'single', address: wallet, label: 'Pays to' } : null, primary: { action: 'raise-limits', label: 'Raise the limit' }, secondary: [reject] };
    case 'daily-cap':
      return { ...base, headline: ['Daily limit', 'reached.'], sub: `Today’s total would pass ${v.intent ? fmt.amount(v.intent.maxPerDay) : '0'} ${fmt.symbol}. It resets at midnight UTC, or raise it now.`, wallets: wallet ? { kind: 'single', address: wallet, label: 'Pays to' } : null, primary: { action: 'raise-limits', label: 'Raise the daily limit' }, secondary: [reject] };
    case 'funds':
      return { ...base, headline: ['Not enough', 'to spend.'], sub: `The router may spend ${fmt.amount(v.allowance)} and you hold ${fmt.amount(v.balance)} ${fmt.symbol}. This invoice is ${fmt.amount(inv.amount)}.`, wallets: wallet ? { kind: 'single', address: wallet, label: 'Pays to' } : null, primary: { action: 'raise-limits', label: 'Raise the allowance' }, secondary: [reject] };
    case 'agent-inactive':
      return { ...base, headline: ['Your agent', 'isn’t paying.'], sub: v.paused ? 'Payments are paused. Every invoice waits for you.' : 'Its limits have expired or were revoked.', wallets: wallet ? { kind: 'single', address: wallet, label: 'Pays to' } : null, primary: v.paused ? { action: 'resume', label: 'Resume payments' } : { action: 'raise-limits', label: 'Sign new limits' }, secondary: [{ action: 'pay-registered', label: 'Pay it myself' }, reject] };
    case 'new-payee':
    default:
      return {
        ...base,
        headline: ['First payment to', inv.payeeName],
        sub: 'They registered their wallet. Because you haven’t paid them before, a person decides.',
        wallets: wallet ? { kind: 'single', address: wallet, label: 'Pays to' } : null,
        primary: { action: 'pay', label: `Approve and pay ${fmt.amount(inv.amount)}` },
        secondary: [reject],
      };
  }
}

export const isSignedBy = (a: Address | null, b: Address | null) => sameAddress(a, b);
