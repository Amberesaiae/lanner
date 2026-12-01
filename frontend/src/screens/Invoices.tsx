import { useState } from 'react';
import { Group, SectionHeader, Segmented, IconButton } from '../ui/primitives';
import { Art } from '../ui/primitives';
import { EmptyState, Loading } from '../ui/shell';
import { useApp } from '../state/app';
import { needsYou, paidInvoices, paidThisWeek, queued, sumAmount, waitingOnPayee } from '../state/selectors';
import { HeldCard, InvoiceRow } from './Home';
import { InviteLinkSheet, RequestSheet } from './Sheets';

type Tab = 'all' | 'needs' | 'paid';

export function Invoices() {
  const { snapshot, fmt, now, phase } = useApp();
  const [tab, setTab] = useState<Tab>('needs');
  const [req, setReq] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  if (phase === 'booting') return <Loading />;

  const needs = needsYou(snapshot);
  const waiting = waitingOnPayee(snapshot);
  const ready = queued(snapshot);
  const paid = paidInvoices(snapshot);
  const week = paidThisWeek(snapshot, now);
  const show = (k: 'needs' | 'waiting' | 'paid') => tab === 'all' || (tab === 'needs' ? k !== 'paid' : k === 'paid');
  const empty = snapshot.invoices.length === 0;

  return (
    <div className="screen has-tabs">
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 className="t-title">Invoices</h1>
        <IconButton lime icon="add" label="Request an invoice" onClick={() => setReq(true)} />
      </div>

      {empty ? (
        <EmptyState art={<Art name="request" width={150} float />} title="No invoices yet" body="Request an invoice and send the payee a link. They register their wallet once, and you’re set." />
      ) : (
        <>
          <div className="pad" style={{ marginTop: 16 }}>
            <div className="band">
              <div className="band-k">Waiting on you</div>
              <div className="band-v num">{fmt.amount(sumAmount(needs))}<small>{fmt.symbol}</small></div>
              <div className="bar3" aria-hidden>
                <i style={{ flex: needs.length || 0.0001, background: 'var(--marigold)' }} />
                <i style={{ flex: waiting.length + ready.length || 0.0001, background: '#8b918e' }} />
                <i style={{ flex: week || 0.0001, background: 'var(--lime)' }} />
              </div>
              <div className="legend" style={{ flexWrap: 'wrap', gap: '4px 14px' }}>
                <span><i style={{ background: 'var(--marigold)' }} />Held <b>{needs.length}</b></span>
                <span><i style={{ background: '#8b918e' }} />Waiting on payee <b>{waiting.length + ready.length}</b></span>
                <span><i style={{ background: 'var(--lime)' }} />Paid this week <b>{week}</b></span>
              </div>
            </div>
          </div>
          <div className="pad" style={{ marginTop: 16 }}>
            <Segmented<Tab> value={tab} onChange={setTab} options={[{ id: 'all', label: 'All' }, { id: 'needs', label: 'Needs you', count: needs.length }, { id: 'paid', label: 'Paid' }]} />
          </div>
          {show('needs') && (
            <>
              <SectionHeader meta={`${needs.length} invoice${needs.length === 1 ? '' : 's'}`}>Needs you</SectionHeader>
              {needs.length ? <div className="hlist">{needs.map((i) => <HeldCard key={i.id} invoice={i} />)}</div> : <Group><div className="t-body" style={{ padding: '18px 0' }}>Nothing is held. Your agent is handling it.</div></Group>}
            </>
          )}
          {show('waiting') && waiting.length + ready.length > 0 && (
            <>
              <SectionHeader meta="Tap for the link">Waiting on payee</SectionHeader>
              <div className="hlist">{[...ready, ...waiting].map((i) => <InvoiceRow key={i.id} invoice={i} onClick={() => setLink(i.id)} />)}</div>
            </>
          )}
          {show('paid') && paid.length > 0 && (
            <>
              <SectionHeader meta="Latest">Paid</SectionHeader>
              <div className="hlist">{paid.slice(0, tab === 'paid' ? 30 : 3).map((i) => <InvoiceRow key={i.id} invoice={i} />)}</div>
            </>
          )}
        </>
      )}
      {req && <RequestSheet onClose={() => setReq(false)} />}
      {link && <InviteLinkSheet id={link} title="Invoice link" body="Send this to the payee. It carries what they need to register their wallet." onClose={() => setLink(null)} />}
    </div>
  );
}
