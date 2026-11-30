import type { Address, Invoice, Limits } from './types';
import { fakeHash } from './format';
import { ADDR } from './seed';

/**
 * The only place the app touches the chain. Every method maps to one contract
 * call described in docs/flows.md. The demo adapter below simulates latency and
 * returns deterministic fake hashes; swap `chain` for a viem-backed adapter once
 * Aevum Testnet (44005) RPC + deployed addresses exist (see README).
 */
export interface ChainPort {
  /** Wallet connect + network check (flow F1). */
  connect(): Promise<Address>;
  /** IdentityRegistry.register + setAgentWallet. */
  registerAgent(businessName: string): Promise<{ agentId: number; wallet: Address; txHash: Address }>;
  /** SpritePayRouter.setIntent: one EIP-712 signature (screen 4.2). */
  signIntent(limits: Limits): Promise<{ txHash: Address }>;
  /** Payee signs wallet + invoice hash + amount + expiry (EIP-712 PayeeLine). */
  signPayeeLine(args: { invoice: Invoice; wallet: Address }): Promise<{ signature: Address }>;
  /** SpritePayRouter.pay: always to the payee-signed wallet. */
  settle(invoice: Invoice, payeeWallet: Address): Promise<{ txHash: Address }>;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const demoChain: ChainPort = {
  async connect() {
    await wait(500);
    return ADDR.business;
  },
  async registerAgent(name) {
    await wait(1100);
    return { agentId: 17, wallet: ADDR.agent, txHash: fakeHash(`reg:${name}`) };
  },
  async signIntent(limits) {
    await wait(900);
    return { txHash: fakeHash(`intent:${limits.perInvoice}:${limits.perDay}:${limits.expiry}`) };
  },
  async signPayeeLine({ invoice, wallet }) {
    await wait(800);
    return { signature: fakeHash(`sig:${invoice.id}:${wallet}`) };
  },
  async settle(invoice, payeeWallet) {
    await wait(1000);
    return { txHash: fakeHash(`pay:${invoice.id}:${payeeWallet}`) };
  },
};

export const chain: ChainPort = demoChain;
export const EXPLORER = 'https://explorer.aevum.example/tx/';
export const NETWORK = { name: 'Aevum Testnet', chainId: 44005, token: 'tUSD8' } as const;
