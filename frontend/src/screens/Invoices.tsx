import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Art, Avatar } from '../ui/primitives';
import { WalletFace } from '../ui/WalletFace';
import { Icon } from '../ui/Icon';
import { Loading } from '../ui/shell';
import { useApp } from '../state/app';
import { needsYou, paidInvoices, queued, sumAmount, waitingOnPayee } from '../state/selectors';
import { HOLD_CHIP, invoiceLine } from '../domain/copy';
import type { Invoice } from '../domain/types';
import { InviteLinkSheet, RequestSheet } from './Sheets';
import '../styles/lists.css';

type Tab = 'all' | 'needs' | 'waiting' | 'paid';

export function Invoices() {
  const { snapshot, fmt, now, phase } = useApp();
  const [tab, setTab] = useState<Tab>('all');
  const [req, setReq] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  if (phase === 'booting') return <Loading />;

  const needs = needsYou(snapshot);
  const waiting = [...queued(snapshot), ...waitingOnPayee(snapshot)];
  const paid = paidInvoices(snapshot);
  const d = new Date(now);
  const month = paid.filter((i) => { const p = new Date(i.paid!.at); return p.getFullYear() === d.getFullYear() && p.getMonth() === d.getMonth(); });
  const byAgent = month.filter((i) => i.paid!.by === 'agent').length;
  const monthName = new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(d);
  const show = (k: Tab) => tab === 'all' || tab === k;
  const empty = snapshot.invoices.length === 0;
  const chips: { id: Tab; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'needs', label: needs.length ? `Held · ${needs.length}` : 'Held' },
    { id: 'waiting', label: 'Unsigned' },
    { id: 'paid', label: 'Paid' },
  ];

  const request = (
    <button className="ls-pill" onClick={() => setReq(true)} aria-label="Request an invoice">
      <Icon name="add" size={16} />Request
    </button>
  );

  return (
    <div className="screen has-tabs">
      <div className="pad ls-head" style={{ paddingTop: 8 }}>
        <h1 className="ls-title">Invoices</h1>
        <PayeeStack names={snapshot.invoices.map((x) => [x.payeeName, x.claimedWallet ?? x.payee ?? x.paid?.wallet])} />
        {request}
      </div>

      {empty ? (
        <>
          <div className="ls-empty">
            <Art name="empty-no-invoices" width={210} float />
            <h2>No invoices yet</h2>
            <p>Send a payee a link. They sign their wallet once, and Lanner AI takes it from there.</p>
            <button className="ls-pill ls-pill-wide yellow" onClick={() => setReq(true)}>Request your first invoice</button>
          </div>
          <div className="ls-hint"><span className="ls-q" aria-hidden>?</span><span>Each payee gets their own face once they sign, so you’ll know them at a glance.</span></div>
        </>
      ) : (
        <>
          <div style={{ margin: '18px 12px 0' }}>
            <div className="ls-sum">
              <div><div className="k">Held</div><div className="v num">{needs.length}</div><div className="m">{fmt.amount(sumAmount(needs))} {fmt.symbol}</div></div>
              <div><div className="k">Unsigned</div><div className="v num">{waiting.length}</div><div className="m">waiting on payee</div></div>
              <div><div className="k">Paid · {monthName}</div><div className="v num">{month.length}</div><div className="m">{byAgent} by Lanner AI</div></div>
            </div>
          </div>
          <div className="ls-chips" style={{ padding: '16px 12px 0' }} role="group" aria-label="Filter invoices">
            {chips.map((c) => <button key={c.id} className="ls-chip" aria-pressed={tab === c.id} onClick={() => setTab(c.id)}>{c.label}</button>)}
          </div>

          {show('needs') && (
            <>
              <div className="ls-h">Held for you</div>
              <div className="ls-grp">
                {needs.length ? needs.map((i) => <HeldRow key={i.id} invoice={i} />) : <div className="ls-empty-line">Nothing is held. Lanner AI is handling it.</div>}
              </div>
            </>
          )}
          {show('waiting') && waiting.length > 0 && (
            <>
              <div className="ls-h">Waiting for the payee to sign</div>
              <div className="ls-grp dashed">
                {waiting.map((i) => (
                  <button key={i.id} className="ls-row" onClick={() => setLink(i.id)}>
                    <span className="ls-q" aria-hidden>?</span>
                    <span className="ls-who"><b>{i.payeeName}</b><span>{invoiceLine(i).line}</span></span>
                    <span className="ls-amt"><b className="num">{fmt.amount(i.amount).split(".")[0]}<small className="dec">{fmt.amount(i.amount).includes(".") ? "." + fmt.amount(i.amount).split(".")[1] : ""}</small></b><u>Get link</u></span>
                  </button>
                ))}
              </div>
              <div className="ls-note">A face appears once the payee signs a wallet. That face is how you’ll recognise them from then on.</div>
            </>
          )}
          {show('paid') && paid.length > 0 && (
            <>
              <div className="ls-h">Paid</div>
              <div className="ls-grp">
                {paid.slice(0, tab === 'paid' ? 30 : 5).map((i) => (
                  <Link key={i.id} to={`/receipt/${i.paid!.txHash}`} className="ls-row">
                    <span className="ls-face"><Avatar name={i.payeeName} wallet={i.claimedWallet ?? i.payee ?? i.paid?.wallet} /></span>
                    <span className="ls-who"><b>{i.payeeName}</b><span>Paid by {i.paid!.by === 'agent' ? 'Lanner AI' : 'you'} · {fmt.relative(i.paid!.at)}</span></span>
                    <span className="ls-amt"><b className="num">{fmt.amount(i.amount).split(".")[0]}<small className="dec">{fmt.amount(i.amount).includes(".") ? "." + fmt.amount(i.amount).split(".")[1] : ""}</small></b></span>
                  </Link>
                ))}
              </div>
            </>
          )}
        </>
      )}
      {req && <RequestSheet onClose={() => setReq(false)} />}
      {link && <InviteLinkSheet id={link} title="Invoice link" body="Send this to the payee. It carries what they need to register their wallet." onClose={() => setLink(null)} />}
    </div>
  );
}

