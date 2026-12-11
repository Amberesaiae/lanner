import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { describeError } from '../domain/errors';
import { invoiceById, needsYou, paidInvoices, waitingOnPayee } from '../state/selectors';
import { useApp } from '../state/app';
import { Button } from './primitives';
import { Icon, type IconName } from './Icon';
import { WalletFace, type Mood } from './WalletFace';

/* Toast ------------------------------------------------------------- */
export interface RichToast { tone?: 'dark' | 'amber'; title: string; sub?: string; icon?: IconName; face?: { seed: string; mood?: Mood }; action?: { label: string; to?: string; onClick?: () => void } }
interface ToastApi { say(msg: string): void; fail(e: unknown): void; rich(t: RichToast): void }
const ToastCtx = createContext<ToastApi>({ say: () => undefined, fail: () => undefined, rich: () => undefined });
export const useToast = () => useContext(ToastCtx);

type Msg = { kind: 'say' | 'fail'; text: string } | { kind: 'rich'; rich: RichToast };

export function Device({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<Msg | null>(null);
  const t = useRef<number>();
  const show = useCallback((m: Msg, ms: number) => {
    setMsg(m);
    window.clearTimeout(t.current);
    t.current = window.setTimeout(() => setMsg(null), ms);
  }, []);
  const api = useRef<ToastApi>({
    say: (text) => show({ kind: 'say', text }, 2600),
    fail: (e) => show({ kind: 'fail', text: describeError(e) }, 4200),
    rich: (rich) => show({ kind: 'rich', rich }, rich.action ? 10000 : 4000),
  }).current;
  const r = msg?.kind === 'rich' ? msg.rich : null;
  return (
    <ToastCtx.Provider value={api}>
      <div className="device">
        {children}
        {msg && msg.kind !== 'rich' && (
          <div className={`toast ${msg.kind === 'fail' ? 'bad' : ''}`} role={msg.kind === 'fail' ? 'alert' : 'status'}>
            <Icon name={msg.kind === 'fail' ? 'warn' : 'tick'} size={20} />
            {msg.text}
          </div>
        )}
        {r && (
          <div className={`toast rich ${r.tone ?? 'dark'}`} role="status">
            <span className="t-ico">{r.face ? <WalletFace seed={r.face.seed} size={34} mood={r.face.mood} /> : r.icon && <Icon name={r.icon} size={20} />}</span>
            <span className="t-tx"><b>{r.title}</b>{r.sub && <small>{r.sub}</small>}</span>
            {r.action && (r.action.to ? <Link to={r.action.to} onClick={() => setMsg(null)}>{r.action.label}</Link> : <button onClick={() => { r.action!.onClick?.(); setMsg(null); }}>{r.action.label}</button>)}
          </div>
        )}
      </div>
    </ToastCtx.Provider>
  );
}

/* Tab bar ----------------------------------------------------------- */
const TABS: { to: string; label: string; icon: IconName | null }[] = [
  { to: '/home', label: 'Vault', icon: 'home' },
  { to: '/invoices', label: 'Invoices', icon: 'invoices' },
  { to: '/agent', label: 'Lanner AI', icon: null },
  { to: '/receipts', label: 'Receipts', icon: 'receipts' },
  { to: '/home?sheet=payees', label: 'Payees', icon: 'people' },
];

export function TabBar() {
  const { pathname, search } = useLocation();
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map((t) => {
        const on = t.to.includes('?') ? pathname === '/home' && search.includes('payees') : t.to === '/home' ? pathname === '/home' && !search.includes('payees') : pathname.startsWith(t.to);
        return t.icon === null ? (
          <Link key={t.to} to={t.to} className={`tab ai ${on ? 'on' : ''}`} aria-label="Lanner AI" aria-current={on ? 'page' : undefined}>
            <span className="mascot"><img src="/art/lanner-falcon.png" alt="" /></span>
            Lanner AI
          </Link>
        ) : (
          <Link key={t.to} to={t.to} className={`tab ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined}>
            <span className="pillico"><Icon name={t.icon} size={24} /></span>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Business area: needs a signed-in business. Detail screens hide the tab bar. */
export function BusinessLayout() {
  const { onboarded, phase } = useApp();
  const { pathname } = useLocation();
  if (phase === 'booting') return <Loading />;
  if (!onboarded) return <Navigate to="/welcome" replace />;
  return (
    <>
      <Outlet />
      {!/^\/invoices\/.+/.test(pathname) && <TabBar />}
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

export function ErrorState({ title, body, onRetry }: { title: string; body: string; onRetry?: () => void }) {
  return (
    <div className="state" role="alert">
      <Icon name="warn" size={24} />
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
  // Presenter controls are for whoever records or demos: open with ?presenter=1 (remembered), close with ?presenter=0.
  const q = new URLSearchParams(window.location.search).get('presenter');
  if (q === '1') localStorage.setItem('lanner.presenter', '1');
  if (q === '0') localStorage.removeItem('lanner.presenter');
  const presenter = localStorage.getItem('lanner.presenter') === '1';
  if (!presenter) {
    return (
      <aside className="rail rail-min">
        <h1>Lanner</h1>
        <p>{demo ? 'Try it: every screen works. Nothing here moves real money.' : `Connected to ${app.services.config.network.name}.`}</p>
        <p className="rail-live">Contracts are live and verified on Aevum testnet. <Link to="/contracts" style={{ textDecoration: 'underline' }}>See them</Link></p>
      </aside>
    );
  }
  return (
    <aside className="rail">
      <h1>Lanner</h1>
      <p>{demo ? 'Presenter controls. This demo runs on a simulated chain: jump to any screen, pick a scenario, or fast-forward time.' : `Connected to ${app.services.config.network.name}.`}</p>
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
