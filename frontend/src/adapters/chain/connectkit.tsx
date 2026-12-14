import { useEffect, useRef, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConnectKitProvider, getDefaultConfig, useModal } from 'connectkit';
import { createConfig, http, WagmiProvider } from 'wagmi';
import { connect, disconnect, getAccount, switchChain, watchAccount, type Config } from '@wagmi/core';
import { createWalletClient, custom, getAddress, type WalletClient } from 'viem';
import { NoWallet, UserRejected, WrongAccount, WrongNetwork } from '../../domain/errors';
import type { Address, Network } from '../../domain/types';
import type { ConnectOptions } from '../../ports/chain';
import { toViemChain, type WalletAccess } from './wallets';

/**
 * ConnectKit (family.co) as the wallet picker, behind the same WalletAccess the app already uses.
 * Chain mode only, loaded on demand: the demo never ships wagmi, ConnectKit or their dependencies.
 *
 * connect() needs a person to pick a wallet, which happens in React. The <Shell> renders a small
 * bridge that opens the modal when asked and settles the pending connect() when it closes.
 */
type Opener = () => Promise<void>;

export class WagmiWallet implements WalletAccess {
  private opener: Opener | null = null;
  private wc: WalletClient;
  constructor(readonly config: Config, private network: Network) {
    const cfg = config;
    this.wc = createWalletClient({
      chain: toViemChain(network),
      // Every request goes to whichever wallet is connected right now.
      transport: custom({
        async request({ method, params }) {
          const c = getAccount(cfg).connector;
          if (!c) throw new NoWallet();
          const p = (await c.getProvider()) as { request(a: { method: string; params?: unknown }): Promise<unknown> };
          return p.request({ method, params });
        },
      }),
    });
  }
  setOpener(o: Opener | null) { this.opener = o; }
  /** Re-attach the last wallet this browser used, if it still authorises us. Never prompts. */
  async restore() {
    if (getAccount(this.config).isConnected) return;
    const id = await this.config.storage?.getItem('recentConnectorId');
    const ordered = [...this.config.connectors].sort((a, b) => (b.id === id ? 1 : 0) - (a.id === id ? 1 : 0));
    // An already-authorised wallet answers without a prompt; anything else waits for the picker.
    // (recentConnectorId is not always persisted, so try every connector.)
    for (const c of ordered) {
      if (await c.isAuthorized().catch(() => false)) { await connect(this.config, { connector: c }).catch(() => undefined); break; }
    }
  }
  account(): Address | null { const a = getAccount(this.config).address; return a ? getAddress(a) : null; }
  client() { return this.account() ? this.wc : null; }
  signerFor(a: Address) { return a; }
  disconnect() { void disconnect(this.config).catch(() => undefined); }
  onAccountChange(cb: (a: Address | null) => void) {
    return watchAccount(this.config, { onChange: (a, prev) => { if (a.address !== prev.address) cb(a.address ? getAddress(a.address) : null); } });
  }
  async ensureChain() {
    const { chainId, isConnected } = getAccount(this.config);
    if (!isConnected) throw new NoWallet();
    if (chainId === this.network.chainId) return;
    try {
      await switchChain(this.config, { chainId: this.network.chainId });
    } catch (e) {
      if ((e as { code?: number }).code === 4001 || /reject/i.test(String((e as Error).message))) throw new UserRejected();
      throw new WrongNetwork(this.network.name);
    }
  }
  /** While a connect is in flight, wait for it instead of opening the picker. */
  private settled(timeoutMs = 4_000) {
    const busy = () => ['reconnecting', 'connecting'].includes(getAccount(this.config).status);
    if (!busy()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = () => { off(); clearTimeout(t); resolve(); };
      const off = watchAccount(this.config, { onChange: () => { if (!busy()) done(); } });
      const t = setTimeout(done, timeoutMs);
    });
  }
  async connect(o: ConnectOptions) {
    await this.settled();
    // wagmi's own reconnect can run before browser wallets announce themselves (EIP-6963);
    // try once more so a returning user isn't asked to pick their wallet again.
    if (!getAccount(this.config).isConnected) await this.restore();
    if (!getAccount(this.config).isConnected) {
      if (!this.opener) throw new NoWallet();
      await this.opener();
    }
    const me = this.account();
    if (!me) throw new NoWallet();
    await this.ensureChain();
    if (o.as && o.as.toLowerCase() !== me.toLowerCase()) throw new WrongAccount(o.as);
    return me;
  }
}

