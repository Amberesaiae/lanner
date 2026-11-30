import { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Button, Group, IconButton, LinkButton, Avatar } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { WalletBlock, WalletPair, plain } from '../ui/wallet';
import { ConfirmSheet, CustodySheet } from './Sheets';
import { selectors, useStore } from '../state/store';
import { useTask } from '../lib/hooks';
import { useToast } from '../ui/shell';
import { dayShort, money } from '../lib/format';

/** The hero screen: verdict → evidence → action (screen 3.2). */
export function Review() {
  const { id = '' } = useParams();
  const { state, approve, reject, askToResign } = useStore();
  const nav = useNavigate();
  const toast = useToast();
  const { busy, error, run } = useTask();
  const [confirm, setConfirm] = useState(false);
  const [custody, setCustody] = useState(false);

  const inv = selectors.invoice(state, id);
  if (!inv) return <Navigate to="/invoices" replace />;
  const payee = selectors.payee(state, inv.payeeId)!;
  if (inv.status === 'paid') return <Navigate to={`/receipt/${inv.id}`} replace />;

  const held = inv.status === 'held';
  const signedNew = !!payee.signedWallet && payee.signedWallet === inv.requestedWallet;
  const changed = inv.reason === 'wallet-changed';
  const onFile = payee.previousWallet ?? payee.signedWallet;

  const doApprove = async () => {
    const r = await run(() => approve(inv.id, state.business.name));
    if (r.ok) {
      toast(`Paid ${money(inv.amount)} to ${payee.name}`);
      nav(`/receipt/${inv.id}`, { replace: true });
    }
  };

  /* headline per situation */
  const headline = !held
    ? inv.status === 'rejected' ? 'You rejected this invoice' : 'Waiting for the payee'
    : changed && !signedNew ? ['Looks the same.', 'It isn’t.']
    : changed ? [`${payee.name.split(' ')[0]} signed`, 'a new wallet.']
    : [`First payment to`, payee.name];
  const sub = !held
    ? 'Nothing has been sent.'
    : changed && !signedNew ? `This invoice asks for a different wallet than the one ${payee.name.split(' ')[0]} signed. Nothing has been sent.`
    : changed ? 'It differs from the wallet we paid before. Approve to pay the new signed wallet.'
    : 'They signed their wallet. Because you haven’t paid them before, a person decides.';

  return (
    <div className="screen has-foot">
      <div className="pad" style={{ display: 'grid', gridTemplateColumns: '44px 1fr 44px', alignItems: 'center' }}>
        <IconButton icon="back" label="Back to invoices" onClick={() => nav('/invoices')} />
        <div style={{ textAlign: 'center', font: '600 15px var(--f-app)' }}>Review payment</div>
        <span />
      </div>

      <div className="pad" style={{ marginTop: 20 }}>
        <h1 className="t-title" style={{ fontSize: 38, lineHeight: 1 }}>{headline[0]}{headline[1] && <><br />{headline[1]}</>}</h1>
        <p className="t-body" style={{ marginTop: 10 }}>{sub}</p>
      </div>

      <div className="pad" style={{ marginTop: 18 }}>
        <Group flush style={{ padding: '0 16px' }}>
          <div className="li" style={{ minHeight: 62, padding: '9px 0' }}>
            <Avatar name={payee.name} />
            <div><div className="n">{payee.name}</div><div className="s">{inv.id} · {inv.memo}</div></div>
            <div className="a num">{money(inv.amount)}<small>due {dayShort(inv.dueAt)}</small></div>
          </div>
        </Group>
      </div>

      {held && (
        <div className="pad" style={{ marginTop: 12 }}>
          {changed && onFile ? (
            <WalletPair
              onFile={{ address: onFile, who: `${payee.name.split(' ')[0]} · ${payee.signedAt && !signedNew ? dayShort(payee.signedAt) : 'earlier'}` }}
              onInvoice={{ address: inv.requestedWallet, signed: signedNew, who: signedNew ? 'Signed just now' : `Asked for on ${inv.id}` }}
            />
          ) : (
            <WalletBlock wide tone="signed" label="Pays to" tag="Signed wallet" who={`${payee.name} · signed ${payee.signedAt ? dayShort(payee.signedAt) : 'just now'}`} chars={plain(payee.signedWallet ?? inv.requestedWallet)} foot="Matches the wallet on the invoice" />
          )}
        </div>
      )}

      {held && (
        <div className="pad" style={{ marginTop: 12 }}>
          <Group flush style={{ padding: '2px 18px' }}>
            <div className={`chk ${signedNew || !changed ? '' : 'no'}`}><Icon name={signedNew || !changed ? 'tick' : 'unlink'} size={20} />Payee signed this wallet<b>{signedNew || !changed ? 'Yes' : 'No'}</b></div>
            <div className="chk"><Icon name="shield" size={20} />Agent identity (ERC-8004)<b>Matches</b></div>
          </Group>
          <button className="t-lbl" style={{ marginTop: 12, textDecoration: 'underline', width: '100%' }} onClick={() => setCustody(true)}>Why only the payee can change the wallet</button>
        </div>
      )}

      {error && <p className="t-body" role="alert" style={{ padding: '12px 22px 0', color: 'var(--amber-ink)' }}>{error}</p>}

      <div className="foot">
        {held && changed && !signedNew && (
          <>
            <Button onClick={() => { askToResign(inv.id); toast(`Asked ${payee.name.split(' ')[0]} to sign their wallet`); nav('/invoices'); }}>Ask {payee.name.split(' ')[0]} to re-sign</Button>
            <Button variant="ghost" size="md" onClick={() => setConfirm(true)}>Reject invoice</Button>
          </>
        )}
        {held && (!changed || signedNew) && (
          <>
            <Button loading={busy} onClick={doApprove}>Approve and pay {money(inv.amount)}</Button>
            <Button variant="ghost" size="md" onClick={() => setConfirm(true)}>Reject invoice</Button>
          </>
        )}
        {!held && <LinkButton variant="ink" to="/invoices">Back to invoices</LinkButton>}
      </div>

      {confirm && <ConfirmSheet title={`Reject ${inv.id}?`} body={`${payee.name} will be told it wasn’t approved. Nothing is sent.`} action="Reject invoice" onClose={() => setConfirm(false)} onConfirm={() => { reject(inv.id); toast('Invoice rejected'); nav('/invoices'); }} />}
      {custody && <CustodySheet onClose={() => setCustody(false)} />}
    </div>
  );
}

