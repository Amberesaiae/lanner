import type { Invoice, Snapshot } from '../src/domain/types';
import { decodeSnapshot, encodeSnapshot } from '../src/adapters/repo/codec';
import type { Db } from './db';
import { HttpError } from './http';

/**
 * A business's off-chain data. The chain stays the source of truth for money and wallets;
 * this holds names, memos and invoice state so they survive devices and the agent can run server-side.
 * Writes use optimistic concurrency (`version`) so two tabs can't silently overwrite each other.
 */
export interface StoredSnapshot { snapshot: Snapshot; version: number }

const ADDR = /^0x[0-9a-f]{40}$/;
const STATUSES = new Set(['awaiting-payee', 'ready', 'held', 'paid', 'rejected']);

export async function loadBusiness(db: Db, owner: string): Promise<StoredSnapshot> {
  const [b] = await db.query<{ name: string | null; agent_address: string | null; version: number }>('select name, agent_address, version from businesses where owner = $1', [owner]);
  if (!b) return { snapshot: { version: 2, owner: owner as `0x${string}`, businessName: null, agentAddress: null, invoices: [] }, version: 0 };
  const rows = await db.query<{ data: unknown }>('select data from invoices where owner = $1 order by updated_at desc', [owner]);
  const invoices = rows.map((r) => decodeSnapshot(JSON.stringify({ version: 2, owner, businessName: null, agentAddress: null, invoices: [typeof r.data === 'string' ? JSON.parse(r.data) : r.data] })).invoices[0]!).filter(Boolean);
  return { snapshot: { version: 2, owner: owner as `0x${string}`, businessName: b.name, agentAddress: b.agent_address as `0x${string}` | null, invoices }, version: b.version };
}

function validate(s: Snapshot, owner: string) {
  if (s?.version !== 2 || !Array.isArray(s.invoices)) throw new HttpError(400, 'Unknown data format.');
  if (s.owner && s.owner.toLowerCase() !== owner) throw new HttpError(403, 'You can only save your own business.');
  if (s.businessName !== null && (typeof s.businessName !== 'string' || s.businessName.length > 80)) throw new HttpError(400, 'Business name is too long.');
  if (s.agentAddress !== null && !ADDR.test(String(s.agentAddress).toLowerCase())) throw new HttpError(400, 'Agent address is invalid.');
  if (s.invoices.length > 5000) throw new HttpError(413, 'Too many invoices in one business.');
  const ids = new Set<string>();
  for (const i of s.invoices as Invoice[]) {
    if (typeof i.id !== 'string' || !/^[A-Za-z0-9-]{1,32}$/.test(i.id) || ids.has(i.id)) throw new HttpError(400, `Invoice id ${String(i.id)} is invalid or repeated.`);
    ids.add(i.id);
    if (!STATUSES.has(i.status)) throw new HttpError(400, `Invoice ${i.id} has an unknown status.`);
    if (typeof i.amount !== 'bigint' || i.amount <= 0n) throw new HttpError(400, `Invoice ${i.id} has an invalid amount.`);
    if (i.payee && !ADDR.test(i.payee.toLowerCase())) throw new HttpError(400, `Invoice ${i.id} has an invalid payee.`);
    if (typeof i.payeeName !== 'string' || i.payeeName.length > 120 || typeof i.memo !== 'string' || i.memo.length > 200) throw new HttpError(400, `Invoice ${i.id} has fields that are too long.`);
  }
}

const CAP = 50;
/** What a save changed: ids added/removed and status moves (capped), plus the new version and count. Never memos or names. */
export function diffSummary(before: Map<string, string>, s: Snapshot, version: number) {
  const added: string[] = [], changed: { id: string; from: string; to: string }[] = [];
  for (const i of s.invoices) {
    const was = before.get(i.id);
    if (was === undefined) added.push(i.id);
    else if (was !== i.status) changed.push({ id: i.id, from: was, to: i.status });
  }
  const now = new Set(s.invoices.map((i) => i.id));
  const removed = [...before.keys()].filter((id) => !now.has(id));
  return {
    version, invoices: s.invoices.length,
    added: added.slice(0, CAP), removed: removed.slice(0, CAP), changed: changed.slice(0, CAP),
    truncated: added.length > CAP || removed.length > CAP || changed.length > CAP,
  };
}

/** Append one real action to the audit log (payment, login, hold…). */
export async function recordAudit(db: Db, owner: string, actor: string, action: string, data: Record<string, unknown> = {}) {
  await db.query('insert into audit_log (owner, actor, action, data) values ($1, $2, $3, $4)', [owner.toLowerCase(), actor, action, JSON.stringify(data)]);
}

/** Replace the business's data if `expectedVersion` matches; returns the new version. */
export async function saveBusiness(db: Db, owner: string, s: Snapshot, expectedVersion: number, actor = owner): Promise<number> {
  validate(s, owner);
  return db.tx(async (db) => {
    await db.query('insert into businesses (owner) values ($1) on conflict do nothing', [owner]);
    const [cur] = await db.query<{ version: number }>('select version from businesses where owner = $1 for update', [owner]);
    if (cur!.version !== expectedVersion) throw new HttpError(409, 'Your data changed somewhere else. Reload to continue.');
    const next = cur!.version + 1;
    await db.query('update businesses set name = $2, agent_address = $3, version = $4, updated_at = now() where owner = $1', [owner, s.businessName, s.agentAddress?.toLowerCase() ?? null, next]);
    const before = new Map((await db.query<{ id: string; status: string }>('select id, status from invoices where owner = $1', [owner])).map((r) => [r.id, r.status]));
    const keep = s.invoices.map((i) => i.id);
    await db.query('delete from invoices where owner = $1 and not (id = any($2::text[]))', [owner, keep]);
    for (const i of s.invoices) {
      const data = JSON.parse(encodeSnapshot({ version: 2, owner: null, businessName: null, agentAddress: null, invoices: [i] })).invoices[0];
      await db.query(
        `insert into invoices (owner, id, status, payee, data, updated_at) values ($1, $2, $3, $4, $5, now())
         on conflict (owner, id) do update set status = excluded.status, payee = excluded.payee, data = excluded.data, updated_at = now()
         where invoices.data is distinct from excluded.data`,
        [owner, i.id, i.status, i.payee?.toLowerCase() ?? null, JSON.stringify(data)],
      );
    }
    await db.query('insert into audit_log (owner, actor, action, data) values ($1, $2, $3, $4)', [owner, actor, 'save', JSON.stringify(diffSummary(before, s, next))]);
    return next;
  });
}

/** Businesses whose authorised agent is `agent` (what a server agent may work on). */
export async function businessesForAgent(db: Db, agent: string): Promise<string[]> {
  return (await db.query<{ owner: string }>('select owner from businesses where agent_address = $1', [agent.toLowerCase()])).map((r) => r.owner);
}
