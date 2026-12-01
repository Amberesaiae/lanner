import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Art, Button, Chip, Group, KeyValue, Pic } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { WalletBlock, plain } from '../ui/wallet';
import { ErrorState, Loading, useToast } from '../ui/shell';
import { ShareSheet } from './Sheets';
import { useApp } from '../state/app';
import { explorerTx } from '../config';
import { fromInvoiceRef, sameAddress } from '../domain/invoice';
import { dayTime, short } from '../domain/format';
import type { Hex, PaymentReceipt, WalletEvent } from '../domain/types';
import { copyText } from '../lib/hooks';

/** Anyone can open this: it is read from the chain by transaction hash, no login, no app data. */
export function PublicReceipt() {
  const { hash = '' } = useParams();
  const app = useApp();
  const nav = useNavigate();
  const [sharing, setSharing] = useState(false);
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
  if (!r) return <ErrorState art="link-broken" title="No receipt for this payment" body="The link may be wrong, or the transaction isn’t a SpritePay payment." />;

  const local = app.snapshot.invoices.find((i) => i.paid?.txHash === r.txHash);
  const id = fromInvoiceRef(r.invoiceRef);
  const registeredAt = [...hist].reverse().find((e) => sameAddress(e.wallet, r.wallet));
  const byAgent = !sameAddress(r.paidBy, r.owner);
  const explorer = explorerTx(app.services.config, r.txHash);
  const here = `${location.origin}/receipt/${r.txHash}`;

  return (
    <div className="screen has-foot">
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Link to="/" className="brand"><span className="brand-mascot"><Pic name="agent" alt="" width={26} /></span>SpritePay receipt</Link>
        <Chip tone="lime" icon="shield">Verified on {app.services.config.network.name}</Chip>
      </div>
      <div className="pad" style={{ marginTop: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <div className="t-lbl" style={{ fontSize: 14 }}>{local ? `${app.snapshot.businessName} paid ${local.payeeName}` : `${id} was paid`}</div>
          <div className="fig num" style={{ fontSize: 56, marginTop: 6 }}>{app.fmt.amount(r.amount)}<small>{app.fmt.symbol}</small></div>
        </div>
        <Art name="paid-seal" width={64} />
      </div>
      <div className="pad" style={{ marginTop: 18 }}>
        <WalletBlock wide tone="signed" label="Paid to" tag="Registered wallet" who={`${local?.payeeName ?? short(r.payee)}${registeredAt ? ` · registered ${dayTime(registeredAt.at)}` : ''}`} chars={plain(r.wallet)} foot="The only wallet this payee registered" />
      </div>
      <div className="pad" style={{ marginTop: 12 }}>
        <Group flush style={{ padding: '2px 18px' }}>
          <KeyValue k="Invoice">{id}</KeyValue>
          <KeyValue k="Paid by">{byAgent ? 'The business’s agent' : 'The business owner'}</KeyValue>
          <KeyValue k="Time">{dayTime(r.at)}</KeyValue>
          <KeyValue k="Payer" mono>{r.owner ? short(r.owner) : '—'}</KeyValue>
          <div className="kv">
            <span>Transaction</span>
            <b className="mono" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>{short(r.txHash)}
              <button aria-label="Copy transaction hash" onClick={async () => toast.say((await copyText(r.txHash)) ? 'Transaction hash copied' : 'Copy failed')}><Icon name="copy" size={16} /></button>
            </b>
          </div>
        </Group>
      </div>
      {sharing && (
        <ShareSheet url={here} onClose={() => setSharing(false)}
          text={`Paid ${app.fmt.amount(r.amount)} ${app.fmt.symbol} to the wallet ${local?.payeeName ?? 'the payee'} registered. Verify it:`}
          card={<div className="share-card">
            <div className="sc-top"><span className="sc-mascot"><Pic name="agent" alt="" width={30} /></span><b>SpritePay</b><span className="chip lime"><Icon name="shield" size={13} />Verified</span></div>
            <div className="sc-amt num">{app.fmt.amount(r.amount)}<small>{app.fmt.symbol}</small></div>
            <div className="sc-row"><span>Paid to</span><b className="mono">{short(r.wallet)}</b></div>
            <div className="sc-row"><span>Invoice</span><b>{id}</b></div>
            <div className="sc-row"><span>When</span><b>{dayTime(r.at)}</b></div>
            <Pic className="sc-seal" name="paid-seal" alt="" width={70} />
          </div>} />
      )}
      <div className="foot">
        {explorer && <a className="btn lime" href={explorer} target="_blank" rel="noreferrer">Open in explorer</a>}
        <Button variant={explorer ? 'mist' : 'lime'} icon="share" onClick={() => setSharing(true)}>Share receipt</Button>
        {app.onboarded && <Button variant="ghost" size="md" onClick={() => nav('/receipts')}>Back to receipts</Button>}
      </div>
    </div>
  );
}
