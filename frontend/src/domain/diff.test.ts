import { describe, expect, it } from 'vitest';
import { deriveAddress } from '../adapters/chain/demo';
import { lookalike } from '../seeds/lookalike';
import { diffAddresses, toRows } from './diff';

const A = deriveAddress('diff');
describe('diffAddresses', () => {
  it('marks nothing when identical', () => expect(diffAddresses(A, A).changed).toBe(0));
  it('ignores checksum casing', () => expect(diffAddresses('0xAbC', '0xaBc').changed).toBe(0));
  it('flags a look-alike in the middle only, keeping both sides aligned', () => {
    const r = diffAddresses(A, lookalike(A));
    expect(r.changed).toBeGreaterThan(10);
    expect(r.a.slice(0, 6).every((c) => !c.differs)).toBe(true);
    expect(r.a.slice(-4).every((c) => !c.differs)).toBe(true);
    expect([r.a.length, r.b.length]).toEqual([42, 42]);
  });
});
describe('toRows', () => {
  it('splits 42 characters into 3×14 and 2×21', () => {
    expect(toRows([...A], 14).map((r) => r.length)).toEqual([14, 14, 14]);
    expect(toRows([...A], 21).map((r) => r.length)).toEqual([21, 21]);
  });
});
