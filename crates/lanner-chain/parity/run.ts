// TS side of the ledger parity check. The same scripted scenarios run through the TS
// DemoChain (over SimulatedLedger) here and through the Rust LedgerChain in
// `cargo run --example parity`; `diff` compares the two traces.
//   tsx run.ts gen <count> <seed> > scenarios.json
//   tsx run.ts run scenarios.json > ts-trace.json
//   tsx run.ts diff ts-trace.json rust-trace.json
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { ChainRevert } from './vendor/domain/errors';
import { DemoChain } from './vendor/adapters/chain/demo';
import { SimulatedLedger } from './vendor/adapters/chain/ledger';
import type { Address, Hex } from './vendor/domain/types';

const N = 6; // actors 0..5; index 6 is the zero address
const T0 = 1_765_000_000_000;
const HOUR = 3_600_000;
const INVOICES = 12;
const addr = (i: number): Address => `0x${(i === N ? '00' : (i + 1).toString(16).padStart(2, '0')).repeat(20)}` as Address;
const ref = (i: number): Hex => `0x${Buffer.from(`INV-${i}`).toString('hex').padEnd(64, '0')}` as Hex;

type Op =
  | { op: 'mint' | 'mintNative' | 'approve'; who: number; amount: string }
  | { op: 'setIntent'; who: number; agent: number; perInvoice: string; perDay: string; expiresIn: number }
  | { op: 'clearIntent' | 'pause' | 'unpause' | 'registerAgent'; who: number }
  | { op: 'approvePayee' | 'revokePayee' | 'register' | 'veto' | 'finalize'; who: number; other: number }
  | { op: 'rotate'; who: number; newWallet: number; signer: number }
  | { op: 'requestRecovery'; who: number; payee: number; newWallet: number }
  | { op: 'pay' | 'simulate'; who: number; owner: number; invoice: number; payee: number; amount: string }
  | { op: 'sendNative'; who: number; other: number; amount: string }
  | { op: 'advance'; ms: number };

function gen(count: number, seed: number): Op[][] {
  let s = seed >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const actor = () => (rnd() < 0.1 ? N : int(0, N - 1));
  const out: Op[][] = [];
  for (let c = 0; c < count; c++) {
    // Set-up prefix so payments succeed often: owners 0..2, agent 5, payees 3..4.
    const ops: Op[] = [];
    for (const o of [0, 1, 2]) {
      ops.push({ op: 'mint', who: o, amount: '1000000' }, { op: 'approve', who: o, amount: '1000000' });
      ops.push({ op: 'setIntent', who: o, agent: 5, perInvoice: '400', perDay: '1000', expiresIn: 200 * HOUR });
    }
    for (const p of [3, 4]) ops.push({ op: 'register', who: p, other: p });
    ops.push({ op: 'mintNative', who: 0, amount: '500' });
    const steps = int(1, 200);
    for (let i = 0; i < steps; i++) {
      const k = rnd();
      const plausiblePay = (): Op => { const owner = int(0, 2); return { op: rnd() < 0.85 ? 'pay' : 'simulate', who: rnd() < 0.5 ? 5 : owner, owner, invoice: int(0, INVOICES - 1), payee: int(3, 4), amount: String(int(0, 450)) }; };
      if (k < 0.30) ops.push(plausiblePay());
      else if (k < 0.38) ops.push({ op: rnd() < 0.8 ? 'pay' : 'simulate', who: actor(), owner: actor(), invoice: int(0, INVOICES - 1), payee: actor(), amount: String(int(0, 600)) });
      else if (k < 0.44) ops.push({ op: 'approvePayee', who: int(0, 2), other: rnd() < 0.8 ? int(3, 4) : actor() });
      else if (k < 0.47) ops.push({ op: 'revokePayee', who: int(0, 2), other: int(3, 4) });
      else if (k < 0.55) { const p = rnd() < 0.8 ? int(3, 4) : actor(); ops.push({ op: 'rotate', who: p, newWallet: actor(), signer: rnd() < 0.7 ? -1 : actor() }); }
      else if (k < 0.59) { const p = rnd() < 0.8 ? int(3, 4) : actor(); ops.push({ op: 'requestRecovery', who: rnd() < 0.85 ? p : actor(), payee: p, newWallet: actor() }); }
      else if (k < 0.62) ops.push({ op: 'veto', who: actor(), other: int(3, 4) });
      else if (k < 0.66) ops.push({ op: 'finalize', who: actor(), other: rnd() < 0.8 ? int(3, 4) : actor() });
      else if (k < 0.74) ops.push({ op: 'advance', ms: int(0, 80) * HOUR + int(0, 999) });
      else if (k < 0.78) ops.push({ op: rnd() < 0.5 ? 'pause' : 'unpause', who: int(0, 2) });
      else if (k < 0.82) ops.push({ op: 'setIntent', who: actor(), agent: rnd() < 0.8 ? 5 : actor(), perInvoice: String(int(0, 500)), perDay: String(int(0, 1500)), expiresIn: int(0, 240) * HOUR });
      else if (k < 0.84) ops.push({ op: 'clearIntent', who: actor() });
      else if (k < 0.88) ops.push({ op: 'approve', who: actor(), amount: String(int(0, 5000)) });
      else if (k < 0.91) ops.push({ op: 'mint', who: actor(), amount: String(int(0, 5000)) });
      else if (k < 0.94) ops.push({ op: 'register', who: actor(), other: actor() });
      else if (k < 0.97) ops.push({ op: 'sendNative', who: actor(), other: actor(), amount: String(int(0, 200)) });
      else ops.push({ op: 'registerAgent', who: actor() });
    }
    out.push(ops);
  }
  return out;
}

