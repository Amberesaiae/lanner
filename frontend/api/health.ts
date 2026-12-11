import { getDb } from '../server/db';
import { handler, json } from '../server/http';

// GET /api/health → 200 when the function and (if configured) the database answer. For uptime checks.
export const GET = handler(async () => {
  const checks: Record<string, string> = { function: 'ok' };
  if (process.env.DATABASE_URL) {
    try { await (await getDb()).query('select 1'); checks.database = 'ok'; } catch { checks.database = 'down'; }
  } else checks.database = 'not configured';
  const ok = !Object.values(checks).includes('down');
  return json({ ok, checks, commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null }, ok ? 200 : 503);
});
