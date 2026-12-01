import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { describeError } from '../domain/errors';
import { invoiceById, needsYou, paidInvoices, waitingOnPayee } from '../state/selectors';
import { useApp } from '../state/app';
import { Button } from './primitives';
import { Icon, type IconName } from './Icon';

/* Toast ------------------------------------------------------------- */
interface ToastApi { say(msg: string): void; fail(e: unknown): void }
const ToastCtx = createContext<ToastApi>({ say: () => undefined, fail: () => undefined });
export const useToast = () => useContext(ToastCtx);

export function Device({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const t = useRef<number>();
  const show = useCallback((text: string, bad: boolean) => {
    setMsg({ text, bad });
    window.clearTimeout(t.current);
    t.current = window.setTimeout(() => setMsg(null), bad ? 4200 : 2600);
  }, []);
  const api = useRef<ToastApi>({ say: (m) => show(m, false), fail: (e) => show(describeError(e), true) }).current;
  return (
    <ToastCtx.Provider value={api}>
      <div className="device">
        {children}
        {msg && (
          <div className="toast" role={msg.bad ? 'alert' : 'status'} style={msg.bad ? { background: 'var(--marigold)', color: 'var(--ink)' } : undefined}>
            <Icon name={msg.bad ? 'warn' : 'tick'} size={20} />
            {msg.text}
          </div>
        )}
      </div>
    </ToastCtx.Provider>
  );
}

/* Tab bar ----------------------------------------------------------- */
const TABS: { to: string; label: string; icon: IconName }[] = [
  { to: '/home', label: 'Home', icon: 'home' },
  { to: '/invoices', label: 'Invoices', icon: 'invoices' },
  { to: '/agent', label: 'Agent', icon: 'agent' },
  { to: '/receipts', label: 'Receipts', icon: 'receipts' },
];

/** Four destinations and one raised action in the middle: asking for an invoice, from anywhere. */
export function TabBar({ onCompose }: { onCompose?: () => void }) {
  const tab = (t: (typeof TABS)[number]) => (
    <NavLink key={t.to} to={t.to} className={({ isActive }) => `tab ${isActive ? 'on' : ''}`}>
      <span className="pillico"><Icon name={t.icon} size={24} /></span>
      {t.label}
    </NavLink>
  );
  return (
    <nav className={`tabbar ${onCompose ? 'five' : ''}`} aria-label="Main">
      {TABS.slice(0, 2).map(tab)}
      {onCompose && (
        <button type="button" className="tab compose" onClick={onCompose} aria-label="Request an invoice">
          <span className="disc"><Icon name="add" size={24} /></span>
          Request
        </button>
      )}
      {TABS.slice(2).map(tab)}
    </nav>
  );
}

export function AgentFab() {
  return (
    <Link to="/agent" className="fab" aria-label="Open your agent">
      <img src="/art/agent.png" alt="" />
    </Link>
  );
}

/** Business area: needs a signed-in business. Detail screens hide the tab bar. */
export function BusinessLayout({ compose }: { compose?: (close: () => void) => ReactNode }) {
  const { onboarded, phase } = useApp();
  const { pathname } = useLocation();
  const [composing, setComposing] = useState(false);
  if (phase === 'booting') return <Loading />;
  if (!onboarded) return <Navigate to="/welcome" replace />;
  return (
    <>
      <Outlet />
      {!/^\/invoices\/.+/.test(pathname) && <TabBar onCompose={compose ? () => setComposing(true) : undefined} />}
      {composing && compose?.(() => setComposing(false))}
    </>
  );
}

/* States ------------------------------------------------------------ */
export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="screen" role="status" aria-label={label}>
      <div className="pad" style={{ display: 'grid', gap: 14, marginTop: 12 }}>
        <div className="skeleton" style={{ height: 40, width: '55%' }} />
        <div className="skeleton" style={{ height: 150 }} />
        <div className="skeleton" style={{ height: 72 }} />
        <div className="skeleton" style={{ height: 72 }} />
      </div>
    </div>
  );
}

