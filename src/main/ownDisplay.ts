import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { setWorkDisplay } from "@core/helper/workDisplay";
import { hostEnv } from "@core/hostEnv";
import { findOnPath } from "@core/userBin";
import * as m from "@shared/i18n/messages.generated";

/**
 * A display of the work mode's own on Linux (docs/helper.md, "No screen
 * needed"). Chromium draws the work mode's hidden windows - a card's demo
 * recording played before the card goes home, a task's own browser - only
 * on a display, and Electron ends the work mode when there is none to open:
 * its windowless platform runs the work but crashes at the first window. A
 * computer that runs work in the background has no display: systemd starts
 * it at login, a desktop session or none.
 *
 * So the work mode, given no display of the person's own, starts Xvfb - a
 * display in memory that nobody sees - before Chromium opens one, and draws
 * there. It holds a key of its own that only this user may read, so no other
 * user's program can look at the windows drawn there, and it goes when the
 * work mode does.
 */

/** How long Xvfb may take to say which display it took. */
const XVFB_START_MS = 10_000;

/**
 * How much of what Xvfb writes to its error output a start keeps, in
 * characters: a failing Xvfb names its fatal error last, after however many
 * warnings came before it.
 */
const XVFB_SAID_KEPT = 16_384;

/** The longest line of Xvfb's a person reads. */
const XVFB_SAID_LINE = 300;

const AUTH_FILE = "display.auth";

/** Where Xvfb makes its socket file, a path built into it. */
const X_SOCKET_DIR = "/tmp/.X11-unix";

/** The highest display number an X server takes. */
const LAST_DISPLAY = 65_535;

/**
 * Xvfb on the search path that gave no display: it `ended`, its last words
 * `said` when it wrote any, or it was still starting when the wait ran out.
 */
export type XvfbFailed = { kind: "xvfb-failed"; ended: boolean; said: string | null };

/**
 * How the start went: `started` on a display of its own; `not-needed` on a
 * system other than Linux, or where Chromium chose Wayland; `no-xvfb` with
 * no Xvfb on the search path; `no-free-display` where no display number
 * could be claimed for it; or Xvfb there that would not start.
 */
export type OwnDisplayStart =
  | { kind: "started"; display: string; stop: () => void }
  | { kind: "not-needed" }
  | { kind: "no-xvfb" }
  | { kind: "no-free-display" }
  | XvfbFailed;

/**
 * Starts the display and points this process at it (`DISPLAY`,
 * `XAUTHORITY`). Never on a system other than Linux, or where Chromium chose
 * Wayland, since it chooses once at its start, before this code runs, and
 * would then never open an X display. Electron writes its choice into the
 * command line (`--ozone-platform`): Wayland whenever `XDG_SESSION_TYPE`
 * says `wayland` and no switch names another, whatever display variables
 * there are.
 */
