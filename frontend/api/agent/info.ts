import { privateKeyToAddress } from 'viem/accounts';
import { handler, json } from '../../server/http';

// GET /api/agent/info → the server agent's public address, so an owner can authorise it. Never the key.
export const GET = handler(async () => {
  const key = process.env.AGENT_PRIVATE_KEY;
  const address = process.env.AGENT_ADDRESS ?? (key && /^0x[0-9a-fA-F]{64}$/.test(key) ? privateKeyToAddress(key as `0x${string}`) : null);
  return address ? json({ address }) : json({ error: 'No server agent is configured.' }, 404);
});
