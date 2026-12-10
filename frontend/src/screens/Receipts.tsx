import { useState } from 'react';
import { Art, Button, Group, IconButton, Segmented } from '../ui/primitives';
import { EmptyState, Loading } from '../ui/shell';
import { InvoiceRow } from './Home';
import { RequestSheet } from './Sheets';
import { useApp } from '../state/app';
import { paidInvoices } from '../state/selectors';

type Tab = 'all' | 'agent' | 'people';

export function Receipts() {
  const { snapshot, phase } = useApp();
  const [tab, setTab] = useState<Tab>('all');
  const [req, setReq] = useState(false);
  if (phase === 'booting') return <Loading />;
  const list = paidInvoices(snapshot).filter((i) => tab === 'all' || (tab === 'agent' ? i.paid!.by === 'agent' : i.paid!.by === 'owner'));
  return (
    <div className="screen has-tabs">
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 className="t-title">Receipts</h1>
        <IconButton icon="add" yellow label="Request an invoice" onClick={() => setReq(true)} />
      </div>
      <div className="pad" style={{ marginTop: 16 }}>
        <Segmented<Tab> value={tab} onChange={setTab} options={[{ id: 'all', label: 'All' }, { id: 'agent', label: 'By agent' }, { id: 'people', label: 'By you' }]} />
      </div>
      {list.length ? (
        <div style={{ marginTop: 18 }}><Group>{list.map((i) => <InvoiceRow key={i.id} invoice={i} />)}</Group></div>
      ) : (
        <EmptyState art={<Art name="empty-no-payments" width={170} float />} title="No receipts yet" body="Each payment you make shows up here with proof anyone can check." action={<Button onClick={() => setReq(true)}>Request your first invoice</Button>} />
      )}
      {req && <RequestSheet onClose={() => setReq(false)} />}
    </div>
  );
}
