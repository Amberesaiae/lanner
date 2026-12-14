import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Chip, Sheet } from '../ui/primitives';
import { useApp } from '../state/app';
import { useTask } from '../lib/hooks';
import { InstallPrompt } from '../ui/InstallPrompt';

interface Slide { scenery: string; title: string; body: string }

const SLIDES: Slide[] = [
  { scenery: '/art/lanner-scenery-1.webp', title: 'Get paid in stablecoins.', body: 'Share an invoice link. The money lands in your wallet, and only you can change where it goes.' },
  { scenery: '/art/lanner-scenery-2.webp', title: 'An AI agent pays your bills.', body: 'Only within limits you set, and the blockchain enforces them.' },
  { scenery: '/art/lanner-scenery-3.webp', title: 'The right wallet. Every time.', body: 'Every payment leaves a receipt anyone can verify.' },
];

const AUTO_MS = 3000;

export function Welcome() {
  const { onboarded, services } = useApp();
  const [splash, setSplash] = useState(true);
  const [i, setI] = useState(0);
  const [auth, setAuth] = useState(() => new URLSearchParams(location.search).get('auth') === '1');
  const [held, setHeld] = useState(false);
  const holds = useRef<Set<string>>(new Set());
  const hold = (reason: string, on: boolean) => {
    if (on) holds.current.add(reason); else holds.current.delete(reason);
    setHeld(holds.current.size > 0);
  };
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const startX = useRef<number | null>(null);
  const [dragX, setDragX] = useState(0);
  // Decode every scenery image up front so a slide never paints half-decoded.
  useEffect(() => { SLIDES.forEach((x) => { const im = new Image(); im.src = x.scenery; void im.decode?.().catch(() => undefined); }); }, []);

  useEffect(() => { const t = setTimeout(() => setSplash(false), 500); return () => clearTimeout(t); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setI((n) => Math.min(n + 1, SLIDES.length - 1));
      if (e.key === 'ArrowLeft') setI((n) => Math.max(n - 1, 0));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Release a touch/pointer hold even if the pointer ends outside the slide.
  useEffect(() => {
    const release = () => { startX.current = null; setDragX(0); hold('pointer', false); };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, []);

  // Auto-advance: fresh interval after every slide change or resume, so
  // interaction never causes an instant jump. Stops on the final slide.
  useEffect(() => {
    if (splash || auth || held || reducedMotion || i >= SLIDES.length - 1) return;
    const t = setTimeout(() => {
      if (!document.hidden) setI((n) => Math.min(n + 1, SLIDES.length - 1));
    }, AUTO_MS);
    return () => clearTimeout(t);
  }, [splash, auth, held, reducedMotion, i]);

  if (splash)
    return (
      <div className="splash" role="img" aria-label="Lanner">
        <img src="/art/lanner-logo.webp" alt="" width={200} />
        {SLIDES.map((x) => <link key={x.scenery} rel="preload" as="image" href={x.scenery} />)}
        <div className="nm"><div style={{ font: '800 20px var(--f-disp)' }}>Lanner</div><div style={{ fontSize: 12, color: 'var(--fg2)', marginTop: 4 }}>Invoices that can’t be redirected</div></div>
      </div>
    );

  return (
    <div className="welcome"
      role="region" aria-roledescription="carousel" aria-label="Welcome to Lanner"
      onPointerDown={(e) => { startX.current = e.clientX; hold('pointer', true); }}
      onPointerMove={(e) => { if (startX.current != null) setDragX(e.clientX - startX.current); }}
      onPointerUp={(e) => {
        if (startX.current == null) return;
        const dx = e.clientX - startX.current; startX.current = null; setDragX(0);
        if (Math.abs(dx) > 50) setI((n) => Math.max(0, Math.min(SLIDES.length - 1, n + (dx < 0 ? 1 : -1))));
      }}
      onFocus={(e) => { if ((e.target as HTMLElement).matches(':focus-visible')) hold('focus', true); }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold('focus', false); }}>
      <div className="welcome-track" aria-live="off"
        style={{ transform: `translate3d(calc(${-i * 100}% + ${dragX}px), 0, 0)`, transition: dragX ? 'none' : undefined }}>
        {SLIDES.map((x, n) => (
          <section key={x.scenery} className="welcome-panel" style={{ backgroundImage: `url(${x.scenery})` }} aria-hidden={n !== i}>
            <div className="claim"><h1 className="t-h1">{x.title}</h1><p>{x.body}</p></div>
          </section>
        ))}
      </div>
      <InstallPrompt />
      <div className="welcome-ui" style={{ textAlign: 'center' }}><Chip>Lanner Business</Chip></div>
      <div className="dots welcome-ui" style={{ marginTop: 14 }} role="tablist" aria-label="Slides">
        {SLIDES.map((_, n) => (
          <button key={n} onClick={() => setI(n)} aria-label={`Slide ${n + 1}`} aria-selected={n === i} role="tab" style={{ padding: 6, margin: -6 }}>
            <i className={n === i ? 'on' : ''} style={{ display: 'block' }} />
          </button>
        ))}
      </div>
      <div aria-hidden="true" />
      <div className="acts welcome-ui">
        <Button variant="ink" onClick={() => setAuth(true)}>Log in</Button>
        <Button onClick={() => setAuth(true)}>{onboarded ? 'Open app' : 'Create account'}</Button>
      </div>
      <Link className="alt welcome-ui" to="/pay">I’m getting paid</Link>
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
    if (r.ok) {
      // Read the just-connected wallet's own snapshot (the closure above is
      // pre-connect): a returning real wallet goes home, a fresh one to setup.
      const s = await services.repo.load().catch(() => snapshot);
      nav(s.businessName && s.agentAddress ? '/home' : '/setup', { replace: true });
    }
  };
  return (
    <Sheet title="Create your account" onClose={onClose}>
      <p className="t-body" style={{ marginTop: 6 }}>{services.demo
        ? 'One tap signs you in with a demo wallet. No real money moves.'
        : 'Sign in with the wallet you pay from.'}</p>
      <div className="stack" style={{ marginTop: 20 }}>
        <Button icon="wallet" loading={busy} onClick={go}>{services.demo ? 'Connect demo wallet' : 'Connect wallet'}</Button>
        {services.demo
          ? <Button variant="line" icon="link" onClick={() => { localStorage.setItem('lanner.mode', 'chain'); location.assign('/welcome?mode=chain&auth=1'); }}>Connect a real wallet on Aevum Testnet</Button>
          : <Button variant="line" icon="link" onClick={() => { localStorage.setItem('lanner.mode', 'demo'); location.assign('/welcome?mode=demo&auth=1'); }}>Use the demo instead</Button>}
      </div>
      {!services.demo && (
        <p className="t-lbl" style={{ marginTop: 14, lineHeight: 1.5 }}>
          Real wallet, test network: payments use tUSD8 and fees use tQDAY, both free test tokens.
          No test tokens yet? Get tQDAY from <a href="https://faucet.qday.info" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline', fontWeight: 700 }}>faucet.qday.info</a>.
          No wallet installed? Use the demo instead — nothing to install.
        </p>
      )}
      {error && <p className="inline-err" role="alert">{error}</p>}
      <p className="t-lbl" style={{ textAlign: 'center', marginTop: 18, lineHeight: 1.5, color: 'var(--fg3)' }}>
        Runs on {network.name} · chain {network.chainId}.{services.demo && <><br />Demo build: the wallet and chain are simulated.</>}
      </p>
    </Sheet>
  );
}
