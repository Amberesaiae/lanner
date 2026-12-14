import '../styles/payee.css';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, IconButton } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { WalletFace } from '../ui/WalletFace';
import { ErrorState, Loading, useToast } from '../ui/shell';
import { useApp } from '../state/app';
import { explorerTx } from '../config';
import { fromInvoiceRef, sameAddress } from '../domain/invoice';
import { dayTime, short } from '../domain/format';
import type { Hex, PaymentReceipt, WalletEvent } from '../domain/types';
import { copyText } from '../lib/hooks';
import { PqBadge } from '../pq/ui';

/** Anyone can open this: it is read from the chain by transaction hash, no login, no app data. */
export function PublicReceipt() {
  const { hash = '' } = useParams();
  const app = useApp();
  const nav = useNavigate();
  const back = () => { if ((window.history.state?.idx ?? 0) > 0) nav(-1); else nav('/'); };
  const toast = useToast();
  const [r, setR] = useState<PaymentReceipt | null | 'loading'>('loading');
  const [hist, setHist] = useState<WalletEvent[]>([]);

  useEffect(() => {
    let live = true;
    (async () => {
      const rec = /^0x[0-9a-fA-F]{64}$/.test(hash) ? await app.services.chain.receipt(hash as Hex).catch(() => null) : null;
      if (!live) return;
      setR(rec);
      if (rec) setHist(await app.services.chain.walletHistory(rec.payee).catch(() => []));
    })();
    return () => { live = false; };
  }, [app.services.chain, hash]);

  if (r === 'loading') return <Loading label="Loading receipt" />;
  if (!r) return (<div className="screen py"><div className="py-top"><IconButton icon="back" label="Back" onClick={back} /><Link to="/" className="brand">Lanner</Link></div><ErrorState title="No receipt for this payment" body="The link may be wrong, or the transaction isn’t a Lanner payment." /></div>);

  const local = app.snapshot.invoices.find((i) => i.paid?.txHash === r.txHash);
  const id = fromInvoiceRef(r.invoiceRef);
  const registeredAt = [...hist].reverse().find((e) => sameAddress(e.wallet, r.wallet));
  const byAgent = !sameAddress(r.paidBy, r.owner);
  const explorer = explorerTx(app.services.config, r.txHash);
  const here = `${location.origin}/receipt/${r.txHash}`;

  const [whole, cents] = app.fmt.amount(r.amount).split('.');
  const payerName = local ? app.snapshot.businessName : 'The business';
  const payeeName = local?.payeeName ?? short(r.payee);
  const copyLink = async () => toast.say((await copyText(here)) ? 'Receipt link copied' : 'Copy failed');
  return (
    <div className="screen py">
      <div className="py-top"><IconButton icon="back" label="Back" onClick={back} /><Link to="/" className="brand">Lanner</Link><div className="sp" /><span className="py-net">Public receipt</span></div>
      <div className="pr-hero">
        <div className="pr-ver"><Icon name="shield" size={16} />Verified on {app.services.config.network.name}</div>
        <div className="py-fig num">{whole}{cents !== undefined && <small>.{cents}</small>}</div>
        <div className="pr-when">{app.fmt.symbol} · {dayTime(r.at)}</div>
        <div className="pr-flow">
          <div><div className="ring"><span><WalletFace seed={r.owner ?? r.paidBy} size="100%" /></span></div><b>{payerName}</b></div>
          <div className="pr-arrow" aria-hidden="true" />
          <div><div className="ring"><span><WalletFace seed={r.wallet} size="100%" /></span></div><b>{payeeName}</b></div>
        </div>
      </div>
      <div className="pr-facts">
        <div><span>Paid to</span><b><Icon name="tick" size={16} />{registeredAt ? `the wallet ${payeeName} signed` : `the wallet ${payeeName} registered`}</b></div>
        <div><span>Paid by</span><b>{byAgent ? 'Lanner AI, within limits' : 'The business owner'}</b></div>
        <div><span>Invoice</span><b>{id}</b></div>
        <div><span>Payer</span><b className="mono">{r.owner ? short(r.owner) : '—'}</b></div>
        <div><span>Transaction</span><b className="mono">{short(r.txHash)}
          <button aria-label="Copy transaction hash" onClick={async () => toast.say((await copyText(r.txHash)) ? 'Transaction hash copied' : 'Copy failed')}><Icon name="copy" size={16} /><span>Copy</span></button></b></div>
        {(r as PaymentReceipt & { blockNumber?: bigint | number }).blockNumber != null && <div><span>Block</span><b className="mono">#{String((r as PaymentReceipt & { blockNumber?: bigint | number }).blockNumber)}</b></div>}
        <div><span>Network</span><b>{app.services.config.network.name} · chain {app.services.config.network.chainId} · <Link to="/contracts" className="linkish">Contracts</Link></b></div>
      </div>
      <PqBadge payee={r.payee} wallet={r.wallet} />
      <div className="pr-actions">
        {explorer ? <a className="open" href={explorer} target="_blank" rel="noreferrer">Open in explorer ↗</a> : <a className="open" href={here}>View receipt on Lanner ↗</a>}
        <button className="cp" aria-label="Copy receipt link" onClick={copyLink}><Icon name="copy" size={20} /><span>Copy link</span></button>
      </div>
      {app.onboarded && <div className="pr-more"><Button variant="ghost" size="md" onClick={() => nav('/receipts')}>Back to receipts</Button></div>}
      <p className="pr-foot">This page reads the record straight from the chain. Lanner can’t edit it, and neither can anyone else.</p>
    </div>
  );
}
