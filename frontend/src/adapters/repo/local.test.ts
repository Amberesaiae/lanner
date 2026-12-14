import { describe, expect, it } from 'vitest';
import { LocalRepository } from './local';
import { encodeSnapshot } from './codec';
import type { Address, Snapshot } from '../../domain/types';

const A = '0x1111111111111111111111111111111111111111' as Address;
const B = '0x2222222222222222222222222222222222222222' as Address;
const snap = (owner: Address, name: string): Snapshot => ({ version: 2, owner, businessName: name, agentAddress: null, invoices: [] });

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  } as Storage;
}

describe('owner-scoped LocalRepository (real wallet mode)', () => {
  it('loads nothing before a wallet connects', async () => {
    const repo = new LocalRepository('lanner.chain.44005.snapshot', fakeStorage(), true);
    expect((await repo.load()).owner).toBeNull();
  });

  it('a fresh wallet starts empty; wallets never see each other; reconnect restores', async () => {
    const storage = fakeStorage();
    const repo = new LocalRepository('lanner.chain.44005.snapshot', storage, true);
    expect((await repo.useOwner(A)).invoices).toEqual([]);
    await repo.save(snap(A, 'A Business'));
    const b = await repo.useOwner(B);
    expect(b.businessName).toBeNull();
    expect(b.invoices).toEqual([]);
    await repo.save(snap(B, 'B Business'));
    expect((await repo.useOwner(A)).businessName).toBe('A Business');
    expect((await repo.useOwner(B)).businessName).toBe('B Business');
  });

  it('migrates a legacy unscoped snapshot only to its recorded owner', async () => {
    const storage = fakeStorage();
    storage.setItem('lanner.chain.44005.snapshot', encodeSnapshot(snap(A, 'Legacy Co')));
    const repo = new LocalRepository('lanner.chain.44005.snapshot', storage, true);
    expect((await repo.useOwner(B)).businessName).toBeNull();
    expect((await repo.useOwner(A)).businessName).toBe('Legacy Co');
  });

  it('forgetOwner keeps the data for reconnect', async () => {
    const repo = new LocalRepository('k', fakeStorage(), true);
    await repo.useOwner(A);
    await repo.save(snap(A, 'Keep Me'));
    repo.forgetOwner();
    expect((await repo.load()).owner).toBeNull();
    expect((await repo.useOwner(A)).businessName).toBe('Keep Me');
  });
});
