import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Art, Avatar, Button, Chip, Group, IconButton, Stepper, type StepState } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { WalletBlock, WalletChip, plain } from '../ui/wallet';
import { selectors, useStore } from '../state/store';
import { useTask } from '../lib/hooks';
import { dayFull, money, short } from '../lib/format';

/** Payee lands from a link and signs the wallet that gets paid (flow F2/F3, screen 6.1–6.2). */
export function Invite() {
  const { id = '' } = useParams();
  const { state, signAsPayee } = useStore();
  const nav = useNavigate();
  const { busy, error, run } = useTask();
  const inv = selectors.invoice(state, id);
  if (!inv) return <Navigate to="/" replace />;
  const open = inv.status === 'awaiting-signature' || inv.status === 'resign-requested';
  if (!open) return <Navigate to={`/pay/${id}/status`} replace />;
  const resign = inv.status === 'resign-requested';

  const sign = async () => {
    const r = await run(() => signAsPayee(inv.id));
    if (r.ok) nav(r.value === 'paid' ? `/pay/${inv.id}/paid` : `/pay/${inv.id}/status`);
  };

  return (
    <div className="screen has-foot" style={{ background: '#e8ffd2' }}>
      <div style={{ textAlign: 'center', marginTop: 8 }}>
        <div style={{ display: 'grid', placeItems: 'center' }}><Avatar name={state.business.name} size="xl" /></div>
        <div style={{ font: '500 15px var(--f-app)', marginTop: 10, color: 'var(--fg2)' }}>{resign ? `${state.business.name} asked you to sign your wallet again` : `${state.business.name} wants to pay you`}</div>
      </div>
      <div className="pad" style={{ textAlign: 'center', marginTop: 4 }}>
        <div className="num" style={{ font: '800 60px/1.05 var(--f-disp)', letterSpacing: '-.035em' }}>{money(inv.amount)}</div>
        <div style={{ font: '600 14px var(--f-app)', color: 'var(--fg2)', marginTop: 2 }}>tUSD8</div>
      </div>
      <div className="pad" style={{ marginTop: 16 }}>
        <Group flush style={{ padding: '0 16px' }}>
          <div className="li nogrid" style={{ minHeight: 62, padding: '9px 0' }}>
            <div><div className="n">{inv.id} · {inv.memo}</div><div className="s">Due {dayFull(inv.dueAt)}</div></div>
            <div className="a num">{money(inv.amount)}<small>tUSD8</small></div>
          </div>
        </Group>
      </div>
      <div className="pad" style={{ marginTop: 76, position: 'relative' }}>
        <Art name="signature-pen" width={68} style={{ position: 'absolute', right: 34, top: -92, zIndex: 2 }} />
        <WalletBlock wide tone="unsigned" label="Your wallet" tag="Not signed yet" who="The only wallet this invoice can pay" chars={plain(inv.requestedWallet)} foot="Signing locks it to this invoice" footIcon="link" />
      </div>
      <div className="pad" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 16 }}>
        <Icon name="shield" size={20} className="shield" />
        <p className="t-body" style={{ fontSize: 13, color: 'var(--deep)' }}>After you sign, nobody can send your money anywhere else. Not {state.business.name}’s agent, and not an email.</p>
      </div>
      {error && <p className="t-body" role="alert" style={{ padding: '12px 22px 0', color: 'var(--amber-ink)' }}>{error}</p>}
      <div className="foot" style={{ background: 'linear-gradient(to top,#e8ffd2 70%,rgba(232,255,210,0))' }}>
        <Button loading={busy} onClick={sign}>Sign my wallet</Button>
      </div>
    </div>
  );
}

