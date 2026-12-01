import { createPublicClient, createTestClient, createWalletClient, http, type Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type LocalAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { compileContracts } from '../../../scripts/compile.mjs';
import { toInvoiceRef } from '../../domain/invoice';
import type { Network } from '../../domain/types';
import { chainConformance, type Harness, type Who } from './conformance';
import { chainInvariants } from './invariants';
import { ViemChain, translateError } from './viem';
import { LocalKeyWallet, toViemChain } from './wallets';

const URL = 'http://127.0.0.1:8599';
const network: Network = { chainId: 31337, name: 'Local test chain', nativeSymbol: 'ETH', rpcUrl: URL };
const WHO: Who[] = ['owner', 'agent', 'payee', 'wallet1', 'wallet2', 'recovered', 'attacker', 'stranger'];
const artifacts = compileContracts();

const pub = createPublicClient({ chain: toViemChain(network), transport: http(URL), pollingInterval: 20 });
const test = createTestClient({ chain: toViemChain(network), mode: 'hardhat', transport: http(URL) });

async function deploy() {
  const deployerKey = generatePrivateKey();
  const deployer = privateKeyToAccount(deployerKey);
  await test.setBalance({ address: deployer.address, value: 10n ** 21n });
  const wc = createWalletClient({ account: deployer, chain: toViemChain(network), transport: http(URL) });
  const dep = async (a: { abi: readonly unknown[]; bytecode: `0x${string}` }, args: unknown[] = []) => {
    const hash = await wc.deployContract({ abi: a.abi, bytecode: a.bytecode, args } as never);
    const r = await pub.waitForTransactionReceipt({ hash, pollingInterval: 20 });
    return r.contractAddress as Address;
  };
  const token = await dep(artifacts.MockERC20);
  const payeeRegistry = await dep(artifacts.PayeeRegistry);
  const router = await dep(artifacts.SpritePayRouter, [token, payeeRegistry]);
  const identityRegistry = await dep(artifacts.IdentityRegistry);
  return { wc, token, payeeRegistry, router, identityRegistry };
}

const viemHarness = async (): Promise<Harness> => {
  const d = await deploy();
  const keys = Object.fromEntries(WHO.map((w) => [w, generatePrivateKey()])) as Record<Who, `0x${string}`>;
  const accounts: Record<string, LocalAccount> = {};
  const wallets = Object.fromEntries(WHO.map((w) => [w, new LocalKeyWallet(keys[w], network, URL, accounts)])) as Record<Who, LocalKeyWallet>;
  for (const w of WHO) await test.setBalance({ address: wallets[w].local.address, value: 10n ** 20n });
  const ports = new Map<Who, ViemChain>();
  const make = async (w: Who) => {
    const p = await ViemChain.create({
      network, publicClient: pub, wallet: wallets[w],
      addresses: { token: d.token, router: d.router, payeeRegistry: d.payeeRegistry, identityRegistry: d.identityRegistry },
      timeTravel: async (ms) => { await test.increaseTime({ seconds: Math.ceil(ms / 1000) }); await test.mine({ blocks: 1 }); },
    });
    await p.connect();
    return p;
  };
  for (const w of WHO) ports.set(w, await make(w));
  return {
    as: (w) => ports.get(w)!,
    addr: (w) => wallets[w].local.address,
    fundNative: async (to, value) => { await test.setBalance({ address: to, value }); },
    mint: async (to, amount) => {
      const hash = await d.wc.writeContract({ address: d.token, abi: artifacts.MockERC20.abi, functionName: 'mint', args: [to, amount] } as never);
      await pub.waitForTransactionReceipt({ hash, pollingInterval: 20 });
    },
  };
};
chainConformance('viem + real contracts (local Hardhat node)', viemHarness);
chainInvariants('real contracts (local Hardhat node)', viemHarness, { seeds: [11, 12], steps: 40 });


describe('ViemChain specifics', () => {
  it('refuses an RPC on the wrong chain', async () => {
    const d = await deploy();
    const w = new LocalKeyWallet(generatePrivateKey(), network, URL);
    await expect(
      ViemChain.create({ network: { ...network, chainId: 1 }, publicClient: pub, wallet: w, addresses: { token: d.token, router: d.router, payeeRegistry: d.payeeRegistry } }),
    ).rejects.toThrow(/expected 1/);
  });
  it('reads symbol and decimals from the token, not from config', async () => {
    const d = await deploy();
    const w = new LocalKeyWallet(generatePrivateKey(), network, URL);
    const p = await ViemChain.create({ network, publicClient: pub, wallet: w, addresses: { token: d.token, router: d.router, payeeRegistry: d.payeeRegistry } });
    expect(p.token).toMatchObject({ symbol: 'tUSD8', decimals: 6 });
  });
  it('translates an unknown error into a plain Error, never a ChainRevert', () => {
    expect(translateError(new Error('boom')).name).toBe('Error');
  });
  it('encodes invoice refs the way the contracts’ own tests do', () => {
    expect(toInvoiceRef('INV-1042')).toBe('0x494e562d31303432000000000000000000000000000000000000000000000000');
  });
});
