/**
 * Generates the golden fixtures for crates/lanner-policy from the TypeScript rules (the oracle).
 *   cd frontend && npx vite-node scripts/gen-policy-fixtures.ts --write
 * src/domain/policyFixtures.test.ts asserts the committed file still equals buildFixtures().
 * Amounts are decimal strings (bigint), times are ms.
 *
 * The router cases are NOT generated from TS: they are hand-written from
 * contracts/src/SpritePayRouter.sol#pay (the forge tests are their oracle).
 */
import { writeFileSync } from 'node:fs';
import { decide } from '../src/domain/rules';
import type { Address, HoldReason, WalletEventKind } from '../src/domain/types';

export const FIXTURE_PATH = new URL('../../crates/lanner-policy/fixtures/decide.json', import.meta.url);
export const ROUTER_FIXTURE_PATH = new URL('../../crates/lanner-policy/fixtures/router.json', import.meta.url);

export interface DecideInput {
  now: number;
  recentChangeMs: number;
  paused: boolean;
  intent: { maxPerInvoice: string; maxPerDay: string; expiry: number } | null;
  registered: boolean;
  payoutWallet: string | null;
  recovery: boolean;
  claimedWallet: string | null;
  history: { kind: WalletEventKind; at: number }[];
  paidBefore: boolean;
  amount: string;
  spentToday: string;
  balance: string;
  allowance: string;
}
export interface DecideCase {
  name: string;
  input: DecideInput;
  expected: { pay: true } | { pay: false; reason: HoldReason };
}

const W1 = '0x00000000000000000000000000000000000000a1';
const W2 = '0x00000000000000000000000000000000000000b2';
const H = 3_600_000;
const NOW = 1_700_000_000_000;

const base = (): DecideInput => ({
  now: NOW,
  recentChangeMs: 72 * H,
  paused: false,
  intent: { maxPerInvoice: '1000', maxPerDay: '5000', expiry: NOW + 1000 },
  registered: true,
  payoutWallet: W1,
  recovery: false,
  claimedWallet: null,
  history: [{ kind: 'registered', at: NOW - 100 * H }],
  paidBefore: true,
  amount: '500',
  spentToday: '0',
  balance: '10000',
  allowance: '10000',
});

export function run(i: DecideInput): DecideCase['expected'] {
  const d = decide({
    invoice: { amount: BigInt(i.amount), claimedWallet: i.claimedWallet as Address | null } as never,
    payee: {
      registered: i.registered,
      payoutWallet: i.payoutWallet as Address | null,
      lastChangedAt: null,
      nonce: 0n,
      recovery: i.recovery ? { newWallet: W2 as Address, executableAt: 0 } : null,
    },
    history: i.history.map((e) => ({ kind: e.kind, at: e.at, wallet: W1, previous: null, txHash: '0x00' })) as never,
    paidBefore: i.paidBefore,
    intent: i.intent
      ? { agent: W2 as Address, maxPerInvoice: BigInt(i.intent.maxPerInvoice), maxPerDay: BigInt(i.intent.maxPerDay), expiry: i.intent.expiry }
      : null,
    paused: i.paused,
    spentToday: BigInt(i.spentToday),
    balance: BigInt(i.balance),
    allowance: BigInt(i.allowance),
    now: i.now,
    recentChangeMs: i.recentChangeMs,
  });
  return d.pay ? { pay: true } : { pay: false, reason: d.reason };
}

