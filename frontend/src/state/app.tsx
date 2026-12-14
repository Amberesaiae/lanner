import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { runCycle } from '../agent/cycle';
import { ChainRevert, NoWallet, Unsupported } from '../domain/errors';
import { nextInvoiceId, sameAddress, toInvoiceRef } from '../domain/invoice';
import { encodeInvite } from '../domain/share';
import type { Address, Hex, Intent, Invoice, Snapshot, TokenInfo, TxResult, PayeeChain, WalletEvent } from '../domain/types';
import { emptySnapshot } from '../ports/repository';
import type { PayCheck } from '../ports/chain';
import type { Services } from '../services';
import { formatAmount, formatWhole } from '../domain/amounts';
import { relative, dueLabel, countdown } from '../domain/format';

/** Everything read from the chain for the signed-in business. Refreshed, never edited. */
export interface ChainView {
  chainNow: number;
  balance: bigint;
  allowance: bigint;
  intent: Intent | null;
  paused: boolean;
  spentToday: bigint;
  agentId: bigint | null;
  /** The agent wallet's gas, when this app runs the agent on a real chain. */
  agentGas: bigint | null;
  /** True when this app holds the key for the agent the owner authorised, so it can pay on its own. */
  agentHere: boolean;
  recoveryDelayMs: number;
  payees: Record<string, { chain: PayeeChain; history: WalletEvent[] } | undefined>;
}

export interface InvoiceInput {
  payeeName: string;
  payee?: Address | null;
  claimedWallet?: Address | null;
  amount: bigint;
  memo: string;
  dueAt: number;
}

export interface Actions {
  connectOwner(): Promise<Address>;
  signOut(): Promise<void>;
  saveBusiness(name: string): Promise<void>;
  authorise(a: { agent: Address; perInvoice: bigint; perDay: bigint; expiry: number; allowance: bigint }): Promise<void>;
  registerAgentIdentity(): Promise<TxResult & { agentId: bigint }>;
  /** Owner sends the agent wallet its gas top-up. */
  fundAgent(): Promise<TxResult>;
  /** Dry-run the owner paying this invoice right now: the exact wallet it would reach, or why it would fail. */
  checkPayment(id: string): Promise<PayCheck>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  revoke(): Promise<void>;
  requestInvoice(i: InvoiceInput): Promise<{ invoice: Invoice; link: string }>;
  inviteLink(id: string): string | null;
  askToConfirm(id: string): Promise<void>;
  payNow(id: string): Promise<TxResult>;
  reject(id: string): Promise<void>;
  /* payee */
  connectPayee(invoice: Pick<Invoice, 'id' | 'payee'>): Promise<Address>;
  registerPayout(invoiceId: string, payout: Address): Promise<TxResult>;
  /** Rotate a payee's wallet. Sent by the payee identity, signed by their CURRENT payout wallet. */
  confirmWallet(identity: Address, newWallet: Address): Promise<TxResult>;
  requestRecovery(payee: Address, newWallet: Address): Promise<TxResult>;
  vetoRecovery(payee: Address): Promise<TxResult>;
  finalizeRecovery(payee: Address): Promise<TxResult>;
  /* demo */
  advanceTime(ms: number): Promise<void>;
  refresh(): Promise<void>;
}

export interface App {
  services: Services;
  phase: 'booting' | 'ready';
  snapshot: Snapshot;
  view: ChainView | null;
  token: TokenInfo;
  account: Address | null;
  /** True once a business is set up: named, with an intent on-chain. */
  onboarded: boolean;
  /** Chain time when we have it, otherwise the wall clock. */
  now: number;
  actions: Actions;
  fmt: Formatter;
}

export interface Formatter {
  amount(units: bigint): string;
  whole(units: bigint): string;
  symbol: string;
  relative(ms: number): string;
  due(ms: number): string;
  countdown(ms: number): string;
}

const Ctx = createContext<App | null>(null);

