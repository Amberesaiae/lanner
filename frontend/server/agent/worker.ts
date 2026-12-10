import { runCycle } from '../../src/agent/cycle';
import type { ChainPort } from '../../src/ports/chain';
import type { Snapshot } from '../../src/domain/types';
import type { Db } from '../db';
import { log as defaultLog } from '../http';
import { businessesForAgent, loadBusiness, recordAudit, saveBusiness } from '../store';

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
    const leaseMs = d.leaseMs ?? 120_000;
    if (!(await lease(d.db, owner, d.holder, leaseMs))) { skipped++; continue; }
    /** Extend the lease before each unit of work; if it was lost, stop rather than race another runner. */
    const renew = async () => { if (!(await lease(d.db, owner, d.holder, leaseMs))) throw new Error('agent lease lost'); };
    const pending: Promise<unknown>[] = [];
    try {
      let { snapshot, version } = await loadBusiness(d.db, owner);
      const save = async (next: Snapshot) => {
        await renew();
        version = await saveBusiness(d.db, owner, next, version, `agent:${me}`);
        snapshot = next;
      };
      for (let pass = 0; pass < (d.maxPassesPerBusiness ?? 5); pass++) {
        await renew();
        const r = await runCycle(
          { chain: d.chain, agent: d.agent, recentChangeMs: d.recentChangeMs, gasMin: d.gasMin, fetchHistory: false },
          snapshot,
          {
            saveAll: (invoices) => save({ ...snapshot, invoices }),
            update: (id, f) => save({ ...snapshot, invoices: snapshot.invoices.map((i) => (i.id === id ? f(i) : i)) }),
            log: (e, data) => {
              log(e, { owner, ...data });
              if (e === 'agent.paid') pending.push(recordAudit(d.db, owner, `agent:${me}`, 'payment', data).catch(() => undefined));
              else if (e.startsWith('agent.hold')) pending.push(recordAudit(d.db, owner, `agent:${me}`, 'hold', { event: e, ...data }).catch(() => undefined));
            },
          },
        );
        paid += r.paid;
        if (!r.again) break;
      }
    } catch (e) {
      failed++;
      log('agent.business.error', { owner, error: e instanceof Error ? e.message : String(e) });
    } finally {
      await Promise.all(pending);
      await release(d.db, owner, d.holder);
    }
  }
  log('agent.run', { holder: d.holder, agent: me, businesses: owners.length, paid, skipped, failed });
  return { businesses: owners.length, paid, skipped, failed };
}

/**
 * Mark runs that started but never finished (crash, timeout) as failed, so they are visible and a redelivery can retry.
 * Returns how many were reaped.
 */
export async function reapStuckRuns(db: Db, olderThanMs: number, log: (e: string, d: Record<string, unknown>) => void = defaultLog): Promise<number> {
  const rows = await db.query<{ execution_id: string | null }>(
    `update agent_runs set finished_at = now(), error = 'stuck: no finish recorded'
     where finished_at is null and started_at < now() - ($1 || ' milliseconds')::interval returning execution_id`,
    [String(olderThanMs)],
  );
  for (const r of rows) log('agent.run.stuck', { executionId: r.execution_id });
  return rows.length;
}

/**
 * Record the start of one scheduled occurrence. False when it already ran (or is running).
 * A run that failed (or was reaped as stuck) is retried when the platform redelivers it.
 */
export async function startRun(db: Db, executionId: string): Promise<boolean> {
  const rows = await db.query(
    `insert into agent_runs (execution_id) values ($1)
     on conflict (execution_id) do update set started_at = now(), finished_at = null, error = null
       where agent_runs.error is not null
     returning id`,
    [executionId],
  );
  return rows.length > 0;
}
