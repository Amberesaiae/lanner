-- Proposed (not applied to the production D1): businesses and invoices, the
-- SQLite form of frontend/server/db.ts migrations 0 and 1. `data` is the
-- invoice JSON text. `version` guards whole-snapshot saves; `rev` guards one row.
CREATE TABLE IF NOT EXISTS businesses (
  owner TEXT PRIMARY KEY CHECK (length(owner) = 42 AND substr(owner, 1, 2) = '0x' AND substr(owner, 3) NOT GLOB '*[^0-9a-f]*'),
  name TEXT,
  agent_address TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE INDEX IF NOT EXISTS businesses_agent ON businesses (agent_address);
CREATE TABLE IF NOT EXISTS invoices (
  owner TEXT NOT NULL REFERENCES businesses(owner) ON DELETE CASCADE,
  id TEXT NOT NULL,
  status TEXT NOT NULL,
  payee TEXT,
  data TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_seq INTEGER NOT NULL,
  PRIMARY KEY (owner, id)
);
CREATE INDEX IF NOT EXISTS invoices_status ON invoices (owner, status);
