import { keccak256, stringToHex } from 'viem';
import type { Address } from '../domain/types';

/**
 * An address-poisoning look-alike: same first 6 and last 4 hex digits, different middle.
 * This is what a convincing "we changed our bank details" email would carry.
 */
export function lookalike(a: Address, salt = ''): Address {
  const h = keccak256(stringToHex(`${a}:${salt}`)).slice(2);
  const body = a.slice(2);
  const mid = body.slice(4, 36).split('').map((c, i) => { const n = h[i]!; return n === c.toLowerCase() ? ((parseInt(n, 16) + 1) % 16).toString(16) : n; }).join('');
  return `0x${body.slice(0, 4)}${mid}${body.slice(36)}` as Address;
}
