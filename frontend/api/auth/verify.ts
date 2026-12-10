import { verifyLogin } from '../../server/auth';
import { serverConfig } from '../../server/config';
import { getDb } from '../../server/db';
import { clientKey, handler, json, log, rateLimit, readJson, requireSameOrigin } from '../../server/http';
import { recordAudit } from '../../server/store';
import { setCookie } from '../../server/session';

// POST /api/auth/verify { message, signature } → session cookie.
export const POST = handler(async (req) => {
  requireSameOrigin(req);
  rateLimit(`verify:${clientKey(req)}`, 10, 60_000);
  const { message, signature } = await readJson<{ message: unknown; signature: unknown }>(req, 8_000);
  const db = await getDb();
  const { session, token } = await verifyLogin(db, message, signature, serverConfig());
  await recordAudit(db, session.address, session.address, 'login').catch(() => undefined);
  log('auth.login', { address: session.address });
  return json({ address: session.address }, 200, { 'set-cookie': setCookie(token) });
});
