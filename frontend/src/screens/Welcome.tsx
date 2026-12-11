import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Chip, Sheet } from '../ui/primitives';
import { useApp } from '../state/app';
import { useTask } from '../lib/hooks';

interface Slide { scenery: string; title: string; body: string }

const SLIDES: Slide[] = [
  { scenery: '/art/lanner-scenery-1.webp', title: 'Get paid in stablecoins.', body: 'Invoice payments to your wallet. Only your wallet can change where you get paid.' },
  { scenery: '/art/lanner-scenery-2.webp', title: 'Your agent pays inside your limits.', body: 'Inside limits you sign, enforced on-chain.' },
  { scenery: '/art/lanner-scenery-3.webp', title: 'Paid to the right wallet. Every time.', body: 'Every payment leaves a receipt anyone can check.' },
];

export function Welcome() {
  const { onboarded, services } = useApp();
  const [splash, setSplash] = useState(true);
  const [i, setI] = useState(0);
  const [auth, setAuth] = useState(false);
  const startX = useRef<number | null>(null);

  useEffect(() => { const t = setTimeout(() => setSplash(false), 900); return () => clearTimeout(t); }, []);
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
      <div className="splash" role="img" aria-label="Lanner">
        <img src="/art/lanner-logo.webp" alt="" width={200} />
        {SLIDES.map((x) => <link key={x.scenery} rel="preload" as="image" href={x.scenery} />)}
        <div className="nm"><div style={{ font: '800 20px var(--f-disp)' }}>Lanner</div><div style={{ fontSize: 12, color: 'var(--sand)', marginTop: 4 }}>Invoices that can’t be redirected</div></div>
      </div>
    );

  const s = SLIDES[i]!;
  return (
    <div className="welcome" style={{ backgroundImage: `linear-gradient(to bottom, rgba(74,44,5,.28), transparent 28%, transparent 48%, rgba(74,44,5,.80) 76%, #4a2c05 100%), radial-gradient(120% 40% at 50% 100%, rgba(245,197,24,.38), transparent 70%), url(${s.scenery})` }}
      onPointerDown={(e) => (startX.current = e.clientX)}
      onPointerUp={(e) => {
        if (startX.current == null) return;
        const dx = e.clientX - startX.current; startX.current = null;
        if (Math.abs(dx) > 50) setI((n) => Math.max(0, Math.min(SLIDES.length - 1, n + (dx < 0 ? 1 : -1))));
      }}>
      <div style={{ textAlign: 'center' }}><Chip>Lanner Business</Chip></div>
      <div className="dots" style={{ marginTop: 14 }} role="tablist" aria-label="Slides">
        {SLIDES.map((_, n) => (
          <button key={n} onClick={() => setI(n)} aria-label={`Slide ${n + 1}`} aria-selected={n === i} role="tab" style={{ padding: 6, margin: -6 }}>
            <i className={n === i ? 'on' : ''} style={{ display: 'block' }} />
          </button>
        ))}
      </div>
      <div className="hero" aria-hidden="true" />
      <div className="claim"><h1 className="t-h1">{s.title}</h1><p>{s.body}</p></div>
      <div className="acts">
        <Button variant="ink" onClick={() => setAuth(true)}>Log in</Button>
        <Button onClick={() => setAuth(true)}>{onboarded ? 'Open app' : 'Create account'}</Button>
      </div>
      <Link className="alt" to="/pay">I’m getting paid</Link>
      {auth && <AuthSheet onClose={() => setAuth(false)} />}
      <span className="sr">{services.config.network.name}</span>
    </div>
  );
}

function AuthSheet({ onClose }: { onClose: () => void }) {
  const { actions, snapshot, services } = useApp();
  const nav = useNavigate();
  const { busy, error, run } = useTask();
  const { network } = services.config;
  const go = async () => {
    const r = await run(actions.connectOwner);
    if (r.ok) nav(snapshot.businessName && snapshot.agentAddress ? '/home' : '/setup', { replace: true });
  };
  return (
    <Sheet title="Create your account" onClose={onClose}>
      <p className="t-body" style={{ marginTop: 6 }}>Sign in with the wallet you pay from.</p>
      <div className="stack" style={{ marginTop: 20 }}>
        <Button icon="wallet" loading={busy} onClick={go}>Connect wallet</Button>
        <Button variant="line" icon="link" disabled>WalletConnect · soon</Button>
        <Button variant="line" icon="mail" disabled>Continue with email · soon</Button>
      </div>
      {error && <p className="inline-err" role="alert">{error}</p>}
      <p className="t-lbl" style={{ textAlign: 'center', marginTop: 18, lineHeight: 1.5, color: 'var(--fg3)' }}>
        Runs on {network.name} · chain {network.chainId}.{services.demo && <><br />Demo build: the wallet and chain are simulated.</>}
      </p>
    </Sheet>
  );
}
