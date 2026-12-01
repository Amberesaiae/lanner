import { keccak256, stringToHex } from 'viem';
import { ChainRevert } from '../../domain/errors';
import type { Address, Hex, Intent, PayeeChain, WalletEvent } from '../../domain/types';

const DAY = 86_400_000;
const lc = (a: string) => a.toLowerCase();
const ZERO = '0x0000000000000000000000000000000000000000';

export type LogName = 'Paid' | 'Transfer' | 'Registered' | 'Rotated' | 'RecoveryRequested' | 'Vetoed' | 'RecoveryFinalized' | 'IntentSet' | 'IntentCleared' | 'OwnerPauseSet' | 'AgentRegistered' | 'PayeeApprovalSet';
export interface LogEntry { name: LogName; args: Record<string, string>; txHash: Hex; at: number; sender: Address }

interface PayeeRec { payout: Address; lastChangedAt: number; nonce: bigint; registered: boolean }
interface RecoveryRec { newWallet: Address; executableAt: number }
interface IntentRec { agent: Address; maxPerInvoice: bigint; maxPerDay: bigint; expiry: number }

/**
 * A faithful in-memory model of MockERC20 + PayeeRegistry + SpritePayRouter + IdentityRegistry
 * (contracts/src). Same rules, same revert names, no EVM. Time is injected so tests and the
 * demo can fast-forward the 72-hour recovery.
 */
export class SimulatedLedger {
  readonly recoveryDelayMs: number;
  private clock: () => number;
  private clockOffset = 0;
  private txCounter = 0;
  readonly logs: LogEntry[] = [];

  private balances = new Map<string, bigint>();
  private native = new Map<string, bigint>();
  private allowances = new Map<string, bigint>(); // owner -> router allowance
  private payees = new Map<string, PayeeRec>();
  private recoveries = new Map<string, RecoveryRec>();
  private intents = new Map<string, IntentRec>();
  private paused = new Set<string>();
  private paidInvoices = new Set<string>();
  private approved = new Set<string>(); // owner:payee
  private spent = new Map<string, bigint>(); // owner:dayIndex
  private nextAgentId = 1n;
  private agentOwners = new Map<string, Address>();
  private agentByWallet = new Map<string, bigint>();
  private listeners = new Set<() => void>();

  constructor(opts: { recoveryDelayMs?: number; clock?: () => number } = {}) {
    this.recoveryDelayMs = opts.recoveryDelayMs ?? 72 * 3_600_000;
    this.clock = opts.clock ?? (() => Date.now());
  }

  now() { return this.clock() + this.clockOffset; }
  /** Make `now()` equal `ms`, then keep ticking in real time. Used to build seeded history. */
  jumpTo(ms: number) { this.clockOffset = ms - this.clock(); }
  /** Take over another ledger's state (cross-tab sync, scenario switch). Listeners stay attached. */
  replaceWith(o: SimulatedLedger) {
    this.clockOffset = o.clockOffset - (o.clock() - this.clock()); this.txCounter = o.txCounter; this.nextAgentId = o.nextAgentId;
    this.logs.splice(0, this.logs.length, ...o.logs);
    this.balances = o.balances; this.native = o.native; this.allowances = o.allowances; this.payees = o.payees; this.recoveries = o.recoveries;
    this.intents = o.intents; this.paused = o.paused; this.approved = o.approved; this.paidInvoices = o.paidInvoices; this.spent = o.spent;
    this.agentOwners = o.agentOwners; this.agentByWallet = o.agentByWallet;
    this.emit();
  }
  advance(ms: number) { this.clockOffset += ms; this.emit(); }
  onChange(cb: () => void) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private emit() { this.listeners.forEach((l) => l()); }

  private tx(sender: Address, entries: [LogName, Record<string, string>][]): Hex {
    const hash = keccak256(stringToHex(`tx:${++this.txCounter}:${lc(sender)}`));
    const at = this.now();
    for (const [name, args] of entries) this.logs.push({ name, args, txHash: hash, at, sender });
    this.emit();
    return hash;
  }

