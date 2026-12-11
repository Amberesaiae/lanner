#!/usr/bin/env bash
# Bundles the WASM-wired Worker for a Cloudflare API multipart upload (no wrangler).
# Output in worker/bundle/: index.js (ES module main), policy.wasm (separate module part),
# metadata.json (draft upload metadata), SHA256SUMS.
# Usage: worker/scripts/bundle.sh [--baseline]
#   --baseline  also bundle the untouched policy.ts Worker (from the read-only 6c6c05c checkout)
#               into worker/bundle/baseline/ for the local comparison run
set -euo pipefail

WORKER="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUNDLE="$WORKER/bundle"
RO_WORKER="${LANNER_RO_WORKER:-/tmp/lanner-ro/worker}"
ESBUILD_VERSION=0.28.2

[ -f "$WORKER/wasm/policy.wasm" ] || { echo "worker/wasm/policy.wasm missing: run scripts/build-wasm.sh" >&2; exit 1; }
grep -q 'from "./policy-wasm.ts";' "$WORKER/src/index.ts" || { echo "src/index.ts does not import ./policy-wasm.ts" >&2; exit 1; }

esbuild() { npx --yes "esbuild@$ESBUILD_VERSION" "$@"; }

# esbuild has no CLI plugins, so *.wasm stays external with its source specifier,
# and the specifier is rewritten to "./policy.wasm", the name of the uploaded module part.
mkdir -p "$BUNDLE"
rm -f "$BUNDLE/index.js" "$BUNDLE/policy.wasm"
esbuild "$WORKER/src/index.ts" --bundle --format=esm --platform=neutral --target=es2022 \
  --main-fields=module,main --conditions=workerd,worker \
  --external:'*.wasm' --log-override:empty-import-meta=silent \
  --outfile="$BUNDLE/index.js" --log-level=warning
cp "$WORKER/wasm/policy.wasm" "$BUNDLE/policy.wasm"
sed -i -E 's#from "[^"]*\.wasm"#from "./policy.wasm"#g' "$BUNDLE/index.js"

grep -q 'from "./policy.wasm"' "$BUNDLE/index.js" || { echo "bundle does not import ./policy.wasm" >&2; exit 1; }
if grep -qE 'from "\./policy(\.ts)?"' "$BUNDLE/index.js"; then echo "bundle still references policy.ts" >&2; exit 1; fi

# metadata.json draft. JSON has no comments, so the intake placeholder is a string field
# the deploy step must delete before upload.
cat > "$BUNDLE/metadata.json" <<'JSON'
{
  "main_module": "index.js",
  "compatibility_date": "2026-08-01",
  "bindings": [
    { "type": "d1", "name": "DB", "id": "bb111dff-6742-4916-a1b0-9b2fa727fd3e" },
    { "type": "r2_bucket", "name": "MEDIA", "bucket_name": "lanner-media" },
    { "type": "assets", "name": "ASSETS" }
  ],
  "assets": {
    "config": { "not_found_handling": "single-page-application" }
  },
  "_intake_placeholder": "INTAKE ROUTE PLACEHOLDER: the deploy step adds the /api/intake wiring and its bindings/secrets (see src/intake.ts), then removes this field before upload."
}
JSON

if [ "${1:-}" = "--baseline" ]; then
  mkdir -p "$BUNDLE/baseline"
  esbuild "$RO_WORKER/src/index.ts" --bundle --format=esm --platform=neutral --target=es2022 \
    --outfile="$BUNDLE/baseline/index.js" --log-level=warning
fi

(cd "$BUNDLE" && sha256sum index.js policy.wasm metadata.json > SHA256SUMS && cat SHA256SUMS)
ls -l "$BUNDLE"