// rotate signer -1 means "the payee's current wallet" (the honest signer), resolved at run time.
async function runScenario(ops: Op[]) {
  const ledger = new SimulatedLedger({ clock: () => T0 });
  const base = new DemoChain({ ledger, network: { chainId: 44005, name: 't', nativeSymbol: 'tQDAY' }, token: { address: addr(N), symbol: 'tUSD8', decimals: 6 }, latencyMs: 0 });
  const as = (i: number) => base.actAs(addr(i));
  const steps: unknown[] = [];
  for (const o of ops) {
    let r: unknown;
    try {
      switch (o.op) {
        case 'mint': ledger.mint(addr(o.who), BigInt(o.amount)); r = 'ok'; break;
        case 'mintNative': ledger.mintNative(addr(o.who), BigInt(o.amount)); r = 'ok'; break;
        case 'advance': await base.advanceTime(o.ms); r = 'ok'; break;
        case 'approve': r = (await as(o.who).approve(BigInt(o.amount))).hash; break;
        case 'setIntent': r = (await as(o.who).setIntent({ agent: addr(o.agent), maxPerInvoice: BigInt(o.perInvoice), maxPerDay: BigInt(o.perDay), expiry: ledger.now() + o.expiresIn })).hash; break;
        case 'clearIntent': r = (await as(o.who).clearIntent()).hash; break;
        case 'pause': r = (await as(o.who).pause()).hash; break;
        case 'unpause': r = (await as(o.who).unpause()).hash; break;
        case 'registerAgent': { const x = await as(o.who).registerAgent('ipfs://x'); r = `${x.hash}#${x.agentId}`; break; }
        case 'approvePayee': r = (await as(o.who).approvePayee(addr(o.other))).hash; break;
        case 'revokePayee': r = (await as(o.who).revokePayee(addr(o.other))).hash; break;
        case 'register': r = (await as(o.who).registerPayee(addr(o.other))).hash; break;
        case 'veto': r = (await as(o.who).vetoRecovery(addr(o.other))).hash; break;
        case 'finalize': r = (await as(o.who).finalizeRecovery(addr(o.other))).hash; break;
        case 'rotate': { const signer = o.signer === -1 ? (ledger.payee(addr(o.who)).payoutWallet ?? addr(o.who)) : addr(o.signer); r = (await as(o.who).rotateWallet(addr(o.newWallet), signer)).hash; break; }
        case 'requestRecovery': r = (await as(o.who).requestRecovery(addr(o.payee), addr(o.newWallet))).hash; break;
        case 'sendNative': r = (await as(o.who).sendNative(addr(o.other), BigInt(o.amount))).hash; break;
        case 'pay': r = (await as(o.who).pay({ owner: addr(o.owner), ref: ref(o.invoice), payee: addr(o.payee), amount: BigInt(o.amount) })).hash; break;
        case 'simulate': { const c = await as(o.who).simulatePay({ owner: addr(o.owner), ref: ref(o.invoice), payee: addr(o.payee), amount: BigInt(o.amount) }); if (!c.ok) throw c.error; r = `wallet:${c.wallet}`; break; }
      }
    } catch (e) {
      r = e instanceof ChainRevert ? `revert:${e.code}` : `error:${String(e)}`;
    }
    const step: Record<string, unknown> = { r };
    if (o.op === 'pay' && typeof r === 'string' && r.startsWith('0x')) {
      const rc = (await base.receipt(r as Hex))!;
      step.receipt = [rc.invoiceRef, rc.payee, rc.wallet, String(rc.amount), rc.paidBy, rc.owner, rc.at];
    }
    steps.push(step);
  }
  return { steps, state: await snapshot(base, ledger) };
}

