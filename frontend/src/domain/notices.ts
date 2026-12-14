import type { ChainView } from '../state/app';

export interface Notice {
  id: 'agent-gas' | 'agent-elsewhere' | 'paused' | 'no-limits' | 'expired' | 'expiring' | 'allowance' | 'balance';
  tone: 'hold' | 'info';
  title: string;
  body: string;
  action: { label: string; to: string };
}

const DAY = 86_400_000;

/** What needs the owner's attention before any invoice does. Pure: easy to test, easy to extend. */
export interface NoticeOptions {
  /** Below this the agent can't pay for its own transactions. Null when gas doesn't apply. */
  agentGasMin?: bigint | null;
  nativeSymbol?: string;
}

const ether = (wei: bigint) => (Number(wei) / 1e18).toLocaleString('en-US', { maximumFractionDigits: 4 });

export function deriveNotices(v: ChainView | null, fmt: { amount(u: bigint): string; symbol: string }, o: NoticeOptions = {}): Notice[] {
  if (!v) return [];
  const out: Notice[] = [];
  const act = { label: 'Open agent', to: '/agent' };
  if (!v.intent) {
    out.push({ id: 'no-limits', tone: 'hold', title: 'Your agent has no limits', body: 'Sign spending limits so it can pay routine invoices.', action: act });
    return out;
  }
  if (!v.agentHere) {
    out.push({ id: 'agent-elsewhere', tone: 'hold', title: 'Your agent is not in this browser', body: 'The authorised agent key lives elsewhere, so payments wait. Open the agent screen to sign limits for this browser’s agent.', action: act });
  }
  if (v.agentGas !== null && o.agentGasMin != null && v.agentGas < o.agentGasMin) {
    out.push({ id: 'agent-gas', tone: 'hold', title: 'Your agent is out of gas', body: `It has ${ether(v.agentGas)} ${o.nativeSymbol ?? ''} for fees, so payments wait for you. Top it up from the agent screen.`.replace(' ,', ','), action: { label: 'Top up', to: '/agent' } });
  }
  if (v.paused) out.push({ id: 'paused', tone: 'hold', title: 'Payments are paused', body: 'Every invoice now waits for you.', action: { label: 'Resume', to: '/agent' } });
  if (v.chainNow > v.intent.expiry) out.push({ id: 'expired', tone: 'hold', title: 'Your agent’s limits have expired', body: 'Sign new limits to let it pay again.', action: act });
  else if (v.intent.expiry - v.chainNow < 3 * DAY) out.push({ id: 'expiring', tone: 'info', title: 'Limits expire soon', body: 'Renew them before your agent stops paying.', action: act });
  if (v.allowance < v.intent.maxPerDay) out.push({ id: 'allowance', tone: 'info', title: 'Spending allowance is low', body: `The router may spend ${fmt.amount(v.allowance)} ${fmt.symbol}, less than one day’s limit.`, action: act });
  if (v.balance < v.intent.maxPerInvoice) out.push({ id: 'balance', tone: 'info', title: 'Balance is low', body: `${fmt.amount(v.balance)} ${fmt.symbol} left, less than one invoice at your limit.`, action: act });
  return out;
}