  /* ── token ── */
  mint(to: Address, amount: bigint) { this.balances.set(lc(to), this.balanceOf(to) + amount); this.emit(); }
  balanceOf(a: Address) { return this.balances.get(lc(a)) ?? 0n; }
  /* ── gas ── */
  mintNative(to: Address, amount: bigint) { this.native.set(lc(to), this.nativeBalanceOf(to) + amount); this.emit(); }
  nativeBalanceOf(a: Address) { return this.native.get(lc(a)) ?? 0n; }
  sendNative(sender: Address, to: Address, amount: bigint): Hex {
    if (lc(to) === ZERO) throw new ChainRevert('ZeroAddress');
    if (this.nativeBalanceOf(sender) < amount) throw new ChainRevert('InsufficientBalance');
    this.native.set(lc(sender), this.nativeBalanceOf(sender) - amount);
    this.native.set(lc(to), this.nativeBalanceOf(to) + amount);
    return this.tx(sender, []);
  }

  allowanceOf(owner: Address) { return this.allowances.get(lc(owner)) ?? 0n; }
  approve(sender: Address, amount: bigint): Hex {
    this.allowances.set(lc(sender), amount);
    return this.tx(sender, []);
  }

  /* ── registry ── */
  payee(identity: Address): PayeeChain {
    const r = this.payees.get(lc(identity));
    const rec = this.recoveries.get(lc(identity));
    return {
      registered: !!r?.registered,
      payoutWallet: r?.registered ? r.payout : null,
      lastChangedAt: r?.registered ? r.lastChangedAt : null,
      nonce: r?.nonce ?? 0n,
      recovery: rec ? { newWallet: rec.newWallet, executableAt: rec.executableAt } : null,
    };
  }

  register(sender: Address, payout: Address): Hex {
    if (lc(payout) === ZERO) throw new ChainRevert('ZeroAddress');
    if (this.payees.get(lc(sender))?.registered) throw new ChainRevert('AlreadyRegistered');
    this.payees.set(lc(sender), { payout, lastChangedAt: this.now(), nonce: 0n, registered: true });
    return this.tx(sender, [['Registered', { payee: sender, payoutWallet: payout }]]);
  }

  /** `sig` stands for the EIP-712 signature: who signed it, over which nonce. */
  rotate(sender: Address, newWallet: Address, sig: { signer: Address; nonce: bigint }): Hex {
    if (lc(newWallet) === ZERO) throw new ChainRevert('ZeroAddress');
    const r = this.payees.get(lc(sender));
    if (!r?.registered) throw new ChainRevert('NotRegistered');
    if (sig.nonce !== r.nonce || lc(sig.signer) !== lc(r.payout)) throw new ChainRevert('InvalidSignature');
    const old = r.payout;
    r.payout = newWallet;
    r.lastChangedAt = this.now();
    r.nonce += 1n;
    return this.tx(sender, [['Rotated', { payee: sender, oldWallet: old, newWallet }]]);
  }

  requestRecovery(sender: Address, payee: Address, newWallet: Address): Hex {
    if (lc(newWallet) === ZERO) throw new ChainRevert('ZeroAddress');
    if (!this.payees.get(lc(payee))?.registered) throw new ChainRevert('NotRegistered');
    if (lc(sender) !== lc(payee)) throw new ChainRevert('NotPayee');
    if (this.recoveries.has(lc(payee))) throw new ChainRevert('RecoveryPending');
    const executableAt = this.now() + this.recoveryDelayMs;
    this.recoveries.set(lc(payee), { newWallet, executableAt });
    return this.tx(sender, [['RecoveryRequested', { payee, newWallet, executableAt: String(executableAt) }]]);
  }

  vetoRecovery(sender: Address, payee: Address): Hex {
    if (lc(sender) !== lc(this.payees.get(lc(payee))?.payout ?? ZERO)) throw new ChainRevert('NotCurrentWallet');
    if (!this.recoveries.has(lc(payee))) throw new ChainRevert('NoPendingRecovery');
    this.recoveries.delete(lc(payee));
    return this.tx(sender, [['Vetoed', { payee }]]);
  }

  finalizeRecovery(sender: Address, payee: Address): Hex {
    const rec = this.recoveries.get(lc(payee));
    if (!rec) throw new ChainRevert('NoPendingRecovery');
    if (this.now() < rec.executableAt) throw new ChainRevert('RecoveryTooEarly', { executableAt: rec.executableAt });
    const p = this.payees.get(lc(payee))!;
    this.recoveries.delete(lc(payee));
    p.payout = rec.newWallet;
    p.lastChangedAt = this.now();
    p.nonce += 1n;
    return this.tx(sender, [['RecoveryFinalized', { payee, newWallet: rec.newWallet }]]);
  }