async function snapshot(c: DemoChain, l: SimulatedLedger) {
  const actors = [];
  for (let i = 0; i <= N; i++) {
    const a = addr(i);
    const p = await c.payee(a);
    const it = await c.intentOf(a);
    const paid = [], approved = [], found = [];
    for (let j = 0; j <= N; j++) approved.push(await c.isApprovedPayee(a, addr(j)));
    for (let k = 0; k < INVOICES; k++) {
      paid.push(await c.isPaid(a, ref(k)));
      found.push((await c.findPayment(ref(k), a))?.txHash ?? null);
    }
    actors.push({
      balance: String(await c.balanceOf(a)), allowance: String(await c.allowanceOf(a)), native: String(await c.nativeBalanceOf(a)),
      payee: [p.registered, p.payoutWallet, p.lastChangedAt, String(p.nonce), p.recovery ? [p.recovery.newWallet, p.recovery.executableAt] : null],
      intent: it ? [it.agent, String(it.maxPerInvoice), String(it.maxPerDay), it.expiry] : null,
      paused: await c.isPaused(a), spentToday: String(await c.spentToday(a)), agentId: (await c.agentIdOf(a))?.toString() ?? null,
      approved, paid, found,
      history: (await c.walletHistory(a)).map((e) => [e.kind, e.wallet, e.previous, e.at, e.txHash]),
    });
  }
  const anyFound = [];
  for (let k = 0; k < INVOICES; k++) anyFound.push((await c.findPayment(ref(k)))?.txHash ?? null);
  return { now: l.now(), actors, anyFound };
}

function firstDiff(a: unknown, b: unknown, path = ''): string | null {
  if (isDeepStrictEqual(a, b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDiff((a as any)[k], (b as any)[k], `${path}.${k}`);
      if (d) return d;
    }
  }
  return `${path}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`;
}

const [cmd, x, y] = process.argv.slice(2);
if (cmd === 'gen') console.log(JSON.stringify(gen(Number(x), Number(y))));
else if (cmd === 'run') {
  const scenarios: Op[][] = JSON.parse(readFileSync(x!, 'utf8'));
  const out = [];
  for (const s of scenarios) out.push(await runScenario(s));
  console.log(JSON.stringify(out));
} else if (cmd === 'diff') {
  const [a, b] = [JSON.parse(readFileSync(x!, 'utf8')), JSON.parse(readFileSync(y!, 'utf8'))];
  const scen = JSON.parse(readFileSync(process.argv[5] ?? 'scenarios.json', 'utf8')) as Op[][];
  let steps = 0, okSteps = 0, pays = 0, bad = 0;
  const codes = new Map<string, number>();
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    for (const s of a[i]?.steps ?? []) {
      steps++;
      const r = String(s.r).split('#')[0]!;
      if (r.startsWith('revert:')) codes.set(r, (codes.get(r) ?? 0) + 1); else okSteps++;
      if (s.receipt) pays++;
    }
    const d = firstDiff(a[i], b[i]);
    if (d) { bad++; if (bad <= 5) console.log(`scenario ${i}${d}\n  op: ${JSON.stringify(scen[i]?.[Number(d.match(/steps\.(\d+)/)?.[1] ?? -1)] ?? null)}`); }
  }
  console.log(`scenarios ${a.length}/${b.length}, steps ${steps}, ok ${okSteps}, paid ${pays}, mismatched scenarios ${bad}`);
  console.log(`reverts seen: ${[...codes].sort((p, q) => q[1] - p[1]).map(([k, v]) => `${k.slice(7)} ${v}`).join(', ')}`);
  process.exit(bad ? 1 : 0);
}
