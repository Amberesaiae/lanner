import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Avatar, Group, SectionHeader } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { Loading, useToast } from '../ui/shell';
import { useApp } from '../state/app';
import { needsYou, paidInvoices } from '../state/selectors';
import { WalletFace } from '../ui/WalletFace';
import { deriveNotices } from '../domain/notices';
import { invoiceLine } from '../domain/copy';
import { short } from '../domain/format';
import { PayeesSheet, RequestSheet } from './Sheets';
import type { Invoice } from '../domain/types';

export function InvoiceRow({ invoice, to, onClick }: { invoice: Invoice; to?: string; onClick?: () => void }) {
  const { fmt } = useApp();
  const { line, tone } = invoiceLine(invoice);
  const verify = invoice.status === 'paid' ? 'signed' : invoice.status === 'held' ? (tone === 'hold' ? 'hold' : 'new') : invoice.status === 'awaiting-payee' && invoice.confirmationRequested ? 'new' : 'none';
  const note = invoice.status === 'paid' && invoice.paid ? fmt.relative(invoice.paid.at) : fmt.due(invoice.dueAt);
  const dest = to ?? (invoice.status === 'held' ? `/invoices/${invoice.id}` : invoice.status === 'paid' && invoice.paid ? `/receipt/${invoice.paid.txHash}` : null);
  const body = (
    <>
      <Avatar name={invoice.payeeName} verify={verify} wallet={invoice.claimedWallet ?? invoice.payee ?? invoice.paid?.wallet} />
      <div>
        <div className="n">{invoice.payeeName}</div>
        <div className={`s ${tone === 'hold' ? 'hold' : tone === 'new' ? 'new' : ''}`}>{invoice.status === 'paid' && invoice.paid ? `${short(invoice.paid.wallet)} · ${invoice.paid.by === 'agent' ? 'by agent' : 'by you'}` : line}</div>
      </div>
      <div className="a num">{fmt.amount(invoice.amount)}<small>{note}</small></div>
    </>
  );
  if (onClick) return <button className="li" onClick={onClick}>{body}</button>;
  return dest ? <Link to={dest} className="li">{body}</Link> : <div className="li">{body}</div>;
}

const CELLS = 20;

