import { useState } from 'react';
import { Art, Button, Group, Sheet } from '../ui/primitives';
import { Icon, type IconName } from '../ui/Icon';
import { useStore } from '../state/store';
import { useTask } from '../lib/hooks';
import { whole } from '../lib/format';
import type { Limits } from '../lib/types';

const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

function Row({ icon, label, children }: { icon: IconName; label: string; children: React.ReactNode }) {
  return (
    <div className="lr">
      <span className="ic2"><Icon name={icon} size={20} /></span>
      <span>{label}</span>
      <span className="v">{children}</span>
    </div>
  );
}

const input: React.CSSProperties = { width: 96, height: 36, border: '1.5px solid var(--mist)', borderRadius: 12, padding: '0 10px', font: '700 15px var(--f-app)', textAlign: 'right', background: '#fff', color: 'var(--ink)' };

/** The spending intent: one signature that becomes the router's caps (screen 4.2). */
export function LimitsSheet({ onClose, onSigned }: { onClose: () => void; onSigned?: () => void }) {
  const { state, signLimits } = useStore();
  const cur = state.agent.limits;
  const [perInvoice, setPerInvoice] = useState(String(cur?.perInvoice ?? 500));
  const [perDay, setPerDay] = useState(String(cur?.perDay ?? 2000));
  const [expiry, setExpiry] = useState(cur?.expiry.slice(0, 10) ?? inDays(30));
  const { busy, error, run } = useTask();

  const a = Number(perInvoice);
  const d = Number(perDay);
  const valid = a > 0 && d >= a && !!expiry && new Date(expiry).getTime() > Date.now();

  const sign = async () => {
    const limits: Limits = { perInvoice: a, perDay: d, expiry: new Date(expiry + 'T23:59:59').toISOString() };
    const r = await run(() => signLimits(limits));
    if (r.ok) {
      onSigned?.();
      onClose();
    }
  };

  return (
    <Sheet onClose={onClose}>
      <div style={{ display: 'grid', placeItems: 'center', marginTop: -8 }}><Art name="key" width={96} /></div>
      <h2 className="t-h2" style={{ textAlign: 'center', marginTop: 8 }}>Set what your agent can spend</h2>
      <Group flush style={{ marginTop: 18, padding: '2px 16px' }}>
        <Row icon="invoices" label="Per invoice">
          <input aria-label="Max per invoice" inputMode="decimal" style={input} value={perInvoice} onChange={(e) => setPerInvoice(e.target.value.replace(/[^\d.]/g, ''))} />
        </Row>
        <Row icon="clock" label="Per day">
          <input aria-label="Max per day" inputMode="decimal" style={input} value={perDay} onChange={(e) => setPerDay(e.target.value.replace(/[^\d.]/g, ''))} />
        </Row>
        <Row icon="shield" label="Only signed payees"><span className="chip lime" style={{ height: 24 }}>Always on</span></Row>
        <Row icon="calendar" label="Expires">
          <input aria-label="Limits expire on" type="date" style={{ ...input, width: 140 }} value={expiry} min={inDays(1)} onChange={(e) => setExpiry(e.target.value)} />
        </Row>
      </Group>
      <div style={{ marginTop: 14, background: 'var(--deep)', color: '#fff', borderRadius: 22, padding: '16px 18px', font: '500 14px/1.5 var(--f-app)' }}>
        Your agent can pay up to <b style={{ color: 'var(--lime)' }}>{whole(a || 0)} per invoice</b> and <b style={{ color: 'var(--lime)' }}>{whole(d || 0)} a day</b>, only to payees who signed their own wallet.
      </div>
      {!valid && <p className="t-lbl" role="alert" style={{ marginTop: 10, color: 'var(--amber-ink)' }}>The daily limit must be at least the per-invoice limit, and the expiry must be in the future.</p>}
      {error && <p className="t-lbl" role="alert" style={{ marginTop: 10, color: 'var(--amber-ink)' }}>{error}</p>}
      <div style={{ marginTop: 20 }}>
        <Button loading={busy} disabled={!valid} onClick={sign}>Sign limits</Button>
      </div>
    </Sheet>
  );
}
