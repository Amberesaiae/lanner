import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Icon, type IconName } from './Icon';
import { useStore } from '../state/store';

/* Toast ------------------------------------------------------------- */
const ToastCtx = createContext<(msg: string) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function Device({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const t = useRef<number>();
  const toast = useCallback((m: string) => {
    setMsg(m);
    window.clearTimeout(t.current);
    t.current = window.setTimeout(() => setMsg(null), 2600);
  }, []);
  return (
    <ToastCtx.Provider value={toast}>
      <div className="device">
        {children}
        {msg && (
          <div className="toast" role="status">
            <Icon name="tick" size={20} />
            {msg}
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

export function TabBar() {
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map((t) => (
        <NavLink key={t.to} to={t.to} className={({ isActive }) => `tab ${isActive ? 'on' : ''}`}>
          <span className="pillico">
            <Icon name={t.icon} size={24} />
          </span>
          {t.label}
        </NavLink>
      ))}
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

/** Business area: requires onboarding, shows the tab bar except on detail screens. */
export function BusinessLayout() {
  const { state } = useStore();
  const { pathname } = useLocation();
  if (!state.onboarded) return <Redirect to="/welcome" />;
  const detail = /^\/invoices\/.+/.test(pathname);
  return (
    <>
      <Outlet />
      {!detail && <TabBar />}
    </>
  );
}

import { Navigate } from 'react-router-dom';
export const Redirect = ({ to }: { to: string }) => <Navigate to={to} replace />;

/* Demo rail: desktop only, jumps between flows ---------------------- */
const RAIL: { group: string; items: [string, string][] }[] = [
  { group: 'Start', items: [['/welcome', 'Welcome'], ['/setup', 'Set up the agent']] },
  { group: 'Business', items: [['/home', 'Home'], ['/invoices', 'Invoices'], ['/invoices/INV-1042', 'Review: wallet changed'], ['/agent', 'Agent'], ['/receipts', 'Receipts']] },
  { group: 'Payee', items: [['/pay/INV-1043', 'Invite: sign my wallet'], ['/pay/INV-1043/status', 'Payment tracker'], ['/pay/INV-1042', 'Re-sign request']] },
  { group: 'Public', items: [['/receipt/INV-1039', 'Receipt page']] },
];

export function Rail() {
  const { resetDemo } = useStore();
  const { pathname } = useLocation();
  useEffect(() => undefined, [pathname]);
  return (
    <aside className="rail">
      <h1>SpritePay</h1>
      <p>Demo build on a simulated Aevum Testnet. Jump between screens, or start over.</p>
      {RAIL.map((g) => (
        <div key={g.group}>
          <h4>{g.group}</h4>
          {g.items.map(([to, label]) => (
            <Link key={to} to={to} className={pathname === to ? 'on' : ''}>{label}</Link>
          ))}
        </div>
      ))}
      <h4>Demo data</h4>
      <button className="lk" onClick={() => resetDemo(false)}>Reset: new business</button>
      <button className="lk" onClick={() => resetDemo(true)}>Reset: onboarded</button>
    </aside>
  );
}
