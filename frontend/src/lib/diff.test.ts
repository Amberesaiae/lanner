import { describe, expect, it } from 'vitest';
import { diffAddresses, toRows } from './diff';
import { ADDR } from './seed';

describe('diffAddresses', () => {
  it('marks nothing when identical', () => {
    const r = diffAddresses(ADDR.ama, ADDR.ama);
    expect(r.changed).toBe(0);
    expect(r.a.every((c) => !c.differs)).toBe(true);
  });
  it('is case-insensitive (checksum casing is not a difference)', () => {
    expect(diffAddresses('0xAbC', '0xaBc').changed).toBe(0);
  });
  it('flags the look-alike: same start and end, different middle', () => {
    const r = diffAddresses(ADDR.northline, ADDR.northlineLook);
    expect(r.changed).toBeGreaterThan(10);
    expect(r.a.slice(0, 6).every((c) => !c.differs)).toBe(true);
    expect(r.a.slice(-4).every((c) => !c.differs)).toBe(true);
  });
  it('keeps both sides aligned', () => {
    const r = diffAddresses(ADDR.northline, ADDR.northlineLook);
    expect(r.a.length).toBe(42);
    expect(r.b.length).toBe(42);
  });
});

describe('toRows', () => {
  it('splits 42 chars into 3 rows of 14 and 2 rows of 21', () => {
    const c = [...ADDR.ama];
    expect(toRows(c, 14).map((r) => r.length)).toEqual([14, 14, 14]);
    expect(toRows(c, 21).map((r) => r.length)).toEqual([21, 21]);
  });
});
