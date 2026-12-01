import { handleSchedule } from '@vercel/schedules';
import { createPublicClient, http, parseEther } from 'viem';
import { ViemChain } from '../../src/adapters/chain/viem';
import { toViemChain } from '../../src/adapters/chain/wallets';
import { getDb } from '../../server/db';
import { log } from '../../server/http';
import { agentWallet } from '../../server/agent/signer';
import { runAgentOnce } from '../../server/agent/worker';

/**
 * The server-side payables agent, run by a private Vercel Schedule (no public URL; see vercel.json).
 * Needs: DATABASE_URL, RPC_URL, CHAIN_ID, TOKEN_ADDRESS, ROUTER_ADDRESS, PAYEE_REGISTRY_ADDRESS,
 * IDENTITY_REGISTRY_ADDRESS (optional), DEPLOY_BLOCK (optional), AGENT_PRIVATE_KEY (or a KMS signer).
 */
export const POST = handleSchedule(async (meta) => {
  const env = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set`); return v; };
  const db = await getDb();
  // At most one recorded run per scheduled occurrence: deliveries can repeat.
  const fresh = await db.query('insert into agent_runs (execution_id) values ($1) on conflict do nothing returning id', [meta.executionId]);
  if (!fresh.length) { log('agent.run.duplicate', { executionId: meta.executionId }); return; }

  const network = { chainId: Number(env('CHAIN_ID')), name: process.env.CHAIN_NAME ?? 'Aevum Testnet', nativeSymbol: process.env.NATIVE_SYMBOL ?? 'tQDAY', rpcUrl: env('RPC_URL') };
  const publicClient = createPublicClient({ chain: toViemChain(network), transport: http(network.rpcUrl) });
  const addresses = { token: env('TOKEN_ADDRESS') as `0x${string}`, router: env('ROUTER_ADDRESS') as `0x${string}`, payeeRegistry: env('PAYEE_REGISTRY_ADDRESS') as `0x${string}`, identityRegistry: process.env.IDENTITY_REGISTRY_ADDRESS as `0x${string}` | undefined };
  const deployBlock = BigInt(process.env.DEPLOY_BLOCK ?? 0);
  const wallet = agentWallet(network, network.rpcUrl);
  const [chain, agent] = await Promise.all([
    ViemChain.create({ network, publicClient, wallet, addresses, deployBlock }),
    ViemChain.create({ network, publicClient, wallet, addresses, deployBlock }),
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
