import { describe, expect, it } from 'vitest';
import { ChainRevert, type RevertCode } from '../../domain/errors';
import { toInvoiceRef } from '../../domain/invoice';
import type { Address } from '../../domain/types';
import type { ChainPort } from '../../ports/chain';

export type Who = 'owner' | 'agent' | 'payee' | 'wallet1' | 'wallet2' | 'recovered' | 'attacker' | 'stranger';

/** What a chain adapter must provide for the conformance suite. */
export interface Harness {
  /** A port acting as this account. `addr` is stable for the harness lifetime. */
  as(who: Who): ChainPort;
  addr(who: Who): Address;
  mint(to: Address, amount: bigint): Promise<void>;
  /** Set an account's gas balance. */
  fundNative(to: Address, amount: bigint): Promise<void>;
}

const U = (n: number) => BigInt(n) * 1_000_000n; // 6-decimals test token

const rejects = async (p: Promise<unknown>, code: RevertCode) => {
  try {
    await p;
  } catch (e) {
    expect(e, `expected revert ${code}`).toBeInstanceOf(ChainRevert);
    expect((e as ChainRevert).code).toBe(code);
    return;
  }
  throw new Error(`expected revert ${code}, but it succeeded`);
};

/**
 * One behavioural spec for every ChainPort. It mirrors contracts/test/SpritePay.t.sol, so the
 * simulated ledger and the real contracts are held to the same rules.
 * `fresh` must return an isolated chain each time (new contracts / new ledger).
 */
