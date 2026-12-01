import { formatUnits, parseUnits } from 'viem';

/** Token amounts are bigint base units everywhere. Decimals come from the token, never a constant. */
export function parseAmount(input: string, decimals: number): bigint | null {
  const s = input.trim().replace(/,/g, '');
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return null;
  const [, frac = ''] = s.split('.');
  if (frac.length > decimals) return null;
  try {
    const v = parseUnits(s, decimals);
    return v > 0n ? v : null;
  } catch {
    return null;
  }
}

/** "12,480.00": grouped, at least `min` fraction digits, no more than the token has. */
export function formatAmount(units: bigint, decimals: number, min = 2): string {
  const neg = units < 0n;
  const [int = '0', frac = ''] = formatUnits(neg ? -units : units, decimals).split('.');
  const trimmed = frac.replace(/0+$/, '');
  const f = trimmed.length >= min ? trimmed : trimmed.padEnd(Math.min(min, decimals), '0');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}${f ? '.' + f : ''}`;
}

/** Whole-number display for limits ("2,000"), keeping decimals only if present. */
export function formatWhole(units: bigint, decimals: number): string {
  return formatAmount(units, decimals, 0);
}

export const toUnits = (display: string, decimals: number): bigint => parseUnits(display, decimals);
