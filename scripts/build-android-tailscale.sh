#!/bin/bash
# Builds the Android app's Tailscale device (android/tailscale, a tsnet wrapper; docs/android-build.md, "Tailscale")
# as libinfinitary_tailscale.so for arm64-v8a, armeabi-v7a and x86_64, laid out as a jniLibs folder.
#
# Every library is linked for 16 KB pages, which Play requires of apps targeting Android 15 and later, and Tailscale's
# log upload is compiled out (-tags ts_omit_logtail), as the iPhone's build does. Go comes from android/tailscale/go.mod,
# whose go line the go command fetches itself; the NDK is the one pinned below.
#
# A folder already built from these sources is kept: it holds .source-hash, the digest of android/tailscale and this
# script, so the app's Gradle build and android.yml's cache skip a build that would change nothing, and need neither Go
# nor the NDK then.
set -euo pipefail

NDK_VERSION="28.2.13676358"
MIN_API=29
ABIS=(arm64-v8a armeabi-v7a x86_64)
LIBRARY="libinfinitary_tailscale.so"

OUT_DIR=""
SDK_DIR="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT_DIR="$2"; shift 2 ;;
    --sdk) SDK_DIR="$2"; shift 2 ;;
    --print-ndk-version) echo "$NDK_VERSION"; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$OUT_DIR" ]]; then
  echo "Usage: $0 --out <jniLibs folder> [--sdk <Android SDK>]" >&2
  exit 2
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODULE="$ROOT/android/tailscale"

source_hash() {
  (
    cd "$MODULE"
    find . -path ./build -prune -o -type f -print | LC_ALL=C sort | while read -r file; do
      printf '%s\n' "$file"
      shasum -a 256 "$file" | cut -d' ' -f1
    done
    shasum -a 256 "$ROOT/scripts/build-android-tailscale.sh" | cut -d' ' -f1
  ) | shasum -a 256 | cut -d' ' -f1
}

HASH="$(source_hash)"
mkdir -p "$OUT_DIR"
OUT_ABS="$(cd "$OUT_DIR" && pwd)"
if [[ -f "$OUT_ABS/.source-hash" && "$(cat "$OUT_ABS/.source-hash")" == "$HASH" ]]; then
  all=1
  for abi in "${ABIS[@]}"; do [[ -f "$OUT_ABS/$abi/$LIBRARY" ]] || all=0; done
  if [[ "$all" == 1 ]]; then
    echo "Tailscale library is up to date in $OUT_ABS"
    exit 0
  fi
fi

if ! command -v go >/dev/null 2>&1; then
  echo "Go is required to build the Android app's Tailscale library (docs/android-build.md, \"Tailscale\")." >&2
  exit 1
fi
# Only the pinned NDK: .source-hash and android.yml's cache key say the library was linked with it. ANDROID_NDK_HOME
# counts only when it is that release, since GitHub's hosted image points it at its own default NDK.
ndk_revision() { sed -nE 's/^Pkg\.Revision *= *([0-9.]+).*/\1/p' "$1/source.properties" 2>/dev/null; }
NDK="$SDK_DIR/ndk/$NDK_VERSION"
if [[ -n "${ANDROID_NDK_HOME:-}" && "$(ndk_revision "$ANDROID_NDK_HOME")" == "$NDK_VERSION" ]]; then
  NDK="$ANDROID_NDK_HOME"
fi
if [[ "$(ndk_revision "$NDK")" != "$NDK_VERSION" ]]; then
  echo "NDK $NDK_VERSION is required: sdkmanager \"ndk;$NDK_VERSION\" (docs/android-build.md, \"Tailscale\")." >&2
  exit 1
fi
case "$(uname -s)" in
  Darwin) HOST=darwin-x86_64 ;;
  Linux) HOST=linux-x86_64 ;;
  *) echo "Unsupported build host: $(uname -s)" >&2; exit 1 ;;
esac
TOOLCHAIN="$NDK/toolchains/llvm/prebuilt/$HOST/bin"

rm -rf "$OUT_ABS"
mkdir -p "$OUT_ABS"
cd "$MODULE"
for abi in "${ABIS[@]}"; do
  case "$abi" in
    arm64-v8a) GOARCH=arm64; GOARM=""; CC="$TOOLCHAIN/aarch64-linux-android$MIN_API-clang" ;;
    armeabi-v7a) GOARCH=arm; GOARM=7; CC="$TOOLCHAIN/armv7a-linux-androideabi$MIN_API-clang" ;;
    x86_64) GOARCH=amd64; GOARM=""; CC="$TOOLCHAIN/x86_64-linux-android$MIN_API-clang" ;;
  esac
  mkdir -p "$OUT_ABS/$abi"
  GOOS=android GOARCH="$GOARCH" GOARM="$GOARM" CGO_ENABLED=1 CC="$CC" \
    CGO_LDFLAGS="-Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384 -Wl,-soname,$LIBRARY" \
    go build -buildmode=c-shared -trimpath -buildvcs=false -tags ts_omit_logtail -ldflags "-s -w -buildid=" \
    -o "$OUT_ABS/$abi/$LIBRARY" .
  # c-shared also writes a C header the app never reads.
  rm -f "$OUT_ABS/$abi/${LIBRARY%.so}.h"
  echo "Built $OUT_ABS/$abi/$LIBRARY"
done
echo "$HASH" > "$OUT_ABS/.source-hash"