const SEVERE = new Set(['wallet-mismatch', 'recent-change', 'recovery-pending']);

function PayeeStack({ names }: { names: (string | null | undefined)[][] }) {
  const seen = new Map<string, string>();
  names.forEach(([n, w]) => { if (n && !seen.has(n)) seen.set(n, w || n); });
  const list = [...seen.entries()].slice(0, 4);
  if (!list.length) return <span />;
  return <span className="ls-stack" aria-label={`${seen.size} payees`}>{list.map(([n, w]) => <span key={n} className="ls-sf"><WalletFace seed={w} size="100%" /></span>)}</span>;
}

function HeldRow({ invoice: i }: { invoice: Invoice }) {
  const { fmt } = useApp();
  const { line } = invoiceLine(i);
  return (
    <Link to={`/invoices/${i.id}`} className={`ls-row ${i.hold && SEVERE.has(i.hold.reason) ? 'sev' : ''}`}>
      <span className="ls-face"><Avatar name={i.payeeName} wallet={i.claimedWallet ?? i.payee ?? i.paid?.wallet} /></span>
      <span className="ls-who"><b>{i.payeeName}</b><span className="amber">{line}</span></span>
      {i.hold && <span className={`ls-sev ${SEVERE.has(i.hold.reason) ? 'hi' : ''}`}>{HOLD_CHIP[i.hold.reason]}</span>}
      <span className="ls-amt"><b className="num">{fmt.amount(i.amount).split(".")[0]}<small className="dec">{fmt.amount(i.amount).includes(".") ? "." + fmt.amount(i.amount).split(".")[1] : ""}</small></b><small>{i.id}</small></span>
    </Link>
  );
}
