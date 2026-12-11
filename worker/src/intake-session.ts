// Session check for POST /api/intake, ported from frontend/server/session.ts (6c6c05c).
// Same token format: base64url(JSON payload) + "." + base64url(HMAC-SHA256(body, SESSION_SECRET)).
// Web Crypto instead of node:crypto, so it runs in the Worker.

export const COOKIE = "sp_session";

export interface Session {
  address: string;
  chainId: number;
  exp: number;
}

export interface SessionEnv {
  SESSION_SECRET?: string;
}

const enc = new TextEncoder();

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/** session.ts readCookie. */
export function readCookie(header: string | null, name = COOKIE): string | undefined {
  return header?.split(/;\s*/).map((p) => p.split("=")).find(([k]) => k === name)?.[1];
}

/** session.ts verify. Throws like session.ts when SESSION_SECRET is missing or under 32 characters. */
export async function verifySession(token: string | undefined, env: SessionEnv, now = Date.now()): Promise<Session | null> {
  const secret = env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must be set (32+ characters)");
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  let got: Uint8Array;
  try {
    got = fromB64url(mac);
  } catch {
    return null;
  }
  if (!equalBytes(got, want)) return null;
  try {
    const s = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Session;
    return s.exp * 1000 > now && /^0x[0-9a-f]{40}$/.test(s.address) ? s : null;
  } catch {
    return null;
  }
}
