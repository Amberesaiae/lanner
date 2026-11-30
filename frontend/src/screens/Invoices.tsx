import { useState } from 'react';
import { Group, IconButton, SectionHeader, Segmented } from '../ui/primitives';
import { selectors, useStore } from '../state/store';
import { InvoiceRow } from './Home';
import { RequestSheet } from './Sheets';
import { money } from '../lib/format';

type Tab = 'all' | 'needs' | 'paid';

export function Invoices() {
  const { state } = useStore();
  const [tab, setTab] = useState<Tab>('needs');
  const [req, setReq] = useState(false);
  const needs = selectors.needsYou(state);
  const waiting = selectors.awaitingPayee(state);
  const paid = selectors.paid(state);
  const week = selectors.paidThisWeek(state);
  const owed = needs.reduce((n, i) => n + i.amount, 0);
  const total = Math.max(1, needs.length + waiting.length + week);

  const show = (k: 'needs' | 'waiting' | 'paid') => tab === 'all' || (tab === 'needs' ? k !== 'paid' : k === 'paid');

  return (
    <div className="screen has-tabs">
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 className="t-title">Invoices</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <IconButton lime icon="add" label="Request an invoice" onClick={() => setReq(true)} />
        </div>
      </div>
      <div className="pad" style={{ marginTop: 16 }}>
        <div className="band">
          <div className="band-k">Waiting on you</div>
          <div className="band-v num">{money(owed)}<small>tUSD8</small></div>
          <div className="bar3" aria-hidden>
            <i style={{ flex: needs.length || 0.0001, background: 'var(--marigold)' }} />
            <i style={{ flex: waiting.length || 0.0001, background: '#4e8a7a' }} />
            <i style={{ flex: week || 0.0001, background: 'var(--lime)' }} />
          </div>
          <div className="legend" style={{ flexWrap: 'wrap', gap: '4px 14px' }}>
            <span><i style={{ background: 'var(--marigold)' }} />Held <b>{needs.length}</b></span>
            <span><i style={{ background: '#4e8a7a' }} />Waiting on payee <b>{waiting.length}</b></span>
            <span><i style={{ background: 'var(--lime)' }} />Paid this week <b>{week}</b></span>
          </div>
          <span className="sr">{total} invoices in total</span>
        </div>
      </div>
      <div className="pad" style={{ marginTop: 16 }}>
        <Segmented<Tab> value={tab} onChange={setTab} options={[{ id: 'all', label: 'All' }, { id: 'needs', label: 'Needs you', count: needs.length }, { id: 'paid', label: 'Paid' }]} />
      </div>

      {show('needs') && (
        <>
          <SectionHeader meta={`${needs.length} invoice${needs.length === 1 ? '' : 's'}`}>Needs you</SectionHeader>
          <Group>
            {needs.length ? needs.map((i) => <InvoiceRow key={i.id} id={i.id} />) : <div className="t-body" style={{ padding: '18px 0' }}>Nothing is held. Your agent is handling it.</div>}
          </Group>
        </>
      )}
      {show('waiting') && waiting.length > 0 && (
        <>
          <SectionHeader meta="Tap to copy link">Waiting on payee</SectionHeader>
          <Group>{waiting.map((i) => <InvoiceRow key={i.id} id={i.id} />)}</Group>
        </>
      )}
      {show('paid') && (
        <>
          <SectionHeader meta="Latest">Paid</SectionHeader>
          <Group>{paid.slice(0, tab === 'paid' ? 20 : 3).map((i) => <InvoiceRow key={i.id} id={i.id} />)}</Group>
        </>
      )}
      {req && <RequestSheet onClose={() => setReq(false)} />}
    </div>
  );
}
