import { clientKey, handler, json, log, rateLimit, readJson } from '../server/http';

// POST /api/report { message, stack?, path? } → logged as one structured line for the log drain.
// Deliberately small: no cookies, no bodies, no wallet data. Swap for Sentry or similar later without touching the app.
export const POST = handler(async (req) => {
  rateLimit(`report:${clientKey(req)}`, 30, 60_000);
  const b = await readJson<{ message?: unknown; stack?: unknown; path?: unknown; release?: unknown }>(req, 16_000);
  const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : undefined);
  log('client.error', { message: str(b.message, 500), stack: str(b.stack, 4000), path: str(b.path, 200), release: str(b.release, 40) });
  return json({ ok: true }, 202);
});
