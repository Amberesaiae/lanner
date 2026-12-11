import { Fragment, useMemo } from 'react';
import { diffAddresses, toRows, type DiffChar } from '../domain/diff';
import { Icon, type IconName } from './Icon';
import type { ReactNode } from 'react';
import { WalletFace } from './WalletFace';

const plainChars = (a: string): DiffChar[] => [...a].map((ch) => ({ ch, differs: false }));

function AddrRows({ chars, width, wide }: { chars: DiffChar[]; width: number; wide?: boolean }) {
  return (
    <div className={`wc-addr ${wide ? 'wide' : ''}`} role="img" aria-label={chars.map((c) => c.ch).join('')}>
      {toRows(chars, width).map((row, i) => (
        <div key={i} aria-hidden>
          {row.map((c, j) => (c.differs ? <mark key={j}>{c.ch}</mark> : <Fragment key={j}>{c.ch}</Fragment>))}
        </div>
      ))}
    </div>
  );
}

interface BlockProps {
  tone: 'signed' | 'unsigned';
  label: string;
  tag: string;
  who: string;
  chars: DiffChar[];
  foot?: ReactNode;
  footIcon?: IconName;
  /** full-width blocks wrap the 42-char address in 2 rows, half-width in 3 */
  wide?: boolean;
  /** Wallet address the face is drawn from: a look-alike address draws a different face. */
  seed?: string;
}

export function WalletBlock({ tone, label, tag, who, chars, foot, footIcon = 'tick', wide, seed }: BlockProps) {
  return (
    <div className={`wc ${tone}`}>
      <div className="wc-top">
        <span className="wc-lbl">{label}</span>
        <span className="wc-tag">
          {tone === 'signed' && <Icon name="tick" size={13} />}
          {tag}
        </span>
      </div>
      {seed && <div className="wc-face"><WalletFace seed={seed} size={wide ? 64 : 52} mood={tone === 'signed' ? 'happy' : 'unsure'} /></div>}
      <div className="wc-who">{who}</div>
      <AddrRows chars={chars} width={wide ? 21 : 14} wide={wide} />
      {foot && (
        <div className="wc-foot">
          <Icon name={footIcon} size={16} />
          {foot}
        </div>
      )}
    </div>
  );
}

/** Side-by-side comparison. Differing characters are marked in both blocks. */
export function WalletPair(props: {
  onFile: { address: string; who: string; tag?: string };
  onInvoice: { address: string; who: string; signed: boolean; tag?: string };
  labels?: [string, string];
}) {
  const d = useMemo(() => diffAddresses(props.onFile.address, props.onInvoice.address), [props.onFile.address, props.onInvoice.address]);
  const [l1, l2] = props.labels ?? ['On file', 'Invoice'];
  return (
    <div className="wcs">
      <WalletBlock tone="signed" label={l1} tag={props.onFile.tag ?? 'Signed'} who={props.onFile.who} chars={d.a} seed={props.onFile.address} />
      <WalletBlock
        tone={props.onInvoice.signed ? 'signed' : 'unsigned'}
        label={l2}
        tag={props.onInvoice.tag ?? (props.onInvoice.signed ? 'Signed' : 'Unsigned')}
        who={props.onInvoice.who}
        chars={d.b}
        seed={props.onInvoice.address}
      />
      <div className="wc-ne" role="alert" aria-label={`${d.changed} characters differ`}>≠</div>
    </div>
  );
}

export const plain = plainChars;

/** `address` is what gets copied; `display` is what is shown (usually shortened). */
export function WalletChip({ label, address, display, tone = 'signed', icon }: { label: string; address: string; display?: string; tone?: 'signed' | 'unsigned'; icon?: IconName }) {
  const copy = () => navigator.clipboard?.writeText(address).catch(() => undefined);
  return (
    <button className={`wchip ${tone}`} onClick={copy} aria-label={`${label}: ${address}. Copy address`}>
      <span className="ico">
        <Icon name={icon ?? (tone === 'signed' ? 'tick' : 'unlink')} size={16} />
      </span>
      <span className="tx">
        <div className="k2">{label}</div>
        <div className="ad">{display ?? address}</div>
      </span>
      <Icon name="copy" size={20} className="cp" />
    </button>
  );
}
