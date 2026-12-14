#!/bin/bash
# check-linux-package.sh - installs one Linux package the way a person would
# on its system, then opens it and runs a crew turn
# (tests/installed/installed-package.spec.ts; docs/linux-packages.md, "The
# checks"). linux-packages.yml runs it once a system.
#
# usage: check-linux-package.sh <system> <packages dir> <evidence dir>
#
#   ubuntu-host  this runner's own Ubuntu: the Ubuntu package with apt, its
#                AppArmor profile loaded and the system's restriction on
#                user namespaces left on
#   ubuntu       the Ubuntu package with apt in a clean container of IMAGE
#   fedora       the Fedora package with dnf in a clean container of IMAGE
#   opensuse     the Fedora package with zypper in a clean openSUSE container
#                of IMAGE, allowing its missing signature as a person must
#   arch         the Arch recipe built with makepkg and installed with
#                pacman in a clean Arch container (Omarchy's base)
#   appimage     the AppImage in a clean container of IMAGE with a desktop's
#                libraries and no git: it must ask for git and quit when told
#                to; then, with git installed, it runs the crew turn. The
#                container's own xdotool and ImageMagick work the question,
#                so the runner needs only Xvfb
#   nix          the Nix package built with nix-build against NIXPKGS and run
#                from the Nix store on this runner
#
# A container stands in for a clean copy of its system. It runs privileged,
# so Chromium can make its sandbox's namespaces there, and the runner lifts
# Ubuntu's restriction on user namespaces for it, as Fedora, openSUSE, Arch
# and NixOS have none; ubuntu-host keeps that restriction and the package's own
# AppArmor profile. It shares the runner's shared memory, as an app shares its
# computer's: Chromium keeps the window's frames and pictures in /dev/shm, and
# the journey needs nearly 58 MiB there, within a few MiB of Docker's own
# 64 MiB, where a copy that finds no room makes the browser stop the GPU
# process and the screenshot fail. The window is the runner's virtual screen,
# DISPLAY.
#
# A clean Ubuntu image fetches from Ubuntu's main archive, which a hosted
# runner reaches across the internet and which can slow to a few hundred
# kB/s or stop answering while a mirror in the runner's own cloud serves the
# same packages at more than 10 MB/s. Each Ubuntu case downloads nearly
# 200 MB, so the Ubuntu containers try mirrors in order (UBUNTU_MIRRORS,
# scripts/linux-store-case.sh): the runner's own, which GitHub's hosted images
# list in /etc/apt/apt-mirrors.txt, Azure's on most runners and a regional
# EC2 mirror on some; then Azure's, so a runner whose own mirror fails with
# the archive, as an EC2 mirror can, still has one in another cloud; and the
# image's own archive last. HTTPS mirrors are left out, as a clean image has
# no certificates to check them; apt checks every list's signature either way.
# apt moves on to the next mirror only when one fails, so each download also
# drops a mirror that answers slowly (scripts/apt-next-mirror.sh).
#
# The Ubuntu check installs the package once in its own container and once in
# a throwaway container for each other secret store case, each downloading
# the same lists and packages. So every one of its containers keeps apt's
# lists, packages and mirror list in one folder of the runner's, mounted at
# UBUNTU_APT, and a case downloads only what an earlier one did not.
# Environment: IMAGE, NIXPKGS, VERSION (the version the app must report),
# DISPLAY.
set -euo pipefail

SYSTEM="${1:-}"
PACKAGES="$(cd "${2:-}" && pwd)"
EVIDENCE="${3:-}"
WORKSPACE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NAME="infinitary-check-$SYSTEM"
SECRET_POLICY=/usr/share/polkit-1/actions/app.infinitary.secrets.approve.policy

fail() {
  echo "check-linux-package: FAIL: $1" >&2
  exit 1
}

