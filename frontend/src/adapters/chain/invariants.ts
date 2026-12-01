import { describe, expect, it } from 'vitest';
import { ChainRevert } from '../../domain/errors';
import { toInvoiceRef } from '../../domain/invoice';
import type { Address } from '../../domain/types';
import type { Harness, Who } from './conformance';

const U = (n: number) => BigInt(n) * 1_000_000n;

/** Tiny deterministic PRNG so a failing run can be replayed from its seed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/**
 * Randomised operation sequences with the properties SpritePay promises, checked after every step:
 *  1. Money leaves the owner only to a wallet that payee had REGISTERED at that moment.
 *  2. No invoice is paid twice.
 *  3. The agent never spends more than its per-invoice cap or its daily cap.
 *  4. Attackers, and anyone without the intent, move nothing.
 *  5. The owner's balance falls by exactly the sum of successful payments.
 */
export function chainInvariants(name: string, fresh: () => Promise<Harness>, opts: { seeds: number[]; steps: number }) {
  describe(`invariants: ${name}`, () => {
    for (const seed of opts.seeds) {
      it(`holds for random sequence (seed ${seed})`, async () => {
        const h = await fresh();
        const r = rng(seed);
        const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
        const owner = h.addr('owner');
        await h.mint(owner, U(1_000_000));
        await h.as('owner').approve(U(1_000_000));
        const cap = { invoice: U(500), day: U(1_500) };
        await h.as('owner').setIntent({ agent: h.addr('agent'), maxPerInvoice: cap.invoice, maxPerDay: cap.day, expiry: (await h.as('owner').now()) + 365 * 86_400_000 });
        await h.as('payee').registerPayee(h.addr('wallet1'));
        await h.as('attacker').registerPayee(h.addr('attacker')); // a registered payee nobody approved
        let approved = false;

        let registered: Address = h.addr('wallet1');
        const paid = new Set<string>();
        let total = 0n;
        const spentByDay = new Map<number, bigint>();
        const startBal = await h.as('stranger').balanceOf(owner);
        const watch: Who[] = ['wallet1', 'wallet2', 'recovered', 'attacker', 'stranger'];
        const before = new Map<Who, bigint>();
        for (const w of watch) before.set(w, await h.as('stranger').balanceOf(h.addr(w)));

        for (let step = 0; step < opts.steps; step++) {
          const op = pick(['pay', 'pay', 'pay', 'pay-attacker', 'rotate', 'pause', 'unpause', 'time', 'approve'] as const);
          if (op === 'pay' || op === 'pay-attacker') {
            const who: Who = op === 'pay-attacker' ? 'attacker' : pick(['agent', 'agent', 'owner'] as const);
            const ref = `R${Math.floor(r() * 12)}`;
            const toAttacker = who === 'agent' && r() < 0.2;
            const amount = U(1 + Math.floor(r() * 700));
            const day = Math.floor((await h.as('owner').now()) / 86_400_000);
            const ownerBefore = await h.as('stranger').balanceOf(owner);
            const destBefore = await h.as('stranger').balanceOf(registered);
            let ok = true;
            try { await h.as(who).pay({ owner, ref: toInvoiceRef(ref), payee: h.addr(toAttacker ? 'attacker' : 'payee'), amount }); }
            catch (e) { ok = false; expect(e, `step ${step}: ${String(e)}`).toBeInstanceOf(ChainRevert); }
            if (ok) {
              expect(who, 'only the owner or the intent agent can pay').not.toBe('attacker');
              expect(toAttacker, 'the agent never pays an unapproved payee').toBe(false);
              if (who === 'agent') expect(approved, 'the agent only pays approved payees').toBe(true);
              if (who === 'owner') approved = true;
              expect(paid.has(ref), `invoice ${ref} paid twice`).toBe(false);
              expect(amount <= cap.invoice, 'per-invoice cap').toBe(true);
              const d = (spentByDay.get(day) ?? 0n) + amount;
              expect(d <= cap.day, 'daily cap').toBe(true);
              spentByDay.set(day, d);
              paid.add(ref); total += amount;
              expect(await h.as('stranger').balanceOf(registered), 'money reached the registered wallet').toBe(destBefore + amount);
              expect(await h.as('stranger').balanceOf(owner)).toBe(ownerBefore - amount);
            } else {
              expect(await h.as('stranger').balanceOf(owner), 'a failed payment moved nothing').toBe(ownerBefore);
            }
          } else if (op === 'rotate') {
            const next = pick([h.addr('wallet1'), h.addr('wallet2'), h.addr('recovered')]);
            if (next !== registered) {
              // A forged rotation (signed by the attacker) must fail; the real one is signed by the current wallet.
              await expect(h.as('payee').rotateWallet(h.addr('attacker'), h.addr('attacker'))).rejects.toBeInstanceOf(ChainRevert);
              const signer = (['wallet1', 'wallet2', 'recovered'] as const).find((w) => h.addr(w) === registered)!;
              await h.as('payee').rotateWallet(next, h.addr(signer));
              registered = next;
            }
          } else if (op === 'pause') await h.as('owner').pause();
          else if (op === 'approve') { await h.as('owner').approvePayee(h.addr('payee')); approved = true; }
          else if (op === 'unpause') await h.as('owner').unpause();
          else await h.as('owner').advanceTime(Math.floor(r() * 30) * 3_600_000);
        }

        expect(await h.as('stranger').balanceOf(owner)).toBe(startBal - total);
        expect(await h.as('stranger').balanceOf(h.addr('attacker')), 'the attacker received nothing').toBe(before.get('attacker'));
        expect(await h.as('stranger').balanceOf(h.addr('stranger'))).toBe(before.get('stranger'));
        let received = 0n;
        for (const w of ['wallet1', 'wallet2', 'recovered'] as const) received += (await h.as('stranger').balanceOf(h.addr(w))) - before.get(w)!;
        expect(received, 'every paid unit is in a registered wallet').toBe(total);
      }, 120_000);
    }
  });
}
