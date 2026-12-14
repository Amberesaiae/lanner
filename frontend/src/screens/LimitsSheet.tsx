import { useState } from 'react';
import { isAddress } from 'viem';
import { Art, Button, Field, Group, Sheet } from '../ui/primitives';
import { Icon, type IconName } from '../ui/Icon';
import { useApp } from '../state/app';
import { useTask } from '../lib/hooks';
import { formatAmount, parseAmount } from '../domain/amounts';
import { dayShort } from '../domain/format';
import type { Address } from '../domain/types';

const DAY = 86_400_000;
const dateInput = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const input: React.CSSProperties = { width: 110, height: 36, border: '1.5px solid var(--sand)', borderRadius: 12, padding: '0 10px', font: '700 15px var(--f-app)', textAlign: 'right', background: '#fff', color: 'var(--ink)' };

function Row({ icon, label, children }: { icon: IconName; label: string; children: React.ReactNode }) {
  return (
    <div className="lr">
      <span className="ic2"><Icon name={icon} size={20} /></span>
      <span>{label}</span>
      <span className="v">{children}</span>
    </div>
  );
}

/**
 * The spending intent: what the owner signs for their agent. Two transactions: allow the router to
 * spend, then set the limits. Defaults come from config; existing values win.
 */
export function LimitsSheet({ agent, onClose, onSigned, focus }: { agent?: Address; onClose: () => void; onSigned?: () => void; focus?: 'allowance' | 'limits' }) {
  const { view, token, now, actions, services, snapshot } = useApp();
  const { defaults } = services.config;
  const dec = token.decimals;
  const cur = view?.intent;
  const fmt = (u: bigint) => formatAmount(u, dec, 0).replace(/,/g, '');
  const [perInvoice, setPerInvoice] = useState(cur ? fmt(cur.maxPerInvoice) : defaults.perInvoice);
  const [perDay, setPerDay] = useState(cur ? fmt(cur.maxPerDay) : defaults.perDay);
  const [expiry, setExpiry] = useState(dateInput(cur && cur.expiry > now ? cur.expiry : now + defaults.limitDays * DAY));
  const [allowance, setAllowance] = useState(view?.allowance ? fmt(view.allowance) : String(Number(defaults.perDay) * defaults.allowanceDays));
  const [agentAddr, setAgentAddr] = useState<string>(agent ?? cur?.agent ?? snapshot.agentAddress ?? '');
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const { busy, error, run } = useTask();

  const a = parseAmount(perInvoice, dec);
  const d = parseAmount(perDay, dec);
  const al = parseAmount(allowance, dec);
  const exp = new Date(expiry + 'T23:59:59').getTime();
  const problems: string[] = [];
  if (!a) problems.push('Enter a per-invoice limit.');
  if (!d) problems.push('Enter a daily limit.');
  if (a && d && d < a) problems.push('The daily limit must be at least the per-invoice limit.');
  if (!al) problems.push('Enter a spending allowance.');
  if (!(exp > now)) problems.push('The expiry must be in the future.');
  if (!isAddress(agentAddr)) problems.push('Enter your agent’s wallet address.');
  const valid = problems.length === 0;

  const sign = async () => {
    const r = await run(async () => {
      setStep(1);
      await actions.authorise({ agent: agentAddr as Address, perInvoice: a!, perDay: d!, expiry: exp, allowance: al! });
      setStep(2);
    });
    if (r.ok) { onSigned?.(); onClose(); } else setStep(0);
  };

  const lockedAgent = !!agent && services.demo !== null;
  return (
    <Sheet onClose={onClose}>
      <div style={{ display: 'grid', placeItems: 'center', marginTop: -8 }}><Art name="success-agent-approved" width={150} /></div>
      <h2 className="t-h2" style={{ textAlign: 'center', marginTop: 8 }}>{focus === 'allowance' ? 'Raise what the router can spend' : 'Set what your agent can spend'}</h2>
      <Group flush style={{ marginTop: 16, padding: '2px 16px' }}>
        <Row icon="invoices" label="Per invoice"><input aria-label="Max per invoice" inputMode="decimal" style={input} value={perInvoice} onChange={(e) => setPerInvoice(e.target.value.replace(/[^\d.]/g, ''))} /></Row>
        <Row icon="clock" label="Per day"><input aria-label="Max per day" inputMode="decimal" style={input} value={perDay} onChange={(e) => setPerDay(e.target.value.replace(/[^\d.]/g, ''))} /></Row>
        <Row icon="wallet" label="Allowance"><input aria-label="Spending allowance" inputMode="decimal" style={input} value={allowance} onChange={(e) => setAllowance(e.target.value.replace(/[^\d.]/g, ''))} /></Row>
        <Row icon="calendar" label="Expires"><input aria-label="Limits expire on" type="date" style={{ ...input, width: 140 }} value={expiry} min={dateInput(now + DAY)} onChange={(e) => setExpiry(e.target.value)} /></Row>
        <Row icon="shield" label="Only signed payees"><span className="chip yellow" style={{ height: 24 }}>Always on</span></Row>
      </Group>
      {!lockedAgent && (
        <div style={{ marginTop: 12 }}>
          <Field id="agent-addr" label="Agent wallet" className="mono-in" placeholder="0x…" value={agentAddr} onChange={(e) => setAgentAddr(e.target.value.trim())} hint={agentAddr && !isAddress(agentAddr) ? 'That isn’t a valid address.' : 'The wallet your payables agent signs with.'} />
        </div>
      )}
      <div style={{ marginTop: 14, background: 'var(--black)', color: '#fff', borderRadius: 22, padding: '16px 18px', font: '500 14px/1.5 var(--f-app)' }}>
        Your agent can pay up to <b style={{ color: 'var(--yellow)' }}>{a ? formatAmount(a, dec, 0) : '0'} {token.symbol} per invoice</b> and <b style={{ color: 'var(--yellow)' }}>{d ? formatAmount(d, dec, 0) : '0'} a day</b>, until {Number.isFinite(exp) ? dayShort(exp) : '…'}, only to payees who registered their own wallet.
      </div>
      <div style={{ marginTop: 12, font: '500 13.5px/1.55 var(--f-app)', color: 'var(--muted)' }}>
        <b style={{ color: 'var(--ink)' }}>What you will sign — two wallet prompts, no money moves now.</b><br />
        1. <b>Allow the router to spend</b> up to your allowance of {token.symbol}. This is permission, not a payment; nothing leaves your wallet today.<br />
        2. <b>Sign the limits</b> above: your agent may pay only inside them, only to payees who registered their own wallet, until the expiry. You can pause or revoke any time.<br />
        If you cancel in your wallet, nothing is sent and you can try again.
      </div>
      {step > 0 && (
        <div className="txlist" aria-live="polite">
          <div className={`tx ${step >= 1 ? 'on' : ''} ${step > 1 ? 'done' : ''}`}><span className={`sd ${step > 1 ? 'done' : 'now'}`}>{step > 1 ? <Icon name="tick" size={13} /> : '1'}</span>Allow the router to spend — confirm in your wallet</div>
          <div className={`tx ${step >= 2 ? 'done' : ''}`}><span className={`sd ${step >= 2 ? 'done' : 'todo'}`}>{step >= 2 ? <Icon name="tick" size={13} /> : '2'}</span>Sign the limits — confirm in your wallet</div>
        </div>
      )}
      {!valid && problems[0] && <p className="inline-err" role="alert">{problems[0]}</p>}
      {error && <p className="inline-err" role="alert">{error} Nothing is stuck — check the values and tap Sign limits to try again.</p>}
      <div style={{ marginTop: 20 }}><Button loading={busy} disabled={!valid} onClick={sign}>Sign limits</Button></div>
    </Sheet>
  );
}
