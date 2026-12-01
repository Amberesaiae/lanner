import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar, Button, Group, IconButton, SectionHeader, Pic } from '../ui/primitives';
import { Icon, type IconName } from '../ui/Icon';
import { AgentFab, Loading, useToast } from '../ui/shell';
import { useApp } from '../state/app';
import { needsYou } from '../state/selectors';
import { deriveNotices } from '../domain/notices';
import { invoiceChip, invoiceLine } from '../domain/copy';
import { short } from '../domain/format';
import { PayeesSheet, RequestSheet } from './Sheets';
import type { Invoice } from '../domain/types';

export function InvoiceRow({ invoice, to, onClick }: { invoice: Invoice; to?: string; onClick?: () => void }) {
  const { fmt } = useApp();
  const { line, tone } = invoiceLine(invoice);
  const chip = invoiceChip(invoice);
  const verify = invoice.status === 'paid' ? 'signed' : invoice.status === 'held' ? (tone === 'hold' ? 'hold' : 'new') : invoice.status === 'awaiting-payee' && invoice.confirmationRequested ? 'new' : 'none';
  const note = invoice.status === 'paid' && invoice.paid ? fmt.relative(invoice.paid.at) : fmt.due(invoice.dueAt);
  const dest = to ?? (invoice.status === 'held' ? `/invoices/${invoice.id}` : invoice.status === 'paid' && invoice.paid ? `/receipt/${invoice.paid.txHash}` : null);
  const body = (
    <>
      <Avatar name={invoice.payeeName} verify={verify} />
      <div>
        <div className="n">{invoice.payeeName}</div>
        <div className="s nrow" title={line}><span className={`stchip ${chip.tone}`}>{chip.label}</span><span className="nm">{invoice.status === 'paid' && invoice.paid ? `${short(invoice.paid.wallet)} · ${invoice.paid.by === 'agent' ? 'by agent' : 'by you'}` : `${invoice.id} · ${invoice.memo}`}</span></div>
        <span className="sr-only">{line}</span>
      </div>
      <div className="a num">{fmt.amount(invoice.amount)}<small>{note}</small></div>
    </>
  );
  if (onClick) return <button className="li" onClick={onClick}>{body}</button>;
  return dest ? <Link to={dest} className="li">{body}</Link> : <div className="li">{body}</div>;
}

/**
 * A held payment, verdict first: why the agent stopped, then who and how much, then the one way forward.
 * Amber marks "a person should look" (wallet changed, recovery); a quiet outline marks routine policy holds.
 */
export function HeldCard({ invoice }: { invoice: Invoice }) {
  const { fmt } = useApp();
  const { line, tone } = invoiceLine(invoice);
  const urgent = tone === 'hold';
  return (
    <Link to={`/invoices/${invoice.id}`} className={`held ${urgent ? 'urgent' : ''}`}>
      <div className="held-why">
        <span className="held-dot" aria-hidden><Icon name={urgent ? 'warn' : 'clock'} size={16} /></span>
        <b>{line}</b>
        <span className="held-when">{invoice.hold ? fmt.relative(invoice.hold.at) : ''}</span>
      </div>
      <div className="held-what">
        <Avatar name={invoice.payeeName} />
        <div className="held-who"><span>{invoice.payeeName}</span><small>{invoice.id} · {invoice.memo}</small></div>
        <div className="held-amt num">{fmt.amount(invoice.amount)}<small>due {fmt.due(invoice.dueAt).replace(/^Due /, '')}</small></div>
      </div>
      <div className="held-go"><span>Review</span><Icon name="chev" size={16} /></div>
    </Link>
  );
}

function Quick({ icon, label, main, onClick }: { icon: IconName; label: string; main?: boolean; onClick: () => void }) {
  return <button className={`qa ${main ? 'main' : ''}`} onClick={onClick}><b><Icon name={icon} size={20} /></b>{label}</button>;
}

/**
 * OKX-style "1/3 Get started": one next step at a time, with Skip. Steps are derived from real state,
 * so a step disappears the moment it is done, on any device. Skips are a per-browser convenience.
 */
function GetStarted({ onRequest, onEmail }: { onRequest: () => void; onEmail: () => void }) {
  const { snapshot, view, services, actions } = useApp();
  const toast = useToast();
  const key = `${services.config.storageKey}.getstarted.skipped`;
  const [skipped, setSkipped] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(key) ?? '[]'); } catch { return []; } });
  const [busy, setBusy] = useState(false);
  if (!view) return null;
  const gasLow = view.agentGas !== null && !!services.agentGas && view.agentGas < services.agentGas.min;
  const steps = [
    { id: 'gas', art: 'agent', show: view.agentGas !== null, done: !gasLow, title: 'Give your agent gas', body: 'It pays its own network fees from a small top-up.', cta: 'Top up', run: () => actions.fundAgent() },
    { id: 'identity', art: 'identity-badge', show: view.agentHere, done: view.agentId !== null, title: 'Give your agent an identity', body: 'An on-chain ID, so payees can see which agent paid them.', cta: 'Register', run: () => actions.registerAgentIdentity() },
    { id: 'request', art: 'request', show: true, done: snapshot.invoices.length > 0, title: 'Ask a supplier for an invoice', body: 'They register the wallet they want paid. Nobody else can change it.', cta: 'Request', run: async () => onRequest() },
    { id: 'email', art: 'email-blocked', show: true, done: false, title: 'Try the fraud check', body: 'Paste a supplier email. We flag changed bank details and hidden instructions.', cta: 'Paste email', run: async () => onEmail() },
  ].filter((s) => s.show);
  const open = steps.filter((s) => !s.done && !skipped.includes(s.id));
  const step = open[0];
  if (!step) return null;
  const n = steps.indexOf(step) + 1;
  const skip = () => { const next = [...skipped, step.id]; setSkipped(next); try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ } };
  const go = async () => {
    setBusy(true);
    try { await step.run(); if (step.id === 'email') skip(); } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };
  return (
    <div className="pad" style={{ marginTop: 14 }}>
      <section className="gs" aria-label="Get started">
        <Pic className="gs-art" name={step.art} alt="" />
        <div className="gs-k">{n}/{steps.length} Get started</div>
        <h2 className="gs-t">{step.title}</h2>
        <p className="gs-b">{step.body}</p>
        <div className="gs-a">
          <Button variant="mist" size="md" onClick={skip}>Skip</Button>
          <Button size="md" loading={busy} onClick={go}>{step.cta}</Button>
        </div>
      </section>
    </div>
  );
}

