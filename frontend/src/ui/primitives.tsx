import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { Icon, type IconName } from './Icon';
import { initials } from '../domain/format';

/* Buttons ------------------------------------------------------------ */
type Variant = 'lime' | 'ink' | 'mist' | 'line' | 'ghost';
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'lg' | 'md' | 'sm';
  icon?: IconName;
  loading?: boolean;
}

export function Button({ variant = 'lime', size = 'lg', icon, loading, children, disabled, className = '', ...rest }: BtnProps) {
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

export function LinkButton({ variant = 'lime', size = 'lg', icon, children, className = '', ...rest }: Omit<LinkProps, 'className'> & { variant?: Variant; size?: 'lg' | 'md' | 'sm'; icon?: IconName; className?: string }) {
  return (
    <Link {...rest} className={`btn ${variant} ${size === 'lg' ? '' : size} ${className}`}>
      {icon && <Icon name={icon} size={20} />}
      {children}
    </Link>
  );
}

export function IconButton({ icon, label, lime, ...rest }: { icon: IconName; label: string; lime?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} aria-label={label} className={`ib ${lime ? 'lime' : ''}`}>
      <Icon name={icon} size={20} />
    </button>
  );
}

export function LinkIcon({ icon, label, lime, ...rest }: { icon: IconName; label: string; lime?: boolean } & Omit<LinkProps, 'className'>) {
  return (
    <Link {...rest} aria-label={label} className={`ib ${lime ? 'lime' : ''}`}>
      <Icon name={icon} size={20} />
    </Link>
  );
}

/* Chips -------------------------------------------------------------- */
export function Chip({ tone = 'default', icon, children }: { tone?: 'default' | 'lime' | 'soft' | 'hold' | 'dark'; icon?: IconName; children: ReactNode }) {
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

export function Avatar({ name, verify = 'none', size }: { name: string; verify?: Verify; size?: 'sm' | 'xl' }) {
  const cls = verify === 'hold' ? 'hold' : verify === 'new' ? 'new' : '';
  return (
    <div className={`av ${size ?? ''} ${cls}`} aria-label={name}>
      {initials(name)}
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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="dim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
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

/** Art from public/art: WebP first (8–80 KB), PNG fallback. `alt` stays empty unless the picture carries meaning. */
export function Pic({ name, alt = '', ...img }: { name: string; alt?: string } & Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt'>) {
  return (
    <picture style={{ display: 'contents' }}>
      <source srcSet={`/art/webp/${name}.webp`} type="image/webp" />
      <img src={`/art/${name}.png`} alt={alt} decoding="async" {...img} />
    </picture>
  );
}

export const Art = ({ name, width, float, style }: { name: string; width: number; float?: boolean; style?: React.CSSProperties }) => (
  <Pic className={`art ${float ? 'float' : ''}`} name={name} width={width} style={style} />
);
