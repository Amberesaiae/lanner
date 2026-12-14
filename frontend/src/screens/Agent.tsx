import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Chip, IconButton } from '../ui/primitives';
import { Icon, type IconName } from '../ui/Icon';
import { WalletChip } from '../ui/wallet';
import { WalletFace } from '../ui/WalletFace';
import { ConfirmSheet } from './Sheets';
import { LimitsSheet } from './LimitsSheet';
import { Loading, useToast } from '../ui/shell';
import { ThemeToggle } from '../ui/ThemeToggle';
import { useApp } from '../state/app';
import { needsYou, paidInvoices, paidThisWeek } from '../state/selectors';
import { HOLD_LINE } from '../domain/copy';
import { dayShort, short } from '../domain/format';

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
  const [intake, setIntake] = useState<'on' | 'off' | null>(null);
  useEffect(() => {
    let live = true;
    fetch('/api/agent/status').then((r) => (r.ok ? r.json() : null)).then((d) => { if (live && d) setIntake(d.intake?.configured ? 'on' : 'off'); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  if (phase === 'booting' || !view) return <Loading />;

  const i = view.intent;
  const held = needsYou(snapshot).length;
  const agentAddress = snapshot.agentAddress ?? i?.agent ?? null;
  const gasLow = view.agentGas !== null && services.agentGas !== null && view.agentGas < services.agentGas.min;
  const ether = (wei: bigint) => (Number(wei) / 1e18).toLocaleString('en-US', { maximumFractionDigits: 4 });
  const status = !i ? 'No limits' : view.paused ? 'Paused' : now > i.expiry ? 'Expired' : gasLow ? 'Out of gas' : !view.agentHere ? 'Not in this browser' : 'Active';
  // Plain state, for everyone: why the agent is or isn't paying, and the next action. No empty mystery.
  const why = !i
    ? 'Not set up yet: no spending limits are signed, so every payment needs you. Sign limits below and the agent can pay routine invoices on its own.'
    : view.paused
      ? 'Paused by you. Every invoice waits for a person until you resume below.'
      : now > i.expiry
        ? 'Its limits have expired, so it cannot pay. Sign new limits below to switch it back on.'
        : gasLow
          ? `Out of gas: the agent wallet holds ${ether(view.agentGas!)} ${services.config.network.nativeSymbol} and needs at least ${ether(services.agentGas!.min)} to pay network fees, so payments wait. Top it up below, or send ${services.config.network.nativeSymbol} to the agent wallet from the faucet.`
          : !view.agentHere
            ? 'The authorised agent key is not in this browser, so nothing here can pay for you. Sign limits for this browser’s agent wallet below, or run the authorised agent where its key lives.'
            : view.allowance === 0n
              ? 'Active, but the spending allowance is zero, so it cannot draw anything. Raise the allowance below.'
              : 'Active. It pays routine invoices inside your limits on its own; anything outside them waits for you.';
  const lastAgentPaid = paidInvoices(snapshot).find((x) => x.paid?.by === 'agent');
  const heldList = needsYou(snapshot);
  const run = async (f: () => Promise<unknown>, ok: string) => { try { await f(); toast.say(ok); } catch (e) { toast.fail(e); } };

  return (
    <div className="screen has-foot" style={{ paddingBottom: 'var(--tab-h)' }}>
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 className="t-title">Lanner AI</h1>
        <IconButton icon="bell" label="Notifications" onClick={() => toast.say(held ? `${held} payment${held > 1 ? 's' : ''} held for you` : 'No alerts')} />
      </div>
      <div className="pad" style={{ marginTop: 16 }}>
        <div className="band" style={{ display: 'flex', gap: 16, alignItems: 'center', padding: '18px 20px' }}>
          <div style={{ position: 'relative', width: 88, height: 88, flex: 'none' }}>
            <img src="/art/lanner-falcon.png" alt="Lanner AI" width={88} height={88} style={{ display: 'block', objectFit: 'cover', borderRadius: '50%', background: 'var(--yellow)', boxShadow: '0 0 0 3px var(--yellow)' }} />
            {agentAddress && <span aria-label="Agent wallet face" role="img" style={{ position: 'absolute', right: -8, bottom: -8, width: 40, height: 40, borderRadius: '50%', overflow: 'hidden', boxShadow: '0 0 0 3px var(--ink)', background: 'var(--ink)' }}><WalletFace seed={agentAddress} size="100%" /></span>}
          </div>
          <div>
            <div style={{ font: '800 20px var(--f-disp)', letterSpacing: '-.02em' }}>Lanner AI</div>
            <div className="mono" style={{ color: 'var(--yellow)', marginTop: 4, fontSize: 12.5 }}>{view.agentId !== null ? `Identity #${view.agentId}` : 'No identity yet'}</div>
            <div style={{ marginTop: 10 }}><Chip tone={status === 'Active' ? 'yellow' : 'hold'}>{status}</Chip></div>
          </div>
        </div>
      </div>
      {agentAddress && <div className="pad" style={{ marginTop: 12 }}><WalletChip label="Agent wallet" address={agentAddress} display={short(agentAddress, 8, 6)} /></div>}
      {view.agentId === null && services.agent && (
        <div className="pad" style={{ marginTop: 10 }}><Button size="md" onClick={() => run(actions.registerAgentIdentity, 'Agent identity registered')}>Register the agent’s identity</Button></div>
      )}
      {services.agentGas && agentAddress && (
        <div className="pad" style={{ marginTop: 10 }}><Button size="md" variant="sand" onClick={() => run(actions.fundAgent, 'Agent topped up')}>Top up the agent’s gas</Button></div>
      )}
      <div className="pad" style={{ marginTop: 12 }}>
        <div className="card" style={{ padding: '16px 18px' }} role="status" aria-label="Agent state">
          <div className="t-lbl">Is the agent running?</div>
          <p className="t-body" style={{ marginTop: 6 }}>{why}</p>
          <p className="t-body" style={{ marginTop: 8, color: 'var(--fg2)' }}>
            {lastAgentPaid
              ? `Last action: paid ${lastAgentPaid.payeeName} ${fmt.amount(lastAgentPaid.amount)} ${fmt.symbol}, ${fmt.relative(lastAgentPaid.paid!.at)}.`
              : 'It has not paid anything yet. Add a routine invoice from a payee you have paid before, inside the limits, and it will pay it on its own.'}
          </p>
          {heldList.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <div className="t-lbl">Waiting for you</div>
              {heldList.map((h) => (
                <p key={h.id} className="t-body" style={{ marginTop: 4 }}>{h.payeeName} · {fmt.amount(h.amount)} {fmt.symbol} — {h.hold ? HOLD_LINE[h.hold.reason].line.toLowerCase() : 'held for review'}.</p>
              ))}
            </div>
          )}
          {services.agentGas && agentAddress && (
            <p className="t-body" style={{ marginTop: 8, color: 'var(--fg2)' }}>
              The agent wallet only needs a little {services.config.network.nativeSymbol} for fees{view.agentGas !== null ? ` (it holds ${ether(view.agentGas)})` : ''}. Get free test {services.config.network.nativeSymbol} from{' '}
              <a href="https://faucet.qday.info" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline', fontWeight: 700 }}>faucet.qday.info</a>{' '}
              and send some to the agent wallet above, or top it up from your own wallet. Your wallet needs {fmt.symbol} for the invoices themselves.
            </p>
          )}
          {intake && (
            <p className="t-body" style={{ marginTop: 8, color: 'var(--fg2)' }}>
              {intake === 'on'
                ? 'Email reading is on: paste a supplier email when requesting an invoice and a model helps read it. It can never move money or change where a payment goes.'
                : 'Email reading by model is off on this deployment; pasted emails are read by rules in your browser.'}
            </p>
          )}
        </div>
      </div>
      <div className="pad" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
        <div className="card" style={{ padding: '16px 18px' }}><div className="t-lbl">Paid this week</div><div className="num" style={{ font: '800 34px/1 var(--f-disp)', letterSpacing: '-.03em', marginTop: 8 }}>{paidThisWeek(snapshot, now)}</div></div>
        <div className="card" style={{ padding: '16px 18px' }}><div className="t-lbl">Held for you</div><div className="num" style={{ font: '800 34px/1 var(--f-disp)', letterSpacing: '-.03em', marginTop: 8, color: held ? 'var(--amber-ink)' : undefined }}>{held}</div></div>
      </div>
      <div className="sh"><span>Spending limits</span><em>{i ? `Until ${dayShort(i.expiry)}` : 'Not set'}</em></div>
      <div className="grp" style={{ padding: '2px 16px' }}>
        <LimitRow icon="invoices" label="Per invoice" value={i ? fmt.whole(i.maxPerInvoice) : 'Set'} onClick={() => setLimits('limits')} />
        <LimitRow icon="clock" label="Per day" value={i ? fmt.whole(i.maxPerDay) : 'Set'} onClick={() => setLimits('limits')} />
        <LimitRow icon="wallet" label="Allowance" value={fmt.whole(view.allowance)} onClick={() => setLimits('allowance')} />
        <LimitRow icon="calendar" label="Expires" value={i ? dayShort(i.expiry) : 'Set'} onClick={() => setLimits('limits')} />
      </div>
      <p className="t-body" style={{ margin: '10px 20px 0', fontSize: 13, color: 'var(--fg2)' }}>
        {i ? `Lanner AI can pay up to ${fmt.whole(i.maxPerInvoice)} per invoice and ${fmt.whole(i.maxPerDay)} per day. The allowance (${fmt.whole(view.allowance)} left) is the most it can ever draw from your wallet, and it can only pay signed wallets.` : 'Sign limits to let Lanner AI pay routine invoices. Until then, every payment needs you.'} Changes are signed by your wallet.
      </p>
      <ThemeToggle />
      <div className="foot" style={{ position: 'sticky', bottom: 0, gridTemplateColumns: '1fr 1fr', paddingBottom: 14 }}>
        {/* Sticky, not absolute: the absolute foot rides up with the scroll and covers the paragraph above it. Sticky bottom is measured from the scrollport's content-box bottom edge, so with paddingBottom = tab height the offset is 0 and the foot rests directly above the tab bar. */}
        {!i ? (
          <Button style={{ gridColumn: '1 / -1' }} onClick={() => setLimits('limits')}>Sign new limits</Button>
        ) : (
          <>
            <Button variant="ink" icon="pause" onClick={() => run(view.paused ? actions.resume : actions.pause, view.paused ? 'Payments resumed' : 'Paused. Every payment now needs a person.')}>{view.paused ? 'Resume' : 'Pause'}</Button>
            <Button variant="line" onClick={() => setRevoke(true)}>Revoke</Button>
          </>
        )}
      </div>
      <p className="t-lbl" style={{ textAlign: 'center' }}><Link to="/contracts" className="linkish pq-link">Contracts on {services.config.network.name}</Link></p>
      {limits && <LimitsSheet focus={limits} onClose={() => setLimits(null)} onSigned={() => toast.say('Limits signed')} />}
      {revoke && <ConfirmSheet title="Revoke your agent?" body="It can no longer pay anything. You can sign new limits whenever you’re ready." action="Revoke agent" onClose={() => setRevoke(false)} onConfirm={async () => { await actions.revoke(); toast.say('Agent revoked'); }} />}
    </div>
  );
}
