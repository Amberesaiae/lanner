#!/usr/bin/env bash
# Copy the TS ledger (and only what it imports) from a lanner checkout, or check the copy is exact.
# Usage: ./vendor.sh [--check] [checkout=/tmp/lanner-ro]
set -euo pipefail
check=0; [[ "${1:-}" == --check ]] && { check=1; shift; }
src="${1:-/tmp/lanner-ro}/frontend/src"
here="$(cd "$(dirname "$0")" && pwd)/vendor"
for f in adapters/chain/ledger.ts adapters/chain/demo.ts ports/chain.ts domain/errors.ts domain/types.ts; do
  if (( check )); then cmp "$src/$f" "$here/$f"; else mkdir -p "$here/$(dirname "$f")"; cp "$src/$f" "$here/$f"; fi
done
(( check )) && w=checked || w=copied; echo "vendor $w: $(git -C "$src" rev-parse --short HEAD)"
