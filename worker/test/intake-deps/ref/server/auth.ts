import { createPublicClient, getAddress, http, type PublicClient } from 'viem';
import { generateSiweNonce, parseSiweMessage } from 'viem/siwe';
import type { Db } from './db';
import { HttpError } from './http';
import { SESSION_TTL_S, sign, type Session } from './session';

/** Sign-In with Ethereum (EIP-4361). One-time nonces, checked domain and chain, ERC-1271 wallets supported. */
export async function issueNonce(db: Db, ttlMs = 10 * 60_000): Promise<string> {
  const nonce = generateSiweNonce();
  await db.query('insert into siwe_nonces (nonce, expires_at) values ($1, $2)', [nonce, new Date(Date.now() + ttlMs)]);
  await db.query("delete from siwe_nonces where expires_at < now() - interval '1 day'");
  return nonce;
}

export interface VerifyOptions { domain: string; chainId: number; client?: Pick<PublicClient, 'verifySiweMessage'> }

let override: Pick<PublicClient, 'verifySiweMessage'> | null = null;
/** Tests: check signatures offline instead of through the RPC. */
export function setSignatureClient(c: Pick<PublicClient, 'verifySiweMessage'> | null) { override = c; }

export function chainClient(): Pick<PublicClient, 'verifySiweMessage'> {
  if (override) return override;
  const rpc = process.env.RPC_URL;
  if (!rpc) throw new Error('RPC_URL is not set');
  return createPublicClient({ transport: http(rpc) });
}

export async function verifyLogin(db: Db, message: unknown, signature: unknown, o: VerifyOptions): Promise<{ session: Session; token: string }> {
  if (typeof message !== 'string' || message.length > 2000 || typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature)) throw new HttpError(400, 'Send { message, signature }.');
  const m = parseSiweMessage(message);
  if (!m.address || !m.nonce || !m.domain) throw new HttpError(400, 'Not a sign-in message.');
  if (m.domain !== o.domain) throw new HttpError(401, 'Signed for a different site.');
  if (m.chainId !== o.chainId) throw new HttpError(401, 'Signed for a different network.');
  // Burn the nonce first: a replayed message fails even if verification later throws.
  const burned = await db.query('update siwe_nonces set used_at = now() where nonce = $1 and used_at is null and expires_at > now() returning nonce', [m.nonce]);
  if (!burned.length) throw new HttpError(401, 'This sign-in request expired or was already used.');
  const ok = await (o.client ?? chainClient()).verifySiweMessage({ message, signature: signature as `0x${string}`, domain: o.domain, nonce: m.nonce });
  if (!ok) throw new HttpError(401, 'The signature does not match.');
  const session: Session = { address: getAddress(m.address).toLowerCase() as `0x${string}`, chainId: o.chainId, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_S };
  return { session, token: sign(session) };
}
