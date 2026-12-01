import { useEffect, useState } from 'react';
import { isAddress } from 'viem';
import { Art, Avatar, Button, Field, Group, Sheet } from '../ui/primitives';
import { Icon, type IconName } from '../ui/Icon';
import { WalletChip } from '../ui/wallet';
import { useApp } from '../state/app';
import { payees as listPayees } from '../state/selectors';
import { useToast } from '../ui/shell';
import { copyText, useTask } from '../lib/hooks';
import { parseAmount } from '../domain/amounts';
import { describeError } from '../domain/errors';
import { short } from '../domain/format';
import { sameAddress } from '../domain/invoice';
import type { Address } from '../domain/types';
import { FLAG_COPY, mergeDrafts, parseEmail, type IntakeDraft } from '../domain/intake';

const dateInput = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Business asks a payee for an invoice and gets a link to send (screen 2.3). */
export function RequestSheet({ onClose, start = 'form' }: { onClose: () => void; start?: 'form' | 'paste' }) {
  const { actions, token, now, services, snapshot } = useApp();
  const toast = useToast();
  const { busy, error, run } = useTask();
  const real = services.chain.kind === 'viem';
  const [f, setF] = useState({ payee: '', address: '', claimed: '', amount: '', memo: '', due: dateInput(now + 7 * 86_400_000) });
  const [step, setStep] = useState<'form' | 'paste'>(start);
  const [draft, setDraft] = useState<IntakeDraft | null>(null);

  const fromEmail = (d: IntakeDraft) => {
    // A payee we already know by name keeps their account; the email's wallet is only ever a claim.
    const known = d.payeeName ? listPayees(snapshot).find((p) => p.name.toLowerCase() === d.payeeName!.toLowerCase()) : undefined;
    setF({
      payee: d.payeeName ?? '', address: known?.address ?? '', claimed: d.claimedWallet ?? '', amount: d.amount ?? '',
      memo: [d.invoiceNumber, d.memo].filter(Boolean).join(' · ').slice(0, 80),
      due: d.dueAt && d.dueAt > now ? dateInput(d.dueAt) : dateInput(now + 7 * 86_400_000),
    });
    setDraft(d);
    setStep('form');
  };
  if (step === 'paste') return <EmailIntake onBack={() => setStep('form')} onDraft={fromEmail} onClose={onClose} />;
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
      {!draft && <button type="button" className="linkish" style={{ marginTop: 10 }} onClick={() => setStep('paste')}><Icon name="mail" size={16} /> Fill from a supplier email</button>}
      {draft && <IntakeFlags draft={draft} />}
      <form className="stack" style={{ marginTop: 16 }} onSubmit={submit}>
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

/** What the email tried to do, in plain words. Marigold, never red: a person should look, nothing is broken. */
function IntakeFlags({ draft }: { draft: IntakeDraft }) {
  const shown = draft.flags.filter((f) => f !== 'no-amount' || !draft.amount);
  if (!shown.length) return <p className="t-small" style={{ marginTop: 10 }}>Filled from the email{draft.source === 'model' ? ' (read by a model, checked by rules)' : ''}. Check each field.</p>;
  return (
    <div className="intake-flags" role="note" aria-label="Warnings from the email">
      <div className="t-lbl" style={{ color: 'var(--ink)' }}>{shown.length === 1 ? 'One thing in this email needs a look' : `${shown.length} things in this email need a look`}</div>
      {shown.map((f) => (
        <div key={f} className="if-row"><Icon name="warn" size={16} /><div><b>{FLAG_COPY[f].title}</b><span>{FLAG_COPY[f].body}</span></div></div>
      ))}
    </div>
  );
}

function EmailIntake({ onBack, onDraft, onClose }: { onBack: () => void; onDraft: (d: IntakeDraft) => void; onClose: () => void }) {
  const { services } = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const api = services.config.intakeApi;
  const read = async () => {
    setBusy(true);
    try {
      const rules = parseEmail(text);
      const model = api ? await (await import('../adapters/intake/model')).extractWithModel(api, text) : null;
      onDraft(mergeDrafts(text, rules, model));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="Fill from an email" onClose={onClose}>
      <p className="t-body" style={{ marginTop: 8 }}>Paste the supplier’s email. We draft the request and point out anything suspicious. A wallet in the email is only a claim: payments still go to the wallet the payee registered.</p>
      <div className="field" style={{ marginTop: 14 }}>
        <label htmlFor="rq-email">Email text</label>
        <textarea id="rq-email" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'From: …\nSubject: …\n\nInvoice #… Total due: …'} />
        <span className="hint">{api ? 'Read by rules, then by a model on our server. Nothing is stored.' : 'Read on this device by rules. Nothing leaves your browser.'}</span>
      </div>
      <div className="stack" style={{ marginTop: 16 }}>
        <Button disabled={text.trim().length < 12} loading={busy} onClick={read}>Draft the request</Button>
        <Button variant="mist" onClick={onBack}>Fill it in myself</Button>
      </div>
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
      ) : <p className="t-body" style={{ marginTop: 12 }}>Payees appear here once they have signed an invoice.</p>}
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
      <div style={{ background: 'var(--deep)', borderRadius: 24, display: 'grid', placeItems: 'center', padding: 16, marginTop: 4 }}><Art name="linked-rings" width={150} /></div>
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
        <Button variant="mist" onClick={onClose}>Cancel</Button>
      </div>
    </Sheet>
  );
}

/**
 * Pay with a pre-flight: the chain is asked what this exact payment would do before the owner signs.
 * The button only arms when the dry run lands on the wallet the payee registered.
 */
