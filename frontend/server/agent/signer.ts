import { createWalletClient, getAddress, http, type Hex, type WalletClient } from 'viem';
import { toAccount, type LocalAccount } from 'viem/accounts';
import type { Address, Network } from '../../src/domain/types';
import type { ConnectOptions } from '../../src/ports/chain';
import { LocalKeyWallet, toViemChain, type WalletAccess } from '../../src/adapters/chain/wallets';

/**
 * Where the server agent's key lives. The worker only needs a WalletAccess, so the key source is swappable:
 *  - `AGENT_PRIVATE_KEY` (env, encrypted at rest by the platform): simplest, fine for testnet.
 *  - a key-management service (AWS KMS, Google KMS, Turnkey, Vercel KMS…): implement `RemoteSigner`;
 *    the private key never enters the function. Recommended for production funds.
 * Either way the on-chain intent bounds what the key can do: caps, expiry, pause, revoke, registered wallets only.
 */
export interface RemoteSigner {
  address: Address;
  signTransaction(serialized: Hex): Promise<Hex>;
  signMessage(message: string): Promise<Hex>;
  signTypedData(json: string): Promise<Hex>;
}

/** A viem account whose signing is done elsewhere (KMS / HSM / custody API). */
export function remoteAccount(r: RemoteSigner): LocalAccount {
  return toAccount({
    address: getAddress(r.address),
    signMessage: ({ message }) => r.signMessage(typeof message === 'string' ? message : String(message.raw)),
    signTransaction: async (tx, opts) => {
      const { serializeTransaction } = await import('viem');
      return r.signTransaction(await (opts?.serializer ?? serializeTransaction)(tx));
    },
    signTypedData: (td) => r.signTypedData(JSON.stringify(td, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))),
  });
}

class AccountWallet implements WalletAccess {
  private wc: WalletClient;
  constructor(private acct: LocalAccount, network: Network, rpcUrl: string) {
    this.wc = createWalletClient({ account: acct, chain: toViemChain(network), transport: http(rpcUrl) });
  }
  account() { return this.acct.address; }
  client() { return this.wc; }
  signerFor() { return this.acct; }
  onAccountChange() { return () => undefined; }
  disconnect() {}
  async ensureChain() {}
  async connect(_o: ConnectOptions) { return this.acct.address; }
}

export async function agentWallet(network: Network, rpcUrl: string, remote?: RemoteSigner): Promise<WalletAccess> {
  if (remote) return new AccountWallet(remoteAccount(remote), network, rpcUrl);
  const key = process.env.AGENT_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('AGENT_PRIVATE_KEY is not set (or plug in a RemoteSigner)');
  const w = new LocalKeyWallet(key as Hex, network, rpcUrl);
  await w.connect({}); // a failure here must stop the run, not vanish
  return w;
}
