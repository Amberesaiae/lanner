import { holdFromRevert, reconcile } from '../domain/engine';
import { ChainRevert } from '../domain/errors';
import { sameAddress, toInvoiceRef } from '../domain/invoice';
import type { Address, Intent, Invoice, PayeeChain, Snapshot, WalletEvent } from '../domain/types';
import type { ChainPort } from '../ports/chain';

/** Everything read from the chain for one business. Refreshed, never edited. */
export interface ChainView {
  chainNow: number;
  balance: bigint;
  allowance: bigint;
  intent: Intent | null;
  paused: boolean;
  spentToday: bigint;
  agentId: bigint | null;
  /** The agent wallet's gas, when this runner pays its own fees on a real chain. */
  agentGas: bigint | null;
  /** True when this runner holds the key for the agent the owner authorised. */
  agentHere: boolean;
  recoveryDelayMs: number;
  payees: Record<string, { chain: PayeeChain; history: WalletEvent[]; approved?: boolean } | undefined>;
}

export interface CycleDeps {
  /** Reads (any account). */
  chain: ChainPort;
  /** The agent's own port, or null when no agent key is held here. */
  agent: ChainPort | null;
  recentChangeMs: number;
  /** Below this the agent can't pay its fees. Null when gas doesn't apply (simulation). */
  gasMin: bigint | null;
  /**
   * Read the payees' wallet-change logs. The rules only need the last wallet move, which `PayeeChain.lastChangedAt`
   * already gives; logs are for display. When false they are read only for payees changed within `recentChangeMs`. Default true.
   */
  fetchHistory?: boolean;
}

export interface CycleHooks {
  /** A new chain view, before anything is paid. */
  onView?(v: ChainView): void;
  /** Persist the whole invoice list (after the engine re-judged it). */
  saveAll(invoices: Invoice[]): Promise<void>;
  /** Persist one invoice change (after a payment or a hold). */
  update(id: string, f: (i: Invoice) => Invoice): Promise<void>;
  /** Structured log line. */
  log?(event: string, data: Record<string, unknown>): void;
}

/** Logs for one payee. A failing or oversized log query must never stop payments: fall back to the on-chain `lastChangedAt`. */
async function payeeHistory(d: CycleDeps, addr: Address, c: PayeeChain, now: number): Promise<WalletEvent[]> {
  const old = c.lastChangedAt !== null && now - c.lastChangedAt > d.recentChangeMs;
  if (d.fetchHistory === false && old) return [];
  try {
    return await d.chain.walletHistory(addr);
  } catch {
    // Conservative: treat the last change as a wallet move, so a recent one is held for a person rather than paid blind.
    if (c.lastChangedAt === null || !c.payoutWallet) return [];
    return [{ kind: 'rotated', wallet: c.payoutWallet, previous: null, at: c.lastChangedAt, txHash: '0x' as never }];
  }
}

export async function readView(d: CycleDeps, s: Snapshot): Promise<ChainView | null> {
  const owner = s.owner;
  if (!owner) return null;
  const { chain, agent } = d;
  const identities = [...new Set(s.invoices.map((i) => i.payee?.toLowerCase()).filter(Boolean) as string[])];
  const [chainNow, balance, allowance, intent, paused, spentToday, recoveryDelayMs] = await Promise.all([
    chain.now(), chain.balanceOf(owner), chain.allowanceOf(owner), chain.intentOf(owner), chain.isPaused(owner), chain.spentToday(owner), chain.recoveryDelayMs(),
  ]);
  // The authorised agent is on-chain in the intent; the snapshot copy can be lost
  // (storage cleared, new sign-in) while this browser still holds the agent key.
  // Trust the chain, or the agent silently never runs again.
  const authorisedAgent = intent?.agent ?? s.agentAddress;
  const agentId = authorisedAgent ? await chain.agentIdOf(authorisedAgent) : null;
  const agentHere = !!agent && !!authorisedAgent && sameAddress(agent.account(), authorisedAgent);
  const agentGas = agentHere && d.gasMin !== null ? await chain.nativeBalanceOf(authorisedAgent!) : null;
  const entries = await Promise.all(identities.map(async (a) => {
    const addr = s.invoices.find((i) => i.payee?.toLowerCase() === a)!.payee!;
    const [c, approved] = await Promise.all([chain.payee(addr), chain.isApprovedPayee(owner, addr)]);
    return [a, { chain: c, history: c.registered ? await payeeHistory(d, addr, c, chainNow) : [], approved }] as const;
  }));
  return { chainNow, balance, allowance, intent, paused, spentToday, agentId, agentGas, agentHere, recoveryDelayMs, payees: Object.fromEntries(entries) };
}

