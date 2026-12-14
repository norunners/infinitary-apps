/**
 * The one script root runs to install this app's system package, the
 * home's own update (./linuxInstall.ts, under pkexec) and a computer that
 * runs work alike (../devices/ubuntuPackage.ts, under sudo), with `$1` the
 * package, `$2` its SHA-256 and `$3` its kind, `deb` unless named, or
 * `rpm`. It copies the package into a folder only root may change, checks
 * that copy and hands it to the system's own installer, which brings
 * anything the package depends on: what it was given may change after it
 * is checked, but never the checked copy the installer reads. Root's copy
 * is removed on exit, a failed check or install included. An rpm goes to
 * dnf, or to zypper where there is no dnf, as on openSUSE; only a system
 * with neither falls back to rpm itself, which fetches nothing.
 */

/** What root's steps say, on their way out, when they could not remove what they made or were given. */
export const STAGE_KEPT_LINE = "infinitary:kept";

/** What the install says when it could not turn on linger, on a line of its own. */
export const LINGER_OFF_LINE = "infinitary:linger=off";

/** What the install exits with when root's own copy did not match its SHA-256. */
export const ROOT_INSTALL_MISMATCH = 65;

/** What the install exits with for a kind it does not install. */
const UNKNOWN_KIND = 64;

/**
 * The script. For a computer that runs work (`work`), it also turns on
 * linger for the account that asked, so its work keeps running after they
 * log out, and deletes what it was given. Where systemd does not run, as in
 * a container or WSL without it, linger fails and the install still stands:
 * the step says `LINGER_OFF_LINE`. A file or folder it could not remove is
 * said with `STAGE_KEPT_LINE` and never changes its exit, so the install's
 * own outcome stands. No password is in it.
 */
export function rootInstallScript(options: { work: boolean }): string {
  // i18n-exempt: a shell script root runs, never shown to a person.
  return [
    "set -eu",
    'src="$1"',
    'sum="$2"',
    'kind="${3:-deb}"',
    'd="$(mktemp -d /tmp/infinitary-install-XXXXXX)"',
    `trap 'rm -rf "$d" || printf "%s\\n" ${STAGE_KEPT_LINE}' EXIT`,
    "trap 'exit 1' HUP INT TERM",
    'pkg="$d/infinitary.$kind"',
    'cp -- "$src" "$pkg"',
    // The file's mode is set before the folder opens, whatever the umask, and
    // the folder opens only once its copy matched: the source could name a
    // file only root may read.
    'chmod 644 "$pkg"',
    `printf '%s  %s\\n' "$sum" "$pkg" | sha256sum -c --status || exit ${ROOT_INSTALL_MISMATCH}`,
    // Root owns both; the installer's unprivileged reader may now read, but nobody else may write.
    'chmod 755 "$d"',
    "export DEBIAN_FRONTEND=noninteractive",
    'case "$kind" in',
    "  deb)",
    "    if command -v apt-get >/dev/null 2>&1; then",
    '      apt-get install -y --allow-downgrades "$pkg"',
    "    else",
    '      dpkg -i "$pkg"',
    "    fi ;;",
    "  rpm)",
    "    if command -v dnf >/dev/null 2>&1; then",
    '      dnf install -y "$pkg"',
    // openSUSE has no dnf. The published package carries no signature, which
    // zypper refuses from a local file unless told; it checks every package
    // it fetches from the system's repositories as always. zypper's 102, 103
    // and 106 say it installed and something else needs attention: a
    // restart, zypper's own update or a repository it skipped.
    "    elif command -v zypper >/dev/null 2>&1; then",
    '      zypper --non-interactive install --oldpackage --allow-unsigned-rpm "$pkg" ||',
    '        { z=$?; case "$z" in 102|103|106) ;; *) exit "$z" ;; esac; }',
    "    else",
    '      rpm -U --oldpackage "$pkg"',
    "    fi ;;",
    `  *) exit ${UNKNOWN_KIND} ;;`,
    "esac",
    ...(options.work
      ? [
          'user="${SUDO_USER:-$USER}"',
          `loginctl enable-linger "$user" 2>/dev/null || printf '%s\\n' ${LINGER_OFF_LINE}`,
          `rm -f "$src" || printf '%s\\n' ${STAGE_KEPT_LINE}`,
        ]
      : []),
  ].join("\n");
}
