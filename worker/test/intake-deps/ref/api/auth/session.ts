import { handler, json, requireSameOrigin } from '../../server/http';
import { readCookie, setCookie, verify } from '../../server/session';

// GET /api/auth/session → { address } or 401. DELETE signs out.
export const GET = handler(async (req) => {
  const s = verify(readCookie(req.headers.get('cookie')));
  return s ? json({ address: s.address, chainId: s.chainId }) : json({ error: 'Not signed in.' }, 401);
});
export const DELETE = handler(async (req) => {
  requireSameOrigin(req);
  return json({ ok: true }, 200, { 'set-cookie': setCookie('', 0) });
});
