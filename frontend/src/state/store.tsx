import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react';
import type { Address, AppState, HoldReason, Invoice, Limits, Payee } from '../lib/types';
import { createOnboardedSeed, createSeed } from '../lib/seed';
import { chain } from '../lib/chain';
import { decide } from '../lib/agent';
import { fakeHash } from '../lib/format';

/* ───────── pure state ───────── */

export type Action =
  | { type: 'connected'; wallet: Address }
  | { type: 'agentRegistered'; agentId: number; wallet: Address }
  | { type: 'limitsSet'; limits: Limits }
  | { type: 'onboarded'; name: string }
  | { type: 'agentPaused'; paused: boolean }
  | { type: 'agentRevoked' }
  | { type: 'payeeSigned'; invoiceId: string; wallet: Address; now: string }
  | { type: 'held'; invoiceId: string; reason: HoldReason }
  | { type: 'resignRequested'; invoiceId: string }
  | { type: 'paid'; invoiceId: string; by: 'agent' | 'person'; txHash: Address; now: string; approvedBy?: string }
  | { type: 'rejected'; invoiceId: string }
  | { type: 'invoiceCreated'; invoice: Invoice; payee?: Payee }
  | { type: 'reset'; state: AppState };

const mapInvoice = (s: AppState, id: string, f: (i: Invoice) => Invoice): AppState => ({
  ...s,
  invoices: s.invoices.map((i) => (i.id === id ? f(i) : i)),
});

export function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case 'connected':
      return { ...s, business: { ...s.business, wallet: a.wallet } };
    case 'agentRegistered':
      return { ...s, agent: { ...s.agent, agentId: a.agentId, wallet: a.wallet } };
    case 'limitsSet':
      return { ...s, agent: { ...s.agent, limits: a.limits, revoked: false } };
    case 'onboarded':
      return { ...s, onboarded: true, business: { ...s.business, name: a.name } };
    case 'agentPaused':
      return { ...s, agent: { ...s.agent, paused: a.paused } };
    case 'agentRevoked':
      return { ...s, agent: { ...s.agent, revoked: true, limits: null } };
    case 'payeeSigned': {
      const inv = s.invoices.find((i) => i.id === a.invoiceId);
      if (!inv) return s;
      return {
        ...s,
        payees: s.payees.map((p) =>
          p.id === inv.payeeId
            ? {
                ...p,
                previousWallet: p.signedWallet && p.signedWallet !== a.wallet ? p.signedWallet : p.previousWallet,
                signedWallet: a.wallet,
                signedAt: a.now,
              }
            : p,
        ),
        invoices: s.invoices.map((i) => (i.id === a.invoiceId ? { ...i, requestedWallet: a.wallet } : i)),
      };
    }
    case 'held':
      return mapInvoice(s, a.invoiceId, (i) => ({ ...i, status: 'held', reason: a.reason }));
    case 'resignRequested':
      return mapInvoice(s, a.invoiceId, (i) => ({ ...i, status: 'resign-requested' }));
    case 'paid':
      return {
        ...mapInvoice(s, a.invoiceId, (i) => ({
          ...i,
          status: 'paid',
          reason: undefined,
          paidAt: a.now,
          paidBy: a.by,
          approvedBy: a.approvedBy,
          txHash: a.txHash,
        })),
        balance: s.balance - (s.invoices.find((i) => i.id === a.invoiceId)?.amount ?? 0),
        payees: s.payees.map((p) =>
          p.id === s.invoices.find((i) => i.id === a.invoiceId)?.payeeId ? { ...p, paidBefore: true } : p,
        ),
      };
    case 'rejected':
      return mapInvoice(s, a.invoiceId, (i) => ({ ...i, status: 'rejected', reason: undefined }));
    case 'invoiceCreated':
      return {
        ...s,
        payees: a.payee ? [...s.payees, a.payee] : s.payees,
        invoices: [a.invoice, ...s.invoices],
      };
    case 'reset':
      return a.state;
  }
}

/* ───────── selectors ───────── */

const sameDay = (a: string, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

export const selectors = {
  payee: (s: AppState, id: string) => s.payees.find((p) => p.id === id),
  invoice: (s: AppState, id: string) => s.invoices.find((i) => i.id === id),
  needsYou: (s: AppState) => s.invoices.filter((i) => i.status === 'held'),
  awaitingPayee: (s: AppState) =>
    s.invoices.filter((i) => i.status === 'awaiting-signature' || i.status === 'resign-requested'),
  paid: (s: AppState) =>
    s.invoices.filter((i) => i.status === 'paid').sort((a, b) => +new Date(b.paidAt!) - +new Date(a.paidAt!)),
  spentToday: (s: AppState, now = Date.now()) =>
    s.invoices
      .filter((i) => i.status === 'paid' && i.paidBy === 'agent' && i.paidAt && sameDay(i.paidAt, now))
      .reduce((n, i) => n + i.amount, 0),
  paidThisWeek: (s: AppState, now = Date.now()) =>
    s.invoices.filter((i) => i.status === 'paid' && i.paidAt && now - +new Date(i.paidAt) < 7 * 86400000).length,
};

/* ───────── provider + async actions ───────── */

const KEY = 'spritepay.demo.v1';

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as AppState;
  } catch {
    /* storage unavailable: fall through to a fresh seed */
  }
  return createSeed();
}

