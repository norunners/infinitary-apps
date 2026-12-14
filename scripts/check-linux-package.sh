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
# The archive's own names also lead to several hosts that can disagree for
# hours after a publication: alpha.150's arm64 Ubuntu 26.04 check read the
# security lists from an updated host and got 404 for a package they named
# from one still serving the morning's lists.
# The main archive holds x64 for every release and arm64 from Ubuntu 26.04 on,
# so these mirrors serve both chips there; an arm64 image before 26.04 fetches
# from Ubuntu Ports, which none of them carries, so it keeps its own sources.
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
UBUNTU_MIRRORS=http://azure.archive.ubuntu.com/ubuntu/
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

package_in_box() { in_box "'$WORKSPACE/scripts/package-check-attempts.sh' 5m $1"; }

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

# A desktop finds the menu entry's icon only in a size folder the system's
# hicolor theme lists in its index.theme: the one 1024px picture the package
# once installed sat in 1024x1024, which no hicolor index lists, so Ubuntu's
# dock and search drew a generic icon (issue #1169). Every picture of the
# icon must sit in a listed folder, and the 48px one, the size the icon theme
# specification asks every application to install, must be there.
# shellcheck disable=SC2016 # the shell in the box expands it
MENU_ICON='icon="$(sed -n "s/^Icon=//p" /usr/share/applications/infinitary.desktop)"
[ -n "$icon" ] || { echo "the menu entry names no icon" >&2; exit 1; }
index=/usr/share/icons/hicolor/index.theme
[ -f "$index" ] || { echo "this system has no hicolor index at $index" >&2; exit 1; }
listed="$(sed -n "s/^Directories=//p" "$index" | tr , "\n")"
pictures="$(cd /usr/share/icons/hicolor && find . -path "*/apps/$icon.*" | sed "s|^\./||" | sort)"
echo "icon: $icon"
echo "pictures: $(echo $pictures)"
[ -n "$pictures" ] || { echo "the package installed no hicolor picture of $icon" >&2; exit 1; }
for picture in $pictures; do
  echo "$listed" | grep -qxF "$(dirname "$picture")" || { echo "$picture sits in a folder the hicolor index does not list" >&2; exit 1; }
done
echo "$pictures" | grep -qxF "48x48/apps/$icon.png" || { echo "the package installed no 48x48 picture of $icon" >&2; exit 1; }'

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

# Updates with no password (docs/linux-packages.md, "Updates with no
# password"): the package's own updater and the command that allows it are
# root's and writable by nobody else; the yes, given as the app gives it
# through pkexec, writes a rule sudo reads that lets that account run the
# updater with its check word or a channel and a version, which the updater
# itself checks, and nothing more, and refuses an account whose name a
# sudoers line cannot hold; Turn off removes the rule with no password;
# installing the package again over itself, as an upgrade does, keeps the
# rule; removing the package removes a rule left on; and, with the
# package installed again and allowed, the updater runs with no password,
# says a version not newer than its own is not newer, refuses a newer version
# the release source does not publish, and installs a published version newer
# than its own that is no longer its channel's newest, as a computer that
# missed one catches up, or, with none, its channel's newest published
# package or says nothing is newer. It installs once: a published package
# replaces this one, and one published before this change has no updater.
# The account is a test one, tester. It runs after the journey, as the
# updater may replace the package with a published one.
UPDATER_DIR=/opt/infinitary/resources/updater
# shellcheck disable=SC2016 # the shell in the box expands it
UPDATER_FILES='for path in '"$UPDATER_DIR"' '"$UPDATER_DIR"'/infinitary-update '"$UPDATER_DIR"'/infinitary-allow-updates; do
  echo "$path $(stat -c "%U:%G %a" "$path")"
