import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar, Group, IconButton, SectionHeader } from '../ui/primitives';
import { Icon, type IconName } from '../ui/Icon';
import { AgentFab, useToast } from '../ui/shell';
import { selectors, useStore } from '../state/store';
import { describe } from '../lib/present';
import { money, short, whole } from '../lib/format';
import { PayeesSheet, RequestSheet } from './Sheets';

export function InvoiceRow({ id }: { id: string }) {
  const { state } = useStore();
  const toast = useToast();
  const inv = selectors.invoice(state, id)!;
  const payee = selectors.payee(state, inv.payeeId)!;
  const d = describe(inv, payee);
  const to = inv.status === 'held' ? `/invoices/${inv.id}` : inv.status === 'paid' ? `/receipt/${inv.id}` : null;
  const body = (
    <>
      <Avatar name={payee.name} verify={d.verify} />
      <div>
        <div className="n">{payee.name}</div>
        <div className={`s ${d.tone}`}>{d.line}</div>
      </div>
      <div className="a num">{money(inv.amount)}<small>{d.note}</small></div>
    </>
  );
  if (to) return <Link to={to} className="li">{body}</Link>;
  return (
    <button
      className="li"
      onClick={async () => {
        const ok = await navigator.clipboard?.writeText(`${window.location.origin}/pay/${inv.id}`).then(() => true, () => false);
        toast(ok ? `Link for ${inv.id} copied` : `Send ${window.location.origin}/pay/${inv.id}`);
      }}
    >
      {body}
    </button>
  );
}

function Quick({ icon, label, main, onClick }: { icon: IconName; label: string; main?: boolean; onClick: () => void }) {
  return (
    <button className={`qa ${main ? 'main' : ''}`} onClick={onClick}>
      <b><Icon name={icon} size={20} /></b>
      {label}
    </button>
  );
}

export function Home() {
  const { state, setPaused } = useStore();
  const nav = useNavigate();
  const toast = useToast();
  const [sheet, setSheet] = useState<'request' | 'payees' | null>(null);
  const needs = selectors.needsYou(state);
  const spent = selectors.spentToday(state);
  const cap = state.agent.limits?.perDay ?? 0;
  const pct = cap ? Math.min(100, (spent / cap) * 100) : 0;
  const status = state.agent.revoked ? 'Agent revoked' : state.agent.paused ? 'Agent paused' : 'Agent active';

  return (
    <div className="screen has-tabs" style={{ paddingBottom: 'calc(var(--tab-h) + 104px)' }}>
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Avatar name={state.business.name} />
          <div>
            <div style={{ font: '700 16px var(--f-app)' }}>{state.business.name}</div>
            <div className="t-lbl" style={{ marginTop: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
              <i style={{ width: 7, height: 7, borderRadius: '50%', background: state.agent.paused || state.agent.revoked ? 'var(--marigold)' : '#2dbe60' }} />
              {status}
            </div>
          </div>
        </div>
        <IconButton icon="bell" label="Notifications" onClick={() => toast(needs.length ? `${needs.length} payment${needs.length > 1 ? 's' : ''} need you` : 'You’re all caught up')} />
      </div>

      <div className="pad" style={{ marginTop: 16 }}>
        <div className="band" style={{ padding: 22 }}>
          <div className="band-k">
            tUSD8 balance
            {state.business.wallet && <span className="chip on-dark"><Icon name="wallet" size={13} />{short(state.business.wallet)}</span>}
          </div>
          <div className="band-v big num">{money(state.balance)}</div>
          <div className="qa-row">
            <Quick main icon="add" label="Request" onClick={() => setSheet('request')} />
            <Quick icon="send" label="Pay" onClick={() => nav(needs[0] ? `/invoices/${needs[0].id}` : '/invoices')} />
            <Quick icon="people" label="Payees" onClick={() => setSheet('payees')} />
            <Quick icon="pause" label={state.agent.paused ? 'Resume' : 'Pause'} onClick={() => { setPaused(!state.agent.paused); toast(state.agent.paused ? 'Agent resumed' : 'Agent paused. Every payment now needs a person.'); }} />
          </div>
        </div>
      </div>

      <SectionHeader meta={needs.length ? `${needs.length} invoice${needs.length > 1 ? 's' : ''}` : undefined}>Needs you</SectionHeader>
      <Group>
        {needs.length ? needs.map((i) => <InvoiceRow key={i.id} id={i.id} />) : (
          <div className="li nogrid" style={{ minHeight: 64 }}>
            <div className="t-body">Nothing needs you. Your agent is handling it.</div>
            <Icon name="tick" size={20} />
          </div>
        )}
      </Group>

      <SectionHeader meta="Resets at midnight">Agent today</SectionHeader>
      <div className="grp" style={{ padding: '16px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ font: '700 15px var(--f-app)' }}>Spent</span>
          <span className="num t-lbl" style={{ fontSize: 13 }}><b style={{ color: 'var(--ink)', fontSize: 15 }}>{whole(spent)}</b>{cap ? ` of ${whole(cap)}` : ''}</span>
        </div>
        <div style={{ height: 10, borderRadius: 5, background: 'var(--mist2)', overflow: 'hidden', marginTop: 12 }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Agent spend today">
          <div style={{ width: `${pct}%`, height: '100%', background: 'var(--lime)', borderRadius: 5, transition: 'width .4s' }} />
        </div>
      </div>
      <AgentFab />
      {sheet === 'request' && <RequestSheet onClose={() => setSheet(null)} />}
      {sheet === 'payees' && <PayeesSheet onClose={() => setSheet(null)} />}
    </div>
  );
}
