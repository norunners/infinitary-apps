#!/bin/bash
# INF-9620 part 2: builds libtailscale (tailscale/libtailscale, BSD-3-Clause) as a static archive for iOS with
# Tailscale log upload compiled out (-tags ios,ts_omit_logtail).
set -euo pipefail

LIBTAILSCALE_REPO="https://github.com/tailscale/libtailscale.git"
LIBTAILSCALE_COMMIT="da5e102031f151a30e3534766ac23a903cc6f79d"

OUT_DIR=""
TARGET="ios"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT_DIR="$2"; shift 2 ;;
    --target) TARGET="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$OUT_DIR" ]]; then
  echo "Usage: $0 --out <dir> [--target ios|ios-sim]" >&2
  exit 2
fi

if ! command -v go >/dev/null 2>&1; then
  echo "Go is required to build libtailscale for iOS." >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
OUT_ABS="$(cd "$OUT_DIR" && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/infinitary-libtailscale.XXXXXX")"
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

git init -q "$WORK/src"
git -C "$WORK/src" remote add origin "$LIBTAILSCALE_REPO"
git -C "$WORK/src" fetch -q --depth 1 origin "$LIBTAILSCALE_COMMIT"
git -C "$WORK/src" checkout -q FETCH_HEAD

cd "$WORK/src"
export PATH="$PWD/swift/script:$PATH"
export CGO_ENABLED=1

if [[ "$TARGET" == "ios" ]]; then
  GOOS=ios GOARCH=arm64 CC=clangwrap-ios.sh go build -ldflags "-s -w" -tags "ios,ts_omit_logtail" -o "$OUT_ABS/libtailscale_ios.a" -buildmode=c-archive
  echo "Built $OUT_ABS/libtailscale_ios.a"
elif [[ "$TARGET" == "ios-sim" ]]; then
  GOOS=ios GOARCH=arm64 CC=clangwrap-ios-sim-arm.sh go build -ldflags "-s -w" -tags "ios,ts_omit_logtail" -o "$OUT_ABS/libtailscale_ios_sim.a" -buildmode=c-archive
  echo "Built $OUT_ABS/libtailscale_ios_sim.a"
else
  echo "Unsupported target: $TARGET (expected ios or ios-sim)" >&2
  exit 2
fi
