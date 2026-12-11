import { issueNonce } from '../../server/auth';
import { getDb } from '../../server/db';
import { clientKey, handler, json, rateLimit } from '../../server/http';

// POST /api/auth/nonce → { nonce } for a Sign-In with Ethereum message.
export const POST = handler(async (req) => {
  rateLimit(`nonce:${clientKey(req)}`, 20, 60_000);
  return json({ nonce: await issueNonce(await getDb()) });
});
