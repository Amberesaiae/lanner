const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const full = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });

export const short = (a: string, head = 6, tail = 4) => (a.length <= head + tail + 1 ? a : `${a.slice(0, head)}…${a.slice(-tail)}`);

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((w) => /^[\p{L}\p{N}]/u.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

export const dayShort = (ms: number) => day.format(ms);
export const dayFull = (ms: number) => full.format(ms);
export const clock = (ms: number) => time.format(ms);
export const dayTime = (ms: number) => `${full.format(ms)}, ${time.format(ms)}`;

export function relative(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function dueLabel(ms: number, now: number): string {
  const days = Math.round((ms - now) / 86_400_000);
  if (days < 0) return 'Overdue';
  if (days < 7) return `Due ${weekday.format(ms)}`;
  return `Due ${day.format(ms)}`;
}

/** "in 51 h" / "in 2 d" until a future time. */
export function countdown(ms: number, now: number): string {
  const h = Math.max(0, Math.ceil((ms - now) / 3_600_000));
  return h >= 48 ? `${Math.ceil(h / 24)} days` : `${h} hour${h === 1 ? '' : 's'}`;
}
