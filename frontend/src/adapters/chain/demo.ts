import { keccak256, stringToHex } from 'viem';
import { privateKeyToAddress } from 'viem/accounts';
import { NoWallet } from '../../domain/errors';
import type { Address, Hex, Intent, Network, PayeeChain, PaymentReceipt, TokenInfo, TxResult, WalletEvent } from '../../domain/types';
import type { ChainPort, ConnectOptions, PayCheck } from '../../ports/chain';
import { SimulatedLedger } from './ledger';

/** A stable, fake-but-valid address for a label. Demo accounts and seeds are derived, never typed in. */
export const deriveAddress = (label: string): Address => privateKeyToAddress(keccak256(stringToHex(`spritepay-demo:${label}`)));

const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

export interface DemoChainOptions {
  ledger: SimulatedLedger;
  network: Network;
  token: TokenInfo;
  /** Simulated latency for writes, ms. */
  latencyMs: number;
  account?: Address | null;
}

/** ChainPort over the simulated ledger. */
export class DemoChain implements ChainPort {
  readonly kind = 'demo' as const;
  readonly network: Network;
  readonly token: TokenInfo;
  readonly capabilities = { timeTravel: true };
  readonly ledger: SimulatedLedger;
  private acct: Address | null;
  private latency: number;
  private accountListeners = new Set<(a: Address | null) => void>();

  constructor(o: DemoChainOptions) {
    this.ledger = o.ledger; this.network = o.network; this.token = o.token; this.latency = o.latencyMs; this.acct = o.account ?? null;
  }

  /** The same ledger, acting as someone else (the agent, a test account). */
  actAs(account: Address): DemoChain {
    return new DemoChain({ ledger: this.ledger, network: this.network, token: this.token, latencyMs: this.latency, account });
  }

  account() { return this.acct; }
  async connect(o: ConnectOptions = {}) {
    await sleep(this.latency / 2);
    this.acct = o.as ?? deriveAddress(o.persona ?? 'owner');
    this.accountListeners.forEach((l) => l(this.acct));
    return this.acct;
  }
  disconnect() { this.acct = null; this.accountListeners.forEach((l) => l(null)); }
  onAccountChange(cb: (a: Address | null) => void) { this.accountListeners.add(cb); return () => this.accountListeners.delete(cb); }
  onChange(cb: () => void) { return this.ledger.onChange(cb); }
  async now() { return this.ledger.now(); }

  private me(): Address { if (!this.acct) throw new NoWallet(); return this.acct; }
  private async write(f: (sender: Address) => Hex): Promise<TxResult> {
    const sender = this.me();
    await sleep(this.latency);
    const hash = f(sender);
    return { hash, at: this.ledger.now() };
  }

  /* reads */
  async balanceOf(a: Address) { return this.ledger.balanceOf(a); }
  async nativeBalanceOf(a: Address) { return this.ledger.nativeBalanceOf(a); }
  async allowanceOf(a: Address) { return this.ledger.allowanceOf(a); }
  async intentOf(a: Address): Promise<Intent | null> { return this.ledger.intentOf(a); }
  async isPaused(a: Address) { return this.ledger.isPaused(a); }
  async spentToday(a: Address) { return this.ledger.spentToday(a); }
  async isPaid(o: Address, ref: Hex) { return this.ledger.isPaid(o, ref); }
  async isApprovedPayee(o: Address, p: Address) { return this.ledger.isApprovedPayee(o, p); }
  async payee(i: Address): Promise<PayeeChain> { return this.ledger.payee(i); }
  async walletHistory(i: Address): Promise<WalletEvent[]> { return this.ledger.walletHistory(i); }
  async agentIdOf(w: Address) { return this.ledger.agentIdOf(w); }
  async recoveryDelayMs() { return this.ledger.recoveryDelayMs; }
  async receipt(txHash: Hex): Promise<PaymentReceipt | null> {
    const paid = this.ledger.logs.find((l) => l.name === 'Paid' && l.txHash === txHash);
    if (!paid) return null;
    const transfer = this.ledger.logs.find((l) => l.name === 'Transfer' && l.txHash === txHash);
    return {
      txHash, invoiceRef: paid.args.invoiceId as Hex, payee: paid.args.payee as Address, wallet: paid.args.wallet as Address,
      amount: BigInt(paid.args.amount!), paidBy: paid.args.paidBy as Address, owner: (transfer?.args.from as Address) ?? null, at: paid.at,
    };
  }

  async findPayment(ref: Hex, owner?: Address): Promise<PaymentReceipt | null> {
    for (const l of [...this.ledger.logs].reverse()) {
      if (l.name !== 'Paid' || l.args.invoiceId !== ref) continue;
      const r = await this.receipt(l.txHash);
      if (r && (!owner || r.owner?.toLowerCase() === owner.toLowerCase())) return r;
    }
    return null;
  }

  /* owner */
  approve(amount: bigint) { return this.write((s) => this.ledger.approve(s, amount)); }
  setIntent(i: Intent) { return this.write((s) => this.ledger.setIntent(s, i)); }
  clearIntent() { return this.write((s) => this.ledger.clearIntent(s)); }
  pause() { return this.write((s) => this.ledger.pause(s)); }
  approvePayee(p: Address) { return this.write((s) => this.ledger.approvePayee(s, p)); }
  revokePayee(p: Address) { return this.write((s) => this.ledger.revokePayee(s, p)); }
  unpause() { return this.write((s) => this.ledger.unpause(s)); }
  pay(a: { owner: Address; ref: Hex; payee: Address; amount: bigint }) { return this.write((s) => this.ledger.pay(s, a.owner, a.ref, a.payee, a.amount)); }

  async simulatePay(a: { owner: Address; ref: Hex; payee: Address; amount: bigint }): Promise<PayCheck> {
    const sender = this.me();
    try {
      return { ok: true, wallet: this.ledger.checkPay(sender, a.owner, a.ref, a.payee, a.amount), amount: a.amount };
    } catch (e) {
      return { ok: false, error: e as Error };
    }
  }
  sendNative(to: Address, amount: bigint) { return this.write((s) => this.ledger.sendNative(s, to, amount)); }

  /* payee */
  registerPayee(w: Address) { return this.write((s) => this.ledger.register(s, w)); }
  rotateWallet(newWallet: Address, signer?: Address) {
    return this.write((s) => this.ledger.rotate(s, newWallet, { signer: signer ?? s, nonce: this.ledger.payee(s).nonce }));
  }
  requestRecovery(p: Address, w: Address) { return this.write((s) => this.ledger.requestRecovery(s, p, w)); }
  vetoRecovery(p: Address) { return this.write((s) => this.ledger.vetoRecovery(s, p)); }
  finalizeRecovery(p: Address) { return this.write((s) => this.ledger.finalizeRecovery(s, p)); }

  /** Simulated people don't hold keys; the demo never signs in to a server. */
  async signMessage(message: string): Promise<`0x${string}`> {
    this.me();
    return keccak256(stringToHex(`demo-signature:${this.acct}:${message}`));
  }

  async registerAgent(uri: string) {
    const sender = this.me();
    await sleep(this.latency);
    const r = this.ledger.registerAgent(sender, uri);
    return { hash: r.hash, at: this.ledger.now(), agentId: r.agentId };
  }

  async advanceTime(ms: number) { this.ledger.advance(ms); }
}
