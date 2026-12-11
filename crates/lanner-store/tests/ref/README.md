`worker/` is a verbatim copy of `worker/src/{index,policy}.ts` and `worker/migrations/0001_audit.sql`
from Amberesaiae/lanner at the commit in `PINNED_COMMIT`. Do not edit. `scripts/check-ref.sh` diffs it
against a checkout. The tests run `run-worker.mjs`, which drives the real `fetch` handler (and so the real
`audit` function) over a D1 shim on `node:sqlite`, then compare the rows it wrote with what Rust computes.
Needs node >= 22.18 (built-in `node:sqlite` and type stripping).