export function EmptyState({ art, title, body, action }: { art: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="pad" style={{ display: 'grid', placeItems: 'center', textAlign: 'center', marginTop: 60 }}>
      {art}
      <h2 className="t-h2" style={{ marginTop: 18 }}>{title}</h2>
      <p className="t-body" style={{ marginTop: 6, maxWidth: 270 }}>{body}</p>
      {action && <div style={{ marginTop: 22, width: '100%' }}>{action}</div>}
    </div>
  );
}

export function ErrorState({ title, body, onRetry, art }: { title: string; body: string; onRetry?: () => void; art?: string }) {
  return (
    <div className="state" role="alert">
      {art ? <img src={`/art/${art}.png`} alt="" width={120} style={{ display: 'block' }} /> : <Icon name="warn" size={24} />}
      <h1 className="t-h2">{title}</h1>
      <p className="t-body">{body}</p>
      {onRetry && <div style={{ width: 200 }}><Button variant="ink" onClick={onRetry}>Try again</Button></div>}
    </div>
  );
}

/* Demo rail: desktop only. Everything here is derived from the data, nothing is hard-coded. */
export function Rail() {
  const app = useApp();
  const { pathname } = useLocation();
  const demo = app.services.demo;
  const s = app.snapshot;
  const held = needsYou(s)[0];
  const invite = waitingOnPayee(s)[0];
  const paid = paidInvoices(s)[0];
  const groups: { group: string; items: [string, string][] }[] = [
    { group: 'Start', items: [['/welcome', 'Welcome'], ['/setup', 'Set up the agent']] },
    { group: 'Business', items: [['/home', 'Home'], ['/invoices', 'Invoices'], ...(held ? [[`/invoices/${held.id}`, `Review: ${held.payeeName}`] as [string, string]] : []), ['/agent', 'Agent'], ['/receipts', 'Receipts']] },
    { group: 'Payee', items: [['/pay', 'Open an invoice link'], ...(invite ? [[`/pay/${encodeURIComponent(invite.id)}`, `Invite: ${invite.payeeName}`] as [string, string]] : [])] },
    ...(paid?.paid ? [{ group: 'Public', items: [[`/receipt/${paid.paid.txHash}`, `Receipt: ${paid.id}`] as [string, string]] }] : []),
  ];
  void invoiceById;
  return (
    <aside className="rail">
      <h1>SpritePay</h1>
      <p>{demo ? 'Demo build on a simulated chain. Jump between screens, switch the scenario, or move time forward.' : `Connected to ${app.services.config.network.name}.`}</p>
      {groups.map((g) => (
        <div key={g.group}>
          <h4>{g.group}</h4>
          {g.items.map(([to, label]) => <Link key={to} to={to} className={pathname === to ? 'on' : ''}>{label}</Link>)}
        </div>
      ))}
      {demo && (
        <>
          <h4>Scenario</h4>
          <select className="sel" aria-label="Demo scenario" value={demo.scenario} onChange={async (e) => { await demo.switchScenario(e.target.value as never); window.location.assign('/'); }}>
            {demo.scenarios.map((sc) => <option key={sc.id} value={sc.id}>{sc.label}</option>)}
          </select>
          <small>{demo.scenarios.find((x) => x.id === demo.scenario)?.description}</small>
          <h4>Time travel</h4>
          <div className="row2">
            <button className="mini" onClick={() => void app.actions.advanceTime(3_600_000)}>+1 hour</button>
            <button className="mini" onClick={() => void app.actions.advanceTime(24 * 3_600_000)}>+1 day</button>
            <button className="mini" onClick={() => void app.actions.advanceTime(72 * 3_600_000)}>+72 hours</button>
            <button className="mini" onClick={async () => { await demo.switchScenario(demo.scenario); window.location.assign('/'); }}>Reset</button>
          </div>
        </>
      )}
    </aside>
  );
}