export function PaySheet({ invoiceId, expectedWallet, amountLabel, who, onPaid, onClose }: {
  invoiceId: string; expectedWallet: Address; amountLabel: string; who: string; onPaid: (hash: string) => void; onClose: () => void;
}) {
  const { actions, fmt } = useApp();
  const { busy, error, run } = useTask();
  const [check, setCheck] = useState<{ state: 'checking' } | { state: 'safe'; wallet: Address } | { state: 'moved'; wallet: Address } | { state: 'blocked'; reason: string }>({ state: 'checking' });
  const [at, setAt] = useState(0);

  useEffect(() => {
    let live = true;
    setCheck({ state: 'checking' });
    actions.checkPayment(invoiceId).then(
      (r) => {
        if (!live) return;
        setAt(Date.now());
        if (!r.ok) setCheck({ state: 'blocked', reason: describeError(r.error) });
        else setCheck(sameAddress(r.wallet, expectedWallet) ? { state: 'safe', wallet: r.wallet } : { state: 'moved', wallet: r.wallet });
      },
      (e) => live && setCheck({ state: 'blocked', reason: describeError(e) }),
    );
    return () => { live = false; };
  }, [actions, expectedWallet, invoiceId]);

  const row = (ok: boolean | null, label: string, value: string) => (
    <div className={`chk ${ok === false ? 'no' : ''}`}>
      {ok === null ? <span className="spin-sm" aria-hidden /> : <Icon name={ok ? 'tick' : 'warn'} size={20} />}{label}<b className="num">{value}</b>
    </div>
  );

  return (
    <Sheet title={`Pay ${amountLabel} ${fmt.symbol}?`} onClose={onClose}>
      <p className="t-body" style={{ marginTop: 8 }}>
        {check.state === 'checking' && 'Asking the chain what this payment would do. Nothing is sent yet.'}
        {check.state === 'safe' && <>Checked on the chain: this reaches <b className="mono">{short(check.wallet)}</b>, the wallet {who} registered, and nowhere else.</>}
        {check.state === 'moved' && <>{who}’s registered wallet changed to <b className="mono">{short(check.wallet)}</b> since you opened this. Go back and review it first.</>}
        {check.state === 'blocked' && <>This payment would fail: {check.reason}</>}
      </p>
      <Group flush style={{ padding: '2px 16px', marginTop: 14 }} aria-live="polite">
        {row(check.state === 'checking' ? null : check.state !== 'moved' && check.state !== 'blocked' ? true : check.state === 'blocked' ? null : false, 'Destination', check.state === 'checking' ? 'Checking' : 'wallet' in check ? short(check.wallet) : '—')}
        {row(check.state === 'checking' ? null : check.state === 'safe', 'Would succeed', check.state === 'checking' ? 'Checking' : check.state === 'safe' ? 'Yes' : 'No')}
        {row(check.state === 'checking' ? null : true, 'Amount', `${amountLabel} ${fmt.symbol}`)}
      </Group>
      {at > 0 && <p className="t-small" style={{ marginTop: 8 }}>Dry run at {new Date(at).toLocaleTimeString()}. The contract re-checks everything when you sign.</p>}
      {error && <p className="inline-err" role="alert">{error}</p>}
      <div className="stack" style={{ marginTop: 18 }}>
        <Button variant="ink" disabled={check.state !== 'safe'} loading={busy}
          onClick={async () => { const r = await run(() => actions.payNow(invoiceId)); if (r.ok) onPaid(r.value.hash); }}>
          {check.state === 'checking' ? 'Checking…' : 'Pay now'}
        </Button>
        <Button variant="mist" onClick={onClose}>Cancel</Button>
      </div>
    </Sheet>
  );
}

/** OKX's "Share this image": the thing being shared, then round exits. No account, no tracking. */
export function ShareSheet({ url, text, card, onClose }: { url: string; text: string; card: React.ReactNode; onClose: () => void }) {
  const toast = useToast();
  const enc = encodeURIComponent;
  const canNative = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const exits: { icon: IconName; label: string; go: () => void | Promise<void> }[] = [
    { icon: 'copy', label: 'Copy link', go: async () => toast.say((await copyText(url)) ? 'Receipt link copied' : 'Copy failed') },
    { icon: 'twitter', label: 'X', go: () => void window.open(`https://x.com/intent/post?text=${enc(text)}&url=${enc(url)}`, '_blank', 'noopener') },
    { icon: 'whatsapp', label: 'WhatsApp', go: () => void window.open(`https://wa.me/?text=${enc(`${text} ${url}`)}`, '_blank', 'noopener') },
    { icon: 'mail', label: 'Email', go: () => { location.href = `mailto:?subject=${enc('Payment receipt')}&body=${enc(`${text}\n${url}`)}`; } },
    ...(canNative ? [{ icon: 'more' as IconName, label: 'More', go: async () => { try { await navigator.share({ title: 'Payment receipt', text, url }); } catch { /* dismissed */ } } }] : []),
  ];
  return (
    <Sheet title="Share this receipt" onClose={onClose}>
      <div style={{ marginTop: 14 }}>{card}</div>
      <p className="t-small" style={{ marginTop: 10, textAlign: 'center' }}>Anyone with the link can check it against the chain. No sign-in.</p>
      <div className="share-exits">
        {exits.map((e) => (
          <button key={e.label} type="button" onClick={() => void e.go()}><span><Icon name={e.icon} size={20} /></span>{e.label}</button>
        ))}
      </div>
    </Sheet>
  );
}

export const errorText = describeError;
export { Icon };