one() {
  local found
  found="$(find "$PACKAGES" -maxdepth 1 -name "$1" | head -n 1)"
  [[ -n "$found" ]] || fail "no $1 in $PACKAGES"
  echo "$found"
}

mkdir -p "$EVIDENCE"
DEB="$(one '*.deb')"
# azure.archive.ubuntu.com serves x86_64/i386 only; arm64 uses ports.ubuntu.com
# (already in the image's ubuntu.sources) after any runner mirror in apt-mirrors.txt.
UBUNTU_MIRRORS=""
if [[ "$(uname -m)" == x86_64 ]]; then
  UBUNTU_MIRRORS=http://azure.archive.ubuntu.com/ubuntu/
fi
SHARED_APT=()
if [[ "$SYSTEM" == ubuntu ]]; then
  SHARED_APT=(-v "$(mktemp -d):/var/cache/infinitary-apt" -e UBUNTU_APT=/var/cache/infinitary-apt)
fi
if [[ -f /etc/apt/apt-mirrors.txt ]]; then
  UBUNTU_MIRRORS="$(awk '$1 ~ /^http:\/\// { print $1 }' /etc/apt/apt-mirrors.txt | xargs) $UBUNTU_MIRRORS"
  UBUNTU_MIRRORS="$(echo "$UBUNTU_MIRRORS" | xargs)"
fi
NODE="$(command -v node)"
NODE_DIR="$(dirname "$(dirname "$NODE")")"
# The journey's own command: the checkout's Playwright, run by this runner's
# Node, which the containers borrow read-only.
JOURNEY=("$NODE" "$WORKSPACE/node_modules/@playwright/test/cli.js" test --config "$WORKSPACE/playwright.installed.config.ts")

in_box() { docker exec "$NAME" bash -euo pipefail -c "$1"; }

# A screen tool run in the box as the person, on the runner's virtual screen.
on_screen() {
  docker exec -u "$(id -u):$(id -g)" -e HOME=/tmp/person -e DISPLAY="$DISPLAY" "$NAME" "$@"
}

# The Ubuntu and Fedora packages replace Firstmate 3000's and leave its
# program path, /opt/firstmate-3000/firstmate-3000, and its command,
# /usr/bin/firstmate-3000, leading to their own program, so an older app
# that installed one as its update starts again (docs/linux-packages.md,
# "The old program path").
# shellcheck disable=SC2016 # the shell in the box expands it
OLD_PATH='for old in /opt/firstmate-3000/firstmate-3000 /usr/bin/firstmate-3000; do
  to="$(readlink -f "$old" || true)"
  [ "$to" = /opt/infinitary/infinitary ] || { echo "$old leads to ${to:-nothing}, not /opt/infinitary/infinitary" >&2; exit 1; }
done'

# The menu entry starts the package's launcher, as /usr/bin/infinitary
# does, so a start from the menu turns the sandbox off only where it cannot
# start (docs/linux-packages.md, "The sandbox"). Only the program is judged:
# electron-builder writes the empty argument list as a second space before
# %U.
# shellcheck disable=SC2016 # the shell in the box expands it
MENU_ENTRY='exec="$(grep "^Exec=" /usr/share/applications/infinitary.desktop || true)"
case "$exec" in
  "Exec=/opt/infinitary/resources/launcher/infinitary "*) ;;
  *) echo "the menu entry has ${exec:-no Exec line}, not the launcher" >&2; exit 1 ;;
esac'

