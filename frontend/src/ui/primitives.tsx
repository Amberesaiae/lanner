import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { WalletFace, type Mood } from './WalletFace';
import { Icon, type IconName } from './Icon';

/* Buttons ------------------------------------------------------------ */
type Variant = 'yellow' | 'ink' | 'sand' | 'line' | 'ghost';
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'lg' | 'md' | 'sm';
  icon?: IconName;
  loading?: boolean;
}

export function Button({ variant = 'yellow', size = 'lg', icon, loading, children, disabled, className = '', ...rest }: BtnProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={`btn ${variant} ${size === 'lg' ? '' : size} ${className}`}
      aria-busy={loading || undefined}
    >
      {loading ? <span className="spin" aria-hidden /> : icon ? <Icon name={icon} size={20} /> : null}
      {children}
    </button>
  );
}

export function LinkButton({ variant = 'yellow', size = 'lg', icon, children, className = '', ...rest }: Omit<LinkProps, 'className'> & { variant?: Variant; size?: 'lg' | 'md' | 'sm'; icon?: IconName; className?: string }) {
  return (
    <Link {...rest} className={`btn ${variant} ${size === 'lg' ? '' : size} ${className}`}>
      {icon && <Icon name={icon} size={20} />}
      {children}
    </Link>
  );
}

export function IconButton({ icon, label, yellow, ...rest }: { icon: IconName; label: string; yellow?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} aria-label={label} className={`ib ${yellow ? 'yellow' : ''}`}>
      <Icon name={icon} size={20} />
    </button>
  );
}

export function LinkIcon({ icon, label, yellow, ...rest }: { icon: IconName; label: string; yellow?: boolean } & Omit<LinkProps, 'className'>) {
  return (
    <Link {...rest} aria-label={label} className={`ib ${yellow ? 'yellow' : ''}`}>
      <Icon name={icon} size={20} />
    </Link>
  );
}

/* Chips -------------------------------------------------------------- */
export function Chip({ tone = 'default', icon, children }: { tone?: 'default' | 'yellow' | 'soft' | 'hold' | 'dark'; icon?: IconName; children: ReactNode }) {
  return (
    <span className={`chip ${tone === 'default' ? '' : tone}`}>
      {icon && <Icon name={icon} size={13} />}
      {children}
    </span>
  );
}

/* Avatar with verification badge ------------------------------------ */
export type Verify = 'signed' | 'hold' | 'new' | 'none';
const BADGE: Record<Exclude<Verify, 'none'>, IconName> = { signed: 'tick', hold: 'unlink', new: 'warn' };

const MOOD: Record<Verify, Mood> = { signed: 'happy', hold: 'unsure', new: 'shy', none: 'idle' };
const FACE_PX = { sm: 34, xl: 56, md: 38 } as const;

/** The face is drawn from the wallet when we know it, else from the name. */
export function Avatar({ name, verify = 'none', size, wallet }: { name: string; verify?: Verify; size?: 'sm' | 'xl'; wallet?: string | null }) {
  const cls = verify === 'hold' ? 'hold' : verify === 'new' ? 'new' : '';
  return (
    <div className={`av face ${size ?? ''} ${cls}`} role="img" aria-label={name}>
      <WalletFace seed={wallet || name} size={FACE_PX[size ?? 'md']} mood={MOOD[verify]} />
      {verify !== 'none' && (
        <span className="vb">
          <Icon name={BADGE[verify]} size={13} />
        </span>
      )}
    </div>
  );
}

/* Layout bits -------------------------------------------------------- */
export function SectionHeader({ children, meta }: { children: ReactNode; meta?: ReactNode }) {
  return (
    <div className="sh">
      <span>{children}</span>
      {meta != null && <em className="num">{meta}</em>}
    </div>
  );
}

export const Group = ({ children, flush, style }: { children: ReactNode; flush?: boolean; style?: React.CSSProperties }) => (
  <div className={`grp ${flush ? 'flush' : ''}`} style={style}>{children}</div>
);

export function KeyValue({ k, children, mono }: { k: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="kv">
      <span>{k}</span>
      <b className={mono ? 'mono' : undefined}>{children}</b>
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; count?: number }[] }) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={value === o.id} className={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)}>
          {o.label}
          {!!o.count && <em>{o.count}</em>}
        </button>
      ))}
    </div>
  );
}

/* Stepper ------------------------------------------------------------ */
export type StepState = 'done' | 'now' | 'wait' | 'todo';
export function Stepper({ steps }: { steps: { title: string; sub?: ReactNode; state: StepState; n?: number; extra?: ReactNode }[] }) {
  return (
    <div className="stp">
      {steps.map((s, i) => (
        <div key={i} className={`st-i ${s.state === 'done' ? 'done' : s.state === 'todo' ? 'todo' : ''}`}>
          <span className={`sd ${s.state}`}>
            {s.state === 'done' ? <Icon name="tick" size={13} /> : s.state === 'wait' ? <i /> : s.state === 'now' ? s.n : s.state === 'todo' ? s.n : null}
          </span>
          <div>
            <div className="st-t">{s.title}</div>
            {s.sub && <div className="st-s">{s.sub}</div>}
            {s.extra}
          </div>
        </div>
      ))}
    </div>
  );
}

/* Sheet -------------------------------------------------------------- */
export function Sheet({ title, onClose, children }: { title?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const box = ref.current;
    const focusables = () => Array.from(box?.querySelectorAll<HTMLElement>('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])') ?? []).filter((n) => !n.hasAttribute('disabled'));
    (focusables()[1] ?? focusables()[0] ?? box)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return onClose();
      if (e.key !== 'Tab') return;
      const f = focusables();
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [onClose]);
  return (
    <>
      <div className="dim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <div className="grab" />
        <div className="sheet-h">
          {title ? <h2 className="t-h2">{title}</h2> : <span />}
          <button className="x" onClick={onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>
        {children}
      </div>
    </>
  );
}

export function Field({ id, label, hint, ...rest }: { id: string; label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} {...rest} />
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export const Art = ({ name, width, float, style }: { name: string; width: number; float?: boolean; style?: React.CSSProperties }) => (
  <img className={`art ${float ? 'float' : ''}`} src={`/art/${name}.png`} alt="" width={width} style={style} />
);
