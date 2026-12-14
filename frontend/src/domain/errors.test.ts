import { describe, expect, it } from 'vitest';
import { describeError, WrongAccount } from './errors';

describe('describeError', () => {
  it('truncates the expected account so the banner cannot overflow', () => {
    const msg = describeError(new WrongAccount('0x5432a2d72EA9B6be2622043b96d98acaa84cCb05'));
    expect(msg).toBe('This business belongs to account 0x5432…Cb05. Switch to that account in your wallet, then try again.');
  });
});
