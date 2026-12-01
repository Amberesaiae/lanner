import { PGlite } from '@electric-sql/pglite';
import { migrate, type Db } from './db';

/** Postgres in-process for tests: same SQL, no server. */
export async function testDb(): Promise<Db> {
  const pg = new PGlite();
  const wrap = (q: { query: PGlite['query'] }): Db => ({
    query: async (sql, params) => (await q.query(sql, params as unknown[])).rows as never,
    tx: async (f) => pg.transaction(async (t) => f(wrap(t as never))) as never,
  });
  const db = wrap(pg);
  await migrate(db);
  return db;
}
