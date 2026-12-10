import { handleSchedule } from '@vercel/schedules';
import { createPublicClient, http, parseEther } from 'viem';
import { ViemChain } from '../../src/adapters/chain/viem';
import { toViemChain } from '../../src/adapters/chain/wallets';
import { getDb } from '../../server/db';
import { log } from '../../server/http';
import { agentWallet } from '../../server/agent/signer';
import { reapStuckRuns, runAgentOnce, startRun } from '../../server/agent/worker';

/**
 * The server-side payables agent, run by a private Vercel Schedule (no public URL; see vercel.json).
 * Needs: DATABASE_URL, RPC_URL, CHAIN_ID, TOKEN_ADDRESS, ROUTER_ADDRESS, PAYEE_REGISTRY_ADDRESS,
 * IDENTITY_REGISTRY_ADDRESS (optional), DEPLOY_BLOCK (optional), AGENT_PRIVATE_KEY (or a KMS signer).
 */
export const POST = handleSchedule(async (meta) => {
  const env = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set`); return v; };
  const db = await getDb();
  await reapStuckRuns(db, Number(process.env.AGENT_STUCK_MS ?? 600_000));
  // At most one recorded run per scheduled occurrence: deliveries can repeat, but a failed one is retried.
  if (!(await startRun(db, meta.executionId))) { log('agent.run.duplicate', { executionId: meta.executionId }); return; }

  const network = { chainId: Number(process.env.CHAIN_ID ?? process.env.VITE_CHAIN_ID ?? 44005), name: process.env.CHAIN_NAME ?? 'Aevum Testnet', nativeSymbol: process.env.NATIVE_SYMBOL ?? 'tQDAY', rpcUrl: env('RPC_URL') };
  const publicClient = createPublicClient({ chain: toViemChain(network), transport: http(network.rpcUrl) });
  const addresses = { token: env('TOKEN_ADDRESS') as `0x${string}`, router: env('ROUTER_ADDRESS') as `0x${string}`, payeeRegistry: env('PAYEE_REGISTRY_ADDRESS') as `0x${string}`, identityRegistry: process.env.IDENTITY_REGISTRY_ADDRESS as `0x${string}` | undefined };
  const deployBlock = BigInt(process.env.DEPLOY_BLOCK ?? 0);
  const wallet = await agentWallet(network, network.rpcUrl);
  const maxLogRange = BigInt(process.env.LOG_BLOCK_RANGE ?? 1000);
  const receiptTimeoutMs = Number(process.env.RECEIPT_TIMEOUT_MS ?? 60_000);
  const [chain, agent] = await Promise.all([
    ViemChain.create({ network, publicClient, wallet, addresses, deployBlock, maxLogRange, receiptTimeoutMs }),
    ViemChain.create({ network, publicClient, wallet, addresses, deployBlock, maxLogRange, receiptTimeoutMs }),
  ]);
  try {
    const r = await runAgentOnce({
      db, chain, agent, holder: meta.executionId,
      recentChangeMs: Number(process.env.RECENT_CHANGE_HOURS ?? 72) * 3_600_000,
      gasMin: parseEther(process.env.AGENT_GAS_MIN ?? '0.002'),
    });
    await db.query('update agent_runs set finished_at = now(), businesses = $2, paid = $3 where execution_id = $1', [meta.executionId, r.businesses, r.paid]);
  } catch (e) {
    await db.query('update agent_runs set finished_at = now(), error = $2 where execution_id = $1', [meta.executionId, e instanceof Error ? e.message : String(e)]);
    throw e;
  }
});