done'
# shellcheck disable=SC2016 # the shell in the box expands it
AS_TESTER='updater='"$UPDATER_DIR"'/infinitary-update
allow='"$UPDATER_DIR"'/infinitary-allow-updates
channel=stable; case "$VERSION" in *-alpha.*) channel=alpha ;; esac
id tester >/dev/null 2>&1 || useradd -m tester
uid="$(id -u tester)"
as_tester() { su tester -s /bin/bash -c "$1"; }
# As the app reads the yes: the updater run with its check word through sudo, with no password.
allowed() { as_tester "sudo -n -k $updater check" >/dev/null 2>&1; }
# Whether the rule lets tester run a command, read from sudo without running it.
listed() { as_tester "sudo -n -k -l $1" >/dev/null 2>&1; }
'
# shellcheck disable=SC2016 # the shell in the box expands it
RULE_CHECKS="$AS_TESTER"'
! allowed || { echo "the updater runs with no password before any yes" >&2; exit 1; }
code=0; env PKEXEC_UID=0 "$allow" on || code=$?
[ "$code" = 2 ] || { echo "the yes wrote a rule for root, exit $code" >&2; exit 1; }
code=0; "$allow" on || code=$?
[ "$code" = 2 ] || { echo "the yes wrote a rule for no account, exit $code" >&2; exit 1; }
# An account whose name a sudoers line cannot hold as it is, added for this step alone.
echo "bad,name:x:4242:4242::/nonexistent:/usr/sbin/nologin" >> /etc/passwd
code=0; env PKEXEC_UID=4242 "$allow" on || code=$?
sed -i "/^bad,name:/d" /etc/passwd
[ "$code" = 2 ] || { echo "the yes wrote a rule for an account sudoers cannot name, exit $code" >&2; exit 1; }
! ls /etc/sudoers.d/ | grep -q "^infinitary-bad" || { echo "the yes left a rule for an account sudoers cannot name" >&2; exit 1; }
env PKEXEC_UID="$uid" "$allow" on
echo "rule: $(stat -c "%U:%G %a" /etc/sudoers.d/infinitary-tester)"
visudo -c -q || { echo "visudo refuses the rule" >&2; exit 1; }
allowed || { echo "the rule does not let tester run the updater with its check word" >&2; exit 1; }
listed "$updater $channel 0.0.1" || { echo "the rule does not let tester run the updater with a version" >&2; exit 1; }
! listed "$updater beta 0.0.1" || { echo "the rule lets tester run the updater with another word" >&2; exit 1; }
! listed "$updater" || { echo "the rule lets tester run the updater with any words" >&2; exit 1; }
! listed /bin/sh || { echo "the rule lets tester run another program" >&2; exit 1; }
# sudo passes any words after the channel; the updater itself refuses all but one version.
code=0; as_tester "sudo -n $updater $channel 0.0.1 --base https://elsewhere.invalid/" || code=$?
[ "$code" = 2 ] || { echo "the updater took an added argument, exit $code" >&2; exit 1; }
code=0; "$updater" beta 0.0.1 || code=$?
[ "$code" = 2 ] || { echo "the updater took another word, exit $code" >&2; exit 1; }
as_tester "sudo -n $allow off"
[ ! -e /etc/sudoers.d/infinitary-tester ] || { echo "Turn off left the rule" >&2; exit 1; }
! allowed || { echo "the updater runs with no password after Turn off" >&2; exit 1; }
env PKEXEC_UID="$uid" "$allow" on >/dev/null
echo "rule checks: passed"'
# shellcheck disable=SC2016 # the shell in the box expands it
UPDATER_RUN="$AS_TESTER"'
env PKEXEC_UID="$uid" "$allow" on >/dev/null
# A version not newer than the installed one installs nothing and reads nothing.
code=0; as_tester "sudo -n $updater $channel 0.0.1" > /tmp/updater.log 2>&1 || code=$?
cat /tmp/updater.log; echo "updater exit: $code"
[ "$code" = 3 ] && grep -q "^infinitary:current=" /tmp/updater.log || { echo "the updater did not refuse an older version" >&2; exit 1; }
# A newer version the release source does not publish installs nothing.
code=0; as_tester "sudo -n $updater $channel 999.0.0" > /tmp/updater.log 2>&1 || code=$?
cat /tmp/updater.log; echo "updater exit: $code"
[ "$code" = 6 ] || { echo "the updater did not refuse a version the release source does not publish" >&2; exit 1; }
# The newest version on the channel, read from the release source the updater names.
base="$(sed -n "s/^DOWNLOAD_BASE = \"\(https:[^\"]*\)\"$/\1/p" "$updater")"
# The release source refuses the user agent Python names by default, so each read names this check.
newest="$(python3 -I -c "import json, sys, urllib.request; print(json.load(urllib.request.urlopen(urllib.request.Request(sys.argv[1], headers={\"User-Agent\": \"infinitary-package-check\"}), timeout=60))[\"channels\"][sys.argv[2]][\"version\"])" "${base}feeds/infinitary-builds.json" "$channel")"
[ -n "$newest" ] || { echo "the release source named no newest version" >&2; exit 1; }
# The version the package database holds for infinitary, X.Y.Z with any alpha number after it.
installed_version() { { dpkg-query -W -f="\${Version}" infinitary 2>/dev/null || rpm -q --qf "%{VERSION}" infinitary; } | sed "s/[~-].*//"; }
# A version published before the newest and newer than this package: the newest X.Y.Z or alpha number before it whose package the release published beside its SHA-256.
earlier="$(python3 -I - "$base" "$newest" "$VERSION" <<"PY"
import os, re, sys, urllib.request
base, newest, own = sys.argv[1:]
kind = open("/opt/infinitary/resources/package-type").read().strip()
chip = {"x86_64": "x64", "aarch64": "arm64"}[os.uname().machine]
ending = {("x64", "deb"): "-amd64.deb", ("x64", "rpm"): "-x86_64.rpm", ("arm64", "deb"): "-arm64.deb", ("arm64", "rpm"): "-aarch64.rpm"}[(chip, kind)]
key = lambda v: [int(n) for n in re.findall(r"[0-9]+", v)] + ([] if "-alpha." in v else [1 << 30])
m = re.fullmatch(r"([0-9]+)\.([0-9]+)\.([0-9]+)(?:-alpha\.([0-9]+))?", newest)
x, y, z, n = int(m[1]), int(m[2]), int(m[3]), m[4]
tries = [f"{x}.{y}.{z}-alpha.{a}" for a in range(int(n) - 1, max(int(n) - 20, -1), -1)] if n else [f"{x}.{y}.{p}" for p in range(z - 1, max(z - 20, -1), -1)]
for version in tries:
    if key(version) <= key(own):
        break
    name = f"infinitary-{version}-linux{ending}"
    try:
        urllib.request.urlopen(urllib.request.Request(f"{base}releases/v{version}/{name}.sha256", headers={"User-Agent": "infinitary-package-check"}), timeout=60).read()
    except Exception:
        continue
    print(version)
    break
PY
)"
if [ -n "$earlier" ]; then
  code=0; as_tester "sudo -n $updater $channel $earlier" > /tmp/updater.log 2>&1 || code=$?
  cat /tmp/updater.log; echo "updater exit: $code"
  [ "$code" = 0 ] && grep -qx "infinitary:installed=$earlier" /tmp/updater.log || { echo "the updater did not install $earlier, which its channel no longer names as newest" >&2; exit 1; }
  echo "package database: $(installed_version)"
  [ "$(installed_version)" = "${earlier%%-*}" ] || { echo "the package database does not hold $earlier" >&2; exit 1; }
  echo "catch-up to $earlier: passed"
else
  # With no such version, the newest on the channel, which the same route installs.
  echo "no published version between $VERSION and $newest to catch up to"
  code=0; as_tester "sudo -n $updater $channel $newest" > /tmp/updater.log 2>&1 || code=$?
  cat /tmp/updater.log; echo "updater exit: $code"
  case "$code" in
    0) grep -qx "infinitary:installed=$newest" /tmp/updater.log && echo "package database: $(installed_version)" ;;
    3) grep -q "^infinitary:current=" /tmp/updater.log ;;
    *) echo "the updater neither installed nor found nothing newer" >&2; exit 1 ;;
  esac
