#!/bin/bash
# verify-app.sh - release gate: verify structure, signatures, identity,
# hardening, entitlements, and (optionally) Gatekeeper acceptance of
# "Infinitary.app" (a failed gate is the gate working).
#
# Modes:
#   verify-app.sh <app>                 structural + ad-hoc-safe checks
#   verify-app.sh <app> --signed        additionally require Developer ID
#                                       identity, hardened runtime, Team ID,
#                                       and the entitlement allowlist
#   verify-app.sh <app> --signed --gatekeeper
#                                       additionally require a stapled
#                                       notarization ticket and spctl acceptance
#
# Every failed check stops the release. There is no warn-only path.
set -euo pipefail

APP_DIR="${1:-}"
MODE_SIGNED=0
MODE_GATEKEEPER=0
for arg in "${@:2}"; do
  case "$arg" in
    --signed) MODE_SIGNED=1 ;;
    --gatekeeper) MODE_GATEKEEPER=1 ;;
    *) echo "verify-app: FAIL: unknown argument $arg" >&2; exit 1 ;;
  esac
done
if [[ "$MODE_GATEKEEPER" -eq 1 ]]; then
  MODE_SIGNED=1
fi

RELEASE_IDENTITY="$(dirname "$0")/../packaging/release-identity.json"
EXPECTED_BUNDLE_ID="$(plutil -extract bundleId raw -o - "$RELEASE_IDENTITY")"
EXPECTED_TEAM_ID="$(plutil -extract teamId raw -o - "$RELEASE_IDENTITY")"
EXPECTED_SIGNER="$(plutil -extract signer raw -o - "$RELEASE_IDENTITY")"
EXPECTED_EXECUTABLE="Infinitary"
# The file every start with no window runs from (scripts/mac-app-launcher.m;
# docs/run.md, "Opened while it runs"), signed under the app's own identity.
BACKGROUND_EXECUTABLE="$EXPECTED_EXECUTABLE Background"
# The only entitlements any executable may carry (docs/architecture.md
# section 10): JIT for V8 and microphone for hold-to-talk.
ALLOWED_ENTITLEMENTS="com.apple.security.cs.allow-jit com.apple.security.device.audio-input"

fail() {
  echo "verify-app: FAIL: $1" >&2
  exit 1
}

[[ -n "$APP_DIR" ]] || fail "usage: verify-app.sh <app> [--signed] [--gatekeeper]"
[[ -d "$APP_DIR" ]] || fail "no app at $APP_DIR"
APP_DIR="${APP_DIR%/}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

plist_get() {
  /usr/libexec/PlistBuddy -c "Print :$1" "$APP_DIR/Contents/Info.plist" 2>/dev/null || true
}

[[ "$(plist_get CFBundleIdentifier)" == "$EXPECTED_BUNDLE_ID" ]] \
  || fail "CFBundleIdentifier is '$(plist_get CFBundleIdentifier)', expected $EXPECTED_BUNDLE_ID"
[[ "$(plist_get CFBundleExecutable)" == "$EXPECTED_EXECUTABLE" ]] \
  || fail "CFBundleExecutable mismatch"
[[ "$(plist_get CFBundlePackageType)" == "APPL" ]] \
  || fail "CFBundlePackageType is not APPL"
[[ -x "$APP_DIR/Contents/MacOS/$EXPECTED_EXECUTABLE" ]] \
  || fail "main executable missing or not executable"
[[ -x "$APP_DIR/Contents/MacOS/$BACKGROUND_EXECUTABLE" ]] \
  || fail "the background file (Contents/MacOS/$BACKGROUND_EXECUTABLE) is missing or not executable"
[[ -f "$APP_DIR/Contents/Resources/app.asar" ]] \
  || fail "app.asar missing from bundle"
