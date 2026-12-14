#!/bin/bash
# check-bundled-tailscale.sh - the app's built-in Tailscale helper in a built
# Mac bundle (docs/devices.md): both architectures' binaries under
# Contents/Resources/tailscale/darwin-<arch>/infinitary-tailscale, each
# executable with the expected Mach-O slice, and the host architecture's binary
# answering `--version` with an empty environment.
#
# Run by scripts/verify-app.sh (every release gate) and by the package smoke
# in verify.yml on the dev bundle.
#
#   check-bundled-tailscale.sh <app>
set -euo pipefail

APP_DIR="${1:-}"
fail() {
  echo "verify-app: FAIL: $1" >&2
  exit 1
}
[[ -n "$APP_DIR" && -d "$APP_DIR" ]] || fail "usage: check-bundled-tailscale.sh <app>"
APP_DIR="${APP_DIR%/}"

case "$(uname -m)" in
  arm64) HOST_TS_ARCH=arm64 ;;
  *) HOST_TS_ARCH=x64 ;;
esac

for TS_ARCH in arm64 x64; do
  TS_BIN="$APP_DIR/Contents/Resources/tailscale/darwin-$TS_ARCH/infinitary-tailscale"
  [[ -x "$TS_BIN" ]] \
    || fail "the built-in Tailscale helper for $TS_ARCH (Contents/Resources/tailscale/darwin-$TS_ARCH/infinitary-tailscale) is missing or not executable"
  TS_SLICE="$TS_ARCH"
  [[ "$TS_ARCH" == x64 ]] && TS_SLICE=x86_64
  [[ "$(file -b "$TS_BIN")" == *Mach-O*"$TS_SLICE"* ]] \
    || fail "the built-in Tailscale helper for $TS_ARCH is not a $TS_SLICE Mach-O: $(file -b "$TS_BIN")"
done

VERSION="$(env -i "$APP_DIR/Contents/Resources/tailscale/darwin-$HOST_TS_ARCH/infinitary-tailscale" --version 2>&1)" \
  || fail "the built-in Tailscale helper did not run: $VERSION"
[[ "$VERSION" == "infinitary-tailscale "* ]] \
  || fail "the built-in Tailscale helper answered '$VERSION', not a version"

LICENSES_FILE="$APP_DIR/Contents/Resources/licenses/Tailscale-helper-LICENSES.txt"
[[ -s "$LICENSES_FILE" ]] \
  || fail "the built-in Tailscale helper's third-party license file (Contents/Resources/licenses/Tailscale-helper-LICENSES.txt) is missing or empty"

echo "$VERSION"