# Secrets keeps its keys in the session's secret store, so the Ubuntu
# package recommends one, the Fedora package carries the same as a weak
# dependency and suggests GNOME Keyring, and the Arch recipe lists them as
# optional (docs/linux-packages.md, "A secret store"). The Ubuntu and Fedora
# checks read that metadata, then install the package with
# scripts/linux-store-case.sh, which compares the stores installed before and
# after: with no store it adds GNOME Keyring alone, with KWallet's store or
# KeePassXC's full build it adds none, and with KeePassXC's minimal build,
# which has no Secret Service, it adds GNOME Keyring. The check's own
# container takes the no-store case, so the journey runs on that install;
# each other case gets a throwaway container of the same image.
DEB_STORE='gnome-keyring | kwallet6 | libkf5wallet-bin | keepassxc-full | keepassxc (<< 2.7.7)'
RPM_STORE='(gnome-keyring or kf6-kwallet or keepassxc)'
deb_recommends_store() {
  local recommends
  recommends="$(dpkg-deb -f "$DEB" Recommends)"
  echo "$recommends" > "$EVIDENCE/deb-recommends.txt"
  [[ ", $recommends," == *", $DEB_STORE,"* ]] || fail "the Ubuntu package recommends '$recommends', not '$DEB_STORE'"
}

# A list of words as one sorted line.
words() { tr ' ' '\n' | awk NF | sort | xargs; }

# Judges one store case's output, kept as store-<case>.txt: the store put
# there first must be this system's own package for the case, and before the
# install the stores must be exactly that one and after it that one plus the
# expected additions, so a store already there, one the install took away, a
# missing line or another case's output fails. A case this system does not
# package passes only where it may be missing.
judge_store_case() {
  local case="$1" fixture="$2" adds="$3" may_be_missing="$4" out="$EVIDENCE/store-$1.txt" field store before after
  if grep -qx unavailable "$out"; then
    [[ "$may_be_missing" == yes ]] || fail "this system packages no store for the $case case"
    return
  fi
  for field in store before after; do
    [[ "$(grep -c "^$field: " "$out")" == 1 ]] || fail "the $case case's output has no single $field line"
  done
  store="$(sed -n 's/^store: //p' "$out" | words)"
  before="$(sed -n 's/^before: //p' "$out" | words)"
  after="$(sed -n 's/^after: //p' "$out" | words)"
  [[ "$store" == "$fixture" ]] || fail "the $case case put '$store' there first, not '$fixture'"
  [[ "$before" == "$fixture" ]] || fail "with $case, the stores before the install were '$before', not '$fixture'"
  [[ "$after" == "$(echo "$fixture $adds" | words)" ]] || fail "with $case, the stores after the install were '$after', not '$(echo "$fixture $adds" | words)'"
}

store_case() {
  local package="$1" case="$2"
  docker run --rm -e "UBUNTU_MIRRORS=$UBUNTU_MIRRORS" "${SHARED_APT[@]}" -v "$WORKSPACE:$WORKSPACE:ro" -v "$PACKAGES:$PACKAGES:ro" "$IMAGE" \
    "$WORKSPACE/scripts/linux-store-case.sh" "$package" "$case" | tee "$EVIDENCE/store-$case.txt"
}

# As a person, never root: Chromium refuses to run as root with its sandbox on.
journey_in_box() {
  docker exec -u "$(id -u):$(id -g)" -w "$WORKSPACE" \
    -e HOME=/tmp/person -e DISPLAY="$DISPLAY" -e CI=1 \
    -e INFINITARY_INSTALLED_APP="$1" -e INFINITARY_INSTALLED_VERSION="$VERSION" \
    -e INFINITARY_INSTALLED_EVIDENCE="$EVIDENCE" -e INFINITARY_INSTALLED_SECRET_POLICY="$SECRET_POLICY" \
    "$NAME" "${JOURNEY[@]}"
}

start_box() {
  sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0 >/dev/null 2>&1 || true
  docker run -d --name "$NAME" --privileged --network host --ipc host -e "UBUNTU_MIRRORS=$UBUNTU_MIRRORS" \
    "${SHARED_APT[@]}" -v /tmp/.X11-unix:/tmp/.X11-unix \
    -v "$WORKSPACE:$WORKSPACE" -v "$PACKAGES:$PACKAGES:ro" -v "$EVIDENCE:$EVIDENCE" \
    -v "$NODE_DIR:$NODE_DIR:ro" \
    "$IMAGE" sleep infinity >/dev/null
  in_box "mkdir -p /tmp/person && chown $(id -u):$(id -g) /tmp/person"
  in_box "cat /etc/os-release" | tee "$EVIDENCE/os-release.txt"
}

