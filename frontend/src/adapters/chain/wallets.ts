import { createWalletClient, custom, defineChain, getAddress, http, type Chain, type WalletClient } from 'viem';
import { privateKeyToAccount, type LocalAccount } from 'viem/accounts';
import { NoWallet, UserRejected, WrongAccount, WrongNetwork } from '../../domain/errors';
import type { Address, Network } from '../../domain/types';
import type { ConnectOptions } from '../../ports/chain';

export function toViemChain(n: Network): Chain {
  return defineChain({
    id: n.chainId,
    name: n.name,
    nativeCurrency: { name: n.nativeSymbol, symbol: n.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: n.rpcUrl ? [n.rpcUrl] : [] } },
    ...(n.explorerUrl ? { blockExplorers: { default: { name: 'Explorer', url: n.explorerUrl } } } : {}),
  });
}

/** How the adapter reaches a signer. A browser wallet in the app, a local key in tests. */
export interface WalletAccess {
  account(): Address | null;
  client(): WalletClient | null;
  connect(o: ConnectOptions): Promise<Address>;
  disconnect(): void;
  restore?(): Promise<void>;
  onAccountChange(cb: (a: Address | null) => void): () => void;
  ensureChain(): Promise<void>;
  /** What to pass as `account` for typed-data signing as `address` (a local account in tests, the address otherwise). */
  signerFor(address: Address): Address | LocalAccount;
}

interface Eip1193 {
  request(a: { method: string; params?: unknown }): Promise<unknown>;
  on?(ev: string, cb: (...a: never[]) => void): void;
  removeListener?(ev: string, cb: (...a: never[]) => void): void;
}

/** window.ethereum (MetaMask and friends). */
export class InjectedWallet implements WalletAccess {
  private acct: Address | null = null;
  private wc: WalletClient | null = null;
  private listeners = new Set<(a: Address | null) => void>();
  private chain: Chain;

  constructor(private network: Network, private eth: Eip1193 | undefined = (globalThis as { ethereum?: Eip1193 }).ethereum) {
    this.chain = toViemChain(network);
    this.eth?.on?.('accountsChanged', ((accs: string[]) => {
      this.acct = accs[0] ? getAddress(accs[0]) : null;
      this.listeners.forEach((l) => l(this.acct));
    }) as never);
  }

  account() { return this.acct; }
  client() {
    if (!this.eth) return null;
    this.wc ??= createWalletClient({ chain: this.chain, transport: custom(this.eth) });
    return this.wc;
  }
  signerFor(a: Address) { return a; }
  onAccountChange(cb: (a: Address | null) => void) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  disconnect() { this.acct = null; this.listeners.forEach((l) => l(null)); }

  /** eth_accounts never prompts: returns the account only if already authorised. */
  async restore() {
    if (!this.eth || this.acct) return;
    try {
      const accounts = (await this.eth.request({ method: 'eth_accounts' })) as string[];
      if (accounts[0]) { this.acct = getAddress(accounts[0]); this.listeners.forEach((l) => l(this.acct)); }
    } catch { /* no authorised wallet: the picker/connect button handles it */ }
  }

  async connect(o: ConnectOptions) {
    if (!this.eth) throw new NoWallet();
    let accounts: string[];
    try {
      accounts = (await this.eth.request({ method: 'eth_requestAccounts' })) as string[];
    } catch (e) {
      if ((e as { code?: number }).code === 4001) throw new UserRejected();
      throw e;
    }
    if (!accounts[0]) throw new NoWallet();
    await this.ensureChain();
    this.acct = getAddress(accounts[0]);
    if (o.as && o.as.toLowerCase() !== this.acct.toLowerCase()) throw new WrongAccount(o.as);
    this.listeners.forEach((l) => l(this.acct));
    return this.acct;
  }

  async ensureChain() {
    if (!this.eth) throw new NoWallet();
    const hex = `0x${this.network.chainId.toString(16)}`;
    const current = (await this.eth.request({ method: 'eth_chainId' })) as string;
    if (current.toLowerCase() === hex) return;
    try {
      await this.eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
    } catch (e) {
      const code = (e as { code?: number }).code;
      if (code === 4001) throw new UserRejected();
      if (code === 4902 && this.network.rpcUrl) {
        await this.eth.request({
          method: 'wallet_addEthereumChain',
          params: [{ chainId: hex, chainName: this.network.name, nativeCurrency: { name: this.network.nativeSymbol, symbol: this.network.nativeSymbol, decimals: 18 }, rpcUrls: [this.network.rpcUrl], ...(this.network.explorerUrl ? { blockExplorerUrls: [this.network.explorerUrl] } : {}) }],
        });
        return;
      }
      throw new WrongNetwork(this.network.name);
    }
  }
}

/** A private key held in memory. Tests and scripts only. */
export class LocalKeyWallet implements WalletAccess {
  private account_: LocalAccount;
  private wc: WalletClient;
  private active = false;
  constructor(privateKey: `0x${string}`, network: Network, rpcUrl: string, private registry: Record<string, LocalAccount> = {}) {
    this.account_ = privateKeyToAccount(privateKey);
    this.wc = createWalletClient({ account: this.account_, chain: toViemChain(network), transport: http(rpcUrl) });
    this.registry[this.account_.address.toLowerCase()] = this.account_;
  }
  get local() { return this.account_; }
  account() { return this.active ? this.account_.address : null; }
  client() { return this.wc; }
  signerFor(a: Address) { return this.registry[a.toLowerCase()] ?? a; }
  onAccountChange() { return () => undefined; }
  disconnect() { this.active = false; }
  async ensureChain() {}
  async connect(o: ConnectOptions) {
    if (o.as && o.as.toLowerCase() !== this.account_.address.toLowerCase()) throw new WrongAccount(o.as);
    this.active = true;
    return this.account_.address;
  }
}
