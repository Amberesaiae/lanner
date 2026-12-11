import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Art, Avatar, Segmented } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { Loading } from '../ui/shell';
import { RequestSheet } from './Sheets';
import { useApp } from '../state/app';
import { paidInvoices, sumAmount } from '../state/selectors';
import { short } from '../domain/format';
import '../styles/lists.css';

type Tab = 'all' | 'agent' | 'people';

export function Receipts() {
  const { snapshot, fmt, now, phase } = useApp();
  const [tab, setTab] = useState<Tab>('all');
  const [req, setReq] = useState(false);
  if (phase === 'booting') return <Loading />;
  const all = paidInvoices(snapshot);
  const list = all.filter((i) => tab === 'all' || (tab === 'agent' ? i.paid!.by === 'agent' : i.paid!.by === 'owner'));
  const d = new Date(now);
  const month = all.filter((i) => { const p = new Date(i.paid!.at); return p.getFullYear() === d.getFullYear() && p.getMonth() === d.getMonth(); });
  const [whole, cents] = fmt.amount(sumAmount(month)).split('.');
  const byAgent = month.filter((i) => i.paid!.by === 'agent').length;
  const payees = new Set(month.map((i) => i.paid!.wallet.toLowerCase())).size;
  const week = list.filter((i) => now - i.paid!.at < 7 * 86_400_000);
  const earlier = list.filter((i) => now - i.paid!.at >= 7 * 86_400_000);
  const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long' }).format(d);

  const card = (i: (typeof list)[number]) => {
    const first = i.payeeName.split(' ')[0];
    return (
      <div key={i.id} className="ls-card">
        <div className="ls-row">
          <span className="ls-face"><Avatar name={i.payeeName} wallet={i.claimedWallet ?? i.payee ?? i.paid!.wallet} /></span>
          <span className="ls-who"><b>{i.payeeName}</b><span>{i.id} · {i.paid!.by === 'agent' ? 'paid by Lanner AI' : 'approved by you'} · {fmt.relative(i.paid!.at)}</span></span>
          <span className="ls-amt"><b className="num">{fmt.amount(i.amount).split('.')[0]}<small className="dec">{fmt.amount(i.amount).includes('.') ? '.' + fmt.amount(i.amount).split('.')[1] : ''}</small></b></span>
        </div>
        <div className="ls-foot">
          <span><Icon name="tick" size={16} /><em>To {first}’s signed wallet</em></span>
          <Link to={`/receipt/${i.paid!.txHash}`} className="ls-tx" aria-label={`Receipt for ${i.payeeName}, ${i.id}`}>{short(i.paid!.txHash, 5, 3)} ↗</Link>
        </div>
      </div>
    );
  };

  return (
    <div className="screen has-tabs">
      <div className="pad" style={{ paddingTop: 8 }}>
        <h1 className="ls-title">Receipts</h1>
        <p className="ls-sub">Every payment is a record on Aevum that anyone can check.</p>
      </div>
      {all.length === 0 ? (
        <div className="ls-empty" style={{ paddingTop: 64 }}>
          <Art name="empty-no-payments" width={230} float />
          <h2>No receipts yet</h2>
          <p>Each payment shows up here with proof anyone can check.</p>
          <button className="ls-pill ls-pill-wide yellow" onClick={() => setReq(true)}>Request your first invoice</button>
        </div>
      ) : (
        <>
          <div style={{ margin: '18px 12px 0' }}>
            <div className="ls-rsum">
              <div className="k">Paid out in {monthName}</div>
              <div className="big num">{whole}<small>{cents ? `.${cents}` : ''}</small></div>
              <div className="ls-tiles">
                <div><b className="num">{byAgent}</b><span>by Lanner AI</span></div>
                <div><b className="num">{month.length - byAgent}</b><span>by you</span></div>
                <div><b className="num">{payees}</b><span>{payees === 1 ? 'payee' : 'payees'}</span></div>
              </div>
            </div>
          </div>
          <div className="pad" style={{ marginTop: 16 }}>
            <Segmented<Tab> value={tab} onChange={setTab} options={[{ id: 'all', label: 'All' }, { id: 'agent', label: 'By agent' }, { id: 'people', label: 'By you' }]} />
          </div>
          {week.length > 0 && (<><div className="ls-h">This week</div><div className="ls-cards">{week.map(card)}</div></>)}
          {earlier.length > 0 && (<><div className="ls-h">Earlier</div><div className="ls-cards">{earlier.map(card)}</div></>)}
        </>
      )}
      {req && <RequestSheet onClose={() => setReq(false)} />}
    </div>
  );
}