# Chromium aborts before any of the app's code runs where it can make
# neither its namespaces nor its setuid helper's, as in a container with
# Docker's defaults: its seccomp filter refuses user namespaces and its root
# lacks CAP_SYS_ADMIN. There the package's command starts the app without
# the sandbox, and the app says so (docs/linux-packages.md, "The sandbox").
# The installed box, copied as an image, runs once more that way, as the
# person: --version must answer with the package's version, which the
# launcher gives before Chromium starts, and a run must say its sandbox is
# off and reach its running line. Only what comes before the run's stop
# line is judged.
#
# The run is told to stop as the app's own service and stop request tell it
# (KillMode=mixed, requestRunStop): by a signal to its process alone, hence
# timeout's --foreground. timeout's default signals the whole process group,
# so Chromium's zygote dies at the same moment the app starts to stop, the
# GPU process cannot start again, and Chromium aborts with "GPU process
# isn't usable", sometimes before the app writes its stop line, where it
# reads as an abort at start.
SANDBOX_OFF_WORDS="Infinitary cannot turn its sandbox on here."
RUNNING_WORDS="Infinitary is running here with no window, started by a command."
judge_container_without_sandbox() {
  local out="$1" before_stop
  grep -qx "unshare: none" "$out" || fail "the container with Docker's defaults made a user namespace, so it checks nothing"
  ! grep -qx "version exit: 133" "$out" || fail "infinitary --version aborted in a container with Docker's defaults: $(grep -m1 FATAL "$out")"
  grep -qx "version exit: 0" "$out" || fail "infinitary --version did not exit 0"
  grep -qxF "Infinitary $VERSION" "$out" || fail "infinitary --version did not answer Infinitary $VERSION"
  before_stop="$(sed '/^Infinitary stopped\.$/q' "$out")"
  ! grep -q "FATAL" <<< "$before_stop" || fail "Chromium aborted in a container with Docker's defaults: $(grep -m1 FATAL <<< "$before_stop")"
  grep -qxF "$SANDBOX_OFF_WORDS" <<< "$before_stop" || fail "the run in a container with Docker's defaults did not say its sandbox is off"
  grep -qxF "$RUNNING_WORDS" <<< "$before_stop" || fail "the run in a container with Docker's defaults did not start"
}
container_without_sandbox() {
  local snapshot="$NAME-defaults" out="$EVIDENCE/container-without-sandbox.txt"
  docker commit "$NAME" "$snapshot" >/dev/null
  # shellcheck disable=SC2016 # the shell in the container expands it
  docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp/person "$snapshot" bash -c '
    cd /tmp/person
    if unshare -Ur true 2>/dev/null; then echo "unshare: a user namespace"; else echo "unshare: none"; fi
    stat -c "helper: %a %U" /opt/infinitary/chrome-sandbox
    timeout 60 infinitary --version > version.log 2>&1; echo "version exit: $?"; cat version.log
    timeout --foreground --kill-after=30 30 infinitary run > run.log 2>&1; echo "run exit: $?"; cat run.log' | tee "$out" || true
  docker rmi -f "$snapshot" >/dev/null
  judge_container_without_sandbox "$out"
}

