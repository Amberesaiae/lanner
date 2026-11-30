import { useState } from 'react';
import { Chip, IconButton, Button } from '../ui/primitives';
import { Icon, type IconName } from '../ui/Icon';
import { WalletChip } from '../ui/wallet';
import { ConfirmSheet } from './Sheets';
import { LimitsSheet } from './LimitsSheet';
import { selectors, useStore } from '../state/store';
import { useToast } from '../ui/shell';
import { dayShort, whole } from '../lib/format';

function LimitRow({ icon, label, value, onClick }: { icon: IconName; label: string; value: string; onClick: () => void }) {
  return (
    <button className="lr" onClick={onClick}>
      <span className="ic2"><Icon name={icon} size={20} /></span>
      <span>{label}</span>
      <span className="v"><b className="num">{value}</b><Icon name="chev" size={16} /></span>
    </button>
  );
}

export function Agent() {
  const { state, setPaused, revokeAgent } = useStore();
  const toast = useToast();
  const [limits, setLimits] = useState(false);
  const [revoke, setRevoke] = useState(false);
  const a = state.agent;
  const held = selectors.needsYou(state).length;
  const status = a.revoked ? 'Revoked' : a.paused ? 'Paused' : 'Active';

  return (
    <div className="screen has-foot" style={{ paddingBottom: 'calc(var(--tab-h) + 150px)' }}>
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 className="t-title">Agent</h1>
        <IconButton icon="bell" label="Notifications" onClick={() => toast(held ? `${held} payment${held > 1 ? 's' : ''} held for you` : 'No alerts')} />
      </div>
      <div className="pad" style={{ marginTop: 16 }}>
        <div className="band" style={{ display: 'flex', gap: 16, alignItems: 'center', padding: '18px 20px' }}>
          <img src="/art/agent.png" alt="" width={88} style={{ display: 'block' }} />
          <div>
            <div style={{ font: '800 20px var(--f-disp)', letterSpacing: '-.02em' }}>Payables agent</div>
            <div className="mono" style={{ color: 'var(--mist)', marginTop: 4, fontSize: 12.5 }}>ERC-8004 · #{a.agentId ?? '—'}</div>
            <div style={{ marginTop: 10 }}><Chip tone={a.revoked || a.paused ? 'hold' : 'lime'}>{status}</Chip></div>
          </div>
        </div>
      </div>
      {a.wallet && <div className="pad" style={{ marginTop: 12 }}><WalletChip label={`Agent wallet · ERC-8004 #${a.agentId}`} address={a.wallet} /></div>}
      <div className="pad" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
        <div className="card" style={{ padding: '16px 18px' }}><div className="t-lbl">Paid this week</div><div className="num" style={{ font: '800 34px/1 var(--f-disp)', letterSpacing: '-.03em', marginTop: 8 }}>{selectors.paidThisWeek(state)}</div></div>
        <div className="card" style={{ padding: '16px 18px' }}><div className="t-lbl">Held for you</div><div className="num" style={{ font: '800 34px/1 var(--f-disp)', letterSpacing: '-.03em', marginTop: 8, color: held ? '#b57900' : undefined }}>{held}</div></div>
      </div>
      <div className="sh"><span>Spending limits</span><em>{a.limits ? `Until ${dayShort(a.limits.expiry)}` : 'Not set'}</em></div>
      <div className="grp" style={{ padding: '2px 16px' }}>
        <LimitRow icon="invoices" label="Per invoice" value={a.limits ? whole(a.limits.perInvoice) : 'Set'} onClick={() => setLimits(true)} />
        <LimitRow icon="clock" label="Per day" value={a.limits ? whole(a.limits.perDay) : 'Set'} onClick={() => setLimits(true)} />
        <LimitRow icon="calendar" label="Expires" value={a.limits ? dayShort(a.limits.expiry) : 'Set'} onClick={() => setLimits(true)} />
      </div>
      <div className="foot" style={{ bottom: 'var(--tab-h)', gridTemplateColumns: '1fr 1fr', paddingBottom: 14 }}>
        {a.revoked ? (
          <Button style={{ gridColumn: '1 / -1' }} onClick={() => setLimits(true)}>Sign new limits</Button>
        ) : (
          <>
            <Button variant="ink" icon="pause" onClick={() => { setPaused(!a.paused); toast(a.paused ? 'Agent resumed' : 'Agent paused. Every payment now needs a person.'); }}>{a.paused ? 'Resume' : 'Pause'}</Button>
            <Button variant="mist" onClick={() => setRevoke(true)}>Revoke</Button>
          </>
        )}
      </div>
      {limits && <LimitsSheet onClose={() => setLimits(false)} onSigned={() => toast('New limits signed')} />}
      {revoke && <ConfirmSheet title="Revoke your agent?" body="It can no longer pay anything. You can sign new limits whenever you’re ready." action="Revoke agent" onClose={() => setRevoke(false)} onConfirm={() => { revokeAgent(); setRevoke(false); toast('Agent revoked'); }} />}
    </div>
  );
}
