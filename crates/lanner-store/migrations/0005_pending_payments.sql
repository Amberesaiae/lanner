-- Payments broadcast but not yet resolved (docs/plan/RUST-ENGINE-REBUILD.md §4.7):
-- pending_payments(owner, ref, tx_hash, nonce, sent_at, resolved_at). `status` is how a row was
-- resolved: 'pending' until the receipt, then 'confirmed' or 'failed'. One row per (owner, invoice
-- ref); a retry after a failure replaces the failed row.
CREATE TABLE IF NOT EXISTS pending_payments (
  owner TEXT NOT NULL,
  ref TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  nonce INTEGER NOT NULL,
  sent_at INTEGER NOT NULL,
  resolved_at INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'failed')),
  PRIMARY KEY (owner, ref)
);
