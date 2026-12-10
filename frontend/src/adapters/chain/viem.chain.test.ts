import { createPublicClient, createTestClient, createWalletClient, encodeFunctionData, http, serializeErc6492Signature, type Address } from 'viem';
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

/* ── F-3: tokens that don't return true, F-4: non-canonical signatures ── */
describe('contract hardening (real contracts)', () => {
  async function withToken(mode: 0 | 1) {
    const deployerKey = generatePrivateKey();
    const deployer = privateKeyToAccount(deployerKey);
    await test.setBalance({ address: deployer.address, value: 10n ** 21n });
    const wc = createWalletClient({ account: deployer, chain: toViemChain(network), transport: http(URL) });
    const dep = async (a: { abi: readonly unknown[]; bytecode: `0x${string}` }, args: unknown[] = []) =>
      (await pub.waitForTransactionReceipt({ hash: await wc.deployContract({ abi: a.abi, bytecode: a.bytecode, args } as never), pollingInterval: 20 })).contractAddress as Address;
    const token = await dep(artifacts.OddERC20, [mode]);
    const payeeRegistry = await dep(artifacts.PayeeRegistry);
    const router = await dep(artifacts.SpritePayRouter, [token, payeeRegistry]);
    const accounts: Record<string, LocalAccount> = {};
    const mk = async () => {
      const w = new LocalKeyWallet(generatePrivateKey(), network, URL, accounts);
      await test.setBalance({ address: w.local.address, value: 10n ** 20n });
      const p = await ViemChain.create({ network, publicClient: pub, wallet: w, addresses: { token, router, payeeRegistry } });
      await p.connect();
      return { p, a: w.local.address };
    };
    const [owner, payee, wallet] = [await mk(), await mk(), await mk()];
    await pub.waitForTransactionReceipt({ hash: await wc.writeContract({ address: token, abi: artifacts.OddERC20.abi, functionName: 'mint', args: [owner.a, 10n ** 12n] } as never), pollingInterval: 20 });
    await owner.p.approve(10n ** 12n);
    await owner.p.setIntent({ agent: payee.a, maxPerInvoice: 10n ** 9n, maxPerDay: 10n ** 10n, expiry: (await owner.p.now()) + 86_400_000 });
    await payee.p.registerPayee(wallet.a);
    return { owner, payee, wallet, token, payeeRegistry, wc };
  }

  it('F-3: pays with a token whose transferFrom returns nothing (USDT-style)', async () => {
    const w = await withToken(0);
    await w.owner.p.pay({ owner: w.owner.a, ref: toInvoiceRef('ODD-1'), payee: w.payee.a, amount: 5_000_000n });
    expect(await w.owner.p.balanceOf(w.wallet.a)).toBe(5_000_000n);
  });

  it('F-3: refuses a token that returns false, and moves nothing', async () => {
    const w = await withToken(1);
    await expect(w.owner.p.pay({ owner: w.owner.a, ref: toInvoiceRef('ODD-2'), payee: w.payee.a, amount: 5_000_000n })).rejects.toMatchObject({ code: 'TransferFailed' });
    expect(await w.owner.p.balanceOf(w.wallet.a)).toBe(0n);
    expect(await w.owner.p.isPaid(w.owner.a, toInvoiceRef('ODD-2'))).toBe(false);
  });

  it('F-4: rejects the malleable twin (high s) and a bad v of a valid rotation signature', async () => {
    const d = await deploy();
    const payee = privateKeyToAccount(generatePrivateKey()), w1 = privateKeyToAccount(generatePrivateKey()), w2 = privateKeyToAccount(generatePrivateKey());
    await test.setBalance({ address: payee.address, value: 10n ** 20n });
    const pc = createWalletClient({ account: payee, chain: toViemChain(network), transport: http(URL) });
    const send = async (fn: string, args: unknown[]) => pub.waitForTransactionReceipt({ hash: await pc.writeContract({ address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: fn, args } as never), pollingInterval: 20 });
    await send('register', [w1.address]);
    const sig = await w1.signTypedData({
      domain: { name: 'PayeeRegistry', version: '1', chainId: network.chainId, verifyingContract: d.payeeRegistry },
      types: { Rotate: [{ name: 'payee', type: 'address' }, { name: 'newWallet', type: 'address' }, { name: 'nonce', type: 'uint256' }] },
      primaryType: 'Rotate', message: { payee: payee.address, newWallet: w2.address, nonce: 0n },
    });
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const r = sig.slice(2, 66), s = BigInt('0x' + sig.slice(66, 130)), v = parseInt(sig.slice(130, 132), 16);
    const highS = `0x${r}${(N - s).toString(16).padStart(64, '0')}${(v === 27 ? 28 : 27).toString(16)}` as `0x${string}`;
    const badV = `0x${sig.slice(2, 130)}${(v + 2).toString(16)}` as `0x${string}`;
    const reverted = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return translateError(e); } };
    expect(await reverted(pub.simulateContract({ account: payee, address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'rotate', args: [w2.address, highS] } as never))).toMatchObject({ code: 'InvalidSignature' });
    expect(await reverted(pub.simulateContract({ account: payee, address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'rotate', args: [w2.address, badV] } as never))).toMatchObject({ code: 'InvalidSignature' });
    await send('rotate', [w2.address, sig]); // the canonical signature still works
    expect(await pub.readContract({ address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'payoutWalletOf', args: [payee.address] } as never)).toBe(w2.address);
  });
});

