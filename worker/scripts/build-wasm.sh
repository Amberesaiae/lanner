#!/usr/bin/env bash
# Builds lanner-policy-wasm (wasm32-unknown-unknown, release) and installs it as worker/wasm/policy.wasm.
# Reproducible: same sources + rustc 1.88.0 give the same sha256 on every run and from any checkout path.
# Usage: worker/scripts/build-wasm.sh [--clean] [--test]
#   --clean  wipe the staged cargo target dir first (full rebuild)
#   --test   also run cargo test for lanner-policy and lanner-policy-wasm
#
# Why a staging dir: rustc derives crate disambiguators from absolute paths, and -C metadata does not
# override that for dependencies, so building in place gives a different hash per checkout path
# (measured). The sources are copied to one fixed path, $STAGE, and built there.
set -euo pipefail

WORKER="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$WORKER/wasm-src"
OUT="$WORKER/wasm/policy.wasm"
STAGE="${LANNER_WASM_STAGE:-/tmp/lanner-wasm-stage}"
TOOLCHAIN=1.88.0
TARGET=wasm32-unknown-unknown

export PATH="$HOME/.cargo/bin:$PATH"
command -v rustup >/dev/null || { echo "rustup not found (need toolchain $TOOLCHAIN)" >&2; exit 1; }
rustup toolchain list | grep -q "^$TOOLCHAIN" || { echo "rustup toolchain $TOOLCHAIN not installed" >&2; exit 1; }
rustup target list --toolchain "$TOOLCHAIN" --installed | grep -qx "$TARGET" || rustup target add --toolchain "$TOOLCHAIN" "$TARGET"

CLEAN=0; TEST=0
for a in "$@"; do
  case "$a" in
    --clean) CLEAN=1 ;;
    --test) TEST=1 ;;
    *) echo "unknown arg: $a" >&2; exit 2 ;;
  esac
done

# Sync sources into the fixed staging path, keeping its target/ cache.
mkdir -p "$STAGE"
for c in lanner-policy lanner-policy-wasm; do
  mkdir -p "$STAGE/$c"
  (cd "$SRC/$c" && tar cf - --exclude=./target .) | (cd "$STAGE/$c" && tar xf -)
done
CRATE="$STAGE/lanner-policy-wasm"

export CARGO_INCREMENTAL=0
export SOURCE_DATE_EPOCH=0
export LC_ALL=C
unset CARGO_ENCODED_RUSTFLAGS
export RUSTFLAGS="--remap-path-prefix=$STAGE=/lanner/wasm-src --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=/cargo/registry --remap-path-prefix=${RUSTUP_HOME:-$HOME/.rustup}=/rustup"

if [ "$TEST" = 1 ]; then
  (cd "$STAGE/lanner-policy" && cargo +"$TOOLCHAIN" test --locked --quiet)
  (cd "$CRATE" && cargo +"$TOOLCHAIN" test --locked --quiet)
fi

[ "$CLEAN" = 1 ] && (cd "$CRATE" && cargo +"$TOOLCHAIN" clean --quiet)
(cd "$CRATE" && cargo +"$TOOLCHAIN" build --release --locked --target "$TARGET" --quiet)

mkdir -p "$WORKER/wasm"
cp "$CRATE/target/$TARGET/release/lanner_policy_wasm.wasm" "$OUT"

if command -v wasm-opt >/dev/null; then
  echo "wasm-opt found but not applied (output stays the verified build)"
fi

echo "rustc: $(rustc +"$TOOLCHAIN" --version)"
echo "file:  $OUT"
echo "size:  $(stat -c %s "$OUT") bytes"
echo "sha256: $(sha256sum "$OUT" | cut -d' ' -f1)"
