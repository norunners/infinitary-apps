#!/bin/bash
# Starts a real AppImage through the production restart helper, from inside
# another AppImage as the installed app does, and shows that the same file
# cannot mount under no_new_privs, which is how Electron's relaunch helper
# starts it (#697). It also shows the old copy's mount goes once the old copy
# ends, while the new copy still runs. Needs /dev/fuse; a container has none.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
proof_dir="$root/appimage-restart-proof"
rm -rf "$proof_dir"
mkdir -p "$proof_dir"
work=$(mktemp -d)
trap 'touch "$work/release"; sleep 0.3; rm -rf "$work"' EXIT

if [ ! -e /dev/fuse ]; then
  echo "this check needs /dev/fuse" >&2
  exit 1
fi

# A dated release: "continuous" is rebuilt upstream and its sums move.
case "$(uname -m)" in
  x86_64)
    runtime_name=runtime-x86_64
    runtime_sum=2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d
    ;;
  aarch64 | arm64)
    runtime_name=runtime-aarch64
    runtime_sum=00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444
    ;;
  *)
    echo "unsupported architecture $(uname -m)" >&2
    exit 1
    ;;
esac

curl -fsSL -o "$work/$runtime_name" \
  "https://github.com/AppImage/type2-runtime/releases/download/20251108/$runtime_name"
echo "$runtime_sum  $work/$runtime_name" | sha256sum -c -

mounted_at() {
  awk -v d="$1" '$2 == d { found = 1 } END { exit found ? 0 : 1 }' /proc/mounts
}

# The new file: it records how it started, then keeps running until released,
# so the check can see the old mount go while the new copy still runs.
mkdir -p "$work/NewDir"
cat > "$work/NewDir/AppRun" << 'APPRUN'
#!/bin/sh
out="${INFINITARY_APPIMAGE_PROOF:?}"
mounted=0
if awk -v d="$APPDIR" '$2 == d { found = 1 } END { exit found ? 0 : 1 }' /proc/mounts; then
  mounted=1
fi
noprivs=$(awk '/NoNewPrivs/ { print $2 }' /proc/self/status)
{
  echo "noprivs=$noprivs"
  echo "mounted=$mounted"
  echo "APPDIR=${APPDIR-}"
  echo "APPIMAGE=${APPIMAGE-}"
  echo "ARGV0=${ARGV0-}"
  echo "OWD=${OWD-}"
  echo "PATH=${PATH-}"
  echo "LD_LIBRARY_PATH=${LD_LIBRARY_PATH-}"
  echo "XDG_DATA_DIRS=${XDG_DATA_DIRS-}"
  echo "GSETTINGS_SCHEMA_DIR=${GSETTINGS_SCHEMA_DIR-}"
} > "$out.part"
mv "$out.part" "$out"
release="${INFINITARY_APPIMAGE_RELEASE-}"
if [ -n "$release" ]; then
  for _ in $(seq 1 300); do
    [ -e "$release" ] && break
    sleep 0.1
  done
fi
APPRUN
chmod +x "$work/NewDir/AppRun"
mksquashfs "$work/NewDir" "$work/new.squashfs" -all-root -noappend -quiet
cat "$work/$runtime_name" "$work/new.squashfs" > "$work/new.AppImage"
chmod +x "$work/new.AppImage"

# The old file: it sets the search paths electron-builder's AppRun sets, then
# becomes the driver, which starts the new file through the restart helper as
# the installed app does.
mkdir -p "$work/OldDir"
cat > "$work/OldDir/AppRun" << 'APPRUN'
#!/bin/bash
export PATH="${APPDIR}:${APPDIR}/usr/sbin${PATH:+:${PATH}}"
export XDG_DATA_DIRS="${APPDIR}/usr/share/${XDG_DATA_DIRS:+:${XDG_DATA_DIRS}}:/usr/share/gnome:/usr/local/share/:/usr/share/"
export LD_LIBRARY_PATH="${APPDIR}/usr/lib${LD_LIBRARY_PATH:+:${LD_LIBRARY_PATH}}"
export GSETTINGS_SCHEMA_DIR="${APPDIR}/usr/share/glib-2.0/schemas${GSETTINGS_SCHEMA_DIR:+:${GSETTINGS_SCHEMA_DIR}}"
echo "$APPDIR" > "${INFINITARY_OLD_MOUNT:?}"
exec "${INFINITARY_NODE:?}" --experimental-strip-types "${INFINITARY_DRIVER:?}" "$@"
APPRUN
chmod +x "$work/OldDir/AppRun"
mksquashfs "$work/OldDir" "$work/old.squashfs" -all-root -noappend -quiet
cat "$work/$runtime_name" "$work/old.squashfs" > "$work/old.AppImage"
chmod +x "$work/old.AppImage"

set +e
INFINITARY_APPIMAGE_PROOF="$proof_dir/noprivs" \
  setpriv --no-new-privs "$work/new.AppImage" \
  > "$proof_dir/noprivs.out" 2> "$proof_dir/noprivs.err"
noprivs_status=$?
set -e
if [ -f "$proof_dir/noprivs" ]; then
  echo "the file ran under no_new_privs" >&2
  exit 1
fi
if [ "$noprivs_status" -eq 0 ]; then
  echo "a start under no_new_privs exited 0" >&2
  exit 1
fi
if ! grep -E -q 'Cannot mount|Operation not permitted' "$proof_dir/noprivs.err"; then
  echo "a start under no_new_privs did not fail to mount" >&2
  cat "$proof_dir/noprivs.err" >&2
  exit 1
fi

INFINITARY_APPIMAGE_PROOF="$proof_dir/direct" "$work/new.AppImage"
grep -q '^noprivs=0$' "$proof_dir/direct"
grep -q '^mounted=1$' "$proof_dir/direct"

INFINITARY_OLD_MOUNT="$work/old-mount" \
  INFINITARY_NODE="$(command -v node)" \
  INFINITARY_DRIVER="$root/scripts/check-appimage-relaunch.ts" \
  INFINITARY_APPIMAGE_PROOF="$proof_dir/helper" \
  INFINITARY_APPIMAGE_RELEASE="$work/release" \
  "$work/old.AppImage" "$work/new.AppImage"
old_mount=$(cat "$work/old-mount")
for _ in $(seq 1 150); do
  [ -f "$proof_dir/helper" ] && break
  sleep 0.1
done
if [ ! -f "$proof_dir/helper" ]; then
  echo "the restart helper did not start the file" >&2
  exit 1
fi
grep -q '^noprivs=0$' "$proof_dir/helper"
grep -q '^mounted=1$' "$proof_dir/helper"
if grep -F -q "$old_mount" "$proof_dir/helper"; then
  echo "the old mount was still in the new file's environment" >&2
  cat "$proof_dir/helper" >&2
  exit 1
fi

# The new copy still runs. The old runtime unmounts once no process holds its
# keepalive pipe, so the old mount must go now, not when the new copy quits.
old_gone=0
for _ in $(seq 1 100); do
  if ! mounted_at "$old_mount"; then
    old_gone=1
    break
  fi
  sleep 0.1
done
{
  echo "old mount: $old_mount"
  echo "old mount gone while the new copy ran: $old_gone"
  grep -F .mount_ /proc/mounts || true
} > "$proof_dir/mounts"
touch "$work/release"
if [ "$old_gone" -ne 1 ]; then
  echo "the old mount stayed while the new copy ran" >&2
  cat "$proof_dir/mounts" >&2
  exit 1
fi
echo "appimage restart check passed"