/** Where is my money? Steps follow the real invoice state (screen 6.2 tracker). */
export function Tracker() {
  const { id = '' } = useParams();
  const { state } = useStore();
  const nav = useNavigate();
  const inv = selectors.invoice(state, id);
  if (!inv) return <Navigate to="/" replace />;
  const payee = selectors.payee(state, inv.payeeId)!;
  if (inv.status === 'awaiting-signature' || inv.status === 'resign-requested') return <Navigate to={`/pay/${id}`} replace />;

  const paid = inv.status === 'paid';
  const rejected = inv.status === 'rejected';
  const steps: { title: string; sub?: string; state: StepState }[] = [
    { title: 'Signed', sub: payee.signedAt ? `You · ${new Date(payee.signedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : undefined, state: 'done' },
    { title: 'Checked by agent', sub: inv.reason === 'new-payee' ? 'New payee, so a person decides' : inv.reason === 'wallet-changed' ? 'Wallet changed, so a person decides' : paid && inv.paidBy === 'agent' ? 'Routine invoice, paid on its own' : 'Needs a person', state: 'done' },
    { title: rejected ? 'Not approved' : 'Waiting for approval', sub: rejected ? 'The business rejected this invoice' : paid ? 'Approved' : 'Usually under an hour', state: paid ? 'done' : rejected ? 'todo' : 'wait' },
    { title: 'Paid', state: paid ? 'done' : 'todo' },
  ];

  return (
    <div className="screen">
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <IconButton icon="back" label="Back" onClick={() => nav(`/pay/${id}`)} />
        <Chip tone={paid ? 'lime' : 'soft'} icon={paid ? 'tick' : 'clock'}>{paid ? 'Paid' : rejected ? 'Not approved' : 'Waiting for approval'}</Chip>
      </div>
      <div className="pad" style={{ marginTop: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <div className="t-lbl" style={{ fontSize: 14 }}>From {state.business.name}</div>
          <div className="fig num" style={{ marginTop: 4 }}>{money(inv.amount)}</div>
        </div>
        <Art name="hourglass" width={64} />
      </div>
      <div className="pad" style={{ marginTop: 22 }}>
        <div className="card" style={{ padding: 22 }}>
          <Stepper steps={steps.map((s, n) => ({ ...s, n: n + 1 }))} />
        </div>
      </div>
      {payee.signedWallet && <div className="pad" style={{ marginTop: 12 }}><WalletChip label="Will be paid to your signed wallet" address={short(payee.signedWallet, 6, 4)} /></div>}
      <p className="t-body" style={{ textAlign: 'center', fontSize: 13, marginTop: 14 }}>We’ll notify you the moment it lands.</p>
      <p className="t-lbl" style={{ textAlign: 'center', marginTop: 10 }}>
        {paid ? <Link to={`/pay/${id}/paid`} style={{ textDecoration: 'underline' }}>See your payment</Link> : <Link to={`/invoices/${id}`} style={{ textDecoration: 'underline' }}>Demo: open this as {state.business.name}</Link>}
      </p>
    </div>
  );
}

export function Paid() {
  const { id = '' } = useParams();
  const { state } = useStore();
  const nav = useNavigate();
  const inv = selectors.invoice(state, id);
  if (!inv) return <Navigate to="/" replace />;
  if (inv.status !== 'paid') return <Navigate to={`/pay/${id}/status`} replace />;
  const payee = selectors.payee(state, inv.payeeId)!;
  return (
    <div className="screen has-foot" style={{ background: 'var(--lime)' }}>
      <div style={{ height: 330, display: 'grid', placeItems: 'center' }}><Art name="coin-stack" width={240} float /></div>
      <div className="pad" style={{ textAlign: 'center' }}>
        <div style={{ font: '600 15px var(--f-app)', color: 'var(--deep)' }}>You received</div>
        <div className="num" style={{ font: '800 56px/1.05 var(--f-disp)', letterSpacing: '-.035em', marginTop: 6 }}>{money(inv.amount)}</div>
        <div style={{ font: '400 14px var(--f-app)', color: 'var(--deep)', marginTop: 8 }}>from {state.business.name} in 6 seconds</div>
        <div style={{ marginTop: 18, display: 'flex', justifyContent: 'center' }}><span className="chip" style={{ background: 'rgba(10,42,36,.1)', color: 'var(--ink)' }}>A bank wire: $25–50 and 2–3 days</span></div>
      </div>
      <div className="foot" style={{ background: 'linear-gradient(to top,var(--lime) 70%,rgba(145,255,44,0))' }}>
        {payee.signedWallet && <WalletChip label="Paid to your signed wallet" address={short(payee.signedWallet)} />}
        <Button variant="ink" onClick={() => nav(`/receipt/${inv.id}`)}>View receipt</Button>
      </div>
    </div>
  );
}
