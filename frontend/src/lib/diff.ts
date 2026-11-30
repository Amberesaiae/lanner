/**
 * Character-level comparison of two EVM addresses, so a look-alike
 * (same start, same end, different middle) is visible at a glance.
 */
export interface DiffChar {
  ch: string;
  differs: boolean;
}

export function diffAddresses(a: string, b: string): { a: DiffChar[]; b: DiffChar[]; changed: number } {
  const len = Math.max(a.length, b.length);
  const ra: DiffChar[] = [];
  const rb: DiffChar[] = [];
  let changed = 0;
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? '';
    const y = b[i] ?? '';
    const differs = x.toLowerCase() !== y.toLowerCase();
    if (differs) changed++;
    if (x) ra.push({ ch: x, differs });
    if (y) rb.push({ ch: y, differs });
  }
  return { a: ra, b: rb, changed };
}

/** Split into fixed-width rows (the wallet block shows 3 rows of 14). */
export function toRows<T>(chars: T[], width: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < chars.length; i += width) rows.push(chars.slice(i, i + width));
  return rows;
}