  /* ── router ── */
  setIntent(sender: Address, i: IntentRec): Hex {
    if (lc(i.agent) === ZERO) throw new ChainRevert('ZeroAddress');
    this.intents.set(lc(sender), { ...i });
    return this.tx(sender, [['IntentSet', { owner: sender, agent: i.agent }]]);
  }
  clearIntent(sender: Address): Hex { this.intents.delete(lc(sender)); return this.tx(sender, [['IntentCleared', { owner: sender }]]); }
  intentOf(owner: Address): Intent | null { const i = this.intents.get(lc(owner)); return i ? { ...i } : null; }
  pause(sender: Address): Hex { this.paused.add(lc(sender)); return this.tx(sender, [['OwnerPauseSet', { owner: sender, paused: 'true' }]]); }
  unpause(sender: Address): Hex { this.paused.delete(lc(sender)); return this.tx(sender, [['OwnerPauseSet', { owner: sender, paused: 'false' }]]); }
  isPaused(owner: Address) { return this.paused.has(lc(owner)); }
  approvePayee(sender: Address, payee: Address): Hex {
    if (lc(payee) === ZERO) throw new ChainRevert('ZeroAddress');
    this.approved.add(`${lc(sender)}:${lc(payee)}`);
    return this.tx(sender, [['PayeeApprovalSet', { owner: sender, payee, approved: 'true' }]]);
  }
  revokePayee(sender: Address, payee: Address): Hex {
    this.approved.delete(`${lc(sender)}:${lc(payee)}`);
    return this.tx(sender, [['PayeeApprovalSet', { owner: sender, payee, approved: 'false' }]]);
  }
  isApprovedPayee(owner: Address, payee: Address) { return this.approved.has(`${lc(owner)}:${lc(payee)}`); }
  isPaid(owner: Address, ref: Hex) { return this.paidInvoices.has(`${lc(owner)}:${ref}`); }
  spentToday(owner: Address) { return this.spent.get(`${lc(owner)}:${Math.floor(this.now() / DAY)}`) ?? 0n; }

  /** Every check `pay` makes, in the contract's order, without changing anything. Returns the destination. */
  checkPay(sender: Address, owner: Address, ref: Hex, payee: Address, amount: bigint): Address {
    const intent = this.intents.get(lc(owner));
    if (!intent) throw new ChainRevert('IntentNotFound');
    if (lc(sender) !== lc(owner) && lc(sender) !== lc(intent.agent)) throw new ChainRevert('NotAuthorized');
    if (this.paused.has(lc(owner))) throw new ChainRevert('OwnerPaused');
    if (this.now() > intent.expiry) throw new ChainRevert('IntentExpired');
    if (amount === 0n) throw new ChainRevert('ZeroAmount');
    if (amount > intent.maxPerInvoice) throw new ChainRevert('ExceedsPerInvoiceCap', { cap: intent.maxPerInvoice });
    const rec = this.payees.get(lc(payee));
    if (!rec?.registered) throw new ChainRevert('PayeeNotRegistered');
    if (lc(sender) !== lc(owner) && !this.isApprovedPayee(owner, payee)) throw new ChainRevert('PayeeNotApproved');
    if (this.paidInvoices.has(`${lc(owner)}:${ref}`)) throw new ChainRevert('InvoiceAlreadyPaid');
    const day = `${lc(owner)}:${Math.floor(this.now() / DAY)}`;
    const spent = this.spent.get(day) ?? 0n;
    if (spent + amount > intent.maxPerDay) throw new ChainRevert('ExceedsDailyCap', { remaining: intent.maxPerDay - spent });

    // The token moves owner -> registered wallet. These are the token's own reverts.
    if (this.allowanceOf(owner) < amount) throw new ChainRevert('InsufficientAllowance');
    if (this.balanceOf(owner) < amount) throw new ChainRevert('InsufficientBalance');
    return rec.payout; // read at execution: there is no `to` parameter
  }

