import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, erc20Abi, getAddress, parseAbiItem, parseEventLogs, type PublicClient } from 'viem';
import { ChainRevert, NoWallet, Unsupported, UserRejected, type RevertCode } from '../../domain/errors';
import type { Address, Hex, Intent, Network, PayeeChain, PaymentReceipt, TokenInfo, TxResult, WalletEvent } from '../../domain/types';
import type { ChainPort, ConnectOptions, PayCheck } from '../../ports/chain';
import { identityRegistryAbi, payeeRegistryAbi, routerAbi } from './abi.generated';
import type { WalletAccess } from './wallets';

export interface ViemChainOptions {
  network: Network;
  addresses: { token: Address; router: Address; payeeRegistry: Address; identityRegistry?: Address };
  deployBlock?: bigint;
  publicClient: PublicClient;
  wallet: WalletAccess;
  /** Test networks only: move chain time forward. */
  timeTravel?: (ms: number) => Promise<void>;
  /** How often to re-read on new blocks. */
  pollingIntervalMs?: number;
  /** Widest `eth_getLogs` block range one request may ask for (RPCs commonly cap at 1000-10000). Default 1000. */
  maxLogRange?: bigint;
  /** How long to wait for a transaction receipt before giving up. Default 120 s. */
  receiptTimeoutMs?: number;
}

/** Runs `fetch(from, to)` over [from, to] in windows of at most `range` blocks, in order. */
export async function chunkedRange<T>(from: bigint, to: bigint, range: bigint, fetch: (from: bigint, to: bigint) => Promise<T[]>): Promise<T[]> {
  const size = range > 0n ? range : 1000n;
  const out: T[] = [];
  for (let a = from; a <= to; a += size) {
    const b = a + size - 1n < to ? a + size - 1n : to;
    out.push(...(await fetch(a, b)));
  }
  return out;
}

const REVERTS = new Set<string>([
  'IntentNotFound', 'IntentExpired', 'NotAuthorized', 'OwnerPaused', 'PayeeNotRegistered', 'ZeroAmount', 'ExceedsPerInvoiceCap',
  'ExceedsDailyCap', 'InvoiceAlreadyPaid', 'TransferFailed', 'ZeroAddress', 'AlreadyRegistered', 'NotRegistered', 'InvalidSignature',
  'NoPendingRecovery', 'RecoveryTooEarly', 'NotCurrentWallet', 'AgentNotFound', 'PayeeNotApproved', 'NotPayee', 'RecoveryPending',
]);

/** Turn anything viem or a wallet throws into the app's own errors. */
export function translateError(e: unknown): Error {
  if (e instanceof ChainRevert || e instanceof UserRejected || e instanceof NoWallet || e instanceof Unsupported) return e;
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError) || (e.walk() as { code?: number } | null)?.code === 4001) return new UserRejected();
    const rev = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (rev) {
      const name = rev.data?.errorName ?? '';
      if (REVERTS.has(name)) return new ChainRevert(name as RevertCode, { ...(rev.data?.args ? { args: rev.data.args } : {}) });
      const text = `${name} ${(rev.data?.args ?? []).join(' ')} ${rev.reason ?? ''}`;
      if (/allowance/i.test(text)) return new ChainRevert('InsufficientAllowance');
      if (/balance|exceeds/i.test(text)) return new ChainRevert('InsufficientBalance');
    }
  }
  if ((e as { code?: number })?.code === 4001) return new UserRejected();
  return e instanceof Error ? e : new Error(String(e));
}

const rotateTypes = { Rotate: [{ name: 'payee', type: 'address' }, { name: 'newWallet', type: 'address' }, { name: 'nonce', type: 'uint256' }] } as const;

const E = {
  registered: parseAbiItem('event Registered(address indexed payee, address payoutWallet)'),
  rotated: parseAbiItem('event Rotated(address indexed payee, address oldWallet, address newWallet)'),
  finalized: parseAbiItem('event RecoveryFinalized(address indexed payee, address newWallet)'),
  paid: parseAbiItem('event Paid(bytes32 indexed invoiceId, address indexed payee, address wallet, uint256 amount, address paidBy)'),
};

/** ChainPort over the deployed contracts. */
export class ViemChain implements ChainPort {
  readonly kind = 'viem' as const;
  readonly network: Network;
  readonly capabilities: { timeTravel: boolean };
  private constructor(private o: ViemChainOptions, readonly token: TokenInfo) {
    this.network = o.network;
    this.capabilities = { timeTravel: !!o.timeTravel };
  }

