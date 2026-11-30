import { useState } from 'react';
import { Art, Group, IconButton, Segmented } from '../ui/primitives';
import { Button } from '../ui/primitives';
import { InvoiceRow } from './Home';
import { RequestSheet } from './Sheets';
import { selectors, useStore } from '../state/store';
import { useToast } from '../ui/shell';

type Tab = 'all' | 'agent' | 'people';

export function Receipts() {
  const { state } = useStore();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('all');
  const [req, setReq] = useState(false);
  const all = selectors.paid(state);
  const list = all.filter((i) => tab === 'all' || (tab === 'agent' ? i.paidBy === 'agent' : i.paidBy === 'person'));

  return (
    <div className="screen has-tabs">
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 className="t-title">Receipts</h1>
        <IconButton icon="search" label="Search receipts" onClick={() => toast('Search is coming soon')} />
      </div>
      <div className="pad" style={{ marginTop: 16 }}>
        <Segmented<Tab> value={tab} onChange={setTab} options={[{ id: 'all', label: 'All' }, { id: 'agent', label: 'By agent' }, { id: 'people', label: 'By people' }]} />
      </div>
      {list.length ? (
        <div style={{ marginTop: 18 }}><Group>{list.map((i) => <InvoiceRow key={i.id} id={i.id} />)}</Group></div>
      ) : (
        <div className="pad" style={{ display: 'grid', placeItems: 'center', textAlign: 'center', marginTop: 70 }}>
          <Art name="receipt" width={150} float />
          <h2 className="t-h2" style={{ marginTop: 18 }}>No receipts yet</h2>
          <p className="t-body" style={{ marginTop: 6, maxWidth: 250 }}>Each payment you make shows up here with proof anyone can check.</p>
          <div style={{ marginTop: 22, width: '100%' }}><Button onClick={() => setReq(true)}>Request your first invoice</Button></div>
        </div>
      )}
      {req && <RequestSheet onClose={() => setReq(false)} />}
    </div>
  );
}
