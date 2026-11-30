import { describe, expect, it } from 'vitest';
import { dueLabel, initials, money, short } from './format';

describe('format', () => {
  it('ignores ampersands in initials', () => {
    expect(initials('Kofi & Co.')).toBe('KC');
    expect(initials('Northline Logistics')).toBe('NL');
  });
  it('formats money with two decimals', () => expect(money(12480)).toBe('12,480.00'));
  it('shortens addresses', () => expect(short('0x1234567890abcdef')).toBe('0x1234…cdef'));
  it('labels near due dates by weekday and far ones by date', () => {
    const now = Date.UTC(2026, 10, 30, 12);
    expect(dueLabel(new Date(now + 2 * 86400000).toISOString(), now)).toMatch(/^Due [A-Z][a-z]{2}$/);
    expect(dueLabel(new Date(now + 20 * 86400000).toISOString(), now)).toMatch(/^Due \d+ [A-Z][a-z]{2}$/);
  });
});
