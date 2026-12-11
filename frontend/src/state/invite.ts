import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { decodeInvite, inviteToInvoice } from '../domain/share';
import { toInvoiceRef } from '../domain/invoice';
import type { Address, Invoice, PayeeChain, PaymentReceipt, WalletEvent } from '../domain/types';
import { useApp } from './app';
import { invoiceById } from './selectors';

/** An invoice as the payee sees it: from this browser's data if the business is here, otherwise from the link. */
export interface Invite { invoice: Invoice; owner: Address; business: string; local: boolean }

export function useInvite(id: string): Invite | null {
  const { snapshot } = useApp();
  const [sp] = useSearchParams();
  const token = sp.get('d');
  return useMemo(() => {
    const local = invoiceById(snapshot, id);
    if (local && snapshot.owner) return { invoice: local, owner: snapshot.owner, business: snapshot.businessName ?? '', local: true };
    const p = decodeInvite(token);
    return p && p.id === id ? { invoice: inviteToInvoice(p), owner: p.owner, business: p.business, local: false } : null;
  }, [snapshot, id, token]);
}

export interface PayeeStatus { chain: PayeeChain | null; history: WalletEvent[]; payment: PaymentReceipt | null; loading: boolean; reload(): void }

/** The payee's own chain state and whether their invoice has been paid. Reads only; works without the business's data. */
export function usePayeeStatus(invite: Invite | null, identity: Address | null): PayeeStatus {
  const { services } = useApp();
  const { chain, config } = services;
  const [s, setS] = useState<Omit<PayeeStatus, 'reload'>>({ chain: null, history: [], payment: null, loading: true });
  const [tick, setTick] = useState(0);
  const ref = invite ? toInvoiceRef(invite.invoice.id) : null;
  const owner = invite?.owner ?? null;

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const [c, payment] = await Promise.all([identity ? chain.payee(identity) : Promise.resolve(null), ref ? chain.findPayment(ref, owner ?? undefined) : Promise.resolve(null)]);
        const history = identity && c?.registered ? await chain.walletHistory(identity) : [];
        if (live) setS({ chain: c, history, payment, loading: false });
      } catch {
        if (live) setS((x) => ({ ...x, loading: false }));
      }
    };
    void load();
    const off = chain.onChange(() => void load());
    const timer = setInterval(() => void load(), config.pollMs || 5000);
    return () => { live = false; off(); clearInterval(timer); };
  }, [chain, config.pollMs, identity, ref, owner, tick]);

  return { ...s, reload: () => setTick((t) => t + 1) };
}
