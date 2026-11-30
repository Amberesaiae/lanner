import { useState } from 'react';
import { Art, Avatar, Button, Field, Group, Sheet } from '../ui/primitives';
import { WalletChip } from '../ui/wallet';
import { useStore } from '../state/store';
import { useToast } from '../ui/shell';
import { copyText } from '../lib/hooks';
import { short } from '../lib/format';

const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

/** Business asks a payee for an invoice and gets a link to send (screen 2.3). */
export function RequestSheet({ onClose }: { onClose: () => void }) {
  const { requestInvoice } = useStore();
  const toast = useToast();
  const [payee, setPayee] = useState('');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [due, setDue] = useState(inDays(7));
  const valid = payee.trim().length > 1 && Number(amount) > 0 && memo.trim().length > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = requestInvoice({ payeeName: payee.trim(), amount: Number(amount), memo: memo.trim(), dueAt: new Date(due + 'T12:00:00').toISOString() });
    const ok = await copyText(`${window.location.origin}/pay/${id}`);
    toast(ok ? 'Request created. Link copied.' : 'Request created.');
    onClose();
  };

  return (
    <Sheet title="Request an invoice" onClose={onClose}>
      <form className="stack" style={{ marginTop: 16 }} onSubmit={submit}>
        <Field id="rq-payee" label="Payee" placeholder="Ama Mensah Studio" value={payee} onChange={(e) => setPayee(e.target.value)} />
        <Field id="rq-amt" label="Amount (tUSD8)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />
        <Field id="rq-memo" label="What it’s for" placeholder="Brand refresh" value={memo} onChange={(e) => setMemo(e.target.value)} />
        <Field id="rq-due" label="Due" type="date" min={inDays(1)} value={due} onChange={(e) => setDue(e.target.value)} />
        <div style={{ marginTop: 6 }}><Button type="submit" disabled={!valid}>Create request link</Button></div>
      </form>
    </Sheet>
  );
}

export function PayeesSheet({ onClose }: { onClose: () => void }) {
  const { state } = useStore();
  return (
    <Sheet title="Payees" onClose={onClose}>
      <Group flush style={{ marginTop: 14 }}>
        {state.payees.map((p) => (
          <div className="li" key={p.id}>
            <Avatar name={p.name} verify={p.signedWallet ? 'signed' : 'new'} />
            <div>
              <div className="n">{p.name}</div>
              <div className="s mono" style={{ fontSize: 12 }}>{p.signedWallet ? `${short(p.signedWallet)} · signed` : 'Has not signed a wallet'}</div>
            </div>
            <div className="a" style={{ fontSize: 13 }}>{state.invoices.filter((i) => i.payeeId === p.id).length}<small>invoices</small></div>
          </div>
        ))}
      </Group>
    </Sheet>
  );
}

/** "Only the payee can change where they're paid" (screen 18). */
export function CustodySheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet onClose={onClose}>
      <div style={{ background: 'var(--deep)', borderRadius: 24, display: 'grid', placeItems: 'center', padding: 16, marginTop: 4 }}><Art name="linked-rings" width={150} /></div>
      <h2 className="t-h2" style={{ marginTop: 18 }}>Only the payee can change where they’re paid</h2>
      <p className="t-body" style={{ marginTop: 8 }}>Every wallet change needs the payee’s own signature. Your agent can’t do it, and neither can an email.</p>
      <div className="stack" style={{ marginTop: 16 }}>
        <WalletChip label="Signed by the payee · paid" address="0xD8bE…6655" />
        <WalletChip tone="unsigned" label="Pasted from an email · blocked" address="0xD8bE…6655 (look-alike)" icon="unlink" />
      </div>
      <div style={{ marginTop: 20 }}><Button onClick={onClose}>Got it</Button></div>
    </Sheet>
  );
}

export function ConfirmSheet({ title, body, action, onConfirm, onClose, busy }: { title: string; body: string; action: string; onConfirm: () => void; onClose: () => void; busy?: boolean }) {
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="t-body" style={{ marginTop: 8 }}>{body}</p>
      <div className="stack" style={{ marginTop: 20 }}>
        <Button variant="ink" loading={busy} onClick={onConfirm}>{action}</Button>
        <Button variant="mist" onClick={onClose}>Cancel</Button>
      </div>
    </Sheet>
  );
}