export function AppProvider({ services, children }: { services: Services; children: ReactNode }) {
  const { chain, agent, repo, config } = services;
  const [phase, setPhase] = useState<'booting' | 'ready'>('booting');
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot());
  const [view, setView] = useState<ChainView | null>(null);
  const [account, setAccount] = useState<Address | null>(chain.account());
  const snap = useRef(snapshot);
  const running = useRef(false);
  const again = useRef(false);

  const commit = useCallback(async (next: Snapshot) => {
    snap.current = next;
    setSnapshot(next);
    await repo.save(next);
  }, [repo]);
  const mutate = useCallback((f: (s: Snapshot) => Snapshot) => commit(f(snap.current)), [commit]);
  const setInvoice = useCallback((id: string, f: (i: Invoice) => Invoice) => mutate((s) => ({ ...s, invoices: s.invoices.map((i) => (i.id === id ? f(i) : i)) })), [mutate]);

  /* ───────── reading the chain and letting the agent work ───────── */
  const doRefresh = useCallback(async () => {
    const s = snap.current;
    if (!s.owner) { setView(null); return; }
    // The same pass the server worker runs: read → sync → judge → dry run → pay.
    const r = await runCycle(
      { chain, agent, recentChangeMs: config.rules.recentChangeMs, gasMin: services.agentGas?.min ?? null },
      s,
      {
        onView: setView,
        saveAll: (invoices) => commit({ ...snap.current, invoices }),
        update: (id, f) => setInvoice(id, f),
      },
    );
    if (r.again) again.current = true; // spend changed, look again
  }, [agent, chain, commit, config.rules.recentChangeMs, services.agentGas, setInvoice]);

  const refresh = useCallback(async () => {
    if (running.current) { again.current = true; return; }
    running.current = true;
    try {
      do { again.current = false; await doRefresh(); } while (again.current);
    } catch (e) {
      console.error('refresh failed', e);
    } finally {
      running.current = false;
    }
  }, [doRefresh]);

  /* ───────── boot, polling, cross-tab ───────── */
  useEffect(() => {
    let live = true;
    (async () => {
      const s = await repo.load();
      if (!live) return;
      snap.current = s; setSnapshot(s);
      try {
        if (!services.demo) {
          await chain.restore?.().catch(() => undefined);
          const a = chain.account();
          if (a && repo.useOwner && !location.pathname.startsWith('/pay')) {
            const own = await repo.useOwner(a);
            const next = own.owner && sameAddress(own.owner, a) ? own : { ...emptySnapshot(), owner: a };
            snap.current = next; setSnapshot(next);
          }
        }
        if (services.demo && s.owner) {
          await chain.connect({ as: s.owner });
          if (agent && s.agentAddress) await agent.connect({ as: s.agentAddress });
        }
      } catch { /* the user can connect from the welcome screen */ }
      setAccount(chain.account());
      await refresh();
      if (live) setPhase('ready');
    })();
    const offAcct = chain.onAccountChange((a) => {
      setAccount(a);
      // Real wallet switched in the wallet app: load THAT wallet's own data
      // (empty for a fresh one), never keep showing the previous account's.
      // (Not on /pay: there the connected account is the payee, not the owner.)
      if (!services.demo && a && !location.pathname.startsWith('/pay') && !sameAddress(snap.current.owner, a)) {
        void (async () => {
          const s = repo.useOwner ? await repo.useOwner(a) : emptySnapshot();
          const next = s.owner && sameAddress(s.owner, a) ? s : { ...emptySnapshot(), owner: a };
          snap.current = next; setSnapshot(next); setView(null);
          await repo.save(next);
          await refresh();
        })();
      }
    });
    const offChain = chain.onChange(() => void refresh());
    const offRepo = repo.subscribe((s) => { snap.current = s; setSnapshot(s); void refresh(); });
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    const timer = config.pollMs > 0 ? setInterval(() => void refresh(), config.pollMs) : undefined;
    return () => { live = false; offAcct(); offChain(); offRepo(); window.removeEventListener('focus', onFocus); if (timer) clearInterval(timer); };
  }, [agent, chain, config.pollMs, refresh, repo, services.demo]);

  /* ───────── actions ───────── */
  const asOwner = useCallback(async (): Promise<Address> => {
    const o = snap.current.owner;
    if (!o) throw new NoWallet();
    if (!sameAddress(chain.account(), o)) await chain.connect({ as: o });
    return o;
  }, [chain]);

  const actions = useMemo<Actions>(() => {
    const after = async <T,>(p: Promise<T>) => { const r = await p; await refresh(); return r; };
    const inv = (id: string) => snap.current.invoices.find((i) => i.id === id);
    const link = (i: Invoice) => `${location.origin}/pay/${encodeURIComponent(i.id)}?d=${encodeInvite(i, snap.current.owner!, snap.current.businessName ?? '')}`;
    return {
      refresh,
      async connectOwner() {
        const cur = snap.current.owner;
        // Demo: the wallet is simulated, so sign in AS the stored owner.
        // Connecting as a fresh derived account then rejecting it as the
        // "wrong account" stranded first-time users behind a banner they
        // could do nothing about (Amber, 2026-12-14).
        const a = await chain.connect(services.demo && cur ? { as: cur } : {});
        if (services.demo) {
          if (!cur) await mutate((s) => ({ ...s, owner: a }));
        } else {
          // Real wallet: load this wallet's OWN saved data. A fresh wallet
          // starts from empty states — never the demo seed, never another
          // account's invoices, payees or receipts.
          const s = repo.useOwner ? await repo.useOwner(a) : snap.current;
          const next = s.owner && sameAddress(s.owner, a) ? s : { ...emptySnapshot(), owner: a };
          snap.current = next; setSnapshot(next); setView(null);
          await repo.save(next);
        }
        setAccount(a);
        await refresh();
        return a;
      },
      async signOut() {
        chain.disconnect(); agent?.disconnect();
        // Real mode: signing out forgets the session, not the data — the same
        // wallet reconnecting gets its own business back. Demo reseeds.
        if (services.demo) await repo.clear();
        else if (repo.forgetOwner) repo.forgetOwner();
        else await repo.clear(); // remote: deletes the server session only
        snap.current = emptySnapshot(); setSnapshot(snap.current); setView(null); setAccount(null);
      },
      saveBusiness: (name) => mutate((s) => ({ ...s, businessName: name.trim() })),
      async authorise(a) {
        await asOwner();
        await chain.approve(a.allowance);
        await chain.setIntent({ agent: a.agent, maxPerInvoice: a.perInvoice, maxPerDay: a.perDay, expiry: a.expiry });
        await mutate((s) => ({ ...s, agentAddress: a.agent }));
        await refresh();
      },
      async registerAgentIdentity() {
        if (!agent || !sameAddress(agent.account(), snap.current.agentAddress)) throw new Unsupported('Registering the agent’s identity from here');
        return after(agent.registerAgent(`agent://lanner/payables/${snap.current.owner}`));
      },
      async fundAgent() {
        const to = snap.current.agentAddress ?? (snap.current.owner ? (await chain.intentOf(snap.current.owner))?.agent : null);
        if (!to || !services.agentGas) throw new Unsupported('Topping up the agent from here');
        await asOwner();
        return after(chain.sendNative(to, services.agentGas.topUp));
      },
      async checkPayment(id) {
        const i = inv(id);
        if (!i?.payee) throw new Unsupported('Checking an invoice whose payee has no wallet');
        const owner = await asOwner();
        return chain.simulatePay({ owner, ref: toInvoiceRef(i.id), payee: i.payee, amount: i.amount });
      },
      async pause() { await asOwner(); await after(chain.pause()); },
      async resume() { await asOwner(); await after(chain.unpause()); },
      async revoke() { await asOwner(); await after(chain.clearIntent()); },
      async requestInvoice(i) {
        const now = await chain.now();
        const invoice: Invoice = {
          id: nextInvoiceId(snap.current.invoices.map((x) => x.id)), payee: i.payee ?? null, payeeName: i.payeeName, memo: i.memo, amount: i.amount,
          dueAt: i.dueAt, createdAt: now, claimedWallet: i.claimedWallet ?? null, status: 'awaiting-payee',
        };
        await mutate((s) => ({ ...s, invoices: [invoice, ...s.invoices] }));
        void refresh();
        return { invoice, link: link(invoice) };
      },
      inviteLink(id) { const i = inv(id); return i && snap.current.owner ? link(i) : null; },
      askToConfirm: (id) => setInvoice(id, (i) => ({ ...i, confirmationRequested: true })),
      async payNow(id) {
        const i = inv(id);
        if (!i?.payee) throw new Unsupported('Paying an invoice whose payee has no wallet');
        const owner = await asOwner();
        const tx = await chain.pay({ owner, ref: toInvoiceRef(i.id), payee: i.payee, amount: i.amount });
        const r = await chain.receipt(tx.hash);
        await setInvoice(id, (x) => ({ ...x, status: 'paid', hold: undefined, paid: { txHash: tx.hash, at: tx.at, by: 'owner', wallet: r?.wallet ?? '0x' as Address } }));
        await refresh();
        return tx;
      },
      reject: (id) => setInvoice(id, (i) => ({ ...i, status: 'rejected', hold: undefined })),

      async connectPayee(i) {
        const a = await chain.connect({ as: i.payee ?? undefined, persona: `payee:${i.id}` });
        setAccount(a);
        return a;
      },
      async registerPayout(invoiceId, payout) {
        const me = chain.account();
        if (!me) throw new NoWallet();
        const tx = await chain.registerPayee(payout);
        if (inv(invoiceId)) await setInvoice(invoiceId, (i) => ({ ...i, payee: me }));
        await refresh();
        return tx;
      },
      async confirmWallet(identity, newWallet) {
        const current = (await chain.payee(identity)).payoutWallet;
        if (!current) throw new ChainRevert('NotRegistered');
        if (!sameAddress(chain.account(), identity)) await chain.connect({ as: identity });
        return after(chain.rotateWallet(newWallet, current));
      },
      requestRecovery: (p, w) => after(chain.requestRecovery(p, w)),
      async vetoRecovery(identity) {
        // Only the current payout wallet may stop a recovery, so that is who must send this.
        const current = (await chain.payee(identity)).payoutWallet;
        if (!current) throw new ChainRevert('NotRegistered');
        await chain.connect({ as: current });
        try { return await after(chain.vetoRecovery(identity)); }
        finally { if (services.demo) await chain.connect({ as: identity }).catch(() => undefined); }
      },
      finalizeRecovery: (p) => after(chain.finalizeRecovery(p)),
      async advanceTime(ms) { await chain.advanceTime(ms); await refresh(); },
    };
  }, [agent, asOwner, chain, mutate, refresh, repo, services.agentGas, services.demo, setInvoice]);

  const now = view?.chainNow ?? Date.now();
  const fmt = useMemo<Formatter>(() => ({
    amount: (u) => formatAmount(u, chain.token.decimals),
    whole: (u) => formatWhole(u, chain.token.decimals),
    symbol: chain.token.symbol,
    relative: (ms) => relative(ms, now),
    due: (ms) => dueLabel(ms, now),
    countdown: (ms) => countdown(ms, now),
  }), [chain.token, now]);

  const onboarded = !!snapshot.owner && !!snapshot.businessName && !!snapshot.agentAddress;
  const api = useMemo<App>(() => ({ services, phase, snapshot, view, token: chain.token, account, onboarded, now, actions, fmt }), [services, phase, snapshot, view, chain.token, account, onboarded, now, actions, fmt]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useApp(): App {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}

export type { Hex };
