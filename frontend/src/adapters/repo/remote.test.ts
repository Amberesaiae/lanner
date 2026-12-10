import { describe, expect, it } from 'vitest';
import { RemoteRepository } from './remote';
import type { Snapshot } from '../../domain/types';

const snap: Snapshot = { version: 2, owner: '0x' + '1'.repeat(40) as never, businessName: 'B', agentAddress: null, invoices: [] };

describe('RemoteRepository save queue (B10)', () => {
  it('keeps saving after one failure', async () => {
    let n = 0;
    const fetcher = (async () => {
      n++;
      return n === 1 ? new Response('{"error":"boom"}', { status: 500 }) : new Response('{"version":2}', { status: 200 });
    }) as typeof fetch;
    const repo = new RemoteRepository('/api', 1, fetcher);
    await expect(repo.save(snap)).rejects.toThrow('boom');
    await expect(repo.save(snap)).resolves.toBeUndefined();
    expect(n).toBe(2);
  });
});