export function chainConformance(name: string, fresh: () => Promise<Harness>) {
  const setup = async () => {
    const h = await fresh();
    const owner = h.as('owner');
    await h.mint(h.addr('owner'), U(100_000));
    await owner.approve(U(50_000));
    const now = await owner.now();
    await owner.setIntent({ agent: h.addr('agent'), maxPerInvoice: U(500), maxPerDay: U(1_000), expiry: now + 30 * 86_400_000 });
    await h.as('payee').registerPayee(h.addr('wallet1'));
    await owner.approvePayee(h.addr('payee'));
    return h;
  };

  describe(`ChainPort conformance: ${name}`, () => {
    it('reads the token and balances', async () => {
      const h = await setup();
      const p = h.as('owner');
      expect(p.token.decimals).toBe(6);
      expect(await p.balanceOf(h.addr('owner'))).toBe(U(100_000));
      expect(await p.allowanceOf(h.addr('owner'))).toBe(U(50_000));
    });

    describe('payee registry', () => {
      it('registers a payout wallet and records history', async () => {
        const h = await setup();
        const s = await h.as('stranger').payee(h.addr('payee'));
        expect(s).toMatchObject({ registered: true, payoutWallet: h.addr('wallet1'), nonce: 0n, recovery: null });
        const hist = await h.as('stranger').walletHistory(h.addr('payee'));
        expect(hist.map((e) => e.kind)).toEqual(['registered']);
        expect(hist[0]!.wallet).toBe(h.addr('wallet1'));
      });
      it('reports an unregistered payee as such', async () => {
        const h = await setup();
        expect(await h.as('owner').payee(h.addr('stranger'))).toMatchObject({ registered: false, payoutWallet: null });
      });
      it('refuses a second registration and a zero wallet', async () => {
        const h = await setup();
        await rejects(h.as('payee').registerPayee(h.addr('wallet2')), 'AlreadyRegistered');
        await rejects(h.as('stranger').registerPayee('0x0000000000000000000000000000000000000000'), 'ZeroAddress');
      });
      it('rotates only with the CURRENT wallet’s signature, and burns the nonce', async () => {
        const h = await setup();
        const payee = h.as('payee');
        await rejects(payee.rotateWallet(h.addr('attacker'), h.addr('attacker')), 'InvalidSignature');
        await payee.rotateWallet(h.addr('wallet2'), h.addr('wallet1'));
        const s = await payee.payee(h.addr('payee'));
        expect(s.payoutWallet).toBe(h.addr('wallet2'));
        expect(s.nonce).toBe(1n);
        const hist = await payee.walletHistory(h.addr('payee'));
        expect(hist.map((e) => e.kind)).toEqual(['registered', 'rotated']);
        expect(hist[1]).toMatchObject({ wallet: h.addr('wallet2'), previous: h.addr('wallet1') });
      });
      it('cannot rotate an unregistered payee', async () => {
        const h = await setup();
        await rejects(h.as('stranger').rotateWallet(h.addr('wallet2')), 'NotRegistered');
      });
    });

    describe('recovery (72h, vetoable)', () => {
      it('only the payee requests; a pending recovery can’t be replaced or restarted (F-1)', async () => {
        const h = await setup();
        await rejects(h.as('attacker').requestRecovery(h.addr('payee'), h.addr('attacker')), 'NotPayee');
        await h.as('payee').requestRecovery(h.addr('payee'), h.addr('recovered'));
        const first = (await h.as('stranger').payee(h.addr('payee'))).recovery!;
        await h.as('payee').advanceTime(3_600_000);
        await rejects(h.as('payee').requestRecovery(h.addr('payee'), h.addr('wallet2')), 'RecoveryPending');
        expect((await h.as('stranger').payee(h.addr('payee'))).recovery).toEqual(first);
      });
      it('only the current wallet vetoes', async () => {
        const h = await setup();
        const delay = await h.as('payee').recoveryDelayMs();
        const before = await h.as('payee').now();
        await h.as('payee').requestRecovery(h.addr('payee'), h.addr('recovered'));
        const s = await h.as('stranger').payee(h.addr('payee'));
        expect(s.recovery?.newWallet).toBe(h.addr('recovered'));
        expect(s.recovery!.executableAt).toBeGreaterThanOrEqual(before + delay - 5_000);
        await rejects(h.as('attacker').vetoRecovery(h.addr('payee')), 'NotCurrentWallet');
        await h.as('wallet1').vetoRecovery(h.addr('payee'));
        expect((await h.as('stranger').payee(h.addr('payee'))).recovery).toBeNull();
        await rejects(h.as('wallet1').vetoRecovery(h.addr('payee')), 'NoPendingRecovery');
      });
      it('finalises only after the delay, then pays the new wallet and invalidates the nonce', async () => {
        const h = await setup();
        const p = h.as('stranger');
        await rejects(p.finalizeRecovery(h.addr('payee')), 'NoPendingRecovery');
        await h.as('payee').requestRecovery(h.addr('payee'), h.addr('recovered'));
        await rejects(p.finalizeRecovery(h.addr('payee')), 'RecoveryTooEarly');
        await p.advanceTime((await p.recoveryDelayMs()) + 60_000);
        await p.finalizeRecovery(h.addr('payee'));
        const s = await p.payee(h.addr('payee'));
        expect(s).toMatchObject({ payoutWallet: h.addr('recovered'), recovery: null, nonce: 1n });
        expect((await p.walletHistory(h.addr('payee'))).map((e) => e.kind)).toEqual(['registered', 'recovered']);
      });
      it('cannot open a recovery for an unregistered payee', async () => {
        const h = await setup();
        await rejects(h.as('stranger').requestRecovery(h.addr('stranger'), h.addr('attacker')), 'NotRegistered');
      });
    });

    describe('intent and pause', () => {
      it('stores and clears the intent', async () => {
        const h = await setup();
        const o = h.as('owner');
        const i = await o.intentOf(h.addr('owner'));
        expect(i).toMatchObject({ agent: h.addr('agent'), maxPerInvoice: U(500), maxPerDay: U(1_000) });
        await o.clearIntent();
        expect(await o.intentOf(h.addr('owner'))).toBeNull();
      });
      it('pauses and resumes', async () => {
        const h = await setup();
        const o = h.as('owner');
        await o.pause();
        expect(await o.isPaused(h.addr('owner'))).toBe(true);
        await o.unpause();
        expect(await o.isPaused(h.addr('owner'))).toBe(false);
      });
    });

    describe('pay (no destination parameter)', () => {
      const pay = (h: Harness, who: Who, ref: string, amount: number, payee: Who = 'payee') =>
        h.as(who).pay({ owner: h.addr('owner'), ref: toInvoiceRef(ref), payee: h.addr(payee), amount: U(amount) });

      it('pays the REGISTERED wallet, once, and leaves a readable receipt', async () => {
        const h = await setup();
        const tx = await pay(h, 'agent', 'INV-1', 200);
        const o = h.as('stranger');
        expect(await o.balanceOf(h.addr('wallet1'))).toBe(U(200));
        expect(await o.balanceOf(h.addr('attacker'))).toBe(0n);
        expect(await o.balanceOf(h.addr('owner'))).toBe(U(100_000 - 200));
        expect(await o.spentToday(h.addr('owner'))).toBe(U(200));
        expect(await o.isPaid(h.addr('owner'), toInvoiceRef('INV-1'))).toBe(true);
        const r = await o.receipt(tx.hash);
        expect(r).toMatchObject({ invoiceRef: toInvoiceRef('INV-1'), payee: h.addr('payee'), wallet: h.addr('wallet1'), amount: U(200), paidBy: h.addr('agent'), owner: h.addr('owner') });
        const found = await o.findPayment(toInvoiceRef('INV-1'), h.addr('owner'));
        expect(found?.txHash).toBe(tx.hash);
        expect(await o.findPayment(toInvoiceRef('INV-1'), h.addr('stranger'))).toBeNull();
        expect(await o.findPayment(toInvoiceRef('NOPE'))).toBeNull();
        await rejects(pay(h, 'agent', 'INV-1', 200), 'InvoiceAlreadyPaid');
      });
      it('lets the owner pay directly (human approval path)', async () => {
        const h = await setup();
        const tx = await pay(h, 'owner', 'INV-2', 100);
        expect((await h.as('stranger').receipt(tx.hash))!.paidBy).toBe(h.addr('owner'));
      });
      it('follows a rotation: the next payment goes to the new wallet', async () => {
        const h = await setup();
        await h.as('payee').rotateWallet(h.addr('wallet2'), h.addr('wallet1'));
        await pay(h, 'agent', 'INV-3', 50);
        expect(await h.as('stranger').balanceOf(h.addr('wallet2'))).toBe(U(50));
        expect(await h.as('stranger').balanceOf(h.addr('wallet1'))).toBe(0n);
      });
      it('enforces every guard with the contract’s own error', async () => {
        const h = await setup();
        await rejects(pay(h, 'attacker', 'A', 10), 'NotAuthorized');
        await rejects(h.as('agent').pay({ owner: h.addr('stranger'), ref: toInvoiceRef('B'), payee: h.addr('payee'), amount: U(1) }), 'IntentNotFound');
        await rejects(pay(h, 'agent', 'C', 0), 'ZeroAmount');
        await rejects(pay(h, 'agent', 'D', 501), 'ExceedsPerInvoiceCap');
        await rejects(pay(h, 'agent', 'E', 10, 'stranger'), 'PayeeNotRegistered');
        await pay(h, 'agent', 'F1', 500);
        await pay(h, 'agent', 'F2', 400);
        await rejects(pay(h, 'agent', 'F3', 200), 'ExceedsDailyCap');
        await h.as('owner').pause();
        await rejects(pay(h, 'agent', 'G', 1), 'OwnerPaused');
      });
      it('stops at expiry and when the allowance or balance is short', async () => {
        const h = await setup();
        const o = h.as('owner');
        await o.approve(U(10));
        await rejects(pay(h, 'agent', 'H', 20), 'InsufficientAllowance');
        await o.approve(U(50_000));
        await o.advanceTime(31 * 86_400_000);
        await rejects(pay(h, 'agent', 'I', 20), 'IntentExpired');
      });
    });

    describe('approved payees (F-2)', () => {
      it('the agent can’t pay a payee nobody approved, even a registered one', async () => {
        const h = await setup();
        await h.as('attacker').registerPayee(h.addr('attacker'));
        await rejects(h.as('agent').pay({ owner: h.addr('owner'), ref: toInvoiceRef('X1'), payee: h.addr('attacker'), amount: U(10) }), 'PayeeNotApproved');
        expect(await h.as('stranger').isApprovedPayee(h.addr('owner'), h.addr('attacker'))).toBe(false);
        expect(await h.as('stranger').balanceOf(h.addr('attacker'))).toBe(0n);
      });
      it('the owner paying a payee once approves them for the agent', async () => {
        const h = await setup();
        await h.as('stranger').registerPayee(h.addr('wallet2'));
        await rejects(h.as('agent').pay({ owner: h.addr('owner'), ref: toInvoiceRef('X2'), payee: h.addr('stranger'), amount: U(10) }), 'PayeeNotApproved');
        await h.as('owner').pay({ owner: h.addr('owner'), ref: toInvoiceRef('X3'), payee: h.addr('stranger'), amount: U(10) });
        expect(await h.as('stranger').isApprovedPayee(h.addr('owner'), h.addr('stranger'))).toBe(true);
        await h.as('agent').pay({ owner: h.addr('owner'), ref: toInvoiceRef('X4'), payee: h.addr('stranger'), amount: U(10) });
        expect(await h.as('stranger').balanceOf(h.addr('wallet2'))).toBe(U(20));
      });
      it('the owner can revoke a payee, and approval is per owner', async () => {
        const h = await setup();
        await h.as('owner').revokePayee(h.addr('payee'));
        await rejects(h.as('agent').pay({ owner: h.addr('owner'), ref: toInvoiceRef('X5'), payee: h.addr('payee'), amount: U(10) }), 'PayeeNotApproved');
        expect(await h.as('stranger').isApprovedPayee(h.addr('stranger'), h.addr('payee'))).toBe(false);
      });
    });

    describe('pre-flight (simulatePay)', () => {
      const check = (h: Harness, who: Who, ref: string, amount: number, payee: Who = 'payee') =>
        h.as(who).simulatePay({ owner: h.addr('owner'), ref: toInvoiceRef(ref), payee: h.addr(payee), amount: U(amount) });
      const code = (r: Awaited<ReturnType<ChainPort['simulatePay']>>) => (r.ok ? 'ok' : (r.error as ChainRevert).code);

      it('reports the exact wallet and changes nothing', async () => {
        const h = await setup();
        const r = await check(h, 'agent', 'P1', 120);
        expect(r).toEqual({ ok: true, wallet: h.addr('wallet1'), amount: U(120) });
        expect(await h.as('stranger').isPaid(h.addr('owner'), toInvoiceRef('P1'))).toBe(false);
        expect(await h.as('stranger').balanceOf(h.addr('wallet1'))).toBe(0n);
        expect(await h.as('stranger').spentToday(h.addr('owner'))).toBe(0n);
      });
      it('follows a rotation before anything is sent', async () => {
        const h = await setup();
        await h.as('payee').rotateWallet(h.addr('wallet2'), h.addr('wallet1'));
        expect(await check(h, 'owner', 'P2', 10)).toMatchObject({ ok: true, wallet: h.addr('wallet2') });
      });
      it('returns the same revert the payment would hit', async () => {
        const h = await setup();
        expect(code(await check(h, 'attacker', 'P3', 10))).toBe('NotAuthorized');
        expect(code(await check(h, 'agent', 'P4', 501))).toBe('ExceedsPerInvoiceCap');
        expect(code(await check(h, 'agent', 'P5', 10, 'stranger'))).toBe('PayeeNotRegistered');
        await h.as('agent').pay({ owner: h.addr('owner'), ref: toInvoiceRef('P6'), payee: h.addr('payee'), amount: U(10) });
        expect(code(await check(h, 'agent', 'P6', 10))).toBe('InvoiceAlreadyPaid');
        await h.as('owner').approve(U(5));
        expect(code(await check(h, 'agent', 'P7', 10))).toBe('InsufficientAllowance');
      });
    });

    describe('gas', () => {
      it('reads and sends the native balance', async () => {
        const h = await setup();
        const E18 = 10n ** 18n;
        await h.fundNative(h.addr('owner'), 5n * E18);
        await h.fundNative(h.addr('agent'), 0n);
        await h.as('owner').sendNative(h.addr('agent'), E18 / 10n);
        expect(await h.as('stranger').nativeBalanceOf(h.addr('agent'))).toBe(E18 / 10n);
        expect(await h.as('stranger').nativeBalanceOf(h.addr('owner'))).toBeLessThan(5n * E18 - E18 / 10n + 1n);
        await rejects(h.as('agent').sendNative(h.addr('owner'), E18), 'InsufficientBalance');
      });
    });

    describe('agent identity', () => {
      it('registers an incrementing id bound to the registering wallet', async () => {
        const h = await setup();
        const a = h.as('agent');
        expect(await a.agentIdOf(h.addr('agent'))).toBeNull();
        const r = await a.registerAgent('ipfs://agent-card');
        expect(r.agentId).toBe(1n);
        expect(await a.agentIdOf(h.addr('agent'))).toBe(1n);
      });
    });
  });
}
