-- The server agent's bookkeeping, the SQLite form of frontend/server/db.ts
-- agent_leases and agent_runs. Times are unix milliseconds from the caller's clock.
CREATE TABLE IF NOT EXISTS agent_leases (
  owner TEXT PRIMARY KEY,
  holder TEXT NOT NULL,
  until INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id TEXT UNIQUE,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  businesses INTEGER NOT NULL DEFAULT 0,
  paid INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
