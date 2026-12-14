import { useState } from 'react';
import '../styles/payee.css';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { isAddress } from 'viem';
import { Art, Avatar, Button, Field, IconButton, Sheet, Stepper, type StepState } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { WalletFace } from '../ui/WalletFace';
import { WalletPair } from '../ui/wallet';
import { ErrorState, Loading, useToast } from '../ui/shell';
import { useApp } from '../state/app';
import { useInvite, usePayeeStatus, type Invite } from '../state/invite';
import { useTask, copyText } from '../lib/hooks';
import { HOLD_LINE } from '../domain/copy';
import { short } from '../domain/format';
import { sameAddress } from '../domain/invoice';
import type { Address } from '../domain/types';
import { PqConfirm } from '../pq/ui';

/** "I'm getting paid": paste a link or invoice code. */
export function PayEntry() {
  const { snapshot } = useApp();
  const nav = useNavigate();
  const [v, setV] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = v.trim();
    try {
      if (/^https?:\/\//.test(raw)) { const u = new URL(raw); if (u.pathname.startsWith('/pay/')) { nav(u.pathname + u.search); return; } }
      if (snapshot.invoices.some((i) => i.id === raw)) { nav(`/pay/${encodeURIComponent(raw)}`); return; }
    } catch { /* fall through */ }
    setErr('That doesn’t look like an invoice link from Lanner.');
  };
  return (
    <div className="screen" style={{ background: 'var(--page)' }}>
      <div className="pad"><IconButton icon="back" label="Back" onClick={() => nav('/welcome')} /></div>
      <form className="pad stack" style={{ marginTop: 14 }} onSubmit={go}>
        <h1 className="t-title">Get paid</h1>
        <p className="t-body">Paste the invoice link you were sent. You’ll register your wallet once, and only that wallet can be paid.</p>
        <Field id="link" label="Invoice link" placeholder="https://…/pay/INV-…" value={v} onChange={(e) => { setV(e.target.value); setErr(null); }} />
        {err && <p className="inline-err" role="alert">{err}</p>}
        <Button type="submit" disabled={!v.trim()}>Open invoice</Button>
      </form>
    </div>
  );
}

function RecoverySheet({ payee, onClose }: { payee: Address; onClose: () => void }) {
  const { actions, view, services } = useApp();
  const toast = useToast();
  const { busy, error, run } = useTask();
  const [w, setW] = useState('');
  const delay = view?.recoveryDelayMs;
  return (
    <Sheet title="I lost access to my wallet" onClose={onClose}>
      <img src="/art/empty-recovery.png" alt="" width={130} style={{ display: 'block', margin: '4px auto 0' }} />
      <p className="t-body" style={{ marginTop: 8 }}>Name a new wallet. After a public waiting period{delay ? ` of ${Math.round(delay / 3_600_000)} hours` : ''}, it becomes your payout wallet, unless your current wallet stops it first.</p>
      <div style={{ marginTop: 14 }}><Field id="rec" label="New payout wallet" className="mono-in" placeholder="0x…" value={w} onChange={(e) => setW(e.target.value.trim())} hint={w && !isAddress(w) ? 'That isn’t a valid address.' : undefined} /></div>
      {error && <p className="inline-err" role="alert">{error}</p>}
      <div style={{ marginTop: 18 }}>
        <Button loading={busy} disabled={!isAddress(w)} onClick={async () => { const r = await run(() => actions.requestRecovery(payee, w as Address)); if (r.ok) { toast.say('Recovery started'); onClose(); } }}>Start recovery</Button>
      </div>
      <span className="sr">{services.config.network.name}</span>
    </Sheet>
  );
}

function BadLink() {
  const nav = useNavigate();
  return (<div className="screen py"><div className="pad"><IconButton icon="back" label="Back" onClick={() => nav('/welcome')} /></div><ErrorState title="This invoice link isn’t valid" body="Ask the business to send it again. The link has to be copied in full." /></div>);
}

