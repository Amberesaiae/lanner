import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Art, Button, Chip, Sheet } from '../ui/primitives';
import { useStore } from '../state/store';
import { useTask } from '../lib/hooks';
import { NETWORK } from '../lib/chain';

interface Slide {
  bg: string;
  art?: { name: string; w: number };
  title: string;
  body: string;
  extra?: ReactNode;
}

const SLIDES: Slide[] = [
  { bg: '#f7fff0', art: { name: 'coin-hero', w: 330 }, title: 'Get paid by the wallet you signed. No one else.', body: 'Payees lock their wallet with one signature.' },
  { bg: '#e4eee5', art: { name: 'agent', w: 240 }, title: 'Your agent pays the routine bills. You approve the rest.', body: 'Inside limits you sign, enforced on-chain.' },
  { bg: '#e8ffd2', art: { name: 'shield', w: 260 }, title: 'A fake "new bank details" email can’t move a cent.', body: 'Changed wallets always go to a human.' },
  { bg: '#f7fff0', title: 'Every payment leaves a receipt anyone can check.', body: 'On-chain, public and sealed. No login needed to verify.', extra: <ReceiptSpecimen /> },
];

function ReceiptSpecimen() {
  return (
    <div style={{ margin: '0 20px', background: '#fff', borderRadius: 28, padding: 18, boxShadow: '0 24px 44px -28px rgba(10,42,36,.45)', position: 'relative', textAlign: 'left' }}>
      <Art name="receipt" width={88} style={{ position: 'absolute', right: -4, top: -40, transform: 'rotate(8deg)' }} />
      <div style={{ font: '700 15px var(--f-app)' }}>Receipt #SP-0412</div>
      <div className="num" style={{ font: '800 34px var(--f-disp)', letterSpacing: '-.03em', margin: '12px 0 4px' }}>450.00 <small style={{ font: '600 16px var(--f-app)', color: 'var(--fg2)' }}>tUSD8</small></div>
      <div className="t-lbl">Paid by Agent #0017 · 6 s</div>
    </div>
  );
}

export function Welcome() {
  const [splash, setSplash] = useState(true);
  const [i, setI] = useState(0);
  const [auth, setAuth] = useState(false);
  const startX = useRef<number | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setSplash(false), 1100);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setI((n) => Math.min(n + 1, SLIDES.length - 1));
      if (e.key === 'ArrowLeft') setI((n) => Math.max(n - 1, 0));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (splash)
    return (
      <div className="splash" role="img" aria-label="SpritePay">
        <img src="/art/logo-mark.png" alt="" width={104} />
        <div className="nm">
          <div style={{ font: '800 20px var(--f-disp)' }}>SpritePay</div>
          <div style={{ fontSize: 12, color: 'var(--mist)', marginTop: 4 }}>Invoices that can’t be redirected</div>
        </div>
      </div>
    );

  const s = SLIDES[i]!;
  return (
    <div
      className="welcome"
      style={{ background: s.bg }}
      onPointerDown={(e) => (startX.current = e.clientX)}
      onPointerUp={(e) => {
        if (startX.current == null) return;
        const dx = e.clientX - startX.current;
        startX.current = null;
        if (Math.abs(dx) > 50) setI((n) => Math.max(0, Math.min(SLIDES.length - 1, n + (dx < 0 ? 1 : -1))));
      }}
    >
      <div style={{ textAlign: 'center' }}><Chip>SpritePay Business</Chip></div>
      <div className="dots" style={{ marginTop: 14 }} role="tablist" aria-label="Slides">
        {SLIDES.map((_, n) => (
          <button key={n} onClick={() => setI(n)} aria-label={`Slide ${n + 1}`} aria-selected={n === i} role="tab" style={{ padding: 6, margin: -6 }}>
            <i className={n === i ? 'on' : ''} style={{ display: 'block' }} />
          </button>
        ))}
      </div>
      <div className="hero">
        {s.art ? <Art name={s.art.name} width={s.art.w} float /> : s.extra}
      </div>
      <div className="claim">
        <h1 className="t-h1" style={{ fontSize: 32 }}>{s.title}</h1>
        <p>{s.body}</p>
      </div>
      <div className="acts">
        <Button variant="ink" onClick={() => setAuth(true)}>Log in</Button>
        <Button onClick={() => setAuth(true)}>Create account</Button>
      </div>
      <Link className="alt" to="/pay/INV-1043">I’m getting paid</Link>
      {auth && <AuthSheet onClose={() => setAuth(false)} />}
    </div>
  );
}

function AuthSheet({ onClose }: { onClose: () => void }) {
  const { connectWallet, state } = useStore();
  const nav = useNavigate();
  const { busy, error, run } = useTask();
  const go = async () => {
    const r = await run(connectWallet);
    if (r.ok) nav(state.onboarded ? '/home' : '/setup');
  };
  return (
    <Sheet title="Create your account" onClose={onClose}>
      <p className="t-body" style={{ marginTop: 6 }}>Sign in with the wallet you get paid from.</p>
      <div className="stack" style={{ marginTop: 20 }}>
        <Button icon="wallet" loading={busy} onClick={go}>Connect wallet</Button>
        <Button variant="line" icon="link" disabled>WalletConnect · soon</Button>
        <Button variant="line" icon="mail" disabled>Continue with email · soon</Button>
      </div>
      {error && <p className="t-body" role="alert" style={{ color: 'var(--amber-ink)', marginTop: 12 }}>{error}</p>}
      <p className="t-lbl" style={{ textAlign: 'center', marginTop: 18, lineHeight: 1.5, color: 'var(--fg3)' }}>
        Runs on {NETWORK.name} · chain {NETWORK.chainId}.<br />Demo build: the wallet is simulated.
      </p>
    </Sheet>
  );
}