export async function startOwnDisplay(options: {
  platform: string;
  env: NodeJS.ProcessEnv;
  /** Chromium's display system, `app.commandLine.getSwitchValue("ozone-platform")`. */
  chromiumPlatform: string;
  /** The work folder, which keeps the display's key. */
  dataDir: string;
  xvfb?: string;
  /** The folder whose state chooses Xvfb's listeners; Xvfb itself always uses its own. */
  socketDir?: string;
}): Promise<OwnDisplayStart> {
  const { env } = options;
  if (options.platform !== "linux" || options.chromiumPlatform === "wayland")
    return { kind: "not-needed" };
  const xvfb = options.xvfb ?? findOnPath("Xvfb", hostEnv());
  if (!xvfb) return { kind: "no-xvfb" };
  mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
  const auth = join(options.dataDir, AUTH_FILE);
  // A fresh key each start, only this user's to read.
  rmSync(auth, { force: true });
  writeFileSync(auth, xauthority(randomBytes(16)), { mode: 0o600, flag: "wx" });
  const claimed = await claimFreeDisplay();
  if (!claimed) return { kind: "no-free-display" };
  // Xvfb runs under a small keeper in a session of its own, which ends it
  // once this process is gone - its end of the keeper's input closes then -
  // so the display outlives every window Chromium closes on the way out, and
  // Ctrl-C in a terminal reaches the work mode alone. The keeper lets go of
  // Xvfb's error output and display descriptor once Xvfb has them, so both
  // end the moment Xvfb does: a start that fails is known then, not when
  // the wait runs out.
  let keeper: ChildProcess;
  try {
    keeper = spawn(
      "/bin/sh",
      [
        "-c",
        '"$0" "$@" & x=$!; exec 2>/dev/null 3>&-; read -r _; kill "$x" 2>/dev/null; wait "$x"',
        xvfb,
        `:${claimed.number}`,
        "-displayfd",
        "3",
        "-auth",
        auth,
        "-nolisten",
        "tcp",
        ...(socketFileFits(options.socketDir ?? X_SOCKET_DIR) ? [] : ["-nolisten", "unix"]),
        "-screen",
        "0",
        "1920x1080x24",
      ],
      { env: hostEnv(), stdio: ["pipe", "ignore", "pipe", "pipe"], detached: true },
    );
  } catch {
    claimed.release();
    return { kind: "xvfb-failed", ended: true, said: null };
  }
  let output = "";
  const errors = keeper.stderr;
  errors?.setEncoding("utf8");
  errors?.on("data", (chunk: string) => {
    output = (output + chunk).slice(-XVFB_SAID_KEPT);
  });
  const number = await new Promise<string | { ended: boolean }>((resolve) => {
    let told = "";
    const timer = setTimeout(() => resolve({ ended: false }), XVFB_START_MS);
    const settle = (answer: string | { ended: boolean }) => {
      clearTimeout(timer);
      resolve(answer);
    };
    keeper.stdio[3]?.on("data", (chunk: Buffer) => {
      told += String(chunk);
      const line = told.split("\n")[0]?.trim();
      if (told.includes("\n") && line && /^\d+$/.test(line)) settle(line);
    });
    // Only Xvfb holds its error output, so it ends when Xvfb has, with
    // every word it wrote already read.
    errors?.once("end", () => settle({ ended: true }));
    keeper.once("error", () => settle({ ended: true }));
    keeper.once("exit", () => settle({ ended: true }));
  });
  const stop = () => {
    keeper.stdin?.end();
    claimed.release();
  };
  keeper.stdio[3]?.destroy();
  if (typeof number !== "string") {
    stop();
    errors?.destroy();
    return { kind: "xvfb-failed", ended: number.ended, said: lastWords(output) };
  }
  // Read to the end and dropped: an output nobody reads fills, and Xvfb
  // would then stop at its next word.
  errors?.removeAllListeners("data");
  errors?.resume();
  (errors as Socket | null)?.unref();
  keeper.unref();
  const display = `:${number}`;
  const session = {
    ...(env.DISPLAY ? { DISPLAY: env.DISPLAY } : {}),
    ...(env.XAUTHORITY ? { XAUTHORITY: env.XAUTHORITY } : {}),
  };
  env.DISPLAY = display;
  env.XAUTHORITY = auth;
  setWorkDisplay({ display, session });
  return { kind: "started", display, stop };
}

/**
 * The line that says why Xvfb ended: its last one with words, which is the
 * fatal error an X.Org server ends on, or what the system said when it could
 * not run Xvfb at all, such as a library it could not load. Its log marks,
 * "(EE)", go: the server ends on one with nothing after it.
 */
export function lastWords(output: string): string | null {
  const said = output
    .split("\n")
    .map((line) => line.replaceAll("(EE)", "").trim())
    .findLast(Boolean);
  return said ? said.slice(0, XVFB_SAID_LINE) : null;
}

/**
 * What a person reads where Xvfb is on this computer but gave no display
 * (docs/helper.md, "No screen needed"): Xvfb's own last words when it ended
 * with some, since they name what a person can fix.
 */
export function xvfbFailedWords(failed: XvfbFailed): string[] {
  const why = !failed.ended
    ? m.displayXvfbSlow()
    : failed.said
      ? m.displayXvfbSaid({ said: failed.said })
      : m.displayXvfbSilent();
  return [m.displayXvfbFailed(), why, m.displayXvfbFix()];
}