/** The payee's view of what they are asked to sign (flow F2/F3). */
export function Invite() {
  const { id = '' } = useParams();
  const app = useApp();
  const invite = useInvite(id);
  const nav = useNavigate();
  const toast = useToast();
  const { busy, error, run } = useTask();
  const [payout, setPayout] = useState('');
  const [rec, setRec] = useState(false);
  const identity = invite ? invite.invoice.payee ?? (app.account && !sameAddress(app.account, invite.owner) ? app.account : null) : null;
  const status = usePayeeStatus(invite, identity);

  if (app.phase === 'booting') return <Loading />;
  if (!invite) return <BadLink />;
  if (status.payment) return <Navigate to={`/pay/${encodeURIComponent(id)}/paid${location.search}`} replace />;

  const inv = invite.invoice;
  const connected = !!identity && sameAddress(app.account, identity);
  const registered = status.chain?.registered && status.chain.payoutWallet ? status.chain.payoutWallet : null;
  const mismatch = registered && inv.claimedWallet && !sameAddress(inv.claimedWallet, registered);
  if (registered && !mismatch) return <Navigate to={`/pay/${encodeURIComponent(id)}/status${location.search}`} replace />;

  const wallet = (payout || (connected ? app.account : '')) as string;
  const walletOk = isAddress(wallet);

  const [whole, cents] = app.fmt.amount(inv.amount).split('.');
  const toPay = payout || (connected ? app.account ?? '' : '');
  return (
    <div className="screen py">
      <div className="py-top"><IconButton icon="back" label="Back" onClick={() => { if ((window.history.state?.idx ?? 0) > 0) nav(-1); else nav('/welcome'); }} /><div className="brand">Lanner</div><div className="sp" /><div className="py-net"><i />{app.services.config.network.name}</div></div>
      <div className="py-from">
        <Avatar name={invite.business || '?'} size="xl" />
        <div><small>{mismatch ? 'Wallet change requested by' : 'Payment request from'}</small><b>{invite.business}</b></div>
      </div>
      <div className="py-amt">
        <div className="py-fig num">{whole}{cents !== undefined && <small>.{cents}</small>}<em>{app.fmt.symbol}</em></div>
        <div className="py-memo">{inv.id} · {inv.memo}</div>
      </div>

      {mismatch ? (
        <div className="pad py-pair" style={{ marginTop: 22 }}>
          <WalletPair labels={['Registered', 'Invoice']} onFile={{ address: registered!, who: 'Your wallet today', tag: 'Signed' }} onInvoice={{ address: inv.claimedWallet!, signed: false, who: 'What the invoice asks for' }} />
          <p>If this new wallet is yours, confirm it with your current wallet. If not, ignore this: money only goes to the wallet you registered.</p>
        </div>
      ) : (
        <section className="py-sign" aria-label="Sign your wallet">
          <div className="step">Step 1 of 2</div>
          <h2>Sign where you want to be paid.</h2>
          <div className="py-wallet">
            <div className={`face ${walletOk ? '' : 'empty'}`}>{walletOk && <WalletFace seed={wallet} size="100%" />}</div>
            <div style={{ minWidth: 0 }}>
              <small>Your wallet</small>
              <span className="mono" style={{ wordBreak: 'break-all' }}>{walletOk ? wallet : 'Not connected yet'}</span>
              {walletOk && <button className="linkish" style={{ marginTop: 6 }} onClick={async () => toast.say((await copyText(wallet)) ? 'Address copied' : 'Copy failed')}>Copy address</button>}
              <small className="tip">{walletOk ? 'This is your wallet’s face.' : 'Connect to see your wallet’s face.'}</small>
            </div>
          </div>
          <p className="py-why">{invite.business} sees this face on every payment to you. If anyone sends them a different wallet “from you”, it will have a different face, and Lanner won’t pay it.</p>
          {connected && (
            <div className="py-fld"><Field id="payout" label="Payout wallet" className="mono-in" value={toPay} onChange={(e) => setPayout(e.target.value.trim())} hint={payout && !walletOk ? 'That isn’t a valid address.' : 'Defaults to the account you connected. You can name a different wallet.'} /></div>
          )}
          {error && <p className="inline-err" role="alert" style={{ marginTop: 12 }}>{error}</p>}
          {!connected && <Button variant="ink" loading={busy} onClick={async () => { await run(() => app.actions.connectPayee(inv)); }}>Connect wallet</Button>}
          {connected && !mismatch && <Button variant="ink" loading={busy} disabled={!walletOk} onClick={async () => { const r = await run(() => app.actions.registerPayout(inv.id, wallet as Address)); if (r.ok) { toast.say('Wallet registered'); nav(`/pay/${encodeURIComponent(id)}/status${location.search}`); } }}>Sign with this wallet</Button>}
        </section>
      )}

      {mismatch && (
        <div className="pad" style={{ marginTop: 14 }}>
          {error && <p className="inline-err" role="alert" style={{ marginBottom: 12 }}>{error}</p>}
          {!connected && <Button loading={busy} onClick={async () => { await run(() => app.actions.connectPayee(inv)); }}>Connect wallet</Button>}
          {connected && <Button loading={busy} onClick={async () => { const r = await run(() => app.actions.confirmWallet(identity!, inv.claimedWallet!)); if (r.ok) { toast.say('New wallet confirmed'); status.reload(); } }}>Confirm the new wallet</Button>}
        </div>
      )}

      <div className="py-next"><span className="n" aria-hidden="true">2</span><div><b>Get paid</b><span>Usually within minutes, by Lanner AI. You’ll get a receipt anyone can check.</span></div></div>
      <p className="py-fine row"><Icon name="shield" size={20} className="shield" />Signing is free and doesn’t move any money. After this, nobody can send your money anywhere else. Not {invite.business}’s agent, and not an email.</p>
      <div className="py-after">
        <h3>What happens next</h3>
        <ol>
          <li>You sign once. It is free and moves no money.</li>
          <li>Lanner AI checks the invoice against {invite.business}’s limits.</li>
          <li>Money goes only to this wallet, usually within minutes.</li>
          <li>You get a public receipt anyone can verify.</li>
        </ol>
      </div>
      {connected && walletOk && !mismatch && <button className="linkish py-lost" onClick={() => { setPayout(''); toast.say('Pick the wallet that is yours, then sign.'); }}>This isn’t my wallet</button>}
      {identity && connected && <button className="linkish py-lost" onClick={() => setRec(true)}>I lost access to my wallet</button>}
      <div style={{ height: 24 }} />
      {rec && identity && <RecoverySheet payee={identity} onClose={() => setRec(false)} />}
    </div>
  );
}

