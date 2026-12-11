import { describe, expect, it } from 'vitest';
import { chunkedRange } from './viem';

describe('chunkedRange (B4)', () => {
  it('never asks for more than the limit and covers every block exactly once', async () => {
    const calls: [bigint, bigint][] = [];
    await chunkedRange(0n, 2500n, 1000n, async (a, b) => { calls.push([a, b]); return []; });
    expect(calls).toEqual([[0n, 999n], [1000n, 1999n], [2000n, 2500n]]);
  });
  it('handles a single block and an empty range', async () => {
    const calls: [bigint, bigint][] = [];
    await chunkedRange(5n, 5n, 1000n, async (a, b) => { calls.push([a, b]); return []; });
    await chunkedRange(6n, 5n, 1000n, async (a, b) => { calls.push([a, b]); return []; });
    expect(calls).toEqual([[5n, 5n]]);
  });
});