fi
echo "updater run: passed"'
password_free() {
  local remove="$1" reinstall="$2" upgrade="$3" files="$EVIDENCE/updater-files.txt" out="$EVIDENCE/password-free.txt"
  in_box "$UPDATER_FILES" | tee "$files"
  [[ "$(grep -c ' root:root 755$' "$files")" == 3 ]] || fail "the updater's files are not root's alone with mode 755"
  in_box "export VERSION='$VERSION'; $RULE_CHECKS" | tee "$out" || fail "updates with no password did not hold: $(tail -n 1 "$out")"
  grep -qx 'rule: root:root 440' "$out" || fail "the rule is not root's with mode 440"
  package_in_box "$upgrade" >/dev/null || fail "the package did not install over itself"
  in_box '[ -e /etc/sudoers.d/infinitary-tester ] && visudo -c -q' || fail "installing the package over itself took the rule"
  echo "upgrade kept the rule: passed" | tee -a "$out"
  package_in_box "$remove" >/dev/null || fail "the package did not remove"
  in_box '[ ! -e /etc/sudoers.d/infinitary-tester ]' || fail "removing the package left the rule"
  echo "removal took the rule: passed" | tee -a "$out"
  package_in_box "$reinstall" >/dev/null || fail "the package did not install again"
  in_box "export VERSION='$VERSION'; $UPDATER_RUN" | tee -a "$out" || fail "the updater did not run with no password: $(tail -n 1 "$out")"
}

