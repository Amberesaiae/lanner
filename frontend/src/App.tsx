import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { Contracts } from './screens/Contracts';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider, useApp } from './state/app';
import type { Services } from './services';
import { BusinessLayout, Device, ErrorState, Loading, Rail } from './ui/shell';
import { Welcome } from './screens/Welcome';
import { Setup } from './screens/Setup';
import { Home } from './screens/Home';
import { Invoices } from './screens/Invoices';
import { Review } from './screens/Review';
import { Sent } from './screens/Sent';
import { Agent } from './screens/Agent';
import { Receipts } from './screens/Receipts';
import { Invite, Paid, PayEntry, Tracker } from './screens/Payee';
import { PublicReceipt } from './screens/PublicReceipt';

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(error, info.componentStack); }
  render() {
    return this.state.error
      ? <ErrorState title="Something broke" body="Nothing was sent. Reload to try again." onRetry={() => window.location.reload()} />
      : this.props.children;
  }
}

function Index() {
  const { onboarded, phase } = useApp();
  if (phase === 'booting') return <Loading />;
  return <Navigate to={onboarded ? '/home' : '/welcome'} replace />;
}

export function Routing() {
  return (
    <Routes>
      <Route path="/" element={<Index />} />
      <Route path="/welcome" element={<Welcome />} />
      <Route path="/setup" element={<Setup />} />
      <Route element={<BusinessLayout />}>
        <Route path="/home" element={<Home />} />
        <Route path="/invoices" element={<Invoices />} />
        <Route path="/invoices/:id" element={<Review />} />
        <Route path="/sent/:id" element={<Sent />} />
        <Route path="/agent" element={<Agent />} />
        <Route path="/receipts" element={<Receipts />} />
      </Route>
      <Route path="/pay" element={<PayEntry />} />
      <Route path="/pay/:id" element={<Invite />} />
      <Route path="/pay/:id/status" element={<Tracker />} />
      <Route path="/pay/:id/paid" element={<Paid />} />
      <Route path="/receipt/:hash" element={<PublicReceipt />} />
      <Route path="/contracts" element={<Contracts />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App({ services }: { services: Services }) {
  // Desktop only: the phone keeps its 390x844 shape and shrinks to fit short windows.
  useEffect(() => {
    const fit = () => document.documentElement.style.setProperty('--k', String(Math.min(1, Math.max(0.5, (window.innerHeight - 40) / 844))));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  const Shell = services.Shell;
  const inner = (
    <AppProvider services={services}>
      <div className="stage">
        <Rail />
        <Device>
          <Boundary><Routing /></Boundary>
        </Device>
      </div>
    </AppProvider>
  );
  // Chain mode: ConnectKit/wagmi providers + the bridge that silently
  // restores an already-authorised wallet and opens the picker on connect.
  return Shell ? <Shell>{inner}</Shell> : inner;
}
