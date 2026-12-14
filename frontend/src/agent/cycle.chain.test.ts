import { createPublicClient, createTestClient, createWalletClient, http, parseEther, type Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { compileContracts } from '../../scripts/compile.mjs';
import { ViemChain } from '../adapters/chain/viem';
import { LocalKeyWallet, toViemChain } from '../adapters/chain/wallets';
import { toInvoiceRef } from '../domain/invoice';
import type { Invoice, Network, Snapshot } from '../domain/types';
import { runCycle } from './cycle';

/**
 * The fresh real-user journey, end to end on a local EVM with the real contracts:
 * a brand-new owner and a browser-style generated agent key, limits signed,
 * the agent blocked plainly by empty gas, then funded, then paying a routine
 * invoice inside the limits and holding one outside them. No testnet funds.
 */
const URL = 'http://127.0.0.1:8599';
const network: Network = { chainId: 31337, name: 'Local test chain', nativeSymbol: 'ETH', rpcUrl: URL };
const U = (n: number) => BigInt(n) * 1_000_000n;

describe('fresh user: browser agent on real contracts', () => {
  it('gas block is visible, then agent pays inside limits and holds outside', async () => {
    const artifacts = compileContracts();
    const pub = createPublicClient({ chain: toViemChain(network), transport: http(URL), pollingInterval: 20 });
    const test = createTestClient({ chain: toViemChain(network), mode: 'hardhat', transport: http(URL) });
    const deployer = privateKeyToAccount(generatePrivateKey());
    await test.setBalance({ address: deployer.address, value: parseEther('10') });
    const wc = createWalletClient({ account: deployer, chain: toViemChain(network), transport: http(URL) });
    const dep = async (a: { abi: readonly unknown[]; bytecode: `0x${string}` }, args: unknown[] = []) => {
      const hash = await wc.deployContract({ abi: a.abi, bytecode: a.bytecode, args } as never);
      const r = await pub.waitForTransactionReceipt({ hash, pollingInterval: 20 });
      return r.contractAddress as Address;
    };
    const token = await dep(artifacts.MockERC20);
    const payeeRegistry = await dep(artifacts.PayeeRegistry);
    const router = await dep(artifacts.LannerRouter, [token, payeeRegistry]);
    const identityRegistry = await dep(artifacts.IdentityRegistry);
    const addresses = { token, router, payeeRegistry, identityRegistry };

    // Fresh keys, exactly as a new user + the browser-generated agent key.
    const mk = async () => {
      const wallet = new LocalKeyWallet(generatePrivateKey(), network, URL);
      const port = await ViemChain.create({ network, publicClient: pub, wallet, addresses });
      await port.connect();
      return { wallet, port, address: wallet.local.address as Address };
    };
    const owner = await mk();
    const agent = await mk();
    const payee = await mk();
    const payout = await mk();
    // Owner and payee have gas (faucet tQDAY in production); the agent starts empty.
    for (const w of [owner, payee]) await test.setBalance({ address: w.address, value: parseEther('1') });
    const mint = await wc.writeContract({ address: token, abi: artifacts.MockERC20.abi, functionName: 'mint', args: [owner.address, U(5000)] } as never);
    await pub.waitForTransactionReceipt({ hash: mint, pollingInterval: 20 });

    await payee.port.registerPayee(payout.address);
    // Sign the limits first (the router wants an intent before any payment):
    // 500 per invoice, 1000 per day, 30 days.
    await owner.port.approve(U(2000));
    const now = await owner.port.now();
    await owner.port.setIntent({ agent: agent.address, maxPerInvoice: U(500), maxPerDay: U(1000), expiry: now + 30 * 86_400_000 });
    // Owner pays the first invoice themselves: that approves the payee for the agent.
    await owner.port.pay({ owner: owner.address, ref: toInvoiceRef('INV-1'), payee: payee.address, amount: U(100) });

    const inv = (id: string, amount: number): Invoice => ({
      id, payee: payee.address, payeeName: 'Supplier', memo: 'Work', amount: U(amount),
      dueAt: now + 86_400_000, createdAt: now, claimedWallet: null, status: 'ready',
    });
    let snap: Snapshot = {
      version: 2, owner: owner.address, businessName: 'Fresh Co', agentAddress: agent.address,
      invoices: [inv('INV-2', 240), inv('INV-3', 900)],
    };
    const hooks = {
      saveAll: async (invoices: Invoice[]) => { snap = { ...snap, invoices }; },
      update: async (id: string, f: (i: Invoice) => Invoice) => { snap = { ...snap, invoices: snap.invoices.map((i) => (i.id === id ? f(i) : i)) }; },
    };
    const deps = { chain: owner.port, agent: agent.port, recentChangeMs: 72 * 3_600_000, gasMin: parseEther('0.002') };

    // 1. No gas: nothing is paid, and the view says why (agentGas below the minimum).
    const blocked = await runCycle(deps, snap, hooks);
    expect(blocked.paid).toBe(0);
    expect(blocked.view!.agentHere).toBe(true);
    expect(blocked.view!.agentGas).toBe(0n);
    expect(snap.invoices.find((i) => i.id === 'INV-2')!.status).not.toBe('paid');

    // 2. Fund the agent's gas (faucet/top-up in production): it pays inside the
    //    limits on its own and holds the over-limit invoice for the owner.
    await owner.port.sendNative(agent.address, parseEther('0.02'));
    const ran = await runCycle(deps, snap, hooks);
    expect(ran.paid).toBe(1);
    const inside = snap.invoices.find((i) => i.id === 'INV-2')!;
    const outside = snap.invoices.find((i) => i.id === 'INV-3')!;
    expect(inside.status).toBe('paid');
    expect(inside.paid!.by).toBe('agent');
    expect(inside.paid!.wallet.toLowerCase()).toBe(payout.address.toLowerCase());
    expect(outside.status).toBe('held');
    expect(outside.hold!.reason).toBe('over-limit');
    expect(await owner.port.balanceOf(payout.address)).toBe(U(340)); // 100 owner + 240 agent
    console.log(JSON.stringify({
      proof: 'fresh-user-agent', owner: owner.address, agent: agent.address,
      gasBlockedPaid: blocked.paid, agentGasBefore: String(blocked.view!.agentGas),
      paidInside: { id: inside.id, amount: '240', tx: inside.paid!.txHash, by: inside.paid!.by },
      heldOutside: { id: outside.id, amount: '900', reason: outside.hold!.reason },
    }));
  });
});