case "$SYSTEM" in
  ubuntu-host)
    deb_recommends_store
    "$WORKSPACE/scripts/apt-install.sh" "$DEB"
    [[ -f /etc/apparmor.d/infinitary ]] || fail "the package loaded no AppArmor profile"
    bash -euo pipefail -c "$OLD_PATH" || fail "the package left no link at Firstmate 3000's program path"
    bash -euo pipefail -c "$MENU_ENTRY" || fail "the menu entry does not start the package's launcher"
    cat /etc/os-release > "$EVIDENCE/os-release.txt"
    INFINITARY_INSTALLED_APP=/usr/bin/infinitary INFINITARY_INSTALLED_VERSION="$VERSION" \
      INFINITARY_INSTALLED_EVIDENCE="$EVIDENCE" INFINITARY_INSTALLED_SECRET_POLICY="$SECRET_POLICY" \
      CI=1 "${JOURNEY[@]}"
    ;;
  ubuntu)
    start_box
    deb_recommends_store
    in_box "'$WORKSPACE/scripts/linux-store-case.sh' '$DEB' none" | tee "$EVIDENCE/store-none.txt"
    judge_store_case none "" gnome-keyring no
    in_box "$OLD_PATH" || fail "the package left no link at Firstmate 3000's program path"
    in_box "$MENU_ENTRY" || fail "the menu entry does not start the package's launcher"
    # Only Ubuntu 24.04 keeps KeePassXC whole and KWallet at version 5; every
    # later release splits KeePassXC and ships kwallet6, so there the minimal
    # build must be installed and judged.
    if grep -qx 'VERSION_ID="24.04"' "$EVIDENCE/os-release.txt"; then
      kwallet=libkf5wallet-bin keepassxc_full=keepassxc minimal_may_be_missing=yes
    else
      kwallet=kwallet6 keepassxc_full=keepassxc-full minimal_may_be_missing=no
    fi
    store_case "$DEB" kwallet
    judge_store_case kwallet "$kwallet" "" no
    store_case "$DEB" keepassxc-full
    judge_store_case keepassxc-full "$keepassxc_full" "" no
    store_case "$DEB" keepassxc-minimal
    judge_store_case keepassxc-minimal keepassxc-minimal gnome-keyring "$minimal_may_be_missing"
    container_without_sandbox
    in_box "command -v git"
    journey_in_box /usr/bin/infinitary
    ;;
  fedora)
    start_box
    RPM="$(one '*.rpm')"
    in_box "rpm -qp --recommends '$RPM'" | tee "$EVIDENCE/rpm-recommends.txt"
    grep -qxF "$RPM_STORE" "$EVIDENCE/rpm-recommends.txt" || fail "the Fedora package does not recommend '$RPM_STORE'"
    in_box "rpm -qp --suggests '$RPM'" | tee "$EVIDENCE/rpm-suggests.txt"
    grep -qx gnome-keyring "$EVIDENCE/rpm-suggests.txt" || fail "the Fedora package does not suggest gnome-keyring"
    in_box "'$WORKSPACE/scripts/linux-store-case.sh' '$RPM' none" | tee "$EVIDENCE/store-none.txt"
    judge_store_case none "" gnome-keyring no
    store_case "$RPM" kwallet
    judge_store_case kwallet kf6-kwallet "" no
    store_case "$RPM" keepassxc-full
    judge_store_case keepassxc-full keepassxc "" no
    in_box "$OLD_PATH" || fail "the package left no link at Firstmate 3000's program path"
    in_box "$MENU_ENTRY" || fail "the menu entry does not start the package's launcher"
    in_box "command -v git"
    journey_in_box /usr/bin/infinitary
    ;;
  opensuse)
    start_box
    RPM="$(one '*.rpm')"
    # openSUSE names some of the package's requirements its own way, such as
    # GBM's libgbm1, so zypper must find every one of them in openSUSE's own
    # repositories. The package carries no signature, which zypper asks about
    # from a local file unless told.
    in_box "zypper --non-interactive --gpg-auto-import-keys refresh"
    in_box "zypper --non-interactive install --allow-unsigned-rpm '$RPM'" | tee "$EVIDENCE/zypper-install.txt"
    in_box "rpm -q infinitary" | tee "$EVIDENCE/rpm-installed.txt"
    in_box "$OLD_PATH" || fail "the package left no link at Firstmate 3000's program path"
    in_box "$MENU_ENTRY" || fail "the menu entry does not start the package's launcher"
    in_box "command -v git"
    journey_in_box /usr/bin/infinitary
    ;;
  arch)
    start_box
    in_box "pacman -Syu --noconfirm --needed base-devel"
    in_box "useradd -m builder && mkdir /tmp/build && cp '$PACKAGES/aur/PKGBUILD' '$DEB' /tmp/build/ && chown -R builder /tmp/build"
    # The recipe is built as a person, with its checksum checked.
    in_box "cd /tmp/build && su builder -c 'makepkg --cleanbuild --nodeps'"
    in_box "pacman -U --noconfirm /tmp/build/*.pkg.tar.*"
    in_box "$MENU_ENTRY" || fail "the menu entry does not start the package's launcher"
    in_box "pacman -Qi \$(pacman -Qq | grep '^infinitary')" | tee "$EVIDENCE/pacman.txt"
    # Each optional dependency's name, in order, from the field and its
    # continuation lines.
    awk '/^Optional Deps/ {on = 1; sub(/^[^:]*: */, "")} on && /^[A-Z]/ && !/^Optional Deps/ {on = 0} on {sub(/^ +/, ""); sub(/:.*/, ""); print}' \
      "$EVIDENCE/pacman.txt" > "$EVIDENCE/arch-optional.txt"
    [[ "$(grep -xE 'gnome-keyring|kwallet|keepassxc' "$EVIDENCE/arch-optional.txt" | xargs)" == "gnome-keyring kwallet keepassxc" ]] \
      || fail "the Arch package's optional dependencies are '$(xargs < "$EVIDENCE/arch-optional.txt")', not gnome-keyring, kwallet and keepassxc in that order"
    in_box "command -v git"
    journey_in_box /usr/bin/infinitary
    ;;
  appimage)
    start_box
    APPIMAGE="$(one '*.AppImage')"
    in_box "dnf install -y gtk3 nss alsa-lib libXScrnSaver libXtst at-spi2-core mesa-libgbm libsecret libnotify xdg-utils util-linux"
    # The screen tools come from the box's own packages, as its desktop
    # libraries do, so nothing here downloads from the runner's own mirrors.
    in_box "dnf install -y --setopt=install_weak_deps=False xdotool ImageMagick"
    in_box "! command -v git" || fail "the container already has git"
    in_box "cp '$APPIMAGE' /tmp/person/infinitary.AppImage && chmod 0755 /tmp/person/infinitary.AppImage && chown $(id -u) /tmp/person/infinitary.AppImage"
    # A container has no FUSE: the AppImage's own runtime unpacks and runs it.
    docker exec -d -u "$(id -u):$(id -g)" -e HOME=/tmp/person -e DISPLAY="$DISPLAY" -e APPIMAGE_EXTRACT_AND_RUN=1 \
      "$NAME" bash -c '/tmp/person/infinitary.AppImage > /tmp/person/no-git.log 2>&1; echo $? > /tmp/person/no-git.exit'
    # Only a window on the screen: xdotool matches names without case, and
    # GTK's hidden leader window carries the app's name, "infinitary".
    for _ in $(seq 1 60); do
      on_screen xdotool search --onlyvisible --name '^Infinitary$' >/dev/null 2>&1 && break
      in_box "test -f /tmp/person/no-git.exit" && break
      sleep 1
    done
    WINDOW="$(on_screen xdotool search --onlyvisible --name '^Infinitary$' | head -n 1 || true)"
    if [[ -z "$WINDOW" ]]; then
      in_box "cat /tmp/person/no-git.log" > "$EVIDENCE/no-git.log" 2>/dev/null || true
      cat "$EVIDENCE/no-git.log" >&2 || true
      in_box "test -f /tmp/person/no-git.exit && echo \"no-git exit: \$(cat /tmp/person/no-git.exit)\"" >&2 || true
      fail "no question appeared"
    fi
    sleep 2
    on_screen import -window root "$EVIDENCE/no-git-ask.png"
    # No window manager runs here to give the question the keyboard, so the
    # check presses Quit itself: the left of the two buttons along its foot.
    eval "$(on_screen xdotool getwindowgeometry --shell "$WINDOW")"
    on_screen xdotool mousemove $((X + WIDTH / 4)) $((Y + HEIGHT - 16)) click 1
    for _ in $(seq 1 30); do
      in_box "test -f /tmp/person/no-git.exit" && break
      sleep 1
    done
    in_box "cat /tmp/person/no-git.log" > "$EVIDENCE/no-git.log" || true
    in_box "test -f /tmp/person/no-git.exit" || fail "the AppImage kept running after Quit"
    in_box "test \"\$(cat /tmp/person/no-git.exit)\" = 0" || fail "the AppImage did not quit cleanly"
    in_box "dnf install -y git"
    docker exec -u "$(id -u):$(id -g)" -w "$WORKSPACE" \
      -e HOME=/tmp/person -e DISPLAY="$DISPLAY" -e CI=1 -e APPIMAGE_EXTRACT_AND_RUN=1 \
      -e INFINITARY_INSTALLED_APP=/tmp/person/infinitary.AppImage -e INFINITARY_INSTALLED_VERSION="$VERSION" \
      -e INFINITARY_INSTALLED_EVIDENCE="$EVIDENCE" \
      "$NAME" "${JOURNEY[@]}"
    ;;
  nix)
    sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0 >/dev/null
    mkdir -p "$RUNNER_TEMP/nix"
    cp "$PACKAGES/nix/package.nix" "$DEB" "$RUNNER_TEMP/nix/"
    # Resolve once: the package and its native-module check need the same libc,
    # not this Ubuntu runner's Node with libraries from a newer Nix system.
    NIX_SOURCE="$(nix-instantiate --find-file nixpkgs -I "nixpkgs=$NIXPKGS")"
    (cd "$RUNNER_TEMP/nix" && nix-build --out-link result -I "nixpkgs=$NIX_SOURCE" \
      -E "with import <nixpkgs> {}; callPackage ./package.nix { src = ./$(basename "$DEB"); }")
    NATIVE_NODE="$(nix-build --no-out-link -I "nixpkgs=$NIX_SOURCE" '<nixpkgs>' -A nodejs)/bin/node"
    printf '%s\n' "$NIX_SOURCE" "$NATIVE_NODE" > "$EVIDENCE/nix-native-runtime.txt"
    APP="$(readlink -f "$RUNNER_TEMP/nix/result")/bin/infinitary"
    echo "$APP" > "$EVIDENCE/nix-store-path.txt"
    # The wrapper's git comes from the store, whatever this runner has.
    grep -q '/nix/store/[^/]*-git-[^/]*/bin' "$APP" || fail "the Nix package does not put its git on the search path"
    INFINITARY_INSTALLED_APP="$APP" INFINITARY_INSTALLED_VERSION="$VERSION" \
      INFINITARY_INSTALLED_EVIDENCE="$EVIDENCE" \
      INFINITARY_INSTALLED_SECRET_POLICY="$(dirname "$(dirname "$APP")")/share/polkit-1/actions/$(basename "$SECRET_POLICY")" \
      INFINITARY_INSTALLED_SECRET_MODULE="$(dirname "$(dirname "$APP")")/lib/infinitary/resources/app.asar.unpacked/node_modules/koffi" \
      INFINITARY_INSTALLED_SECRET_NODE="$NATIVE_NODE" \
      CI=1 "${JOURNEY[@]}"
    ;;
  *)
    fail "unknown system '$SYSTEM'"
    ;;
esac
echo "check-linux-package: $SYSTEM passed"
