import { SimulatedLedger } from './ledger';
import { DemoChain, deriveAddress } from './demo';
import { chainConformance, type Harness, type Who } from './conformance';
import { chainInvariants } from './invariants';
import { toInvoiceRef } from '../../domain/invoice';
import { describe, expect, it } from 'vitest';

const WHO: Who[] = ['owner', 'agent', 'payee', 'wallet1', 'wallet2', 'recovered', 'attacker', 'stranger'];

const demoHarness = async (): Promise<Harness> => {
  const ledger = new SimulatedLedger();
  const base = new DemoChain({ ledger, network: { chainId: 1, name: 't', nativeSymbol: 'X' }, token: { address: deriveAddress('token'), symbol: 'tUSD8', decimals: 6 }, latencyMs: 0 });
  return { as: (w) => base.actAs(deriveAddress(w)), addr: (w) => deriveAddress(w), mint: async (to, n) => ledger.mint(to, n), fundNative: async (to, n) => { ledger.mintNative(to, n - ledger.nativeBalanceOf(to)); } };
};
chainConformance('simulated ledger', demoHarness);
chainInvariants('simulated ledger', demoHarness, { seeds: [1, 2, 3, 4, 5, 6, 7, 8], steps: 120 });

describe('simulated ledger persistence', () => {
  it('round-trips through serialize/restore, including bigint and the clock', () => {
    const l = new SimulatedLedger();
    const [a, b] = [deriveAddress('a'), deriveAddress('b')];
    l.mint(a, 5n); l.approve(a, 4n); l.register(b, b); l.advance(1000);
    const r = SimulatedLedger.restore(l.serialize());
    expect(r.balanceOf(a)).toBe(5n);
    expect(r.allowanceOf(a)).toBe(4n);
    expect(r.payee(b).registered).toBe(true);
    expect(r.now() - l.now()).toBeLessThan(50);
    expect(r.logs.length).toBe(l.logs.length);
  });
  it('invoice refs round-trip', () => expect(toInvoiceRef('INV-1042')).toMatch(/^0x494e562d31303432/));
  it('derived addresses are stable and distinct', () => {
    expect(deriveAddress('x')).toBe(deriveAddress('x'));
    expect(deriveAddress('x')).not.toBe(deriveAddress('y'));
  });
  it('every WHO has an address', () => WHO.forEach((w) => expect(deriveAddress(w)).toMatch(/^0x[0-9a-fA-F]{40}$/)));
});
