import { Navigate, Route, Routes } from 'react-router-dom';
import { StoreProvider, useStore } from './state/store';
import { BusinessLayout, Device, Rail } from './ui/shell';
import { Welcome } from './screens/Welcome';
import { Setup } from './screens/Setup';
import { Home } from './screens/Home';
import { Invoices } from './screens/Invoices';
import { Review } from './screens/Review';
import { Agent } from './screens/Agent';
import { Receipts } from './screens/Receipts';
import { Invite, Paid, Tracker } from './screens/Payee';
import { PublicReceipt } from './screens/PublicReceipt';

function Index() {
  const { state } = useStore();
  return <Navigate to={state.onboarded ? '/home' : '/welcome'} replace />;
}

export default function App() {
  return (
    <StoreProvider>
      <div className="stage">
        <Rail />
        <Device>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/welcome" element={<Welcome />} />
            <Route path="/setup" element={<Setup />} />
            <Route element={<BusinessLayout />}>
              <Route path="/home" element={<Home />} />
              <Route path="/invoices" element={<Invoices />} />
              <Route path="/invoices/:id" element={<Review />} />
              <Route path="/agent" element={<Agent />} />
              <Route path="/receipts" element={<Receipts />} />
            </Route>
            <Route path="/pay/:id" element={<Invite />} />
            <Route path="/pay/:id/status" element={<Tracker />} />
            <Route path="/pay/:id/paid" element={<Paid />} />
            <Route path="/receipt/:id" element={<PublicReceipt />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Device>
      </div>
    </StoreProvider>
  );
}
