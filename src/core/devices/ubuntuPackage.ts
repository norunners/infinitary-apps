import type { Writable } from "node:stream";
import { LINGER_OFF_LINE, rootInstallScript, STAGE_KEPT_LINE } from "../update/rootInstall";

/**
 * Adding an Ubuntu 24.04 or 26.04 computer by its address (docs/devices.md,
 * "The Ubuntu package"): the look reads the release, whether that account
 * may install software, and the installed package's version. A missing or
 * different package is installed from the tap's deb, with that account's
 * password on `sudo -S`'s input, never as an argument, and linger is turned
 * on in the same step where systemd runs. The work then runs from the
 * package at `/opt/infinitary`, which already loads its AppArmor profile, so
 * Ubuntu's limit stays on. Other Linux systems keep the AppImage.
 */

/** Releases whose address setup installs the Ubuntu package. */
export const UBUNTU_PACKAGE_RELEASES = ["24.04", "26.04"] as const;

export const UBUNTU_PACKAGE_BIN = "/opt/infinitary/infinitary";

/**
 * Where Firstmate 3000's Ubuntu package put its program. Infinitary's
 * package replaces that package and leaves this path as a link to its own
 * program (docs/linux-packages.md, "The old program path").
 */
export const FIRSTMATE_PACKAGE_BIN = "/opt/firstmate-3000/firstmate-3000";

/** What `sudo -n true` found: install with no password, a password, or not at all. */
export type SudoRight = "free" | "password" | "no";

/**
 * What `sudo -n` says when it would run the command once given the
 * account's password: classic sudo's words, then sudo-rs's. Anything else
 * is no right to install: sudo-rs refuses an account it lets run nothing
 * before it asks anything ("I'm sorry … I'm afraid I can't do that"), while
 * classic sudo asks that account too and refuses it after the password.
 */
// i18n-exempt: sudo's own words, matched in its output, never shown to a person
const SUDO_ASKS_PASSWORD = [
  "a password is required",
  "interactive authentication is required",
] as const;

/** `SUDO_ASKS_PASSWORD` as one shell `case` pattern. */
export const SUDO_ASKS_PASSWORD_CASE = SUDO_ASKS_PASSWORD.map((words) => `*"${words}"*`).join("|");

/**
 * Whether the package there is this computer's version. A deb writes a
 * prerelease hyphen as `~`, and may add a numeric revision.
 */
export function packageVersionsMatch(installed: string, app: string): boolean {
  if (!installed || !app) return false;
  const norm = (value: string) =>
    value
      .trim()
      .replace(/^[0-9]+:/, "")
      .replace(/-\d+$/, "")
      .replace(/-/g, "~");
  return norm(installed) === norm(app);
}

export function ubuntuPackageRelease(look: {
  distro?: string | undefined;
  release?: string | undefined;
}): (typeof UBUNTU_PACKAGE_RELEASES)[number] | null {
  if (look.distro !== "ubuntu") return null;
  const release = look.release ?? "";
  return (UBUNTU_PACKAGE_RELEASES as readonly string[]).includes(release)
    ? (release as (typeof UBUNTU_PACKAGE_RELEASES)[number])
    : null;
}

/**
 * What an Ubuntu package computer still needs before the work starts:
 * nothing when the package already matches, an install when this account
 * may, a password when `sudo` will ask, or a refusal when it may not.
 */
export function ubuntuInstallNeed(
  look: { sudo?: SudoRight | undefined; pkg?: string | undefined },
  appVersion: string,
): "ready" | "install" | "ask" | "refused" {
  if (packageVersionsMatch(look.pkg ?? "", appVersion)) return "ready";
  if (look.sudo === "free") return "install";
  if (look.sudo === "password") return "ask";
  return "refused";
}

/**
 * Look lines for every Linux computer: the distro and release, the installed
 * `infinitary` deb version, and whether this account may install
 * software. Each line is one shell line, so the look can indent it.
 */