# F14: the app ships no Claude client - a Claude account runs the machine's
# own Claude Code. The SDK's platform binaries are excluded from the package
# (electron-builder.yml `files`); a copy under the unpacked tree would mean
# that exclusion regressed, and about 600 MB with it.
[[ ! -e "$APP_DIR/Contents/Resources/app.asar.unpacked/node_modules/@anthropic-ai" ]] \
  || fail "a Claude client is bundled under app.asar.unpacked/node_modules/@anthropic-ai (F14: the machine's own install serves it)"
# The app's own git helper (docs/forge.md): git runs it by path, so it must
# be on disk outside the archive and executable.
[[ -x "$APP_DIR/Contents/Resources/git-askpass" ]] \
  || fail "the git helper (Contents/Resources/git-askpass) is missing or not executable"
# The automatic fseventsd restart's job runs this program, and macOS names its
# Login Items entry after the program's signature (docs/fseventsd.md).
FSEVENTSD_HELPER="$APP_DIR/Contents/Resources/load-bin/infinitary-fseventsd-restart"
[[ -x "$FSEVENTSD_HELPER" ]] \
  || fail "the automatic fseventsd restart program (Contents/Resources/load-bin/infinitary-fseventsd-restart) is missing or not executable"
# The app's own git (docs/forge.md): scripts/check-bundled-git.sh, the one
# check the package smoke (verify.yml) runs on the dev bundle too.
BUNDLED_GIT_VERSION="$("$SCRIPT_DIR/check-bundled-git.sh" "$APP_DIR")" || exit 1
# The app's built-in Tailscale helper (docs/devices.md): both slices outside
# app.asar, checked on the dev bundle too.
BUNDLED_TAILSCALE_VERSION="$("$SCRIPT_DIR/check-bundled-tailscale.sh" "$APP_DIR")" || exit 1

# ---- Architecture: universal (D-1) ----
# Every Mach-O must carry both arm64 and x86_64, except the files the
# universal merge was told to take as-is: electron-builder.yml's
# mac.x64ArchFiles, the one list, matched by scripts/x64-arch-files.mjs
# exactly as @electron/universal matches it. The whole tree is read before
# anything is judged, so a failure is one line and never a broken pipe.
# One run of file reads every file (a run per file took most of a minute on
# a release app). It skips only the text tests (-e ascii -e encoding -e
# text), which file tries after its binary magic finds nothing, so they can
# never name a Mach-O file and were most of what remained. With --print0 it
# writes each name, a NUL, then ": " and the description, which for a
# universal file runs on over several lines, so each description ends where
# the next name, known from the list, begins.
# A failed file run adds a part of its own, so the count below refuses it,
# as the per-file run stopped the gate under set -e.
FILES=()
while IFS= read -r -d '' f; do
  FILES+=("$f")
done < <(find "$APP_DIR" -type f -print0)
[[ "${#FILES[@]}" -gt 0 ]] || fail "no files under $APP_DIR"
PARTS=()
while IFS= read -r -d '' part; do
  PARTS+=("$part")
