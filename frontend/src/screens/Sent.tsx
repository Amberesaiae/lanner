import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Art, Button } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { WalletFace } from '../ui/WalletFace';
import { Loading, useToast } from '../ui/shell';
import { useApp } from '../state/app';
import { invoiceById } from '../state/selectors';
import { short } from '../domain/format';

/** Payment in flight, then confirmed. Performs the payment itself, exactly once. */
export function Sent() {
  const { id = '' } = useParams();
  const { snapshot, view, fmt, actions, account, phase } = useApp();
  const nav = useNavigate();
  const toast = useToast();
  const inv = invoiceById(snapshot, id);
  const started = useRef(false);
  const [done, setDone] = useState<{ hash: string; at: number } | null>(null);
  const ready = phase !== 'booting' && !!view && !!inv;

  useEffect(() => {
    if (!ready || !inv || started.current) return;
    started.current = true;
    if (inv.status === 'paid' && inv.paid) { setDone({ hash: inv.paid.txHash, at: inv.paid.at }); return; }
    actions.payNow(inv.id).then(
      (tx) => setDone({ hash: tx.hash, at: tx.at }),
      (e) => { toast.fail(e); nav('/invoices/' + inv.id, { replace: true }); },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  if (phase === 'booting' || !view) return <Loading />;
  if (!inv) return <Navigate to="/invoices" replace />;

  const who = inv.payeeName.split(/\s+/)[0]!;
  const [whole, cents] = fmt.amount(inv.amount).split('.');
  const amount = <>{whole}{cents !== undefined && <small>.{cents}</small>}</>;
  const bizSeed = account ?? snapshot.businessName ?? 'business';
  const payeeSeed = inv.paid?.wallet ?? inv.payee ?? inv.payeeName;
  const cap = view.intent?.maxPerDay;
  const left = cap !== undefined ? (cap > view.spentToday ? cap - view.spentToday : 0n) : null;
  const sent = done !== null;

  return (
    <div className="sent" role="status" aria-live="polite">
      <div className="sent-top">
        <span className="mono">{inv.id}</span>
        <span className="sent-pill">{sent ? 'Confirmed' : 'Sending'}</span>
      </div>

      <div className="sent-body">
        {sent ? (
          <>
            <Art name="success-paid" width={210} float />
            <div className="sent-label">Sent</div>
          </>
        ) : (
          <div className="sent-faces" aria-hidden>
            <span className="sent-face"><WalletFace seed={bizSeed} size={72} /></span>
            <span className="sent-arrow" />
            <span className="sent-face"><WalletFace seed={payeeSeed} size={72} /></span>
          </div>
        )}
        <div className="sent-amount num">{amount}</div>
        <div className="sent-to">
          {sent ? `to ${inv.payeeName}, ${fmt.relative(done.at)}` : `to ${inv.payeeName}'s signed wallet`}
        </div>
      </div>

      {sent ? (
        <div className="sent-card">
          <div className="sent-row">
            <WalletFace seed={payeeSeed} size={40} mood="happy" />
            <div className="sent-grow">
              <b>{who}'s signed wallet</b>
              <span className="mono">{short(payeeSeed)}</span>
            </div>
            <Icon name="tick" size={20} />
          </div>
          <div className="sent-row">
            <span className="sent-grow">Transaction</span>
            <button className="sent-link mono" onClick={() => nav('/receipt/' + done.hash)}>{short(done.hash)}</button>
          </div>
        </div>
      ) : (
        <div className="sent-card">
          <div className="sent-bar" aria-hidden><i className="k" /><i className="k" /><i className="y" /></div>
          <ul className="sent-list">
            <li><Icon name="tick" size={16} />Wallet matches the one {who} signed</li>
            <li><Icon name="tick" size={16} />Within your limits</li>
            <li className="now"><span className="sent-ring" aria-hidden />Waiting for Aevum to confirm</li>
          </ul>
        </div>
      )}

      {sent && left !== null && <div className="sent-note">Today's allowance left: <b>{fmt.amount(left)}</b></div>}
      {!sent && <div className="sent-note">You can leave this screen. It keeps going.</div>}

      <div className="sent-foot">
        {sent ? (
          <>
            <Button variant="ink" onClick={() => nav('/receipt/' + done.hash)}>View receipt</Button>
            <Button variant="line" onClick={() => nav('/home')}>Done</Button>
          </>
        ) : (
          <Button variant="line" onClick={() => nav('/home')}>Back to vault</Button>
        )}
      </div>
    </div>
  );
}