export function Home() {
  const { snapshot, view, actions, fmt, account, phase, services } = useApp();
  const nav = useNavigate();
  const toast = useToast();
  const [sheet, setSheet] = useState<'request' | 'email' | 'payees' | null>(null);
  if (phase === 'booting' || !view) return <Loading />;

  const needs = needsYou(snapshot);
  const notices = deriveNotices(view, fmt, { agentGasMin: services.agentGas?.min ?? null, nativeSymbol: services.config.network.nativeSymbol });
  const cap = view.intent?.maxPerDay ?? 0n;
  const pct = cap > 0n ? Math.min(100, Number((view.spentToday * 10_000n) / cap) / 100) : 0;
  const status = !view.intent ? 'No agent limits' : view.paused ? 'Agent paused' : 'Agent active';
  const run = async (f: () => Promise<unknown>, ok: string) => { try { await f(); toast.say(ok); } catch (e) { toast.fail(e); } };

  return (
    <div className="screen has-tabs" style={{ paddingBottom: 'calc(var(--tab-h) + 104px)' }}>
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Avatar name={snapshot.businessName ?? ''} />
          <div>
            <div style={{ font: '700 16px var(--f-app)' }}>{snapshot.businessName}</div>
            <div className="t-lbl" style={{ marginTop: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
              <i style={{ width: 7, height: 7, borderRadius: '50%', background: view.intent && !view.paused ? 'var(--lime)' : 'var(--marigold)' }} />{status}
            </div>
          </div>
        </div>
        <IconButton icon="bell" label="Notifications" onClick={() => toast.say(needs.length ? `${needs.length} payment${needs.length > 1 ? 's' : ''} need you` : 'You’re all caught up')} />
      </div>

      <div className="pad" style={{ marginTop: 16 }}>
        <div className="band" style={{ padding: 22 }}>
          <div className="band-k">{fmt.symbol} balance{account && <span className="chip on-dark"><Icon name="wallet" size={13} />{short(account)}</span>}</div>
          <div className="band-v big num">{fmt.amount(view.balance)}</div>
          <div className="qa-row">
            <Quick main icon="mail" label="From email" onClick={() => setSheet('email')} />
            <Quick icon="send" label="Pay" onClick={() => nav(needs[0] ? `/invoices/${needs[0].id}` : '/invoices')} />
            <Quick icon="people" label="Payees" onClick={() => setSheet('payees')} />
            <Quick icon="pause" label={view.paused ? 'Resume' : 'Pause'} onClick={() => run(view.paused ? actions.resume : actions.pause, view.paused ? 'Payments resumed' : 'Paused. Every payment now needs a person.')} />
          </div>
        </div>
      </div>

      <GetStarted onRequest={() => setSheet('request')} onEmail={() => setSheet('email')} />

      {notices.length > 0 && <div style={{ marginTop: 14 }}>{notices.map((n) => (
        <div key={n.id} className={`notice ${n.tone === 'info' ? 'info' : ''}`}>
          <div><b>{n.title}</b><span>{n.body}</span></div>
          <Link to={n.action.to}>{n.action.label}</Link>
        </div>
      ))}</div>}

      <SectionHeader meta={needs.length ? `${needs.length} invoice${needs.length > 1 ? 's' : ''}` : undefined}>Needs you</SectionHeader>
      {needs.length > 0 && <div className="held-list">{needs.slice(0, 3).map((i) => <HeldCard key={i.id} invoice={i} />)}{needs.length > 3 && <Link className="held-more" to="/invoices">See all {needs.length} held payments</Link>}</div>}
      {needs.length === 0 && <Group>
        {(
          <div className="li nogrid allclear"><Pic name="all-clear" alt="" width={48} height={48} /><div><b>Nothing needs you</b><span>Your agent is handling the routine ones.</span></div></div>
        )}
      </Group>}

      <SectionHeader meta="Resets at midnight UTC">Agent today</SectionHeader>
      <div className="grp" style={{ padding: '16px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ font: '700 15px var(--f-app)' }}>Spent</span>
          <span className="num t-lbl" style={{ fontSize: 13 }}><b style={{ color: 'var(--ink)', fontSize: 15 }}>{fmt.amount(view.spentToday)}</b>{view.intent ? ` of ${fmt.whole(cap)}` : ''}</span>
        </div>
        <div style={{ height: 10, borderRadius: 5, background: 'var(--mist2)', overflow: 'hidden', marginTop: 12 }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Agent spend today">
          <div style={{ width: `${pct}%`, height: '100%', background: 'var(--lime)', borderRadius: 5, transition: 'width .4s' }} />
        </div>
      </div>
      <AgentFab />
      {(sheet === 'request' || sheet === 'email') && <RequestSheet start={sheet === 'email' ? 'paste' : 'form'} onClose={() => setSheet(null)} />}
      {sheet === 'payees' && <PayeesSheet onClose={() => setSheet(null)} />}
    </div>
  );
}
