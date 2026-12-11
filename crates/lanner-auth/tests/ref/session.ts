import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Stateless session: `base64url(payload).base64url(hmac)` in an HttpOnly, Secure, SameSite=Lax cookie.
 * SESSION_SECRET (≥ 32 random bytes) signs it. Rotating the secret signs everyone out.
 */
export const COOKIE = 'sp_session';
export const SESSION_TTL_S = 7 * 24 * 3600;

export interface Session { address: `0x${string}`; chainId: number; exp: number }

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

function secret(): Buffer {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set (32+ characters)');
  return Buffer.from(s);
}

export function sign(s: Session, key = secret()): string {
  const body = b64(JSON.stringify(s));
  return `${body}.${b64(createHmac('sha256', key).update(body).digest())}`;
}

export function verify(token: string | undefined, now = Date.now(), key = secret()): Session | null {
  if (!token) return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const want = createHmac('sha256', key).update(body).digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as Session;
    return s.exp * 1000 > now && /^0x[0-9a-f]{40}$/.test(s.address) ? s : null;
  } catch {
    return null;
  }
}

export function readCookie(header: string | null, name = COOKIE): string | undefined {
  return header?.split(/;\s*/).map((p) => p.split('=')).find(([k]) => k === name)?.[1];
}

export function setCookie(token: string, maxAge = SESSION_TTL_S) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
