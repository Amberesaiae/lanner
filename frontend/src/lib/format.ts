import type { Address } from './types';

const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (n: number) => nf.format(n);
export const whole = (n: number) => new Intl.NumberFormat('en-US').format(n);

export const short = (a: string, head = 6, tail = 4) => `${a.slice(0, head)}…${a.slice(-tail)}`;

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => /^[\p{L}\p{N}]/u.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const full = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

export const dayShort = (iso: string) => day.format(new Date(iso));
export const dayFull = (iso: string) => full.format(new Date(iso));
export const dayTime = (iso: string) => `${full.format(new Date(iso))}, ${time.format(new Date(iso))}`;

export function relative(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function dueLabel(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const days = Math.round((d.getTime() - now) / 86400000);
  if (days >= 0 && days < 7) return `Due ${new Intl.DateTimeFormat('en-GB', { weekday: 'short' }).format(d)}`;
  return `Due ${day.format(d)}`;
}

/** Pseudo-hash for the demo chain adapter. */
export function fakeHash(seed: string): Address {
  let h = 2166136261;
  let out = '';
  for (let r = 0; r < 8; r++) {
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i) + r;
      h = Math.imul(h, 16777619);
    }
    out += (h >>> 0).toString(16).padStart(8, '0');
  }
  return `0x${out}` as Address;
}
