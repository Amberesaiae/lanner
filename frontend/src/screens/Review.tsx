import { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Avatar, Button, Group, IconButton } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { WalletBlock, WalletPair, plain } from '../ui/wallet';
import { ConfirmSheet, CustodySheet, InviteLinkSheet, PaySheet } from './Sheets';
import { LimitsSheet } from './LimitsSheet';
import { Loading, useToast } from '../ui/shell';
import { useApp } from '../state/app';
import { invoiceById } from '../state/selectors';
import { reviewModel } from '../state/review';
import { dayShort } from '../domain/format';
import type { HoldReason } from '../domain/types';

/** The illustration that shows what went wrong. Only the look-alike pair carries meaning on its own, so only it has alt text. */
const REASON_ART: Partial<Record<HoldReason, { name: string; w: number; alt: string }>> = {
  'wallet-mismatch': { name: 'lookalike-pair', w: 180, alt: 'Two wallet addresses that look the same but differ in the middle' },
  'recent-change': { name: 'rotate-wallet', w: 120, alt: '' },
  'recovery-pending': { name: 'recovery-lock', w: 120, alt: '' },
  funds: { name: 'allowance-tap', w: 120, alt: '' },
  'agent-inactive': { name: 'agent-paused', w: 110, alt: '' },
};

