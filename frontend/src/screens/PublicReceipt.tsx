import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Art, Button, Chip, Group, KeyValue } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { WalletBlock, plain } from '../ui/wallet';
import { ErrorState, Loading, useToast } from '../ui/shell';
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
  if (!r) return <ErrorState title="No receipt for this payment" body="The link may be wrong, or the transaction isn’t a Lanner payment." />;

  const local = app.snapshot.invoices.find((i) => i.paid?.txHash === r.txHash);
  const id = fromInvoiceRef(r.invoiceRef);
  const registeredAt = [...hist].reverse().find((e) => sameAddress(e.wallet, r.wallet));
  const byAgent = !sameAddress(r.paidBy, r.owner);
  const explorer = explorerTx(app.services.config, r.txHash);
  const here = `${location.origin}/receipt/${r.txHash}`;

  return (
    <div className="screen has-foot">
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Link to="/" style={{ font: '700 16px var(--f-app)' }}>Lanner receipt</Link>
        <Chip tone="yellow" icon="shield">Verified on {app.services.config.network.name}</Chip>
      </div>
      <div className="pad" style={{ marginTop: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <div className="t-lbl" style={{ fontSize: 14 }}>{local ? `${app.snapshot.businessName} paid ${local.payeeName}` : `${id} was paid`}</div>
          <div className="fig num" style={{ fontSize: 56, marginTop: 6 }}>{app.fmt.amount(r.amount)}<small>{app.fmt.symbol}</small></div>
        </div>
        <Art name="shield" width={58} />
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
      <div className="foot">
        {explorer && <a className="btn yellow" href={explorer} target="_blank" rel="noreferrer">Open in explorer</a>}
        <Button variant={explorer ? 'sand' : 'yellow'} icon="copy" onClick={async () => toast.say((await copyText(here)) ? 'Receipt link copied' : 'Copy failed')}>Copy receipt link</Button>
        {app.onboarded && <Button variant="ghost" size="md" onClick={() => nav('/receipts')}>Back to receipts</Button>}
      </div>
    </div>
  );
}