function decideCases(): DecideCase[] {
  const out: DecideCase[] = [];
  const add = (name: string, mut: (i: DecideInput) => void) => {
    const input = base();
    mut(input);
    out.push({ name, input, expected: run(input) });
  };
  add('baseline pays', () => {});
  add('no intent', (i) => (i.intent = null));
  add('paused', (i) => (i.paused = true));
  add('expiry boundary: now == expiry still active', (i) => (i.intent!.expiry = NOW));
  add('expiry: now == expiry+1 inactive', (i) => (i.intent!.expiry = NOW - 1));
  add('unregistered', (i) => (i.registered = false));
  add('registered but no payout wallet', (i) => (i.payoutWallet = null));
  add('amount == allowance ok', (i) => ((i.allowance = '500'), (i.amount = '500')));
  add('amount > allowance', (i) => (i.allowance = '499'));
  add('amount > balance', (i) => (i.balance = '499'));
  add('recovery pending', (i) => (i.recovery = true));
  add('claimed wallet mismatch', (i) => (i.claimedWallet = W2));
  add('claimed wallet same, different case', (i) => (i.claimedWallet = W1.replace('a1', 'A1')));
  add('rotated exactly cooldown ago passes', (i) => i.history.push({ kind: 'rotated', at: NOW - 72 * H }));
  add('rotated 1ms inside cooldown holds', (i) => i.history.push({ kind: 'rotated', at: NOW - 72 * H + 1 }));
  add('recovered recently holds', (i) => i.history.push({ kind: 'recovered', at: NOW - H }));
  add('registered only is ignored', (i) => (i.history = [{ kind: 'registered', at: NOW - 1 }]));
  add('empty history', (i) => (i.history = []));
  add('last non-registered wins over earlier rotation', (i) => {
    i.history = [{ kind: 'rotated', at: NOW - H }, { kind: 'rotated', at: NOW - 100 * H }, { kind: 'registered', at: NOW - 1 }];
  });
  add('zero cooldown never holds', (i) => ((i.recentChangeMs = 0), i.history.push({ kind: 'rotated', at: NOW })));
  add('new payee', (i) => (i.paidBefore = false));
  add('amount == per-invoice max ok', (i) => ((i.amount = '1000'), (i.intent!.maxPerInvoice = '1000')));
  add('amount > per-invoice max', (i) => (i.amount = '1001'));
  add('daily cap exactly reached ok', (i) => (i.spentToday = '4500'));
  add('daily cap exceeded by 1', (i) => (i.spentToday = '4501'));
  add('order: inactive beats unregistered', (i) => ((i.paused = true), (i.registered = false)));
  add('order: funds beats recovery', (i) => ((i.balance = '0'), (i.recovery = true)));
  add('order: mismatch beats recent-change', (i) => ((i.claimedWallet = W2), i.history.push({ kind: 'rotated', at: NOW })));
  add('order: recent-change beats new-payee', (i) => ((i.paidBefore = false), i.history.push({ kind: 'rotated', at: NOW })));
  add('order: new-payee beats over-limit', (i) => ((i.paidBefore = false), (i.amount = '2000')));
  add('order: over-limit beats daily-cap', (i) => ((i.amount = '2000'), (i.spentToday = '4999')));
  add('huge amounts beyond 2^64', (i) => ((i.amount = '100000000000000000000000'), (i.balance = '100000000000000000000001'), (i.allowance = '100000000000000000000001'), (i.intent!.maxPerInvoice = '200000000000000000000000'), (i.intent!.maxPerDay = '300000000000000000000000')));
  // deterministic pseudo-random sweep
  let s = 12345;
  const rnd = (n: number) => ((s = (s * 1103515245 + 12345) % 2147483648), s % n);
  const kinds: WalletEventKind[] = ['registered', 'rotated', 'recovered'];
  for (let k = 0; k < 300; k++) {
    add(`random ${k}`, (i) => {
      const a = [0, 1, 99, 100, 101, 500, 1000, 1001][rnd(8)]!;
      i.amount = String(a);
      i.spentToday = String([0, 4000, 4900, 4901, 5000][rnd(5)]);
      i.balance = String([0, 99, 100, 10000][rnd(4)]);
      i.allowance = String([0, 100, 10000][rnd(3)]);
      i.intent = rnd(8) === 0 ? null : { maxPerInvoice: String([100, 1000][rnd(2)]), maxPerDay: '5000', expiry: NOW + [-1, 0, 1][rnd(3)]! };
      i.paused = rnd(10) === 0;
      i.registered = rnd(10) !== 0;
      i.payoutWallet = rnd(12) === 0 ? null : W1;
      i.recovery = rnd(10) === 0;
      i.claimedWallet = [null, null, W1, W2][rnd(4)]!;
      i.paidBefore = rnd(5) !== 0;
      i.recentChangeMs = [0, 72 * H][rnd(2)]!;
      i.history = Array.from({ length: rnd(4) }, () => ({ kind: kinds[rnd(3)]!, at: NOW - [0, 1, 72 * H - 1, 72 * H, 72 * H + 1, 200 * H][rnd(6)]! }));
    });
  }
  return out;
}