  /** Reads the token's symbol and decimals and checks we are talking to the right chain. */
  static async create(o: ViemChainOptions): Promise<ViemChain> {
    const [chainId, symbol, decimals] = await Promise.all([
      o.publicClient.getChainId(),
      o.publicClient.readContract({ address: o.addresses.token, abi: erc20Abi, functionName: 'symbol' }),
      o.publicClient.readContract({ address: o.addresses.token, abi: erc20Abi, functionName: 'decimals' }),
    ]);
    if (chainId !== o.network.chainId) throw new Error(`RPC is on chain ${chainId}, expected ${o.network.chainId} (${o.network.name})`);
    return new ViemChain(o, { address: o.addresses.token, symbol, decimals });
  }

  private get pub() { return this.o.publicClient; }
  private get a() { return this.o.addresses; }

  /* session */
  account() { return this.o.wallet.account(); }
  async connect(opts: ConnectOptions = {}) { return this.o.wallet.connect(opts); }
  disconnect() { this.o.wallet.disconnect(); }
  async restore() { await this.o.wallet.restore?.(); }
  onAccountChange(cb: (a: Address | null) => void) { return this.o.wallet.onAccountChange(cb); }
  onChange(cb: () => void) {
    return this.pub.watchBlockNumber({ onBlockNumber: () => cb(), poll: true, pollingInterval: this.o.pollingIntervalMs ?? 4_000 });
  }
  async now() { return Number((await this.pub.getBlock({ blockTag: 'latest' })).timestamp) * 1000; }

  /* reads */
  balanceOf(owner: Address) { return this.pub.readContract({ address: this.a.token, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }); }
  nativeBalanceOf(a: Address) { return this.pub.getBalance({ address: a }); }
  allowanceOf(owner: Address) { return this.pub.readContract({ address: this.a.token, abi: erc20Abi, functionName: 'allowance', args: [owner, this.a.router] }); }
  async intentOf(owner: Address): Promise<Intent | null> {
    const [agent, maxPerInvoice, maxPerDay, expiry, exists] = await this.pub.readContract({ address: this.a.router, abi: routerAbi, functionName: 'intentOf', args: [owner] });
    return exists ? { agent, maxPerInvoice, maxPerDay, expiry: Number(expiry) * 1000 } : null;
  }
  isPaused(owner: Address) { return this.pub.readContract({ address: this.a.router, abi: routerAbi, functionName: 'isPaused', args: [owner] }); }
  spentToday(owner: Address) { return this.pub.readContract({ address: this.a.router, abi: routerAbi, functionName: 'spentToday', args: [owner] }); }
  isApprovedPayee(owner: Address, payee: Address) { return this.pub.readContract({ address: this.a.router, abi: routerAbi, functionName: 'isApprovedPayee', args: [owner, payee] }); }
  isPaid(owner: Address, ref: Hex) { return this.pub.readContract({ address: this.a.router, abi: routerAbi, functionName: 'isPaid', args: [owner, ref] }); }
  async payee(identity: Address): Promise<PayeeChain> {
    const r = (functionName: 'isRegistered' | 'payoutWalletOf' | 'walletLastChangedAt' | 'rotationNonce') =>
      this.pub.readContract({ address: this.a.payeeRegistry, abi: payeeRegistryAbi, functionName, args: [identity] } as never) as Promise<never>;
    const [registered, payout, changed, nonce, rec] = (await Promise.all([
      r('isRegistered'), r('payoutWalletOf'), r('walletLastChangedAt'), r('rotationNonce'),
      this.pub.readContract({ address: this.a.payeeRegistry, abi: payeeRegistryAbi, functionName: 'pendingRecovery', args: [identity] }),
    ])) as [boolean, Address, bigint, bigint, readonly [Address, bigint, boolean]];
    return {
      registered,
      payoutWallet: registered ? payout : null,
      lastChangedAt: registered ? Number(changed) * 1000 : null,
      nonce,
      recovery: rec[2] ? { newWallet: rec[0], executableAt: Number(rec[1]) * 1000 } : null,
    };
  }
  async recoveryDelayMs() { return Number(await this.pub.readContract({ address: this.a.payeeRegistry, abi: payeeRegistryAbi, functionName: 'RECOVERY_DELAY' })) * 1000; }

  /** Per-identity cursor: events already read and the last block scanned, so a refresh only reads new blocks. */
  private historyCursor = new Map<string, { to: bigint; events: WalletEvent[] }>();

  private logs(event: unknown, args: Record<string, unknown>, from: bigint, to: bigint, address: Address) {
    return chunkedRange(from, to, this.o.maxLogRange ?? 1000n, (a, b) =>
      this.pub.getLogs({ address, event, args, fromBlock: a, toBlock: b } as never) as unknown as Promise<Array<{ args: Record<string, Address>; blockNumber: bigint; logIndex: number; transactionHash: Hex }>>);
  }