function PendingChange({ invite, status, identity }: { invite: Invite; status: ReturnType<typeof usePayeeStatus>; identity: Address }) {
  const { actions, now, fmt } = useApp();
  const toast = useToast();
  const { busy, error, run } = useTask();
  const r = status.chain?.recovery;
  if (!r) return null;
  const ready = now >= r.executableAt;
  void invite;
  return (
    <div className="pad" style={{ marginTop: 12 }}>
      <div className="notice" style={{ margin: 0, gridTemplateColumns: '1fr' }}>
        <div><b>Someone asked to move your payout wallet</b><span>To {short(r.newWallet)}. {ready ? 'The waiting period is over.' : `It takes effect in ${fmt.countdown(r.executableAt)}.`} Not you? Stop it with your current wallet.</span></div>
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <Button size="sm" variant="ink" loading={busy} onClick={async () => { const x = await run(() => actions.vetoRecovery(identity)); if (x.ok) { toast.say('Stopped'); status.reload(); } }}>That wasn’t me, stop it</Button>
          {ready && <Button size="sm" loading={busy} onClick={async () => { const x = await run(() => actions.finalizeRecovery(identity)); if (x.ok) status.reload(); }}>Finish the change</Button>}
        </div>
        {error && <p className="inline-err">{error}</p>}
      </div>
    </div>
  );
}

