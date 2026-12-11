import { WalletCoinbase, WalletMetamask, WalletRabby, WalletRainbow, WalletWalletConnect } from '@web3icons/react';
import type { ComponentType } from 'react';

/** Brand marks from @web3icons/react (MIT). Shown as recognisable signposts, never as our own UI chrome. */
type Mark = ComponentType<{ size?: number; variant?: 'branded' | 'mono' | 'background' }>;
const WALLETS: { name: string; Icon: Mark; needsWalletConnect?: boolean }[] = [
  { name: 'MetaMask', Icon: WalletMetamask as Mark },
  { name: 'Rabby', Icon: WalletRabby as Mark },
  { name: 'Coinbase Wallet', Icon: WalletCoinbase as Mark },
  { name: 'Rainbow', Icon: WalletRainbow as Mark, needsWalletConnect: true },
  { name: 'WalletConnect', Icon: WalletWalletConnect as Mark, needsWalletConnect: true },
];

/** The wallets the picker will really offer with this build's settings. */
export function supportedWallets(walletConnect: boolean) {
  return WALLETS.filter((w) => walletConnect || !w.needsWalletConnect);
}

export function WalletLogos({ walletConnect, label }: { walletConnect: boolean; label?: string }) {
  const list = supportedWallets(walletConnect);
  return (
    <div className="w3-row" role="group" aria-label={label ?? `Works with ${list.map((w) => w.name).join(', ')}`}>
      <span className="w3-stack" aria-hidden>
        {list.map(({ name, Icon }) => <span key={name} className="w3-disc" title={name}><Icon size={22} variant="branded" /></span>)}
      </span>
      <span className="w3-text">{label ?? `Works with ${list.slice(0, 2).map((w) => w.name).join(' and ')}, and more`}</span>
    </div>
  );
}