/* ── ERC-1271: smart-contract payout wallets ── */
describe('smart-wallet rotations (ERC-1271, real contracts)', () => {
  const ROT = { Rotate: [{ name: 'payee', type: 'address' }, { name: 'newWallet', type: 'address' }, { name: 'nonce', type: 'uint256' }] } as const;

  async function setup() {
    const d = await deploy();
    const payee = privateKeyToAccount(generatePrivateKey()), walletOwner = privateKeyToAccount(generatePrivateKey()), next = privateKeyToAccount(generatePrivateKey());
    for (const a of [payee, walletOwner]) await test.setBalance({ address: a.address, value: 10n ** 20n });
    const as = (acct: typeof payee) => createWalletClient({ account: acct, chain: toViemChain(network), transport: http(URL) });
    const wait = (hash: `0x${string}`) => pub.waitForTransactionReceipt({ hash, pollingInterval: 20 });
    const smart = (await wait(await as(walletOwner).deployContract({ abi: artifacts.MockSmartWallet.abi, bytecode: artifacts.MockSmartWallet.bytecode, args: [walletOwner.address] } as never))).contractAddress as Address;
    const reg = async (fn: string, args: unknown[]) => wait(await as(payee).writeContract({ address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: fn, args } as never));
    await reg('register', [smart]);
    const sign = (by: typeof payee, nonce = 0n) => by.signTypedData({ domain: { name: 'PayeeRegistry', version: '1', chainId: network.chainId, verifyingContract: d.payeeRegistry }, types: ROT, primaryType: 'Rotate', message: { payee: payee.address, newWallet: next.address, nonce } });
    const tryRotate = async (sig: `0x${string}`) => { try { await pub.simulateContract({ account: payee, address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'rotate', args: [next.address, sig] } as never); return null; } catch (e) { return translateError(e); } };
    const payout = () => pub.readContract({ address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'payoutWalletOf', args: [payee.address] } as never);
    return { d, payee, walletOwner, next, smart, as, wait, reg, sign, tryRotate, payout };
  }

  it('a smart-wallet payout approves its own rotation; a stranger’s signature does not', async () => {
    const s = await setup();
    expect(await s.tryRotate(await s.sign(privateKeyToAccount(generatePrivateKey())))).toMatchObject({ code: 'InvalidSignature' });
    await s.reg('rotate', [s.next.address, await s.sign(s.walletOwner)]);
    expect(await s.payout()).toBe(s.next.address);
  });

  it('respects a wallet that refuses, and a contract without ERC-1271 can never approve', async () => {
    const s = await setup();
    await s.wait(await s.as(s.walletOwner).writeContract({ address: s.smart, abi: artifacts.MockSmartWallet.abi, functionName: 'setRefuse', args: [true] } as never));
    expect(await s.tryRotate(await s.sign(s.walletOwner))).toMatchObject({ code: 'InvalidSignature' });

    // A payout "wallet" that is a contract with no isValidSignature (here: the token).
    const t = await setup();
    const other = privateKeyToAccount(generatePrivateKey());
    await test.setBalance({ address: other.address, value: 10n ** 20n });
    await t.wait(await createWalletClient({ account: other, chain: toViemChain(network), transport: http(URL) }).writeContract({ address: t.d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'register', args: [t.d.token] } as never));
    let err: Error | null = null;
    try { await pub.simulateContract({ account: other, address: t.d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'rotate', args: [t.next.address, await t.sign(t.walletOwner)] } as never); } catch (e) { err = translateError(e); }
    expect(err).toMatchObject({ code: 'InvalidSignature' });
  });

  it('a smart wallet can veto a recovery (it is msg.sender)', async () => {
    const s = await setup();
    await s.reg('requestRecovery', [s.payee.address, s.next.address]);
    const data = encodeFunctionData({ abi: artifacts.PayeeRegistry.abi, functionName: 'vetoRecovery', args: [s.payee.address] } as never);
    await s.wait(await s.as(s.walletOwner).writeContract({ address: s.smart, abi: artifacts.MockSmartWallet.abi, functionName: 'exec', args: [s.d.payeeRegistry, data] } as never));
    const rec = await pub.readContract({ address: s.d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'pendingRecovery', args: [s.payee.address] } as never) as readonly [Address, bigint, boolean];
    expect(rec[2]).toBe(false);
  });
});

