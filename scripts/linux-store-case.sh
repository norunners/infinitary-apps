#!/bin/bash
# linux-store-case.sh - installs the Ubuntu or Fedora package as root in a
# clean container, with the store a person may already have, and prints the
# secret stores installed before and after (docs/linux-packages.md, "A secret
# store"). scripts/check-linux-package.sh runs it and judges the result.
#
# usage: linux-store-case.sh <package file> <store already there>
#
#   none               no store
#   kwallet            KWallet's store package for this system
#   keepassxc-full     KeePassXC with its Secret Service
#   keepassxc-minimal  KeePassXC without it, where the system splits the two
#
# It prints "unavailable" for a store this system does not package, and
# otherwise three lines: "store: <the package put there first>",
# "before: <stores>" and "after: <stores>". Recommended packages and weak
# dependencies are on for the package, as a person's system has them, and
# off for the store put there first, so the store is the only one before.
#
# UBUNTU_MIRRORS names Ubuntu mirrors, space-separated, which apt then tries
# in that order before the image's own archive (scripts/check-linux-package.sh
# says which and why); an image on Ubuntu Ports keeps its own sources. A
# package list that cannot be downloaded fails the refresh, so an archive that
# does not answer is never read as a store this system does not package.
# Every download goes through scripts/apt-next-mirror.sh, which drops a
# mirror that answers slowly.
#
# UBUNTU_APT names a folder every case of one check shares, the check's own
# container and each throwaway one: apt keeps its package lists and the
# packages it downloads there, and the first case writes the mirror list
# there too, so a later case downloads only what an earlier one did not and
# starts from the mirror an earlier one moved on to.
set -euo pipefail

PACKAGE="$1"
HAVE="$2"
STORES="gnome-keyring kwallet6 libkf5wallet-bin kf6-kwallet keepassxc keepassxc-full keepassxc-minimal"

if command -v apt-get >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  apt_folder="${UBUNTU_APT:-/var/cache/infinitary-apt}"
  mkdir -p "$apt_folder/archives/partial" "$apt_folder/lists/partial"
  # The image's own clean-up deletes each downloaded package after the
  # install, which would leave the next case nothing to reuse.
  rm -f /etc/apt/apt.conf.d/docker-clean
  printf 'Dir::Cache::Archives "%s/archives/";\nDir::State::Lists "%s/lists/";\n' "$apt_folder" "$apt_folder" \
    > /etc/apt/apt.conf.d/90-infinitary-check
  sources=/etc/apt/sources.list.d/ubuntu.sources
  # The mirrors carry Ubuntu's main archive, not Ubuntu Ports, whose
  # architectures an image naming it, such as arm64 before 26.04, needs.
  if [[ -n "${UBUNTU_MIRRORS:-}" && -f "$sources" ]] && ! grep -q '^URIs:.*/ubuntu-ports' "$sources"; then
    if [[ ! -s "$apt_folder/mirrors.txt" ]]; then
      read -ra mirrors <<<"$UBUNTU_MIRRORS"
      read -ra own <<<"$(sed -n 's/^URIs: *//p' "$sources" | xargs)"
      # apt's mirror method tries mirrors of equal priority in a random order,
      # so each line takes its own.
      printf '%s\n' "${mirrors[@]}" "${own[@]}" \
        | awk '!seen[$0]++ { printf "%s\tpriority:%d\n", $0, ++n }' > "$apt_folder/mirrors.txt"
    fi
    sed -i "s|^URIs: .*|URIs: mirror+file:$apt_folder/mirrors.txt|" "$sources"
  fi
  fetch() { "$(dirname "${BASH_SOURCE[0]}")/apt-next-mirror.sh" "$apt_folder" "$@"; }
  fetch update -qq --error-on=any
  packaged() { apt-cache show --no-all-versions "$1" >/dev/null 2>&1; }
  installed() { [[ "$(dpkg-query -W -f='${db:Status-Abbrev}' "$1" 2>/dev/null)" == ii* ]]; }
  put_there() {
    fetch install -y --download-only --no-install-recommends "$1"
    apt-get install -y --no-install-recommends "$1"
  }
  install_package() {
    fetch install -y --download-only "$PACKAGE"
    apt-get install -y "$PACKAGE"
  }
  case "$HAVE" in
    kwallet) choices="kwallet6 libkf5wallet-bin" ;;
    keepassxc-full) choices="keepassxc-full keepassxc" ;;
    keepassxc-minimal) choices="keepassxc-minimal" ;;
    *) choices="" ;;
  esac
else
  bounded_dnf() { "$(dirname "${BASH_SOURCE[0]}")/package-check-attempts.sh" 5m dnf "$@"; }
  bounded_dnf -q makecache >&2
  packaged() {
    local packages
    packages="$(bounded_dnf -q repoquery --available "$1")" || exit "$?"
    [[ -n "$packages" ]]
  }
  installed() { rpm -q "$1" >/dev/null 2>&1; }
  put_there() { bounded_dnf install -y --setopt=install_weak_deps=False "$1"; }
  install_package() { bounded_dnf install -y --setopt=install_weak_deps=True "$PACKAGE"; }
  case "$HAVE" in
    kwallet) choices="kf6-kwallet" ;;
    keepassxc-full) choices="keepassxc" ;;
    *) choices="" ;;
  esac
fi

stores() {
  local found=() name
  for name in $STORES; do
    if installed "$name"; then found+=("$name"); fi
  done
  echo "${found[*]}"
}

store=""
if [[ "$HAVE" != none ]]; then
  for choice in $choices; do
    if packaged "$choice"; then store="$choice"; break; fi
  done
  if [[ -z "$store" ]]; then
    echo "unavailable"
    exit 0
  fi
  put_there "$store" >&2
fi
before="$(stores)"
install_package >&2
after="$(stores)"
echo "store: $store"
echo "before: $before"
echo "after: $after"