case "$SYSTEM" in
  ubuntu-host)
    deb_recommends_store
    "$WORKSPACE/scripts/apt-install.sh" "$DEB"
    [[ -f /etc/apparmor.d/infinitary ]] || fail "the package loaded no AppArmor profile"
    bash -euo pipefail -c "$OLD_PATH" || fail "the package left no link at Firstmate 3000's program path"
    bash -euo pipefail -c "$MENU_ENTRY" || fail "the menu entry does not start the package's launcher"
    bash -euo pipefail -c "$MENU_ICON" | tee "$EVIDENCE/menu-icon.txt" || fail "a desktop finds no picture of the menu entry's icon"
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
    in_box "$MENU_ICON" | tee "$EVIDENCE/menu-icon.txt" || fail "a desktop finds no picture of the menu entry's icon"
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
    package_in_box "apt-get install -y --no-install-recommends sudo"
    password_free "apt-get remove -y infinitary" "apt-get install -y '$DEB'" "dpkg -i '$DEB'"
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
    in_box "$MENU_ICON" | tee "$EVIDENCE/menu-icon.txt" || fail "a desktop finds no picture of the menu entry's icon"
    in_box "command -v git"
    journey_in_box /usr/bin/infinitary
    package_in_box "dnf install -y sudo shadow-utils util-linux"
    password_free "dnf remove -y infinitary" "dnf install -y '$RPM'" "rpm -U --replacepkgs --nosignature '$RPM'"
    ;;
  opensuse)
    start_box
    RPM="$(one '*.rpm')"
    # openSUSE names some of the package's requirements its own way, such as
    # GBM's libgbm1, so zypper must find every one of them in openSUSE's own
    # repositories. The package carries no signature, which zypper asks about
    # from a local file unless told.
    package_in_box "zypper --non-interactive --gpg-auto-import-keys refresh"
    package_in_box "zypper --non-interactive install --allow-unsigned-rpm '$RPM'" | tee "$EVIDENCE/zypper-install.txt"
    in_box "rpm -q infinitary" | tee "$EVIDENCE/rpm-installed.txt"
    in_box "$OLD_PATH" || fail "the package left no link at Firstmate 3000's program path"
    in_box "$MENU_ENTRY" || fail "the menu entry does not start the package's launcher"
    in_box "$MENU_ICON" | tee "$EVIDENCE/menu-icon.txt" || fail "a desktop finds no picture of the menu entry's icon"
    in_box "command -v git"
    journey_in_box /usr/bin/infinitary
    ;;
  arch)
    start_box
    package_in_box "pacman -Syu --noconfirm --needed base-devel"
    in_box "useradd -m builder && mkdir /tmp/build && cp '$PACKAGES/aur/PKGBUILD' '$DEB' /tmp/build/ && chown -R builder /tmp/build"
    # The recipe is built as a person, with its checksum checked.
    in_box "cd /tmp/build && su builder -c 'makepkg --cleanbuild --nodeps'"
    package_in_box "pacman -U --noconfirm /tmp/build/*.pkg.tar.*"
    in_box "$MENU_ENTRY" || fail "the menu entry does not start the package's launcher"
    in_box "$MENU_ICON" | tee "$EVIDENCE/menu-icon.txt" || fail "a desktop finds no picture of the menu entry's icon"
    arch_packages="$(package_in_box 'pacman -Qq' | grep '^infinitary' | sort -u)"
    mapfile -t arch_names <<< "$arch_packages"
    package_in_box "pacman -Qi $(printf '%q ' "${arch_names[@]}")" | tee "$EVIDENCE/pacman.txt"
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
    package_in_box "dnf install -y gtk3 nss alsa-lib libXScrnSaver libXtst at-spi2-core mesa-libgbm libsecret libnotify xdg-utils util-linux"
    # The screen tools come from the box's own packages, as its desktop
    # libraries do, so nothing here downloads from the runner's own mirrors.
    package_in_box "dnf install -y --setopt=install_weak_deps=False xdotool ImageMagick"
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
    package_in_box "dnf install -y git"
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