interface Api {
  state: AppState;
  connectWallet(): Promise<Address>;
  registerAgent(): Promise<{ agentId: number; wallet: Address; txHash: Address }>;
  signLimits(limits: Limits): Promise<{ txHash: Address }>;
  finishOnboarding(name: string): void;
  setPaused(paused: boolean): void;
  revokeAgent(): void;
  /** Payee signs their wallet on an invoice; the agent then decides (F2 → F4/F5). */
  signAsPayee(invoiceId: string): Promise<'paid' | 'held'>;
  /** A person approves a held payment; money goes to the payee-signed wallet only (F5). */
  approve(invoiceId: string, approver: string): Promise<void>;
  reject(invoiceId: string): void;
  askToResign(invoiceId: string): void;
  requestInvoice(input: { payeeName: string; amount: number; memo: string; dueAt: string }): string;
  resetDemo(onboarded?: boolean): void;
}

const Ctx = createContext<Api | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, load);
  const ref = useRef(state);
  ref.current = state;

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* private mode: the demo still works for this session */
    }
  }, [state]);

  const connectWallet = useCallback(async () => {
    const wallet = await chain.connect();
    dispatch({ type: 'connected', wallet });
    return wallet;
  }, []);

  const registerAgent = useCallback(async () => {
    const r = await chain.registerAgent(ref.current.business.name);
    dispatch({ type: 'agentRegistered', agentId: r.agentId, wallet: r.wallet });
    return r;
  }, []);

  const signLimits = useCallback(async (limits: Limits) => {
    const r = await chain.signIntent(limits);
    dispatch({ type: 'limitsSet', limits });
    return r;
  }, []);

  const settleAndRecord = useCallback(async (invoice: Invoice, wallet: Address, by: 'agent' | 'person', approvedBy?: string) => {
    const { txHash } = await chain.settle(invoice, wallet);
    dispatch({ type: 'paid', invoiceId: invoice.id, by, txHash, now: new Date().toISOString(), approvedBy });
  }, []);

  const signAsPayee = useCallback(
    async (invoiceId: string) => {
      const inv = selectors.invoice(ref.current, invoiceId);
      if (!inv) throw new Error('Invoice not found');
      await chain.signPayeeLine({ invoice: inv, wallet: inv.requestedWallet });
      dispatch({ type: 'payeeSigned', invoiceId, wallet: inv.requestedWallet, now: new Date().toISOString() });

      // Re-read after the dispatch: the agent decides on what the payee just signed.
      const after = {
        ...ref.current,
        payees: ref.current.payees.map((p) =>
          p.id === inv.payeeId
            ? { ...p, previousWallet: p.signedWallet && p.signedWallet !== inv.requestedWallet ? p.signedWallet : p.previousWallet, signedWallet: inv.requestedWallet }
            : p,
        ),
      };
      const payee = selectors.payee(after, inv.payeeId)!;
      const walletChanged = !!payee.previousWallet && payee.previousWallet !== payee.signedWallet;
      const d = walletChanged
        ? ({ pay: false, reason: 'wallet-changed', why: 'The payee changed wallets.' } as const)
        : decide({ invoice: { ...inv, requestedWallet: inv.requestedWallet }, payee, agent: after.agent, spentToday: selectors.spentToday(after) });
      if (d.pay) {
        await settleAndRecord(inv, inv.requestedWallet, 'agent');
        return 'paid' as const;
      }
      dispatch({ type: 'held', invoiceId, reason: d.reason });
      return 'held' as const;
    },
    [settleAndRecord],
  );

  const approve = useCallback(
    async (invoiceId: string, approver: string) => {
      const inv = selectors.invoice(ref.current, invoiceId);
      const payee = inv && selectors.payee(ref.current, inv.payeeId);
      if (!inv || !payee?.signedWallet) throw new Error('Nothing to approve');
      // The router only ever pays the wallet in the payee's signature.
      await settleAndRecord(inv, payee.signedWallet, 'person', approver);
    },
    [settleAndRecord],
  );

  const api = useMemo<Api>(
    () => ({
      state,
      connectWallet,
      registerAgent,
      signLimits,
      finishOnboarding: (name) => dispatch({ type: 'onboarded', name }),
      setPaused: (paused) => dispatch({ type: 'agentPaused', paused }),
      revokeAgent: () => dispatch({ type: 'agentRevoked' }),
      signAsPayee,
      approve,
      reject: (invoiceId) => dispatch({ type: 'rejected', invoiceId }),
      askToResign: (invoiceId) => dispatch({ type: 'resignRequested', invoiceId }),
      requestInvoice: ({ payeeName, amount, memo, dueAt }) => {
        const n = ref.current.invoices.length + 1037 + 6;
        const id = `INV-${n}`;
        const payeeId = payeeName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const existing = ref.current.payees.find((p) => p.id === payeeId);
        const payee: Payee | undefined = existing
          ? undefined
          : { id: payeeId, name: payeeName, signedWallet: null, paidBefore: false };
        const wallet = (existing?.signedWallet ?? fakeHash(`wallet:${payeeId}`).slice(0, 42)) as Address;
        const invoice: Invoice = {
          id,
          payeeId,
          memo,
          amount,
          dueAt,
          status: 'awaiting-signature',
          requestedWallet: wallet,
          invoiceHash: fakeHash(`inv:${id}`),
        };
        dispatch({ type: 'invoiceCreated', invoice, payee });
        return id;
      },
      resetDemo: (onboarded = false) =>
        dispatch({ type: 'reset', state: onboarded ? createOnboardedSeed() : createSeed() }),
    }),
    [state, connectWallet, registerAgent, signLimits, signAsPayee, approve],
  );

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useStore(): Api {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStore outside StoreProvider');
  return v;
}