/* ── ERC-6492: smart wallets that aren't deployed yet ── */
describe('undeployed smart-wallet rotations (ERC-6492, real contracts)', () => {
  const ROT = { Rotate: [{ name: 'payee', type: 'address' }, { name: 'newWallet', type: 'address' }, { name: 'nonce', type: 'uint256' }] } as const;

  async function setup() {
    const d = await deploy();
    const payee = privateKeyToAccount(generatePrivateKey()), walletOwner = privateKeyToAccount(generatePrivateKey()), next = privateKeyToAccount(generatePrivateKey());
    for (const a of [payee, walletOwner]) await test.setBalance({ address: a.address, value: 10n ** 20n });
    const as = (acct: typeof payee) => createWalletClient({ account: acct, chain: toViemChain(network), transport: http(URL) });
    const wait = (hash: `0x${string}`) => pub.waitForTransactionReceipt({ hash, pollingInterval: 20 });
    const factory = (await wait(await as(walletOwner).deployContract({ abi: artifacts.MockSmartWalletFactory.abi, bytecode: artifacts.MockSmartWalletFactory.bytecode } as never))).contractAddress as Address;
    const salt = `0x${'11'.repeat(32)}` as const;
    const predicted = await pub.readContract({ address: factory, abi: artifacts.MockSmartWalletFactory.abi, functionName: 'predict', args: [walletOwner.address, salt] } as never) as Address;
    await wait(await as(payee).writeContract({ address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'register', args: [predicted] } as never));
    const inner = (by: typeof payee) => by.signTypedData({ domain: { name: 'PayeeRegistry', version: '1', chainId: network.chainId, verifyingContract: d.payeeRegistry }, types: ROT, primaryType: 'Rotate', message: { payee: payee.address, newWallet: next.address, nonce: 0n } });
    const deployData = (s = salt) => encodeFunctionData({ abi: artifacts.MockSmartWalletFactory.abi, functionName: 'deploy', args: [walletOwner.address, s] } as never);
    const wrap = async (o: { by?: typeof payee; data?: `0x${string}`; to?: Address } = {}) => serializeErc6492Signature({ address: o.to ?? factory, data: o.data ?? deployData(), signature: await inner(o.by ?? walletOwner) });
    const rotate = async (sig: `0x${string}`) => { try { await wait(await as(payee).writeContract({ address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'rotate', args: [next.address, sig], gas: 3_000_000n } as never)); return null; } catch (e) { return translateError(e); } };
    const simulate = async (sig: `0x${string}`) => { try { await pub.simulateContract({ account: payee, address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'rotate', args: [next.address, sig] } as never); return null; } catch (e) { return translateError(e); } };
    const payout = () => pub.readContract({ address: d.payeeRegistry, abi: artifacts.PayeeRegistry.abi, functionName: 'payoutWalletOf', args: [payee.address] } as never);
    return { d, factory, predicted, salt, next, walletOwner, wrap, rotate, simulate, payout, deployData };
  }

  it('deploys the wallet from the signature, then accepts its ERC-1271 answer', async () => {
    const s = await setup();
    expect(await pub.getCode({ address: s.predicted })).toBeUndefined();
    expect(await s.rotate(await s.wrap())).toBeNull();
    expect(await pub.getCode({ address: s.predicted })).toMatch(/^0x[0-9a-f]+$/);
    expect(await s.payout()).toBe(s.next.address);
  });

  it('refuses a wrapped signature from the wrong key, and a factory that deploys a different address', async () => {
    const s = await setup();
    expect(await s.simulate(await s.wrap({ by: privateKeyToAccount(generatePrivateKey()) }))).toMatchObject({ code: 'InvalidSignature' });
    expect(await s.simulate(await s.wrap({ data: s.deployData(`0x${'22'.repeat(32)}`) }))).toMatchObject({ code: 'InvalidSignature' });
  });

  it('a factory call can’t re-enter the registry', async () => {
    const s = await setup();
    const reenter = encodeFunctionData({ abi: artifacts.MockSmartWalletFactory.abi, functionName: 'callInto', args: [s.d.payeeRegistry, encodeFunctionData({ abi: artifacts.PayeeRegistry.abi, functionName: 'register', args: [s.next.address] } as never)] } as never);
    expect(await s.simulate(await s.wrap({ data: reenter }))).toMatchObject({ code: 'InvalidSignature' });
  });

  it('still accepts a wrapped signature once the wallet is already deployed (no second deploy)', async () => {
    const s = await setup();
    const owner = createWalletClient({ account: s.walletOwner, chain: toViemChain(network), transport: http(URL) });
    await pub.waitForTransactionReceipt({ hash: await owner.sendTransaction({ to: s.factory, data: s.deployData() }), pollingInterval: 20 });
    expect(await s.rotate(await s.wrap())).toBeNull();
    expect(await s.payout()).toBe(s.next.address);
  });
});