export function Home() {
  const { snapshot, view, actions, fmt, account, phase, services } = useApp();
  const nav = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [sheet, setSheet] = useState<'request' | 'payees' | null>(params.get('sheet') === 'payees' ? 'payees' : null);
  if (phase === 'booting' || !view) return <Loading />;

  const needs = needsYou(snapshot);
  const recent = paidInvoices(snapshot).slice(0, 3);
  const notices = deriveNotices(view, fmt, { agentGasMin: services.agentGas?.min ?? null, nativeSymbol: services.config.network.nativeSymbol });
  const cap = view.intent?.maxPerDay ?? 0n;
  const left = cap > view.spentToday ? cap - view.spentToday : 0n;
  const usedCells = cap > 0n ? Math.min(CELLS, Math.round(Number((view.spentToday * 10_000n) / cap) / 10_000 * CELLS)) : 0;
  const signedWallets = Object.values(view.payees).filter((p) => p?.chain.payoutWallet).length;
  const gasLow = view.agentGas !== null && services.agentGas !== null && view.agentGas < services.agentGas.min;
  const status = !view.intent ? 'No agent limits' : view.paused ? 'Agent paused' : view.chainNow > view.intent.expiry ? 'Limits expired' : gasLow ? 'Agent out of gas' : !view.agentHere ? 'Agent not here' : 'Agent active';
  const [whole, cents] = fmt.amount(view.balance).split('.');
  const closeSheet = () => { setSheet(null); if (params.has('sheet')) setParams({}, { replace: true }); };
  const pause = async () => {
    try {
      if (view.paused) { await actions.resume(); toast.say('Payments resumed'); return; }
      await actions.pause();
      toast.rich({ title: 'Lanner AI paused', sub: 'Every payment now needs a person.', icon: 'pause', action: { label: 'Resume', onClick: () => { void actions.resume().then(() => toast.say('Payments resumed')); } } });
    } catch (e) { toast.fail(e); }
  };

  return (
    <div className="screen has-tabs" style={{ paddingBottom: 'calc(var(--tab-h) + 28px)' }}>
      <div className="pad home-head">
        <Avatar name={snapshot.businessName ?? ''} wallet={account} size="xl" />
        <div className="who">
          <h1>{snapshot.businessName}</h1>
          {account && <button className="addr" aria-label={`Copy wallet address ${account}`} onClick={() => navigator.clipboard?.writeText(account).catch(() => undefined)}><Icon name="wallet" size={12} />{short(account)}</button>}
        </div>
        <span className="net"><i className={status === 'Agent active' ? 'on' : ''} />{status}</span>
      </div>

      <div className="pad" style={{ marginTop: 18 }}>
        <div className="vault">
          <div className="vault-k"><span>Vault balance</span><span className="mono">{fmt.symbol}</span></div>
          <div className="vault-v num">{whole}{cents !== undefined && <small>.{cents}</small>}</div>
          <div className="vault-lock"><Icon name="shield" size={16} />Pays only to <b>{signedWallets} payee-signed wallet{signedWallets === 1 ? '' : 's'}</b></div>
          <div className="allow">
            {view.intent ? (
              <>
                <div className="allow-row">
                  <div><span>Lanner AI can still spend today</span><b className="num">{fmt.whole(left)}</b></div>
                  <em>{fmt.amount(view.spentToday)} of {fmt.whole(cap)} used</em>
                </div>
                <div className="cells" role="progressbar" aria-valuenow={usedCells} aria-valuemin={0} aria-valuemax={CELLS} aria-label="Agent spend today">
                  {Array.from({ length: CELLS }, (_, i) => <i key={i} className={i < usedCells ? 'used' : ''} />)}
                </div>
                <div className="allow-foot">Cap enforced on-chain · resets at midnight UTC</div>
              </>
            ) : (
              <div className="allow-row"><div><span>Lanner AI has no limits yet</span><Link to="/agent" className="linkish">Sign limits</Link></div></div>
            )}
          </div>
          <div className="vault-actions">
            <button className="vb-main" onClick={() => setSheet('request')}>Request payment</button>
            <button className="vb-ghost" onClick={() => nav(needs[0] ? `/invoices/${needs[0].id}` : '/invoices')}>Pay</button>
          </div>
        </div>
      </div>

      {notices.length > 0 && <div style={{ marginTop: 14 }}>{notices.map((n) => (
        <div key={n.id} className={`notice ${n.tone === 'info' ? 'info' : ''}`}>
          <div><b>{n.title}</b><span>{n.body}</span></div>
          <Link to={n.action.to}>{n.action.label}</Link>
        </div>
      ))}</div>}

      <SectionHeader meta={needs.length ? <span className="held-count">{needs.length} held</span> : undefined}>Needs your signature</SectionHeader>
      {needs.length ? <Group>{needs.map((i) => <InvoiceRow key={i.id} invoice={i} />)}</Group> : (
        <div className="pad"><div className="clear">
          <div className="faces">{recent.length ? recent.map((i) => <span key={i.id}><WalletFace seed={i.paid?.wallet ?? i.payeeName} size={52} mood="happy" /></span>) : <span><WalletFace seed={snapshot.businessName ?? 'lanner'} size={52} mood="happy" /></span>}</div>
          <h2>You’re all caught up.</h2>
          <p>Nothing needs you. Lanner AI is handling it, and every payment goes to a wallet the payee signed.</p>
        </div></div>
      )}

      <div className="pad" style={{ marginTop: 22 }}>
        <div className="aicard">
          <div className="aic-top">
            <span className="mascot"><img src="/art/lanner-falcon.png" alt="" /></span>
            <div><b>Lanner AI {view.paused ? 'is paused' : gasLow ? 'is out of gas' : needs.length ? `held ${needs.length} for you` : 'is on watch'}</b><small>{view.agentId !== null ? `ERC-8004 #${view.agentId}` : 'No identity yet'}{view.intent ? ` · up to ${fmt.whole(view.intent.maxPerInvoice)} per invoice` : ''}</small></div>
          </div>
          {view.intent && <button className="aic-pause" onClick={pause}>{view.paused ? 'Resume Lanner AI' : 'Pause Lanner AI'}</button>}
        </div>
      </div>

      {recent.length > 0 && (
        <>
          <SectionHeader meta={<Link to="/receipts" className="linkish">All receipts</Link>}>On-chain tape</SectionHeader>
          <div className="pad tape">
            {recent.map((i) => (
              <Link key={i.id} to={`/receipt/${i.paid!.txHash}`} className="tp">
                <span className="tf"><WalletFace seed={i.paid!.wallet} size={36} /></span>
                <span className="tn"><b>{i.payeeName}</b><small>Paid by {i.paid!.by === 'agent' ? 'Lanner AI' : 'you'} · {fmt.relative(i.paid!.at)}</small></span>
                <span className="ta"><b className="num">−{fmt.amount(i.amount)}</b><small className="mono">{short(i.paid!.txHash, 4, 3)} ↗</small></span>
              </Link>
            ))}
          </div>
        </>
      )}

      {sheet === 'request' && <RequestSheet onClose={closeSheet} />}
      {sheet === 'payees' && <PayeesSheet onClose={closeSheet} />}
    </div>
  );
}