/**
 * Claims the lowest display no X server holds, for Xvfb to start on by name.
 * Left to choose with `-displayfd`, Xvfb skips a display only where its
 * listeners fail to bind, and `-displayfd` also stops it reading or making
 * the display's lock: so where a session's Xwayland holds `:0` by its lock
 * and socket file alone, with no abstract socket - Hyprland's default -
 * Xvfb binds the free abstract name, deletes Xwayland's socket file and
 * binds its own there, and the session's X programs reach Xvfb instead.
 *
 * A display is free here with no live lock, no socket file and a free
 * abstract name. The claim is a lock in the X servers' own format naming this
 * process, made only where none is, so another X server that reads locks
 * and another work mode's Xvfb both leave the display alone; `release`
 * removes it once Xvfb is gone. A work mode keeps no `stop`, and one may be
 * killed while it waits for Xvfb, so its lock outlives it: a lock whose
 * process has ended is taken over, as X servers take one over, unless this
 * user may not remove it. /tmp is sticky, so where two users run work on one
 * computer, one user's stopped work leaves a lock only that user can remove,
 * and the other's skips that display as held. Where no lock can be written
 * at all - a read-only /tmp - Xvfb starts on the free number unclaimed, so
 * its own words say why it cannot run there.
 */
async function claimFreeDisplay(): Promise<{ number: number; release: () => void } | null> {
  for (let number = 0; number <= LAST_DISPLAY; number += 1) {
    const lock = `/tmp/.X${number}-lock`;
    const abandoned = present(lock) && lockAbandoned(lock);
    if ((present(lock) && !abandoned) || present(`${X_SOCKET_DIR}/X${number}`)) continue;
    if (!(await abstractNameFree(`${X_SOCKET_DIR}/X${number}`))) continue;
    if (abandoned && !removed(lock)) continue;
    try {
      writeFileSync(lock, `${String(process.pid).padStart(10)}\n`, { mode: 0o444, flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      return { number, release: () => {} };
    }
    return { number, release: () => rmSync(lock, { force: true }) };
  }
  return null;
}

/**
 * Whether the process a lock names has ended. A lock that names no process
 * readable here, or one this user may not signal, counts as held.
 */
function lockAbandoned(lock: string): boolean {
  let pid: number;
  try {
    pid = Number(readFileSync(lock, "utf8").trim());
  } catch {
    return false;
  }
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** Removes `path`, or answers that this user may not, as with another user's file in /tmp. */
function removed(path: string): boolean {
  try {
    rmSync(path, { force: true });
    return true;
  } catch {
    return false;
  }
}

/** Whether anything, a dangling link included, is at `path`. */
function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Whether no listener holds the abstract socket `name`, the one X clients try first. */
function abstractNameFree(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen({ path: `\0${name}` }, () => probe.close(() => resolve(true)));
  });
}

/**
 * Whether Xvfb can make its socket file in `dir`. On Linux an X server
 * listens twice: on that file, and on an abstract socket of the same name,
 * which X clients - Chromium's among them - try first. Given `-displayfd`,
 * Xvfb refuses every display where either fails, and the file fails where
 * the folder is a link (its library reads it with lstat) or one this user
 * may not write: WSLg, on by default in WSL 2, keeps its own read-only
 * mount there, so Xvfb listens on the abstract socket alone. A missing
 * folder Xvfb makes itself.
 */
function socketFileFits(dir: string): boolean {
  try {
    if (!lstatSync(dir).isDirectory()) return false;
    accessSync(dir, constants.W_OK);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/**
 * One X authority entry that matches any display on this computer
 * (FamilyWild, no address, no display number), holding a fresh
 * MIT-MAGIC-COOKIE-1: the format Xvfb's `-auth` and every X client read.
 */
export function xauthority(cookie: Buffer): Buffer {
  const field = (value: Buffer) => {
    const length = Buffer.alloc(2);
    length.writeUInt16BE(value.length);
    return Buffer.concat([length, value]);
  };
  const family = Buffer.alloc(2);
  family.writeUInt16BE(0xffff);
  return Buffer.concat([
    family,
    field(Buffer.alloc(0)),
    field(Buffer.alloc(0)),
    field(Buffer.from("MIT-MAGIC-COOKIE-1")),
    field(cookie),
  ]);
}