done < <(
  printf '%s\0' "${FILES[@]}" | xargs -0 file --print0 --no-pad -e ascii -e encoding -e text -- || printf '\0file failed'
  printf '\0'
)
[[ "${#PARTS[@]}" -eq $((${#FILES[@]} + 1)) && "${PARTS[0]}" == "${FILES[0]}" ]] \
  || fail "could not read file's descriptions of the bundle's files"
MACH_O_COUNT=0
SINGLE_ARCH=()
for ((i = 0; i < ${#FILES[@]}; i++)); do
  f="${FILES[$i]}"
  DESCRIPTION="${PARTS[$((i + 1))]}"
  [[ "$DESCRIPTION" == ": "* ]] || fail "could not read file's description of $f"
  DESCRIPTION="${DESCRIPTION#: }"
  if ((i + 1 < ${#FILES[@]})); then
    NEXT=$'\n'"${FILES[$((i + 1))]}"
  else
    NEXT=$'\n'
  fi
  [[ "$DESCRIPTION" == *"$NEXT" ]] || fail "could not read file's description of $f"
  DESCRIPTION="${DESCRIPTION%"$NEXT"}"
  [[ "$DESCRIPTION" == *Mach-O* ]] || continue
  MACH_O_COUNT=$((MACH_O_COUNT + 1))
  if [[ "$DESCRIPTION" != *arm64* || "$DESCRIPTION" != *x86_64* ]]; then
    SINGLE_ARCH+=("${f#"$APP_DIR"/}")
  fi
done < <(find "$APP_DIR" -type f -print0)
[[ "$MACH_O_COUNT" -ge 2 ]] \
  || fail "expected at least 2 Mach-O files, found $MACH_O_COUNT"
if [[ "${#SINGLE_ARCH[@]}" -gt 0 ]]; then
  UNCOVERED="$(node "$SCRIPT_DIR/x64-arch-files.mjs" uncovered "${SINGLE_ARCH[@]}")" \
    || fail "could not read mac.x64ArchFiles from electron-builder.yml"
  if [[ -n "$UNCOVERED" ]]; then
    while IFS= read -r rel; do
      echo "verify-app: single-arch Mach-O outside mac.x64ArchFiles: $APP_DIR/$rel ($(file -b "$APP_DIR/$rel"))" >&2
    done <<< "$UNCOVERED"
    fail "Mach-O missing an arm64 or x86_64 slice outside mac.x64ArchFiles (electron-builder.yml)"
  fi
fi

SHORT_VERSION="$(plist_get CFBundleShortVersionString)"
[[ -n "$SHORT_VERSION" ]] || fail "CFBundleShortVersionString missing"

echo "verify-app: structure OK ($MACH_O_COUNT Mach-O files, ${#SINGLE_ARCH[@]} single-arch under mac.x64ArchFiles, version $SHORT_VERSION, $BUNDLED_GIT_VERSION)"

if [[ "$MODE_SIGNED" -eq 0 ]]; then
  exit 0
fi

codesign --verify --deep --strict --verbose=2 "$APP_DIR" 2>&1 \
  || fail "codesign --verify --deep --strict failed"

# The app's designated requirement is what an installed copy holds the next
# update to (src/shared/releaseRequirement.ts): it must be the explicit one
# naming every accepted team, compared in codesign's own normal form.
EXPECTED_DESIGNATED="$(csreq -r "=$(node --input-type=module -e \
  "import('$SCRIPT_DIR/../src/shared/releaseRequirement.ts').then((m) => process.stdout.write(m.RELEASE_DESIGNATED_REQUIREMENT))")" -t)" \
  || fail "could not read the release's designated requirement"
ACTUAL_DESIGNATED="$(codesign -d -r- "$APP_DIR" 2>/dev/null | grep -E '^#? ?designated => ' || true)"
[[ "$ACTUAL_DESIGNATED" == "$EXPECTED_DESIGNATED" ]] \
  || fail "the app's designated requirement is '$ACTUAL_DESIGNATED', not '$EXPECTED_DESIGNATED'"

check_signature() {
  local target="$1"
  local INFO
  INFO="$(codesign -dvvv "$target" 2>&1)" \
    || fail "codesign -dvvv failed on $target"
  echo "$INFO" | grep -qxF "Authority=Developer ID Application: $EXPECTED_SIGNER ($EXPECTED_TEAM_ID)" \
    || fail "$target not signed by the expected Developer ID identity"
  echo "$INFO" | grep -q "^TeamIdentifier=$EXPECTED_TEAM_ID$" \
    || fail "$target has wrong Team ID"
  echo "$INFO" | grep -q "flags=0x10000(runtime)" \
    || fail "$target missing hardened runtime"
  echo "$INFO" | grep -q "^Timestamp=" \
    || fail "$target missing secure timestamp"
}
check_signature "$APP_DIR"
check_signature "$APP_DIR/Contents/MacOS/$EXPECTED_EXECUTABLE"
check_signature "$APP_DIR/Contents/MacOS/$BACKGROUND_EXECUTABLE"
check_signature "$FSEVENTSD_HELPER"
# The requirement the app's reader holds root's copy to after an update
# (src/core/placed/fseventsdAutoRestart.ts): a helper signed under another
# identifier would read as off on every opted-in Mac.
FSEVENTSD_REQUIREMENT="$(node --input-type=module -e \
  "import('$SCRIPT_DIR/../src/shared/releaseRequirement.ts').then((m) => process.stdout.write(m.releaseRequirementFor('infinitary-fseventsd-restart')))")" \
  || fail "could not read the automatic fseventsd restart program's requirement"
codesign --verify --strict "-R=$FSEVENTSD_REQUIREMENT" "$FSEVENTSD_HELPER" 2>&1 \
  || fail "$FSEVENTSD_HELPER does not meet the requirement the app's reader holds it to"
while IFS= read -r -d '' helper; do
  check_signature "$helper"
done < <(find "$APP_DIR/Contents/Frameworks" -maxdepth 1 -name "*.app" -print0)

check_entitlements() {
  local target="$1"
  local XML KEYS
  XML="$(mktemp)"
  codesign -d --entitlements :- --xml "$target" > "$XML" 2>/dev/null || true
  if [[ -s "$XML" ]]; then
    KEYS="$(plutil -convert json -o - "$XML" | python3 -c "import json,sys; print(' '.join(sorted(json.load(sys.stdin).keys())))")"
    for key in $KEYS; do
      echo " $ALLOWED_ENTITLEMENTS " | grep -q " $key " \
        || fail "$target carries entitlement outside the allowlist: $key"
    done
  fi
  rm -f "$XML"
}
check_entitlements "$APP_DIR/Contents/MacOS/$EXPECTED_EXECUTABLE"
check_entitlements "$APP_DIR/Contents/MacOS/$BACKGROUND_EXECUTABLE"
while IFS= read -r -d '' helper_bin; do
  check_entitlements "$helper_bin"
done < <(find "$APP_DIR/Contents/Frameworks" -path "*/MacOS/*" -type f -print0)

APP_INFO="$(codesign -dvvv "$APP_DIR" 2>&1)"
echo "$APP_INFO" | grep -q "^Identifier=$EXPECTED_BUNDLE_ID$" \
  || fail "app signing identifier is not $EXPECTED_BUNDLE_ID"

# ---- The background file signs as the app (docs/run.md, "Opened while it runs") ----
# The same identifier and designated requirement as the app's, so the
# Keychain and macOS's permissions take a run from it for the app itself.
designated() {
  codesign -d -r- "$1" 2>/dev/null | sed -n 's/^designated => //p'
}
BACKGROUND_INFO="$(codesign -dvvv "$APP_DIR/Contents/MacOS/$BACKGROUND_EXECUTABLE" 2>&1)"
echo "$BACKGROUND_INFO" | grep -q "^Identifier=$EXPECTED_BUNDLE_ID$" \
  || fail "the background file's signing identifier is not $EXPECTED_BUNDLE_ID"
APP_REQUIREMENT="$(designated "$APP_DIR")"
[[ -n "$APP_REQUIREMENT" && "$(designated "$APP_DIR/Contents/MacOS/$BACKGROUND_EXECUTABLE")" == "$APP_REQUIREMENT" ]] \
  || fail "the background file's designated requirement is not the app's"

echo "verify-app: signatures OK (Developer ID, hardened runtime, secure timestamps, entitlement allowlist)"

if [[ "$MODE_GATEKEEPER" -eq 0 ]]; then
  exit 0
fi

xcrun stapler validate "$APP_DIR" >/dev/null \
  || fail "no stapled notarization ticket"
SPCTL_OUT="$(spctl --assess --type execute --verbose=4 "$APP_DIR" 2>&1)" \
  || fail "Gatekeeper assessment failed: $SPCTL_OUT"
echo "$SPCTL_OUT" | grep -q "source=Notarized Developer ID" \
  || fail "Gatekeeper source is not 'Notarized Developer ID'"

echo "verify-app: Gatekeeper OK (notarized, stapled, accepted)"
