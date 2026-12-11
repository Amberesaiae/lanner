import { describe, expect, it } from 'vitest';
import { formatAmount, formatWhole, parseAmount } from './amounts';
import { fromInvoiceRef, nextInvoiceId, toInvoiceRef } from './invoice';

describe('amounts (token decimals are never assumed)', () => {
  it('parses to base units for any decimals', () => {
    expect(parseAmount('12.5', 6)).toBe(12_500_000n);
    expect(parseAmount('12.5', 8)).toBe(1_250_000_000n);
    expect(parseAmount('1,000', 6)).toBe(1_000_000_000n);
    expect(parseAmount('.5', 2)).toBe(50n);
  });
  it('rejects empty, zero, negative, junk and too many decimals', () => {
    for (const s of ['', '.', '0', '0.00', '-1', 'abc', '1.2.3', '1.1234567']) expect(parseAmount(s, 6), s).toBeNull();
  });
  it('formats with grouping and two decimals by default', () => {
    expect(formatAmount(12_480_000_000n, 6)).toBe('12,480.00');
    expect(formatAmount(1_234_567n, 6)).toBe('1.234567');
    expect(formatAmount(0n, 6)).toBe('0.00');
    expect(formatAmount(5n, 0)).toBe('5');
    expect(formatAmount(-1_500_000n, 6)).toBe('-1.50');
  });
  it('formats whole limits without a fraction', () => expect(formatWhole(2_000_000_000n, 6)).toBe('2,000'));
  it('round-trips', () => expect(formatAmount(parseAmount('123456.78', 6)!, 6)).toBe('123,456.78'));
});

describe('invoice ids', () => {
  it('encodes like the contract tests (bytes32 of the text) and back', () => {
    expect(toInvoiceRef('INV-1042')).toBe('0x494e562d31303432000000000000000000000000000000000000000000000000');
    expect(fromInvoiceRef(toInvoiceRef('INV-1042'))).toBe('INV-1042');
  });
  it('refuses ids that do not fit', () => expect(() => toInvoiceRef('x'.repeat(33))).toThrow());
  it('numbers the next id past the highest in use', () => {
    expect(nextInvoiceId([])).toBe('INV-1001');
    expect(nextInvoiceId(['INV-1003', 'INV-1001', 'other'])).toBe('INV-1004');
  });
});
