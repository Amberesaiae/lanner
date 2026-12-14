import { useState } from 'react';
import { isAddress } from 'viem';
import { Art, Avatar, Button, Field, Group, Sheet } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { WalletChip } from '../ui/wallet';
import { useApp } from '../state/app';
import { payees as listPayees } from '../state/selectors';
import { useToast } from '../ui/shell';
import { copyText, useTask } from '../lib/hooks';
import { parseAmount } from '../domain/amounts';
import { describeError } from '../domain/errors';
import { short } from '../domain/format';
import { FLAG_COPY, mergeDrafts, parseEmail, type IntakeDraft } from '../domain/intake';
import { extractWithModel } from '../adapters/intake/model';
import type { Address } from '../domain/types';

const dateInput = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Business asks a payee for an invoice and gets a link to send (screen 2.3). */
export function RequestSheet({ onClose }: { onClose: () => void }) {
  const { actions, token, now, services } = useApp();
  const toast = useToast();
  const { busy, error, run } = useTask();
  const real = services.chain.kind === 'viem';
  const [f, setF] = useState({ payee: '', address: '', claimed: '', amount: '', memo: '', due: dateInput(now + 7 * 86_400_000) });
  const [email, setEmail] = useState('');
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState<IntakeDraft | null>(null);
  // Paste a supplier email: rules read it in the browser, and the model endpoint
  // (/api/intake, Groq/Gemini server-side) fills gaps. The draft only prefills this
  // form — a wallet in the email becomes a claim to compare, never a destination.
  const readEmail = async () => {
    if (email.trim().length < 12 || reading) return;
    setReading(true);
    try {
      const rules = parseEmail(email);
      const model = services.config.intakeApi ? await extractWithModel(services.config.intakeApi, email) : null;
      const d = mergeDrafts(email, rules, model);
      setDraft(d);
      setF((cur) => ({
        ...cur,
        payee: d.payeeName ?? cur.payee,
        amount: d.amount ?? cur.amount,
        memo: d.memo ?? (d.invoiceNumber ? `Invoice ${d.invoiceNumber}` : cur.memo),
        claimed: d.claimedWallet ?? cur.claimed,
        due: d.dueAt && d.dueAt > now ? dateInput(d.dueAt) : cur.due,
      }));
    } finally { setReading(false); }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const amount = parseAmount(f.amount, token.decimals);
  const addrOk = f.address === '' ? !real : isAddress(f.address);
  const claimedOk = f.claimed === '' || isAddress(f.claimed);
  const valid = f.payee.trim().length > 1 && !!amount && f.memo.trim().length > 0 && addrOk && claimedOk;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(() => actions.requestInvoice({
      payeeName: f.payee.trim(), payee: f.address ? (f.address as Address) : null, claimedWallet: f.claimed ? (f.claimed as Address) : null,
      amount: amount!, memo: f.memo.trim(), dueAt: new Date(f.due + 'T12:00:00').getTime(),
    }));
    if (r.ok) {
      toast.say((await copyText(r.value.link)) ? `${r.value.invoice.id} created. Link copied.` : `${r.value.invoice.id} created.`);
      onClose();
    }
  };

  return (
    <Sheet title="Request an invoice" onClose={onClose}>
      <form className="stack" style={{ marginTop: 16 }} onSubmit={submit}>
        <div>
          <label htmlFor="rq-email" className="t-lbl">Paste a supplier email (optional)</label>
          <textarea id="rq-email" value={email} onChange={(e) => setEmail(e.target.value)} rows={4} placeholder="Paste the invoice email here and Lanner fills the form. Nothing in an email can change where money goes."
            style={{ width: '100%', marginTop: 6, border: '1.5px solid var(--line-strong)', borderRadius: 12, padding: '10px 12px', font: '500 14px/1.45 var(--f-app)', background: 'var(--paper)', color: 'var(--ink)', resize: 'vertical' }} />
          <div style={{ marginTop: 8 }}>
            <Button type="button" variant="sand" size="md" disabled={email.trim().length < 12} loading={reading} onClick={readEmail}>Read the email</Button>
          </div>
          {draft && (
            <div role="status" style={{ marginTop: 10 }}>
              <p className="t-body" style={{ fontSize: 13, color: 'var(--fg2)' }}>
                {draft.source === 'model' ? 'Read with the model’s help. Check every field before creating the link.' : 'Read by rules in your browser. Check every field before creating the link.'}
              </p>
              {draft.flags.map((fl) => (
                <p key={fl} className="t-body" style={{ fontSize: 13, marginTop: 6 }}><b>{FLAG_COPY[fl].title}.</b> {FLAG_COPY[fl].body}</p>
              ))}
            </div>
          )}
        </div>
        <Field id="rq-payee" label="Payee" placeholder="Name on the invoice" value={f.payee} onChange={set('payee')} autoComplete="off" />
        <Field id="rq-amt" label={`Amount (${token.symbol})`} inputMode="decimal" placeholder="0.00" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.,]/g, '') })} hint={f.amount && !amount ? `Use up to ${token.decimals} decimals.` : undefined} />
        <Field id="rq-memo" label="What it’s for" value={f.memo} onChange={set('memo')} />
        <Field id="rq-due" label="Due" type="date" min={dateInput(now + 86_400_000)} value={f.due} onChange={set('due')} />
        <Field id="rq-addr" label={real ? 'Payee account address' : 'Payee account address (optional)'} className="mono-in" placeholder="0x…" value={f.address} onChange={set('address')} hint={f.address && !isAddress(f.address) ? 'That isn’t a valid address.' : real ? 'The account they will sign in with.' : 'Leave blank: they claim it from the link.'} />
        <Field id="rq-claimed" label="Wallet written on the invoice (optional)" className="mono-in" placeholder="0x…" value={f.claimed} onChange={set('claimed')} hint={f.claimed && !isAddress(f.claimed) ? 'That isn’t a valid address.' : 'If the invoice names a wallet, the agent compares it with the one the payee registered.'} />
        {error && <p className="inline-err" role="alert">{error}</p>}
        <div style={{ marginTop: 6 }}><Button type="submit" disabled={!valid} loading={busy}>Create request link</Button></div>
      </form>
    </Sheet>
  );
}