/**
 * One pass of the payables agent, shared by the browser and the server worker:
 * read the chain → record payments made elsewhere → re-judge every invoice → pay the routine ones,
 * each after a dry run that must land on the wallet the rules judged.
 * Returns `again: true` when something changed and another pass should follow.
 */
export async function runCycle(d: CycleDeps, s: Snapshot, h: CycleHooks): Promise<{ view: ChainView | null; again: boolean; paid: number }> {
  const v = await readView(d, s);
  if (!v) return { view: null, again: false, paid: 0 };
  h.onView?.(v);
  const owner = s.owner!;
  const { chain, agent } = d;

  // Anything paid on-chain that we haven't recorded (another tab, device or worker).
  let invoices = s.invoices;
  for (const inv of invoices.filter((i) => i.status !== 'paid' && i.status !== 'rejected' && i.payee)) {
    if (await chain.isPaid(owner, toInvoiceRef(inv.id))) {
      const r = await chain.findPayment(toInvoiceRef(inv.id), owner);
      if (r) invoices = invoices.map((i) => (i.id === inv.id ? { ...i, status: 'paid', hold: undefined, paid: { txHash: r.txHash, at: r.at, by: sameAddress(r.paidBy, owner) ? 'owner' : 'agent', wallet: r.wallet } } : i));
    }
  }

  const gasOk = v.agentGas === null || d.gasMin === null || v.agentGas >= d.gasMin;
  const res = reconcile(invoices, {
    now: v.chainNow, recentChangeMs: d.recentChangeMs, intent: v.intent, paused: v.paused, spentToday: v.spentToday,
    balance: v.balance, allowance: v.allowance, payees: v.payees, agentCanPay: v.agentHere && gasOk,
  });
  if (res.changed || invoices !== s.invoices) await h.saveAll(res.invoices);

  let again = false, paid = 0;
  for (const inv of res.pay) {
    const judged = v.payees[inv.payee!.toLowerCase()]!.chain.payoutWallet;
    const args = { owner, ref: toInvoiceRef(inv.id), payee: inv.payee!, amount: inv.amount };
    try {
      const check = await agent!.simulatePay(args);
      if (!check.ok) throw check.error;
      if (!sameAddress(check.wallet, judged)) {
        h.log?.('agent.hold.destination-moved', { invoice: inv.id, judged, now: check.wallet });
        await h.update(inv.id, (i) => ({ ...i, status: 'held', hold: { reason: 'recent-change', at: v.chainNow } }));
        again = true;
        continue;
      }
      const tx = await agent!.pay(args);
      const r = await chain.receipt(tx.hash);
      h.log?.('agent.paid', { invoice: inv.id, tx: tx.hash, wallet: r?.wallet ?? judged, amount: String(inv.amount) });
      await h.update(inv.id, (i) => ({ ...i, status: 'paid', hold: undefined, paid: { txHash: tx.hash, at: tx.at, by: 'agent', wallet: (r?.wallet ?? judged) as Address } }));
      paid++;
    } catch (e) {
      if (!(e instanceof ChainRevert)) throw e;
      h.log?.('agent.hold.revert', { invoice: inv.id, code: e.code });
      await h.update(inv.id, (i) => ({ ...i, status: 'held', hold: { reason: holdFromRevert(e.code), at: v.chainNow } }));
    }
    again = true; // spend changed: look again
  }
  return { view: v, again, paid };
}
