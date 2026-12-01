import { useState } from 'react';
import { Button, Chip, Group, IconButton } from '../ui/primitives';
import { Icon, type IconName } from '../ui/Icon';
import { WalletChip } from '../ui/wallet';
import { ConfirmSheet } from './Sheets';
import { LimitsSheet } from './LimitsSheet';
import { Loading, useToast } from '../ui/shell';
import { useApp } from '../state/app';
import { needsYou, paidThisWeek } from '../state/selectors';
import { dayShort, short } from '../domain/format';

const ether = (wei: bigint) => (Number(wei) / 1e18).toLocaleString('en-US', { maximumFractionDigits: 4 });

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
  const { snapshot, view, fmt, actions, services, now, phase } = useApp();
  const toast = useToast();
  const [limits, setLimits] = useState<null | 'limits' | 'allowance'>(null);
  const [revoke, setRevoke] = useState(false);
  if (phase === 'booting' || !view) return <Loading />;

  const i = view.intent;
  const held = needsYou(snapshot).length;
  const status = !i ? 'No limits' : view.paused ? 'Paused' : now > i.expiry ? 'Expired' : 'Active';
  const gasLow = view.agentGas !== null && !!services.agentGas && view.agentGas < services.agentGas.min;
  const run = async (f: () => Promise<unknown>, ok: string) => { try { await f(); toast.say(ok); } catch (e) { toast.fail(e); } };

  return (
    <div className="screen has-foot" style={{ paddingBottom: 'calc(var(--tab-h) + 150px)' }}>
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 className="t-title">Agent</h1>
        <IconButton icon="bell" label="Notifications" onClick={() => toast.say(held ? `${held} payment${held > 1 ? 's' : ''} held for you` : 'No alerts')} />
      </div>
      <div className="pad" style={{ marginTop: 16 }}>
        <div className="band" style={{ display: 'flex', gap: 16, alignItems: 'center', padding: '18px 20px' }}>
          <img src={`/art/${status === 'Active' ? 'agent' : status === 'Paused' ? 'agent-paused' : status === 'Expired' ? 'agent-expired' : 'agent-revoked'}.png`} alt="" width={88} style={{ display: 'block' }} />
          <div>
            <div style={{ font: '800 20px var(--f-disp)', letterSpacing: '-.02em' }}>Payables agent</div>
            <div className="mono" style={{ color: 'var(--mist)', marginTop: 4, fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <img src={`/art/${view.agentId !== null ? 'identity-badge' : 'identity-badge-empty'}.png`} alt="" width={22} height={22} />
              {view.agentId !== null ? `Identity #${view.agentId}` : 'No identity yet'}
            </div>
            <div style={{ marginTop: 10 }}><Chip tone={status === 'Active' ? 'lime' : 'hold'}>{status}</Chip></div>
          </div>
        </div>
      </div>
      {snapshot.agentAddress && <div className="pad" style={{ marginTop: 12 }}><WalletChip label="Agent wallet" address={snapshot.agentAddress} display={short(snapshot.agentAddress, 8, 6)} /></div>}
      {view.agentGas !== null && services.agentGas && (
        <div className="pad" style={{ marginTop: 12 }}>
          <Group flush style={{ padding: '2px 16px' }}>
            <div className={`chk ${gasLow ? 'no' : ''}`}><Icon name={gasLow ? 'warn' : 'tick'} size={20} />Gas for fees<b className="num">{ether(view.agentGas)} {services.config.network.nativeSymbol}</b></div>
          </Group>
          <p className="t-small" style={{ marginTop: 8 }}>{gasLow ? 'Your agent pays its own network fees. It waits for you until you top it up.' : 'This browser holds your agent’s key. It can only pay inside the limits below.'}</p>
          {gasLow && <div style={{ marginTop: 10 }}><Button variant="ink" size="md" onClick={() => run(actions.fundAgent, 'Agent topped up')}>Send it {ether(services.agentGas.topUp)} {services.config.network.nativeSymbol}</Button></div>}
        </div>
      )}
      {view.agentId === null && view.agentHere && !gasLow && (
        <div className="pad" style={{ marginTop: 10 }}><Button variant="mist" size="md" onClick={() => run(actions.registerAgentIdentity, 'Agent identity registered')}>Register the agent’s identity</Button></div>
      )}
      <div className="pad" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
        <div className="card" style={{ padding: '16px 18px' }}><div className="t-lbl">Paid this week</div><div className="num" style={{ font: '800 34px/1 var(--f-disp)', letterSpacing: '-.03em', marginTop: 8 }}>{paidThisWeek(snapshot, now)}</div></div>
        <div className="card" style={{ padding: '16px 18px' }}><div className="t-lbl">Held for you</div><div className="num" style={{ font: '800 34px/1 var(--f-disp)', letterSpacing: '-.03em', marginTop: 8, color: held ? '#b57900' : undefined }}>{held}</div></div>
      </div>
      <div className="sh"><span>Spending limits</span><em>{i ? `Until ${dayShort(i.expiry)}` : 'Not set'}</em></div>
      <div className="grp" style={{ padding: '2px 16px' }}>
        <LimitRow icon="invoices" label="Per invoice" value={i ? fmt.whole(i.maxPerInvoice) : 'Set'} onClick={() => setLimits('limits')} />
        <LimitRow icon="clock" label="Per day" value={i ? fmt.whole(i.maxPerDay) : 'Set'} onClick={() => setLimits('limits')} />
        <LimitRow icon="wallet" label="Allowance" value={fmt.whole(view.allowance)} onClick={() => setLimits('allowance')} />
        <LimitRow icon="calendar" label="Expires" value={i ? dayShort(i.expiry) : 'Set'} onClick={() => setLimits('limits')} />
      </div>
      <div className="foot" style={{ bottom: 'var(--tab-h)', gridTemplateColumns: '1fr 1fr', paddingBottom: 14 }}>
        {!i ? (
          <Button style={{ gridColumn: '1 / -1' }} onClick={() => setLimits('limits')}>Sign new limits</Button>
        ) : (
          <>
            <Button variant="ink" icon="pause" onClick={() => run(view.paused ? actions.resume : actions.pause, view.paused ? 'Payments resumed' : 'Paused. Every payment now needs a person.')}>{view.paused ? 'Resume' : 'Pause'}</Button>
            <Button variant="mist" onClick={() => setRevoke(true)}>Revoke</Button>
          </>
        )}
      </div>
      {limits && <LimitsSheet focus={limits} onClose={() => setLimits(null)} onSigned={() => toast.say('Limits signed')} />}
      {revoke && <ConfirmSheet title="Revoke your agent?" body="It can no longer pay anything. You can sign new limits whenever you’re ready." action="Revoke agent" onClose={() => setRevoke(false)} onConfirm={async () => { await actions.revoke(); toast.say('Agent revoked'); }} />}
    </div>
  );
}