/** Where is my money? Steps follow the chain and, when the business is on this device, its review. */
export function Tracker() {
  const { id = '' } = useParams();
  const app = useApp();
  const invite = useInvite(id);
  const nav = useNavigate();
  const identity = invite ? invite.invoice.payee ?? (app.account && !sameAddress(app.account, invite.owner) ? app.account : null) : null;
  const status = usePayeeStatus(invite, identity);
  if (app.phase === 'booting' || (invite && status.loading)) return <Loading />;
  if (!invite) return <BadLink />;
  if (status.payment) return <Navigate to={`/pay/${encodeURIComponent(id)}/paid${location.search}`} replace />;
  if (!status.chain?.registered) return <Navigate to={`/pay/${encodeURIComponent(id)}${location.search}`} replace />;

  const inv = invite.invoice;
  const reg = status.history[status.history.length - 1];
  const held = invite.local && inv.status === 'held';
  const rejected = invite.local && inv.status === 'rejected';
  const steps: { title: string; sub?: string; state: StepState }[] = [
    { title: 'You signed your wallet', sub: `${short(status.chain.payoutWallet!)}${reg ? ` · ${app.fmt.relative(reg.at)}` : ''}`, state: 'done' },
    { title: 'Lanner AI is checking', sub: held ? HOLD_LINE[inv.hold!.reason].line : rejected ? 'Not approved' : invite.local && inv.status === 'ready' ? 'Routine, paying next' : 'Being checked', state: held || rejected ? 'done' : 'wait' },
    { title: rejected ? 'Not approved' : 'Waiting for approval', sub: rejected ? `${invite.business} rejected this invoice` : held ? 'A person is deciding' : undefined, state: held ? 'wait' : 'todo' },
    { title: 'Paid', state: 'todo' },
  ];
  const chip = rejected ? 'Not approved' : held ? 'Waiting for approval' : 'Being checked';

  const [whole, cents] = app.fmt.amount(inv.amount).split('.');
  const payTo = status.chain.payoutWallet!;
  return (
    <div className="screen py">
      <div className="py-bar">
        <IconButton icon="back" label="Back" onClick={() => nav(`/pay/${encodeURIComponent(id)}${location.search}`)} />
        <span className="py-pill">Wallet signed</span>
      </div>
      <div className="py-hero">
        <div><div className="k">From {invite.business}</div><div className="py-fig num">{whole}{cents !== undefined && <small>.{cents}</small>}</div></div>
        <Art name="success-registered" width={92} />
      </div>
      <div className="py-card"><Stepper steps={steps.map((s, n) => ({ ...s, n: n + 1 }))} /></div>
      {identity && <PendingChange invite={invite} status={status} identity={identity} />}
      {identity && <PqConfirm payee={identity} payoutWallet={payTo} nonce={status.chain.nonce} />}
      <button className="py-chip" aria-label={`${chip}. Pays to your wallet: ${payTo}. Copy address`} onClick={() => navigator.clipboard?.writeText(payTo).catch(() => undefined)}>
        <span className="ring"><span><WalletFace seed={payTo} size="100%" /></span></span>
        <span><small>Pays to your wallet</small><span className="mono" style={{ wordBreak: 'break-all' }}>{payTo}</span></span>
      </button>
      <p className="py-note">This page updates when the payment lands.</p>
      {invite.local && <p className="t-lbl" style={{ textAlign: 'center', marginTop: 10 }}><Link to={`/invoices/${inv.id}`} className="linkish">Demo: open this as {invite.business}</Link></p>}
      <div style={{ height: 24 }} />
    </div>
  );
}

export function Paid() {
  const { id = '' } = useParams();
  const app = useApp();
  const invite = useInvite(id);
  const nav = useNavigate();
  const identity = invite ? invite.invoice.payee ?? (app.account && !sameAddress(app.account, invite.owner) ? app.account : null) : null;
  const status = usePayeeStatus(invite, identity);
  if (app.phase === 'booting' || status.loading) return <Loading />;
  if (!invite) return <BadLink />;
  const p = status.payment;
  if (!p) return <Navigate to={`/pay/${encodeURIComponent(id)}/status${location.search}`} replace />;
  const [whole, cents] = app.fmt.amount(p.amount).split('.');
  return (
    <div className="screen has-foot py-paid">
      <div className="pad"><IconButton icon="back" label="Back" onClick={() => { if ((window.history.state?.idx ?? 0) > 0) nav(-1); else nav('/welcome'); }} /></div>
      <div className="art"><Art name="success-paid" width={240} float /></div>
      <div className="mid">
        <div className="k">You received</div>
        <div className="py-fig num">{whole}{cents !== undefined && <small>.{cents}</small>}</div>
        <div className="from">from {invite.business}, {app.fmt.relative(p.at)}</div>
      </div>
      <div className="foot">
        <button className="py-paidchip" aria-label={`Paid to your wallet: ${p.wallet}. Copy address`} onClick={() => navigator.clipboard?.writeText(p.wallet).catch(() => undefined)}>
          <span className="face"><WalletFace seed={p.wallet} size="100%" /></span>
          <span><small>Paid to your wallet</small><span className="mono">{short(p.wallet, 8, 6)}</span></span>
        </button>
        <Button variant="ink" onClick={() => nav(`/receipt/${p.txHash}`)}>View receipt</Button>
      </div>
    </div>
  );
}
