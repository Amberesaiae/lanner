import type { ScenarioId } from '../config';
import { DemoChain, deriveAddress } from '../adapters/chain/demo';
import { SimulatedLedger } from '../adapters/chain/ledger';
import { toInvoiceRef } from '../domain/invoice';
import type { Address, Invoice, Network, Snapshot, TokenInfo } from '../domain/types';
import { lookalike } from './lookalike';

const H = 3_600_000;
const D = 24 * H;

export interface SeedContext {
  now: number;
  token: TokenInfo;
  network: Network;
  /** Where the business keeps its allowance etc. */
  limits: { perInvoice: bigint; perDay: bigint; limitDays: number; allowanceDays: number };
  recoveryDelayMs?: number;
}
export interface Seed {
  snapshot: Snapshot;
  ledger: SimulatedLedger;
  /** The persona the demo browser is signed in as. */
  persona: 'owner' | null;
}
export interface Scenario { id: ScenarioId; label: string; description: string; build(c: SeedContext): Seed }

/* Seed data. Names, memos and amounts are display units; the token's decimals scale them. */
const BUSINESS = 'Kofi & Co.';
const PEOPLE = {
  northline: { name: 'Northline Logistics' },
  ama: { name: 'Ama Mensah Studio' },
  kwame: { name: 'Kwame Prints' },
  stella: { name: 'Stella Okoro' },
  efua: { name: 'Efua Design Lab' },
  yaw: { name: 'Yaw Boateng Audio' },
  abena: { name: 'Abena Tailoring' },
} as const;
type Key = keyof typeof PEOPLE;
const identity = (k: Key) => deriveAddress(`payee:${k}`);
const payout = (k: Key) => deriveAddress(`wallet:${k}`);

class Builder {
  readonly ledger: SimulatedLedger;
  readonly owner = deriveAddress('owner');
  readonly agent = deriveAddress('agent');
  readonly chain: DemoChain;
  invoices: Invoice[] = [];
  private seq = 1000;
  constructor(readonly c: SeedContext) {
    this.ledger = new SimulatedLedger({ recoveryDelayMs: c.recoveryDelayMs });
    this.chain = new DemoChain({ ledger: this.ledger, network: c.network, token: c.token, latencyMs: 0 });
  }
  u = (n: number) => BigInt(Math.round(n * 10 ** this.c.token.decimals));
  at(ms: number) { this.ledger.jumpTo(ms); }
  id() { return `INV-${++this.seq}`; }

  fundOwner(balance: number) { this.ledger.mint(this.owner, this.u(balance)); }
  authorise(o: { perInvoice?: number; perDay?: number; days?: number; allowance?: number; paused?: boolean } = {}) {
    const { limits, now } = { limits: this.c.limits, now: this.c.now };
    this.ledger.approve(this.owner, this.u(o.allowance ?? Number(limits.perDay / 10n ** BigInt(this.c.token.decimals)) * limits.allowanceDays));
    this.ledger.setIntent(this.owner, {
      agent: this.agent,
      maxPerInvoice: o.perInvoice != null ? this.u(o.perInvoice) : limits.perInvoice,
      maxPerDay: o.perDay != null ? this.u(o.perDay) : limits.perDay,
      expiry: now + (o.days ?? limits.limitDays) * D,
    });
    this.ledger.registerAgent(this.agent, 'agent://payables');
    if (o.paused) this.ledger.pause(this.owner);
  }
  register(k: Key) { this.ledger.register(identity(k), payout(k)); }
  rotate(k: Key) {
    const next = deriveAddress(`wallet:${k}:rotated`);
    this.ledger.rotate(identity(k), next, { signer: payout(k), nonce: this.ledger.payee(identity(k)).nonce });
    return next;
  }
  invoice(k: Key, memo: string, amount: number, o: Partial<Invoice> = {}): Invoice {
    const inv: Invoice = {
      id: this.id(), payee: identity(k), payeeName: PEOPLE[k].name, memo, amount: this.u(amount), dueAt: this.ledger.now() + 5 * D, createdAt: this.ledger.now(),
      claimedWallet: null, status: 'awaiting-payee', ...o,
    };
    this.invoices.unshift(inv);
    return inv;
  }
  /** A payment made on the ledger, recorded on the invoice. */
  paid(k: Key, memo: string, amount: number, by: 'agent' | 'owner', o: Partial<Invoice> = {}) {
    const inv = this.invoice(k, memo, amount, o);
    const sender = by === 'agent' ? this.agent : this.owner;
    if (by === 'agent' && !this.ledger.isApprovedPayee(this.owner, identity(k))) this.ledger.approvePayee(this.owner, identity(k));
    const hash = this.ledger.pay(sender, this.owner, toInvoiceRef(inv.id), identity(k), inv.amount);
    inv.status = 'paid';
    inv.paid = { txHash: hash, at: this.ledger.now(), by, wallet: this.ledger.payee(identity(k)).payoutWallet! };
    return inv;
  }
  held(k: Key, memo: string, amount: number, reason: NonNullable<Invoice['hold']>['reason'], o: Partial<Invoice> = {}) {
    const inv = this.invoice(k, memo, amount, { status: 'held', hold: { reason, at: this.ledger.now() }, ...o });
    return inv;
  }
  finish(o: { onboarded: boolean }): Seed {
    this.ledger.jumpTo(this.c.now);
    this.invoices.sort((a, b) => b.createdAt - a.createdAt);
    return {
      ledger: this.ledger,
      persona: o.onboarded ? 'owner' : null,
      snapshot: {
        version: 2, owner: o.onboarded ? this.owner : null, businessName: o.onboarded ? BUSINESS : null,
        agentAddress: o.onboarded ? this.agent : null, invoices: this.invoices,
      },
    };
  }
}