export const UBUNTU_PROBE_LINES: readonly string[] = [
  "if [ -r /etc/os-release ]; then",
  "  ID=\"$(sed -n 's/^ID=//p' /etc/os-release | head -n 1 | tr -d '\"')\"",
  "  VER=\"$(sed -n 's/^VERSION_ID=//p' /etc/os-release | head -n 1 | tr -d '\"')\"",
  "  printf 'infinitary:distro=%s\\n' \"$ID\"",
  "  printf 'infinitary:release=%s\\n' \"$VER\"",
  "fi",
  "if command -v dpkg-query >/dev/null 2>&1; then",
  "  PKG=\"$(dpkg-query -W -f '${Version}' infinitary 2>/dev/null || true)\"",
  "  printf 'infinitary:pkg=%s\\n' \"$PKG\"",
  "fi",
  "if sudo -n true >/dev/null 2>&1; then",
  "  printf 'infinitary:sudo=free\\n'",
  "else",
  '  MSG="$(sudo -n true 2>&1 || true)"',
  '  case "$MSG" in',
  `    ${SUDO_ASKS_PASSWORD_CASE}) printf 'infinitary:sudo=password\\n' ;;`,
  "    *) printf 'infinitary:sudo=no\\n' ;;",
  "  esac",
  "fi",
];

/**
 * Finds the copy the work runs from. On Ubuntu 24.04 and 26.04 the package's
 * own program wins, so removing the computer does not need an AppImage kept
 * there; a computer still on Firstmate 3000's package runs from its program
 * until it takes Infinitary's. Anywhere else, the AppImage kept in the work
 * folder, as before.
 */
export const UBUNTU_KEPT_LINES: readonly string[] = [
  'U=""',
  `for u in ${UBUNTU_PACKAGE_BIN} ${FIRSTMATE_PACKAGE_BIN}; do if [ -x "$u" ]; then U="$u"; break; fi; done`,
  'if [ -n "$U" ] && [ -r /etc/os-release ]; then',
  "  ID=\"$(sed -n 's/^ID=//p' /etc/os-release | head -n 1 | tr -d '\"')\"",
  "  VER=\"$(sed -n 's/^VERSION_ID=//p' /etc/os-release | head -n 1 | tr -d '\"')\"",
  '  if [ "$ID" = ubuntu ] && { [ "$VER" = 24.04 ] || [ "$VER" = 26.04 ]; }; then B="$U"; X="$B"; fi',
  "fi",
  'if [ -z "${B:-}" ]; then',
  '  for b in "$D"/app/*.AppImage; do B="$b"; break; done',
  '  [ -f "$B" ] || B=""',
  '  X="$B"',
  "fi",
];

/**
 * What root runs, with `$1` the deb and `$2` its SHA-256: the one root
 * install (`rootInstallScript`), which for a computer that runs work also
 * turns on linger for the account that asked and deletes the deb, so the
 * home names the sudo line once the work joined where linger failed
 * (`LINGER_OFF_LINE`).
 */
export const INSTALL_AS_ROOT = rootInstallScript({ work: true });

export function lingerOff(stdout: string): boolean {
  return stdout.split("\n").some((line) => line.trim() === LINGER_OFF_LINE);
}

/**
 * The prompt `sudo -S` writes before each password it reads: this app's own,
 * so sudo asking again is known in any language. sudo is given it as
 * `SUDO_PROMPT_ARGUMENT`, whose `%%` it writes as `%`, so SSH's own note of
 * the command it sent never reads as a prompt.
 */
export const SUDO_PROMPT = "infinitary%password:";
const SUDO_PROMPT_ARGUMENT = "infinitary%%password:";

/** What `STAGE_AS_ROOT` says once sudo let it run, before anything is sent. */
export const STAGE_READY_LINE = "infinitary:ready";
/** What this computer writes before the deb's bytes: anything before it is skipped. */
export const STAGE_DEB_LINE = "infinitary:deb";
/** What `STAGE_AS_ROOT` says once the deb arrived whole. */
export const STAGE_RECEIVED_LINE = "infinitary:received";
/** What this computer writes once the install is still needed; anything else, or the input's end, lets it go. */
export const STAGE_INSTALL_LINE = "install";

