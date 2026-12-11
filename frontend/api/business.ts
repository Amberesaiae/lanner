import { decodeSnapshot, encodeSnapshot } from '../src/adapters/repo/codec';
import { getDb } from '../server/db';
import { HttpError, handler, json, rateLimit, readJson, requireSameOrigin, requireSession } from '../server/http';
import { loadBusiness, saveBusiness } from '../server/store';

// GET /api/business → { snapshot, version } for the signed-in owner.
export const GET = handler(async (req) => {
  const s = requireSession(req);
  const r = await loadBusiness(await getDb(), s.address);
  return json({ snapshot: JSON.parse(encodeSnapshot(r.snapshot)), version: r.version });
});

// PUT /api/business { snapshot, version } → { version }. 409 when someone else saved first.
export const PUT = handler(async (req) => {
  requireSameOrigin(req);
  const s = requireSession(req);
  rateLimit(`save:${s.address}`, 120, 60_000);
  const body = await readJson<{ snapshot: unknown; version: unknown }>(req);
  if (typeof body.version !== 'number') throw new HttpError(400, 'Missing version.');
  const snap = decodeSnapshot(JSON.stringify(body.snapshot));
  const version = await saveBusiness(await getDb(), s.address, { ...snap, owner: s.address }, body.version);
  return json({ version });
});