export interface RouterInput {
  now: number;
  caller: 'owner' | 'agent' | 'other';
  intent: { maxPerInvoice: string; maxPerDay: string; expiry: number } | null;
  paused: boolean;
  amount: string;
  payeeRegistered: boolean;
  payeeApproved: boolean;
  invoicePaid: boolean;
  spentToday: string;
}
export type RouterError =
  | 'IntentNotFound' | 'NotAuthorized' | 'OwnerPaused' | 'IntentExpired' | 'ZeroAmount'
  | 'ExceedsPerInvoiceCap' | 'PayeeNotRegistered' | 'PayeeNotApproved' | 'InvoiceAlreadyPaid' | 'ExceedsDailyCap';
export interface RouterCase { name: string; input: RouterInput; expected: { ok: true } | { ok: false; error: RouterError } }

function routerCases(): RouterCase[] {
  const b = (): RouterInput => ({
    now: NOW, caller: 'agent', intent: { maxPerInvoice: '1000', maxPerDay: '5000', expiry: NOW },
    paused: false, amount: '500', payeeRegistered: true, payeeApproved: true, invoicePaid: false, spentToday: '0',
  });
  const c = (name: string, mut: (i: RouterInput) => void, expected: RouterCase['expected']): RouterCase => {
    const input = b();
    mut(input);
    return { name, input, expected };
  };
  const e = (error: RouterError) => ({ ok: false as const, error });
  return [
    c('baseline ok (now == expiry)', () => {}, { ok: true }),
    c('no intent', (i) => (i.intent = null), e('IntentNotFound')),
    c('stranger', (i) => (i.caller = 'other'), e('NotAuthorized')),
    c('paused', (i) => (i.paused = true), e('OwnerPaused')),
    c('expired by 1ms', (i) => (i.now = NOW + 1), e('IntentExpired')),
    c('zero amount', (i) => (i.amount = '0'), e('ZeroAmount')),
    c('over per-invoice cap', (i) => (i.amount = '1001'), e('ExceedsPerInvoiceCap')),
    c('unregistered payee', (i) => (i.payeeRegistered = false), e('PayeeNotRegistered')),
    c('agent, payee not approved', (i) => (i.payeeApproved = false), e('PayeeNotApproved')),
    c('owner may pay unapproved payee', (i) => ((i.caller = 'owner'), (i.payeeApproved = false)), { ok: true }),
    c('already paid', (i) => (i.invoicePaid = true), e('InvoiceAlreadyPaid')),
    c('daily cap exactly reached', (i) => (i.spentToday = '4500'), { ok: true }),
    c('daily cap exceeded by 1', (i) => (i.spentToday = '4501'), e('ExceedsDailyCap')),
    c('order: unauthorized beats paused', (i) => ((i.caller = 'other'), (i.paused = true)), e('NotAuthorized')),
    c('order: expired beats zero amount', (i) => ((i.now = NOW + 1), (i.amount = '0')), e('IntentExpired')),
    c('order: per-invoice beats unregistered', (i) => ((i.amount = '2000'), (i.payeeRegistered = false)), e('ExceedsPerInvoiceCap')),
  ];
}

export function buildFixtures() {
  return { decide: decideCases(), router: routerCases() };
}

if (process.argv.includes('--write')) {
  const f = buildFixtures();
  writeFileSync(FIXTURE_PATH, JSON.stringify(f.decide, null, 1) + '\n');
  writeFileSync(ROUTER_FIXTURE_PATH, JSON.stringify(f.router, null, 1) + '\n');
  console.log(`wrote ${f.decide.length} decide + ${f.router.length} router cases`);
}