export function PayeesSheet({ onClose }: { onClose: () => void }) {
  const { snapshot, view } = useApp();
  const list = listPayees(snapshot);
  return (
    <Sheet title="Payees" onClose={onClose}>
      {list.length ? (
        <Group flush style={{ marginTop: 14 }}>
          {list.map((p) => {
            const c = view?.payees[p.address.toLowerCase()]?.chain;
            return (
              <div className="li" key={p.address}>
                <Avatar name={p.name} verify={c?.recovery ? 'hold' : c?.registered ? 'signed' : 'new'} />
                <div>
                  <div className="n">{p.name}</div>
                  <div className="s mono" style={{ fontSize: 12 }}>{c?.payoutWallet ? `${short(c.payoutWallet)} · registered` : 'No payout wallet yet'}</div>
                </div>
                <div className="a" style={{ fontSize: 13 }}>{p.invoiceCount}<small>invoice{p.invoiceCount === 1 ? '' : 's'}</small></div>
              </div>
            );
          })}
        </Group>
      ) : (<div style={{ textAlign: 'center', padding: '10px 0 4px' }}><img src="/art/empty-no-payees.png" alt="" width={150} style={{ display: 'block', margin: '0 auto' }} /><p className="t-body" style={{ marginTop: 10 }}>No payees yet. They appear here once they have signed an invoice.</p></div>)}
    </Sheet>
  );
}

/** Share a payee link (after creating an invoice, or asking for a wallet confirmation). */
export function InviteLinkSheet({ id, title, body, onClose }: { id: string; title: string; body: string; onClose: () => void }) {
  const { actions } = useApp();
  const toast = useToast();
  const link = actions.inviteLink(id);
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="t-body" style={{ marginTop: 8 }}>{body}</p>
      <div className="card mono" style={{ marginTop: 16, fontSize: 12, wordBreak: 'break-all', maxHeight: 96, overflow: 'auto' }}>{link ?? 'No link available.'}</div>
      <div style={{ marginTop: 16 }}>
        <Button icon="copy" disabled={!link} onClick={async () => toast.say((await copyText(link!)) ? 'Link copied' : 'Couldn’t copy. Select the link and copy it.')}>Copy link</Button>
      </div>
    </Sheet>
  );
}

/** "Only the payee can change where they're paid" (screen 18). */
export function CustodySheet({ wallet, onClose }: { wallet?: string | null; onClose: () => void }) {
  return (
    <Sheet onClose={onClose}>
      <div style={{ background: 'var(--black)', borderRadius: 24, display: 'grid', placeItems: 'center', padding: 16, marginTop: 4 }}><Art name="empty-no-payees" width={150} /></div>
      <h2 className="t-h2" style={{ marginTop: 18 }}>Only the payee can change where they’re paid</h2>
      <p className="t-body" style={{ marginTop: 8 }}>The payment contract has no destination field. It sends money to the wallet the payee registered, and changing that wallet needs their current wallet’s signature. An email can’t do it, and neither can your agent.</p>
      {wallet && <div style={{ marginTop: 16 }}><WalletChip label="Money goes here" address={wallet} display={short(wallet, 8, 6)} /></div>}
      <div style={{ marginTop: 20 }}><Button onClick={onClose}>Got it</Button></div>
    </Sheet>
  );
}

export function ConfirmSheet({ title, body, action, onConfirm, onClose }: { title: string; body: string; action: string; onConfirm: () => void | Promise<void>; onClose: () => void }) {
  const { busy, error, run } = useTask();
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="t-body" style={{ marginTop: 8 }}>{body}</p>
      {error && <p className="inline-err" role="alert">{error}</p>}
      <div className="stack" style={{ marginTop: 20 }}>
        <Button variant="ink" loading={busy} onClick={async () => { const r = await run(async () => onConfirm()); if (r.ok) onClose(); }}>{action}</Button>
        <Button variant="line" onClick={onClose}>Cancel</Button>
      </div>
    </Sheet>
  );
}

export const errorText = describeError;
export { Icon };
