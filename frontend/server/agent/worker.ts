import { runCycle } from '../../src/agent/cycle';
import type { ChainPort } from '../../src/ports/chain';
import type { Snapshot } from '../../src/domain/types';
import type { Db } from '../db';
import { log as defaultLog } from '../http';
import { businessesForAgent, loadBusiness, saveBusiness } from '../store';

export interface WorkerDeps {
  db: Db;
  chain: ChainPort;
  agent: ChainPort;
  recentChangeMs: number;
  gasMin: bigint | null;
  /** Identifies this run in leases and logs. */
  holder: string;
  leaseMs?: number;
  maxPassesPerBusiness?: number;
  log?: (event: string, data: Record<string, unknown>) => void;
}

/** Take a short lease on one business so overlapping runs never work on it at the same time. */
async function lease(db: Db, owner: string, holder: string, ms: number): Promise<boolean> {
  const rows = await db.query(
    `insert into agent_leases (owner, holder, until) values ($1, $2, now() + ($3 || ' milliseconds')::interval)
     on conflict (owner) do update set holder = excluded.holder, until = excluded.until
     where agent_leases.until < now() or agent_leases.holder = excluded.holder
     returning owner`,
    [owner, holder, String(ms)],
  );
  return rows.length > 0;
}
const release = (db: Db, owner: string, holder: string) => db.query('delete from agent_leases where owner = $1 and holder = $2', [owner, holder]);

/**
 * One scheduled run of the server agent: every business that authorised THIS agent's address gets the
 * same cycle the browser runs (read → sync → judge → dry run → pay). Safe to run concurrently and
 * repeatedly: leases stop overlap, and the router refuses a second payment for the same invoice.
 */
export async function runAgentOnce(d: WorkerDeps): Promise<{ businesses: number; paid: number; skipped: number; failed: number }> {
  const log = d.log ?? defaultLog;
  const me = d.agent.account();
  if (!me) throw new Error('agent has no account');
  const owners = await businessesForAgent(d.db, me);
  let paid = 0, skipped = 0, failed = 0;
  for (const owner of owners) {
    if (!(await lease(d.db, owner, d.holder, d.leaseMs ?? 120_000))) { skipped++; continue; }
    try {
      let { snapshot, version } = await loadBusiness(d.db, owner);
      const save = async (next: Snapshot) => {
        version = await saveBusiness(d.db, owner, next, version, `agent:${me}`);
        snapshot = next;
      };
      for (let pass = 0; pass < (d.maxPassesPerBusiness ?? 5); pass++) {
        const r = await runCycle(
          { chain: d.chain, agent: d.agent, recentChangeMs: d.recentChangeMs, gasMin: d.gasMin },
          snapshot,
          {
            saveAll: (invoices) => save({ ...snapshot, invoices }),
            update: (id, f) => save({ ...snapshot, invoices: snapshot.invoices.map((i) => (i.id === id ? f(i) : i)) }),
            log: (e, data) => log(e, { owner, ...data }),
          },
        );
        paid += r.paid;
        if (!r.again) break;
      }
    } catch (e) {
      failed++;
      log('agent.business.error', { owner, error: e instanceof Error ? e.message : String(e) });
    } finally {
      await release(d.db, owner, d.holder);
    }
  }
  log('agent.run', { holder: d.holder, agent: me, businesses: owners.length, paid, skipped, failed });
  return { businesses: owners.length, paid, skipped, failed };
}