/** Everything a working business has: history, a hold that needs a person, an invite waiting on a payee. */
function onboardedBase(c: SeedContext) {
  const b = new Builder(c);
  b.at(c.now - 40 * D);
  b.fundOwner(9_000);
  b.authorise({ perInvoice: 1_000, perDay: 2_500, allowance: 10_000 });
  for (const k of ['northline', 'ama', 'kwame', 'stella'] as Key[]) b.register(k);
  b.at(c.now - 6 * D); b.paid('northline', 'Freight, Oct', 620, 'owner', { dueAt: c.now - 6 * D });
  b.at(c.now - 3 * D); b.paid('ama', 'Brand sheet', 540, 'owner'); b.paid('stella', 'Copy edit', 260, 'owner');
  b.at(c.now - 30 * H); b.paid('kwame', 'Packaging', 470, 'owner');
  return b;
}

export const SCENARIOS: Record<ScenarioId, Scenario> = {
  fresh: {
    id: 'fresh', label: 'Fresh start', description: 'A brand-new business with a funded wallet. Walk through onboarding.',
    build(c) {
      const b = new Builder(c);
      b.at(c.now - D); b.fundOwner(12_480);
      return b.finish({ onboarded: false });
    },
  },
  onboarded: {
    id: 'onboarded', label: 'Onboarded', description: 'History, one wallet that doesn’t match, one invite waiting on its payee.',
    build(c) {
      const b = onboardedBase(c);
      b.at(c.now - 4 * H);
      b.paid('ama', 'Illustration set', 450, 'agent'); b.paid('kwame', 'Print run', 320, 'agent');
      b.at(c.now - 2 * H);
      b.held('northline', 'Freight, Nov', 860, 'wallet-mismatch', { claimedWallet: lookalike(payout('northline')), dueAt: c.now + 3 * D });
      b.invoice('efua', 'Brand refresh', 780, { payee: null, dueAt: c.now + 5 * D });
      // Routine and inside the limits: the agent pays this one itself as soon as the app opens.
      b.invoice('kwame', 'Print run — November', 260, { status: 'ready', dueAt: c.now + 2 * D });
      return b.finish({ onboarded: true });
    },
  },
  busy: {
    id: 'busy', label: 'Busy week', description: 'The agent pays a routine invoice as you watch, and holds the rest: new payee, over limit, recent wallet change, pending recovery.',
    build(c) {
      const b = onboardedBase(c);
      b.at(c.now - 28 * H); b.register('efua'); b.register('yaw'); b.register('abena');
      b.at(c.now - 26 * H); b.rotate('yaw');
      b.at(c.now - 20 * H); b.ledger.requestRecovery(identity('abena'), identity('abena'), deriveAddress('wallet:abena:new'));
      b.at(c.now - 5 * H); b.paid('ama', 'Illustration set', 450, 'agent'); b.paid('kwame', 'Print run', 320, 'agent');
      b.at(c.now - 3 * H);
      b.held('northline', 'Freight, Nov', 860, 'wallet-mismatch', { claimedWallet: lookalike(payout('northline')), dueAt: c.now + 3 * D });
      b.held('efua', 'Brand refresh', 780, 'new-payee', { dueAt: c.now + 5 * D });
      b.held('ama', 'Annual retainer', 1400, 'over-limit', { dueAt: c.now + 6 * D });
      b.held('yaw', 'Podcast mix', 210, 'recent-change', { dueAt: c.now + 2 * D });
      b.held('abena', 'Uniforms', 380, 'recovery-pending', { dueAt: c.now + 4 * D });
      b.invoice('stella', 'Proofread', 180, { payee: null, dueAt: c.now + 7 * D });
      // Routine and inside the limits: the agent pays this one itself as soon as the app opens,
      // so a first-time visitor sees it act instead of only reading history. The holds above stay held.
      b.at(c.now - 1 * H);
      b.invoice('ama', 'Studio retainer — November', 240, { status: 'ready', dueAt: c.now + 2 * D });
      return b.finish({ onboarded: true });
    },
  },
  quiet: {
    id: 'quiet', label: 'All paid', description: 'Nothing needs you. Shows the calm and empty states.',
    build(c) {
      const b = onboardedBase(c);
      b.at(c.now - 3 * H); b.paid('ama', 'Illustration set', 450, 'agent');
      return b.finish({ onboarded: true });
    },
  },
  attention: {
    id: 'attention', label: 'Needs attention', description: 'Agent paused, limits expiring in two days, low allowance, near the daily cap.',
    build(c) {
      const b = new Builder(c);
      b.at(c.now - 40 * D); b.fundOwner(900);
      b.authorise({ perInvoice: 500, perDay: 600, days: 2, allowance: 5_000, paused: true });
      for (const k of ['ama', 'kwame'] as Key[]) b.register(k);
      b.ledger.unpause(b.owner);
      b.at(c.now - 3 * H); b.paid('ama', 'Illustration set', 450, 'agent');
      b.ledger.pause(b.owner);
      b.ledger.approve(b.owner, b.u(150));
      b.held('kwame', 'Print run', 320, 'agent-inactive', { dueAt: c.now + 2 * D });
      return b.finish({ onboarded: true });
    },
  },
};

export const SCENARIO_LIST = Object.values(SCENARIOS);
export type { Address };
