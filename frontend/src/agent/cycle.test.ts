import { describe, expect, it } from 'vitest';
import { SimulatedLedger } from '../adapters/chain/ledger';
import { DemoChain, deriveAddress } from '../adapters/chain/demo';
import { readView } from './cycle';
import type { Snapshot } from '../domain/types';

const U = (n: number) => BigInt(n) * 1_000_000n;

describe('readView history (B4)', () => {
  it('a failing log query does not stop the read; the last change still counts', async () => {
    const ledger = new SimulatedLedger();
    const base = new DemoChain({ ledger, network: { chainId: 1, name: 't', nativeSymbol: 'X' }, token: { address: deriveAddress('t'), symbol: 'T', decimals: 6 }, latencyMs: 0 });
    const [owner, payee, wallet] = ['o', 'p', 'w'].map(deriveAddress) as [`0x${string}`, `0x${string}`, `0x${string}`];
    ledger.mint(owner, U(10));
    await base.actAs(payee).registerPayee(wallet);
    const chain = base.actAs(owner);
    const broken = Object.create(chain, { walletHistory: { value: async () => { throw new Error('range too large'); } } });
    const s: Snapshot = { version: 2, owner, businessName: null, agentAddress: null, invoices: [{ id: 'I', payee, payeeName: 'A', memo: '', amount: U(1), dueAt: 1, createdAt: 1, claimedWallet: null, status: 'ready' } as never] };
    const v = await readView({ chain: broken, agent: null, recentChangeMs: 72 * 3_600_000, gasMin: null }, s);
    const h = v!.payees[payee.toLowerCase()]!.history;
    expect(h).toHaveLength(1);
    expect(h[0]!.at).toBe(v!.payees[payee.toLowerCase()]!.chain.lastChangedAt);
  });

  it('skips the log read for a payee unchanged beyond the window when history is not needed', async () => {
    const ledger = new SimulatedLedger();
    const base = new DemoChain({ ledger, network: { chainId: 1, name: 't', nativeSymbol: 'X' }, token: { address: deriveAddress('t'), symbol: 'T', decimals: 6 }, latencyMs: 0 });
    const [owner, payee, wallet] = ['o', 'p', 'w'].map(deriveAddress) as [`0x${string}`, `0x${string}`, `0x${string}`];
    await base.actAs(payee).registerPayee(wallet);
    ledger.advance(10 * 86_400_000);
    let reads = 0;
    const chain = Object.create(base.actAs(owner), { walletHistory: { value: async () => { reads++; return []; } } });
    const s: Snapshot = { version: 2, owner, businessName: null, agentAddress: null, invoices: [{ id: 'I', payee, payeeName: 'A', memo: '', amount: 1n, dueAt: 1, createdAt: 1, claimedWallet: null, status: 'ready' } as never] };
    await readView({ chain, agent: null, recentChangeMs: 72 * 3_600_000, gasMin: null, fetchHistory: false }, s);
    expect(reads).toBe(0);
    await readView({ chain, agent: null, recentChangeMs: 72 * 3_600_000, gasMin: null }, s);
    expect(reads).toBe(1);
  });
});

describe('agentHere from the on-chain intent', () => {
  it('still runs when the snapshot lost agentAddress but this browser holds the authorised key', async () => {
    const ledger = new SimulatedLedger();
    const base = new DemoChain({ ledger, network: { chainId: 1, name: 't', nativeSymbol: 'X' }, token: { address: deriveAddress('t'), symbol: 'T', decimals: 6 }, latencyMs: 0 });
    const [owner, agentAddr] = ['owner2', 'agent2'].map(deriveAddress) as [`0x${string}`, `0x${string}`];
    ledger.mint(owner, U(1000));
    ledger.approve(owner, U(1000));
    ledger.setIntent(owner, { agent: agentAddr, maxPerInvoice: U(100), maxPerDay: U(500), expiry: ledger.now() + 86_400_000 });
    const agent = base.actAs(agentAddr);
    await agent.connect({ as: agentAddr });
    const s: Snapshot = { version: 2, owner, businessName: 'B', agentAddress: null, invoices: [] };
    const v = await readView({ chain: base.actAs(owner), agent, recentChangeMs: 72 * 3_600_000, gasMin: null }, s);
    expect(v!.agentHere).toBe(true);
  });
});