  pay(sender: Address, owner: Address, ref: Hex, payee: Address, amount: bigint): Hex {
    const destination = this.checkPay(sender, owner, ref, payee, amount);
    const approval: [LogName, Record<string, string>][] = [];
    if (lc(sender) === lc(owner) && !this.isApprovedPayee(owner, payee)) {
      this.approved.add(`${lc(owner)}:${lc(payee)}`); // the owner paying a payee is the human approval
      approval.push(['PayeeApprovalSet', { owner, payee, approved: 'true' }]);
    }
    const day = `${lc(owner)}:${Math.floor(this.now() / DAY)}`;
    const spent = this.spent.get(day) ?? 0n;
    this.paidInvoices.add(`${lc(owner)}:${ref}`);
    this.spent.set(day, spent + amount);
    this.allowances.set(lc(owner), this.allowanceOf(owner) - amount);
    this.balances.set(lc(owner), this.balanceOf(owner) - amount);
    this.balances.set(lc(destination), this.balanceOf(destination) + amount);
    return this.tx(sender, [
      ...approval,
      ['Transfer', { from: owner, to: destination, amount: String(amount) }],
      ['Paid', { invoiceId: ref, payee, wallet: destination, amount: String(amount), paidBy: sender }],
    ]);
  }

  /* ── identity ── */
  registerAgent(sender: Address, uri: string): { hash: Hex; agentId: bigint } {
    const agentId = this.nextAgentId++;
    this.agentOwners.set(String(agentId), sender);
    this.agentByWallet.set(lc(sender), agentId);
    return { hash: this.tx(sender, [['AgentRegistered', { agentId: String(agentId), wallet: sender, metadataURI: uri }]]), agentId };
  }
  agentIdOf(wallet: Address): bigint | null { return this.agentByWallet.get(lc(wallet)) ?? null; }

  /* ── event reads ── */
  walletHistory(identity: Address): WalletEvent[] {
    const out: WalletEvent[] = [];
    for (const l of this.logs) {
      if (lc(l.args.payee ?? '') !== lc(identity)) continue;
      if (l.name === 'Registered') out.push({ kind: 'registered', wallet: l.args.payoutWallet as Address, previous: null, at: l.at, txHash: l.txHash });
      if (l.name === 'Rotated') out.push({ kind: 'rotated', wallet: l.args.newWallet as Address, previous: l.args.oldWallet as Address, at: l.at, txHash: l.txHash });
      if (l.name === 'RecoveryFinalized') {
        const prev = [...out].reverse()[0]?.wallet ?? null;
        out.push({ kind: 'recovered', wallet: l.args.newWallet as Address, previous: prev, at: l.at, txHash: l.txHash });
      }
    }
    return out;
  }

  /* ── persistence (demo reloads keep their chain) ── */
  serialize(): string {
    const m = (x: Map<string, unknown>) => [...x.entries()];
    return JSON.stringify(
      { v: 1, clockOffset: this.clockOffset, txCounter: this.txCounter, nextAgentId: this.nextAgentId, logs: this.logs,
        balances: m(this.balances), native: m(this.native), allowances: m(this.allowances), payees: m(this.payees), recoveries: m(this.recoveries),
        intents: m(this.intents), paused: [...this.paused], approved: [...this.approved], paid: [...this.paidInvoices], spent: m(this.spent),
        agentOwners: m(this.agentOwners), agentByWallet: m(this.agentByWallet) },
      (_k, v) => (typeof v === 'bigint' ? { $big: v.toString() } : v),
    );
  }

  static restore(json: string, opts: { recoveryDelayMs?: number; clock?: () => number } = {}): SimulatedLedger {
    const d = JSON.parse(json, (_k, v) => (v && typeof v === 'object' && '$big' in v ? BigInt(v.$big) : v));
    const l = new SimulatedLedger(opts);
    l.clockOffset = d.clockOffset; l.txCounter = d.txCounter; l.nextAgentId = d.nextAgentId;
    l.logs.push(...d.logs);
    for (const [k, v] of d.balances) l.balances.set(k, v);
    for (const [k, v] of d.native ?? []) l.native.set(k, v);
    for (const [k, v] of d.allowances) l.allowances.set(k, v);
    for (const [k, v] of d.payees) l.payees.set(k, v);
    for (const [k, v] of d.recoveries) l.recoveries.set(k, v);
    for (const [k, v] of d.intents) l.intents.set(k, v);
    d.paused.forEach((x: string) => l.paused.add(x));
    d.paid.forEach((x: string) => l.paidInvoices.add(x));
    (d.approved ?? []).forEach((x: string) => l.approved.add(x));
    for (const [k, v] of d.spent) l.spent.set(k, v);
    for (const [k, v] of d.agentOwners) l.agentOwners.set(k, v);
    for (const [k, v] of d.agentByWallet) l.agentByWallet.set(k, v);
    return l;
  }
}