/** Our tokens, mapped onto ConnectKit's theme variables. Yellow is the action colour; no red anywhere. */
const theme = {
  '--ck-font-family': "'Instrument Sans', system-ui, sans-serif",
  '--ck-border-radius': '24px',
  '--ck-overlay-background': 'rgba(17, 17, 17, 0.45)',
  '--ck-body-background': '#FAFAF9',
  '--ck-body-background-secondary': '#ECEEEC',
  '--ck-body-background-tertiary': '#F5F6F4',
  '--ck-body-color': '#0D0F0E',
  '--ck-body-color-muted': '#5D625F',
  '--ck-body-color-muted-hover': '#111413',
  '--ck-body-divider': '#E6E8E6',
  '--ck-accent-color': '#111413',
  '--ck-accent-text-color': '#F5C518',
  '--ck-primary-button-background': '#FFFFFF',
  '--ck-primary-button-color': '#0D0F0E',
  '--ck-primary-button-border-radius': '18px',
  '--ck-primary-button-hover-background': '#F3F3F0',
  '--ck-secondary-button-background': '#F5C518',
  '--ck-secondary-button-color': '#0D0F0E',
  '--ck-secondary-button-hover-background': '#F7D154',
  '--ck-focus-color': '#F5C518',
  '--ck-body-color-danger': '#0D0F0E',
  '--ck-body-color-valid': '#111413',
  '--ck-qr-dot-color': '#0D0F0E',
  '--ck-qr-background': '#FFFFFF',
  '--ck-tooltip-background': '#0D0F0E',
  '--ck-tooltip-color': '#F5F6F4',
} as Record<string, string>;

function Bridge({ wallet }: { wallet: WagmiWallet }) {
  const modal = useModal();
  const pending = useRef<{ resolve: () => void; reject: (e: Error) => void } | null>(null);
  const wasOpen = useRef(false);

  useEffect(() => { void wallet.restore(); }, [wallet]);
  useEffect(() => {
    wallet.setOpener(() => new Promise<void>((resolve, reject) => {
      pending.current?.reject(new UserRejected());
      pending.current = { resolve, reject };
      modal.setOpen(true);
    }));
    return () => wallet.setOpener(null);
  }, [modal, wallet]);

  // Settle on connection; reject if the person closes the picker without choosing.
  useEffect(() => watchAccount(wallet.config, {
    onChange: (a) => { if (a.isConnected && pending.current) { pending.current.resolve(); pending.current = null; modal.setOpen(false); } },
  }), [modal, wallet]);
  useEffect(() => {
    if (wasOpen.current && !modal.open && pending.current && !getAccount(wallet.config).isConnected) {
      pending.current.reject(new UserRejected());
      pending.current = null;
    }
    wasOpen.current = modal.open;
  }, [modal.open, wallet]);
  return null;
}

export function createConnectKit(network: Network, opts: { walletConnectProjectId?: string; appUrl?: string }) {
  const chain = toViemChain(network);
  const config = createConfig(getDefaultConfig({
    appName: 'Lanner',
    appDescription: 'Payables your agent can’t misdirect.',
    appUrl: opts.appUrl,
    appIcon: opts.appUrl ? `${opts.appUrl}/art/lanner-logo.webp` : undefined,
    walletConnectProjectId: opts.walletConnectProjectId ?? '',
    enableAaveAccount: false,
    chains: [chain],
    transports: { [chain.id]: http(network.rpcUrl) },
  }));
  const wallet = new WagmiWallet(config, network);
  const queryClient = new QueryClient();
  function Shell({ children }: { children: ReactNode }) {
    // reconnectOnMount is off: WagmiWallet.restore() re-attaches the last wallet; wagmi's own pass can finish late and wipe it.
    return (
      <WagmiProvider config={config} reconnectOnMount={false}>
        <QueryClientProvider client={queryClient}>
          <ConnectKitProvider mode="light" customTheme={theme} options={{ initialChainId: chain.id, hideNoWalletCTA: false, enforceSupportedChains: true, disclaimer: 'Lanner never asks for your seed phrase. Payments only reach wallets payees registered themselves.' }}>
            <Bridge wallet={wallet} />
            {children}
          </ConnectKitProvider>
        </QueryClientProvider>
      </WagmiProvider>
    );
  }
  return { wallet, Shell };
}
