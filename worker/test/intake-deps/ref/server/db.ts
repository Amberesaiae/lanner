/**
 * The smallest database surface the backend needs, so it runs on any Postgres
 * (Neon, Supabase, RDS…) through `pg`, and in tests on PGlite (Postgres in-process).
 */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs `f` on one connection inside BEGIN … COMMIT (ROLLBACK on throw). */
  tx<T>(f: (q: Db) => Promise<T>): Promise<T>;
}

let pool: Db | null = null;
let opening: Promise<Db> | null = null;

/** Tests: use this database instead of DATABASE_URL. */
export function setDb(db: Db | null) { pool = db; opening = null; }

/** Local hosts get a plain connection; everything else must present a valid certificate. Parses the URL: the password or query can't fool it. */
export function sslFor(url: string): { rejectUnauthorized: true } | undefined {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* unparsable: treat as remote, so TLS stays on */ }
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' ? undefined : { rejectUnauthorized: true };
}

async function open(url: string): Promise<Db> {
  const { default: pg } = await import('pg');
  const p = new pg.Pool({ connectionString: url, max: 3, ssl: sslFor(url) });
  const db: Db = {
    query: async (sql, params) => (await p.query(sql, params as unknown[])).rows as never,
    async tx(f) {
      const c = await p.connect();
      const q: Db = { query: async (sql, params) => (await c.query(sql, params as unknown[])).rows as never, tx: () => { throw new Error('nested transaction'); } };
      try { await c.query('begin'); const r = await f(q); await c.query('commit'); return r; }
      catch (e) { await c.query('rollback').catch(() => undefined); throw e; }
      finally { c.release(); }
    },
  };
  await migrate(db);
  return db;
}

/** Production: DATABASE_URL. One pool per function instance; callers only ever see a migrated pool. */
export async function getDb(): Promise<Db> {
  if (pool) return pool;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  opening ??= open(url).then((db) => { pool = db; return db; }, (e) => { opening = null; throw e; });
  return opening;
}

/** Ordered, idempotent migrations. Append only; never edit a shipped one. */
export const MIGRATIONS: string[] = [
  `create table if not exists businesses (
     owner text primary key check (owner ~ '^0x[0-9a-f]{40}$'),
     name text,
     agent_address text check (agent_address is null or agent_address ~ '^0x[0-9a-f]{40}$'),
     version integer not null default 0,
     created_at timestamptz not null default now(),
     updated_at timestamptz not null default now()
   )`,
  `create table if not exists invoices (
     owner text not null references businesses(owner) on delete cascade,
     id text not null,
     status text not null,
     payee text,
     data jsonb not null,
     updated_at timestamptz not null default now(),
     primary key (owner, id)
   )`,
  `create index if not exists invoices_status on invoices (owner, status)`,
  `create index if not exists businesses_agent on businesses (agent_address)`,
  `create table if not exists siwe_nonces (
     nonce text primary key,
     expires_at timestamptz not null,
     used_at timestamptz
   )`,
  `create table if not exists audit_log (
     id bigserial primary key,
     owner text not null,
     actor text not null,
     action text not null,
     data jsonb not null default '{}'::jsonb,
     at timestamptz not null default now()
   )`,
  `create index if not exists audit_owner on audit_log (owner, at desc)`,
  `create table if not exists schema_version (n integer primary key)`,
  `create table if not exists agent_leases (
     owner text primary key,
     holder text not null,
     until timestamptz not null
   )`,
  `create table if not exists agent_runs (
     id bigserial primary key,
     execution_id text unique,
     started_at timestamptz not null default now(),
     finished_at timestamptz,
     businesses integer not null default 0,
     paid integer not null default 0,
     error text
   )`,
];

/** Arbitrary constant: serialises migrations across instances (transaction-scoped advisory lock). */
const MIGRATE_LOCK = 727_001;

export async function migrate(db: Db) {
  await db.tx(async (q) => {
    await q.query('select pg_advisory_xact_lock($1)', [MIGRATE_LOCK]);
    await q.query('create table if not exists schema_version (n integer primary key)');
    const done = new Set((await q.query<{ n: number }>('select n from schema_version')).map((r) => r.n));
    for (let i = 0; i < MIGRATIONS.length; i++) {
      if (done.has(i)) continue;
      await q.query(MIGRATIONS[i]!);
      await q.query('insert into schema_version (n) values ($1) on conflict do nothing', [i]);
    }
  });
}