  async walletHistory(identity: Address): Promise<WalletEvent[]> {
    const key = identity.toLowerCase();
    const cur = this.historyCursor.get(key);
    const latest = await this.pub.getBlockNumber();
    const fromBlock = cur ? cur.to + 1n : this.o.deployBlock ?? 0n;
    if (cur && fromBlock > latest) return cur.events;
    const q = (event: unknown) => this.logs(event, { payee: identity }, fromBlock, latest, this.a.payeeRegistry);
    const [reg, rot, fin] = await Promise.all([q(E.registered), q(E.rotated), q(E.finalized)]);
    const all = [
      ...reg.map((l) => ({ l, kind: 'registered' as const, wallet: l.args.payoutWallet!, previous: null as Address | null })),
      ...rot.map((l) => ({ l, kind: 'rotated' as const, wallet: l.args.newWallet!, previous: l.args.oldWallet as Address })),
      ...fin.map((l) => ({ l, kind: 'recovered' as const, wallet: l.args.newWallet!, previous: null as Address | null })),
    ].sort((x, y) => Number(x.l.blockNumber! - y.l.blockNumber!) || x.l.logIndex! - y.l.logIndex!);
    const blocks = new Map<bigint, number>();
    const out: WalletEvent[] = [...(cur?.events ?? [])];
    let last: Address | null = out.length ? out[out.length - 1]!.wallet : null;
    for (const e of all) {
      if (!blocks.has(e.l.blockNumber!)) blocks.set(e.l.blockNumber!, Number((await this.pub.getBlock({ blockNumber: e.l.blockNumber! })).timestamp) * 1000);
      out.push({ kind: e.kind, wallet: e.wallet, previous: e.kind === 'recovered' ? last : e.previous, at: blocks.get(e.l.blockNumber!)!, txHash: e.l.transactionHash! });
      last = e.wallet;
    }
    this.historyCursor.set(key, { to: latest, events: out });
    return out;
  }

  async agentIdOf(wallet: Address): Promise<bigint | null> {
    if (!this.a.identityRegistry) return null;
    const id = await this.pub.readContract({ address: this.a.identityRegistry, abi: identityRegistryAbi, functionName: 'agentIdOf', args: [wallet] });
    return id === 0n ? null : id;
  }

  async receipt(txHash: Hex): Promise<PaymentReceipt | null> {
    let r;
    try {
      r = await this.pub.getTransactionReceipt({ hash: txHash });
    } catch {
      return null;
    }
    const paid = parseEventLogs({ abi: routerAbi, logs: r.logs.filter((l) => l.address.toLowerCase() === this.a.router.toLowerCase()), eventName: 'Paid' })[0];
    if (!paid) return null;
    const transfer = parseEventLogs({ abi: erc20Abi, logs: r.logs.filter((l) => l.address.toLowerCase() === this.a.token.toLowerCase()), eventName: 'Transfer' })[0];
    const block = await this.pub.getBlock({ blockNumber: r.blockNumber });
    return {
      txHash, invoiceRef: paid.args.invoiceId, payee: paid.args.payee, wallet: paid.args.wallet, amount: paid.args.amount, paidBy: paid.args.paidBy,
      owner: transfer?.args.from ?? null, at: Number(block.timestamp) * 1000,
    };
  }

  async findPayment(ref: Hex, owner?: Address): Promise<PaymentReceipt | null> {
    const latest = await this.pub.getBlockNumber();
    const logs = await this.logs(E.paid, { invoiceId: ref }, this.o.deployBlock ?? 0n, latest, this.a.router);
    for (const l of [...logs].reverse()) {
      const r = await this.receipt(l.transactionHash!);
      if (r && (!owner || r.owner?.toLowerCase() === owner.toLowerCase())) return r;
    }
    return null;
  }

  /* writes */
  private async send(address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[]): Promise<TxResult & { result?: unknown }> {
    const wallet = this.o.wallet.client();
    const account = this.o.wallet.account();
    if (!wallet || !account) throw new NoWallet();
    try {
      await this.o.wallet.ensureChain();
      const sim = await this.pub.simulateContract({ account: this.o.wallet.signerFor(account), address, abi, functionName, args } as never);
      const hash = await wallet.writeContract(sim.request as never);
      const receipt = await this.pub.waitForTransactionReceipt({ hash, pollingInterval: 50, timeout: this.o.receiptTimeoutMs ?? 120_000 });
      if (receipt.status !== 'success') throw new ChainRevert('TransferFailed');
      const block = await this.pub.getBlock({ blockNumber: receipt.blockNumber });
      return { hash, at: Number(block.timestamp) * 1000, result: sim.result };
    } catch (e) {
      throw translateError(e);
    }
  }
  private router = (fn: string, args: readonly unknown[] = []) => this.send(this.a.router, routerAbi, fn, args);
  private registry = (fn: string, args: readonly unknown[] = []) => this.send(this.a.payeeRegistry, payeeRegistryAbi, fn, args);

