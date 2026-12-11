import { verify, readCookie, type Session } from './session';

export class HttpError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

const SECURITY = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...SECURITY, ...headers } });

/** Wraps a handler: typed errors become clean JSON, anything else is logged and hidden. */
export function handler(f: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    const started = Date.now();
    try {
      const res = await f(req);
      log('http', { method: req.method, path: new URL(req.url).pathname, status: res.status, ms: Date.now() - started });
      return res;
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      log('http.error', { method: req.method, path: new URL(req.url).pathname, error: e instanceof Error ? e.message : String(e) });
      return json({ error: 'Something went wrong. Nothing was changed.' }, 500);
    }
  };
}

export function requireSession(req: Request): Session {
  const s = verify(readCookie(req.headers.get('cookie')));
  if (!s) throw new HttpError(401, 'Sign in first.');
  return s;
}

/** Same-origin check for state-changing requests (the cookie is SameSite=Lax; this closes the rest). */
export function requireSameOrigin(req: Request) {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) throw new HttpError(403, 'Cross-site request refused.');
}

export async function readJson<T>(req: Request, maxBytes = 512_000): Promise<T> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > maxBytes) throw new HttpError(413, 'Request too large.');
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Request too large.');
  try { return JSON.parse(text) as T; } catch { throw new HttpError(400, 'Expected JSON.'); }
}

/** Structured, one-line logs: Vercel and most log drains parse JSON lines. Never log secrets or bodies. */
export function log(event: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data }));
}

/**
 * Best-effort rate limit per key in this function instance (bursts from one client).
 * Pair with the platform firewall for real abuse; this stops accidental loops and cheap floods.
 */
const buckets = new Map<string, { n: number; reset: number }>();
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()) {
  const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { n: 1, reset: now + windowMs }); return; }
  if (++b.n > limit) throw new HttpError(429, 'Too many requests. Try again shortly.');
  if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
}

export const clientKey = (req: Request) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
