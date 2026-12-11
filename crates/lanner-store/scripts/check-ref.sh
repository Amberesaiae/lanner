#!/bin/sh
# usage: check-ref.sh <lanner checkout>
set -e
r=$(dirname "$0")/../tests/ref/worker
for f in index.ts policy.ts; do diff "$r/$f" "$1/worker/src/$f"; done
diff "$r/0001_audit.sql" "$1/worker/migrations/0001_audit.sql"
diff "$r/0001_audit.sql" "$(dirname "$0")/../migrations/0001_audit.sql"
echo "ref matches"