/** The hero screen: verdict → evidence → action. What it says depends on why the agent stopped. */
export function Review() {
  const { id = '' } = useParams();
  const { snapshot, view, fmt, actions, phase } = useApp();
  const nav = useNavigate();
  const toast = useToast();
  const [sheet, setSheet] = useState<null | 'pay' | 'reject' | 'custody' | 'link' | 'limits'>(null);

  if (phase === 'booting' || !view) return <Loading />;
  const inv = invoiceById(snapshot, id);
  if (!inv) return <Navigate to="/invoices" replace />;
  if (inv.status === 'paid' && inv.paid) return <Navigate to={`/receipt/${inv.paid.txHash}`} replace />;

  const held = inv.status === 'held';
  const m = reviewModel(inv, view, fmt);
  const pv = inv.payee ? view.payees[inv.payee.toLowerCase()] : undefined;
  const registeredWallet = pv?.chain.payoutWallet ?? null;
  const who = inv.payeeName.split(/\s+/)[0]!;

  const primary = async () => {
    switch (m.primary.action) {
      case 'ask-confirm': await actions.askToConfirm(inv.id); setSheet('link'); break;
      case 'pay': setSheet('pay'); break;
      case 'raise-limits': setSheet('limits'); break;
      case 'resume': try { await actions.resume(); toast.say('Payments resumed'); } catch (e) { toast.fail(e); } break;
      default: break;
    }
  };
  const secondary = (a: 'pay-registered' | 'reject') => (a === 'reject' ? setSheet('reject') : setSheet('pay'));

  return (
    <div className="screen has-foot">
      <div className="pad" style={{ display: 'grid', gridTemplateColumns: '44px 1fr 44px', alignItems: 'center' }}>
        <IconButton icon="back" label="Back to invoices" onClick={() => nav('/invoices')} />
        <div style={{ textAlign: 'center', font: '600 15px var(--f-app)' }}>Review payment</div>
        <span />
      </div>

      {held && m.reason && REASON_ART[m.reason] && (
        <div className="pad" style={{ marginTop: 14 }}>
          <img className="art" src={`/art/${REASON_ART[m.reason]!.name}.png`} alt={REASON_ART[m.reason]!.alt} width={REASON_ART[m.reason]!.w} style={{ display: 'block' }} />
        </div>
      )}
      <div className="pad" style={{ marginTop: 20 }}>
        <h1 className="t-title" style={{ fontSize: 38, lineHeight: 1 }}>{held ? <>{m.headline[0]}{m.headline[1] && <>{' '}<br />{m.headline[1]}</>}</> : inv.status === 'rejected' ? 'You rejected this invoice' : 'Waiting for the payee'}</h1>
        <p className="t-body" style={{ marginTop: 10 }}>{held ? m.sub : 'Nothing has been sent.'}</p>
      </div>

      <div className="pad" style={{ marginTop: 18 }}>
        <Group flush style={{ padding: '0 16px' }}>
          <div className="li" style={{ minHeight: 62, padding: '9px 0' }}>
            <Avatar name={inv.payeeName} />
            <div><div className="n">{inv.payeeName}</div><div className="s">{inv.id} · {inv.memo}</div></div>
            <div className="a num">{fmt.amount(inv.amount)}<small>due {dayShort(inv.dueAt)}</small></div>
          </div>
        </Group>
      </div>

      {held && m.wallets && (
        <div className="pad" style={{ marginTop: 12 }}>
          {m.wallets.kind === 'pair' ? (
            <WalletPair labels={m.wallets.titles}
              onFile={{ address: m.wallets.onFile.address, who: m.wallets.onFile.label, tag: m.wallets.tags[0] }}
              onInvoice={{ address: m.wallets.other.address, signed: m.wallets.other.signed, who: m.wallets.other.label, tag: m.wallets.tags[1] }} />
          ) : (
            <WalletBlock wide tone="signed" label={m.wallets.label} tag="Registered" who={`${inv.payeeName} · ${fmt.relative(pv?.history[0]?.at ?? view.chainNow)}`} chars={plain(m.wallets.address)} foot="The only wallet this payment can reach" />
          )}
        </div>
      )}

      {held && (
        <div className="pad" style={{ marginTop: 12 }}>
          <Group flush style={{ padding: '2px 18px' }}>
            {m.checks.map((c) => (
              <div key={c.label} className={`chk ${c.ok ? '' : 'no'}`}><Icon name={c.ok ? 'tick' : 'warn'} size={20} />{c.label}<b>{c.value}</b></div>
            ))}
          </Group>
          <button className="linkish" style={{ marginTop: 12, width: '100%' }} onClick={() => setSheet('custody')}>Why only the payee can change the wallet</button>
        </div>
      )}

      <div className="foot">
        {held && (
          <>
            <Button disabled={m.primary.action === 'wait'} onClick={primary}>{m.primary.label}</Button>
            {m.secondary.map((s) => <Button key={s.label} variant="ghost" size="md" onClick={() => secondary(s.action)}>{s.label}</Button>)}
          </>
        )}
        {!held && <Button variant="ink" onClick={() => nav('/invoices')}>Back to invoices</Button>}
      </div>

      {sheet === 'pay' && registeredWallet && (
        <PaySheet invoiceId={inv.id} expectedWallet={registeredWallet} amountLabel={fmt.amount(inv.amount)} who={who}
          onClose={() => setSheet(null)}
          onPaid={(hash) => { toast.say(`Paid ${inv.payeeName}`); nav(`/receipt/${hash}`, { replace: true }); }} />
      )}
      {sheet === 'reject' && <ConfirmSheet title={`Reject ${inv.id}?`} body={`Nothing is sent. ${inv.payeeName} isn’t notified automatically, so let them know.`} action="Reject invoice" onClose={() => setSheet(null)} onConfirm={async () => { await actions.reject(inv.id); toast.say('Invoice rejected'); nav('/invoices'); }} />}
      {sheet === 'custody' && <CustodySheet wallet={registeredWallet} onClose={() => setSheet(null)} />}
      {sheet === 'link' && <InviteLinkSheet id={inv.id} title={`Ask ${who} to confirm`} body={`Send ${who} this link. They sign in with the wallet they registered and confirm the new one, or ignore it.`} onClose={() => setSheet(null)} />}
      {sheet === 'limits' && <LimitsSheet onClose={() => setSheet(null)} focus={m.reason === 'funds' ? 'allowance' : 'limits'} onSigned={() => toast.say('Limits signed')} />}
    </div>
  );
}