/**
 * What root runs to receive the deb on its input, `$1` bytes with `$2` its
 * SHA-256, and install it with `$3`, `INSTALL_AS_ROOT`. The deb is kept only
 * in a folder this script makes under `/tmp`, which only root may change and
 * which it removes on exit however it ends, so an install that does not go
 * ahead leaves nothing behind and the account's own files are never read,
 * written or deleted. It says `STAGE_READY_LINE` once sudo let it run, so no
 * byte of the deb is ever read as a password; a password line sudo did not
 * read is skipped up to `STAGE_DEB_LINE`. Once the deb arrived whole it says
 * `STAGE_RECEIVED_LINE` and installs only on `STAGE_INSTALL_LINE`.
 * Exit 4: it did not arrive whole; exit 6: it was let go. A folder it could
 * not remove is said with `STAGE_KEPT_LINE`, whatever its exit, so the
 * install's own outcome stands.
 */
// i18n-exempt: a shell script run on that computer, never shown to a person.
export const STAGE_AS_ROOT = [
  "set -eu",
  'size="$1"',
  'sum="$2"',
  'd="$(mktemp -d /tmp/infinitary-stage-XXXXXX)"',
  `trap 'rm -rf "$d" || printf "%s\\n" ${STAGE_KEPT_LINE}' EXIT`,
  "trap 'exit 1' HUP INT TERM",
  `printf '%s\\n' ${STAGE_READY_LINE}`,
  'line=""',
  `while IFS= read -r line; do if [ "$line" = ${STAGE_DEB_LINE} ]; then break; fi; done`,
  `[ "$line" = ${STAGE_DEB_LINE} ] || exit 6`,
  'deb="$d/infinitary.deb"',
  'head -c "$size" > "$deb"',
  'printf \'%s  %s\\n\' "$sum" "$deb" | sha256sum -c --status || exit 4',
  `printf '%s\\n' ${STAGE_RECEIVED_LINE}`,
  "IFS= read -r go || exit 6",
  `[ "$go" = ${STAGE_INSTALL_LINE} ] || exit 6`,
  '/bin/sh -c "$3" firstmate "$deb" "$sum"',
].join("\n");

/**
 * The command root runs to receive and install a deb of `size` bytes. A
 * password, when one is needed, is `sudo -S`'s input, never a word of this
 * command.
 */
export function sudoStageCommand(
  size: number,
  sha256: string,
  needsPassword: boolean,
): readonly string[] {
  const sudo = needsPassword
    ? ["sudo", "-S", "-p", SUDO_PROMPT_ARGUMENT, "--"]
    : ["sudo", "-n", "--"];
  return [
    ...sudo,
    "/bin/sh",
    "-c",
    STAGE_AS_ROOT,
    "firstmate",
    String(size),
    sha256,
    INSTALL_AS_ROOT,
  ];
}

/**
 * Starts the installed package's join. The home writes one line, the link,
 * and this pipes it to the package. No copy is kept in the work folder.
 * The captain agreed on the home (`--agreed`), so nobody there is asked:
 * with no copy the home sent, the join would ask its input, which holds
 * only the link, and decline.
 */
export const PACKAGE_SETUP = [
  'R="$(mktemp -d /tmp/infinitary-r-XXXXXX)" || exit 3',
  "trap 'rm -rf \"$R\"' EXIT",
  "trap 'exit 5' HUP INT TERM",
  "printf 'infinitary:socket=%s\\n' \"$R/s\"",
  "IFS= read -r L || exit 5",
  `[ -x ${UBUNTU_PACKAGE_BIN} ] || exit 4`,
  `printf '%s\\n' "$L" | ${UBUNTU_PACKAGE_BIN} work join --from-home --agreed`,
].join("\n");

/** sudo's own note that the password did not work. Nothing else is read as that. */
export function sudoRejected(stderr: string): boolean {
  return /sorry, try again|incorrect password|no password was provided/i.test(stderr);
}

/**
 * Writes the password and a newline to `sudo -S`'s input, then zeroes the
 * copy. The password is not an argument and is not logged.
 */
export function writeSecret(password: Buffer, sink: Writable): Promise<void> {
  const once = Buffer.concat([password, Buffer.from("\n")]);
  return new Promise((resolve, reject) => {
    sink.write(once, (error) => {
      once.fill(0);
      if (error) reject(error);
      else resolve();
    });
  });
}
