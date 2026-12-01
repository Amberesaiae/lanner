import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Art, Button, Chip, Sheet, Pic } from '../ui/primitives';
import { WalletLogos } from '../ui/web3';
import { useApp } from '../state/app';
import { useTask } from '../lib/hooks';

interface Slide { bg: string; art?: { name: string; w: number }; title: string; body: string; extra?: ReactNode }

const SLIDES: Slide[] = [
  { bg: '#f5f6f4', art: { name: 'coin-hero', w: 330 }, title: 'Get paid by the wallet you registered. No one else.', body: 'Payees lock their wallet once. Only that wallet can change it.' },
  { bg: '#e9ebe9', art: { name: 'agent', w: 240 }, title: 'Your agent pays the routine bills. You approve the rest.', body: 'Inside limits you sign, enforced on-chain.' },
  { bg: '#e8ffd2', art: { name: 'shield', w: 260 }, title: 'A fake "new bank details" email can’t move a cent.', body: 'The contract pays the registered wallet. There is no other destination.' },
  { bg: '#f5f6f4', art: { name: 'receipt', w: 230 }, title: 'Every payment leaves a receipt anyone can check.', body: 'On-chain and public. No login needed to verify.' },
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
      <div className="splash" role="img" aria-label="SpritePay">
        <div className="splash-hero"><span className="splash-halo" /><Pic name="agent" alt="" width={150} /></div>
        <div className="nm"><div style={{ font: '800 20px var(--f-disp)' }}>SpritePay</div><div style={{ fontSize: 12, color: 'var(--mist)', marginTop: 4 }}>Invoices that can’t be redirected</div></div>
      </div>
    );

  const s = SLIDES[i]!;
  return (
    <div className="welcome" style={{ background: s.bg }}
      onPointerDown={(e) => (startX.current = e.clientX)}
      onPointerUp={(e) => {
        if (startX.current == null) return;
        const dx = e.clientX - startX.current; startX.current = null;
        if (Math.abs(dx) > 50) setI((n) => Math.max(0, Math.min(SLIDES.length - 1, n + (dx < 0 ? 1 : -1))));
      }}>
      <div style={{ textAlign: 'center' }}><Chip>SpritePay Business</Chip></div>
      <div className="dots" style={{ marginTop: 14 }} role="tablist" aria-label="Slides">
        {SLIDES.map((_, n) => (
          <button key={n} onClick={() => setI(n)} aria-label={`Slide ${n + 1}`} aria-selected={n === i} role="tab" style={{ padding: 6, margin: -6 }}>
            <i className={n === i ? 'on' : ''} style={{ display: 'block' }} />
          </button>
        ))}
      </div>
      <div className="hero">{s.art ? <Art name={s.art.name} width={s.art.w} float /> : s.extra}</div>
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
      </div>
      <div style={{ marginTop: 16 }}><WalletLogos walletConnect={!!services.config.walletConnectProjectId} /></div>
      {error && <p className="inline-err" role="alert">{error}</p>}
      <p className="t-lbl" style={{ textAlign: 'center', marginTop: 18, lineHeight: 1.5, color: 'var(--fg3)' }}>
        Runs on {network.name} · chain {network.chainId}.{services.demo && <><br />Demo build: the wallet and chain are simulated.</>}
      </p>
    </Sheet>
  );
}