  approve(amount: bigint) { return this.send(this.a.token, erc20Abi, 'approve', [this.a.router, amount]); }
  setIntent(i: Intent) { return this.router('setIntent', [i.agent, i.maxPerInvoice, i.maxPerDay, BigInt(Math.floor(i.expiry / 1000))]); }
  clearIntent() { return this.router('clearIntent'); }
  pause() { return this.router('pause'); }
  approvePayee(p: Address) { return this.router('approvePayee', [p]); }
  revokePayee(p: Address) { return this.router('revokePayee', [p]); }
  unpause() { return this.router('unpause'); }
  pay(a: { owner: Address; ref: Hex; payee: Address; amount: bigint }) { return this.router('pay', [a.owner, a.ref, a.payee, a.amount]); }

  async simulatePay(a: { owner: Address; ref: Hex; payee: Address; amount: bigint }): Promise<PayCheck> {
    const account = this.o.wallet.account();
    if (!account) throw new NoWallet();
    try {
      // Pin one block so the dry run and the wallet we report describe the same chain state.
      const blockNumber = await this.pub.getBlockNumber();
      await this.pub.simulateContract({ account: this.o.wallet.signerFor(account), address: this.a.router, abi: routerAbi, functionName: 'pay', args: [a.owner, a.ref, a.payee, a.amount], blockNumber } as never);
      const wallet = await this.pub.readContract({ address: this.a.payeeRegistry, abi: payeeRegistryAbi, functionName: 'payoutWalletOf', args: [a.payee], blockNumber });
      return { ok: true, wallet, amount: a.amount };
    } catch (e) {
      return { ok: false, error: translateError(e) };
    }
  }
  async sendNative(to: Address, amount: bigint): Promise<TxResult> {
    const wallet = this.o.wallet.client();
    const account = this.o.wallet.account();
    if (!wallet || !account) throw new NoWallet();
    try {
      await this.o.wallet.ensureChain();
      // Wallets word "not enough gas" differently; check it ourselves so the app gets one clear error.
      if ((await this.pub.getBalance({ address: account })) < amount) throw new ChainRevert('InsufficientBalance');
      const hash = await wallet.sendTransaction({ account: this.o.wallet.signerFor(account), to, value: amount, chain: wallet.chain } as never);
      const r = await this.pub.waitForTransactionReceipt({ hash, pollingInterval: 50, timeout: this.o.receiptTimeoutMs ?? 120_000 });
      const block = await this.pub.getBlock({ blockNumber: r.blockNumber });
      return { hash, at: Number(block.timestamp) * 1000 };
    } catch (e) {
      const t = translateError(e);
      if (!(t instanceof ChainRevert) && /insufficient funds|enough funds/i.test(t.message)) throw new ChainRevert('InsufficientBalance');
      throw t;
    }
  }

  registerPayee(w: Address) { return this.registry('register', [w]); }
  async rotateWallet(newWallet: Address, signer?: Address) {
    const me = this.account();
    const wallet = this.o.wallet.client();
    if (!me || !wallet) throw new NoWallet();
    try {
      const nonce = (await this.payee(me)).nonce;
      const signature = await wallet.signTypedData({
        account: this.o.wallet.signerFor(getAddress(signer ?? me)),
        domain: { name: 'PayeeRegistry', version: '1', chainId: this.network.chainId, verifyingContract: this.a.payeeRegistry },
        types: rotateTypes,
        primaryType: 'Rotate',
        message: { payee: me, newWallet, nonce },
      });
      return await this.registry('rotate', [newWallet, signature]);
    } catch (e) {
      throw translateError(e);
    }
  }
  requestRecovery(p: Address, w: Address) { return this.registry('requestRecovery', [p, w]); }
  vetoRecovery(p: Address) { return this.registry('vetoRecovery', [p]); }
  finalizeRecovery(p: Address) { return this.registry('finalizeRecovery', [p]); }

  async signMessage(message: string) {
    const wallet = this.o.wallet.client();
    const account = this.o.wallet.account();
    if (!wallet || !account) throw new NoWallet();
    try { return await wallet.signMessage({ account: this.o.wallet.signerFor(account), message }); }
    catch (e) { throw translateError(e); }
  }

  async registerAgent(uri: string) {
    if (!this.a.identityRegistry) throw new Unsupported('Agent identity');
    const r = await this.send(this.a.identityRegistry, identityRegistryAbi, 'register', [uri]);
    return { hash: r.hash, at: r.at, agentId: r.result as bigint };
  }

  async advanceTime(ms: number) {
    if (!this.o.timeTravel) throw new Unsupported('Time travel');
    await this.o.timeTravel(ms);
  }
}
