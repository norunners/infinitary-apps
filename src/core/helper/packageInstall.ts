import { spawn } from "node:child_process";
import { Writable } from "node:stream";
import { finished } from "node:stream/promises";
import { FETCH_APP_PATH } from "@shared/connection";
import type { DeviceGrant } from "@shared/devices";
import { REMOTE_LOGIN_TIME_LIMIT_MS } from "@shared/remoteLogin";
import type { SystemPackageKind, WorkPackageAnswer } from "@shared/workUpdate";
import { fetchFromHome } from "../devices/dial";
import {
  STAGE_DEB_LINE,
  STAGE_INSTALL_LINE,
  STAGE_READY_LINE,
  STAGE_RECEIVED_LINE,
  SUDO_PROMPT,
  sudoRejected,
  sudoStageCommand,
  writeSecret,
} from "../devices/ubuntuPackage";
import { hostEnv } from "../hostEnv";
import { thisDeviceSystem } from "../platform";
import { readLinuxInstallation } from "../update/linuxInstall";
import { ROOT_INSTALL_MISMATCH, STAGE_KEPT_LINE } from "../update/rootInstall";
import { homeDialOptions } from "./route";

/**
 * Installing its package (docs/helper.md, "Installing its package"): a Linux
 * computer that runs work from its system package is sent the home's deb
 * over its own connection, and installs it here with the account's
 * password the captain typed on the home. Root receives and installs the
 * deb with `STAGE_AS_ROOT` and `INSTALL_AS_ROOT`, the same steps Remote
 * Login runs, so the deb lives only in a folder root makes and removes.
 */

/** What `STAGE_AS_ROOT` exits with when the deb did not match its size and SHA-256. */
const STAGE_MISMATCH_EXIT = 4;

/** What sudo says, in the C locale, of an account it lets run nothing as root. */
const NOT_A_SUDOER =
  /is not in the sudoers file|is not allowed to (run sudo|execute)|may not run sudo/i;

/** The deb's size and SHA-256 its home named. */
export type PackageOrder = { size: number; sha256: string };

export type PackageInstallOptions = {
  dataDir: string;
  grant: DeviceGrant;
  order: PackageOrder;
  /**
   * The account's password as the home sent it. The install owns these
   * bytes: it zeroes them once they are on sudo's input, or as soon as it
   * knows they never will be.
   */
  password: Buffer;
  now?: () => number;
  /** The run stops: sudo's step is let go, and nothing installs once it has not begun. */
  signal?: AbortSignal;
  fetchSignal?: AbortSignal;
  /** Where notes go: the folder's own log. Never the password. */
  log?: (line: string) => void;
  /** The program that runs root's step; this system's `sudo` unless a test stands in its own. */
  sudo?: string;
  /** How long the whole install may take; Remote Login's limit unless a test says. */
  limitMs?: number;
};

/** The answer, without `updating`, which the run answers itself. */
export type PackageInstalled = Exclude<WorkPackageAnswer, { updating: true }> | { installed: true };

/**
 * Which system package this run comes from, as that package names itself in
 * its resources folder; null for any other run, such as an AppImage or a
 * development run.
 */
export function packageKindHere(resourcesDir: string | undefined): SystemPackageKind | null {
  if (!resourcesDir) return null;
  const { package: kind } = readLinuxInstallation({
    chip: process.arch,
    resourcesDir,
    execPath: process.execPath,
    env: process.env,
  });
  return kind === "appimage" ? null : kind;
}

/**
 * Gets the home's deb and installs it here under sudo, the password on
 * sudo's input once, only when sudo's prompt asks for it, and zeroed. sudo checks the typed password for root's
 * step itself (`-k`), never a ticket an earlier command left, and judges
 * this account's right to run that step, not some other command. Answers `installed` once the installer
 * finished, or why nothing was installed: `wrong` when sudo refused the
 * password, `refused` when this account may not install software, or
 * `failed` with the step that stopped it.
 */
export async function installPackageHere(
  options: PackageInstallOptions,
): Promise<PackageInstalled> {
  const { order, password } = options;
  const log = options.log ?? (() => {});
  const sudo = options.sudo ?? "sudo";
  try {
    const [, ...args] = sudoStageCommand(order.size, order.sha256, true);
    const child = spawn(sudo, ["-k", ...args], {
      env: { ...hostEnv(), LC_ALL: "C" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stop = () => child.kill("SIGTERM");
    const limit = setTimeout(stop, options.limitMs ?? REMOTE_LOGIN_TIME_LIMIT_MS);
    options.signal?.addEventListener("abort", stop, { once: true });
    const ready = heard();
    const received = heard();
    let wrong = false;
    let mayNot = false;
    let typed = false;
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      out += chunk;
      const lines = out.split("\n");
      if (lines.includes(STAGE_READY_LINE)) ready.hear(true);
      if (lines.includes(STAGE_RECEIVED_LINE)) received.hear(true);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (err.length < 16_384) err += chunk;
      // An account sudo asks a password of may still not be let install, once it typed it.
      if (NOT_A_SUDOER.test(err)) {
        mayNot = true;
        ready.hear(false);
        stop();
        return;
      }
      // sudo asked again, or said the password did not work: nothing more is sent.
      if (err.split(SUDO_PROMPT).length > 2 || sudoRejected(err)) {
        wrong = true;
        ready.hear(false);
        stop();
        return;
      }
      // The password goes only to sudo's own prompt: an account sudo lets run
      // root's step with none never has it on root's input.
      if (!typed && err.includes(SUDO_PROMPT)) {
        typed = true;
        void writeSecret(password, child.stdin)
          // A step that ended before reading it says why by its exit.
          .catch(() => {})
          .finally(() => password.fill(0));
      }
    });
    // A broken input is the step's own end, which its exit says.
    child.stdin.on("error", () => {});
    const exited = new Promise<number | null>((resolve) => {
      child.once("error", () => resolve(null));
      child.once("close", (code) => resolve(code));
    });
    void exited.then(() => {
      ready.hear(false);
      received.hear(false);
    });
    let fetched = true;
    let installing = false;
    try {
      const said = await ready.said;
      if (!typed) password.fill(0);
      if (said && !options.fetchSignal?.aborted) {
        child.stdin.write(`${STAGE_DEB_LINE}\n`);
        try {
          const sent = await fetchDeb(options, child.stdin);
          fetched = sent === order.size;
        } catch (error) {
          // i18n-exempt: the folder's own log, which no person is shown
          log(`could not get the package from the home: ${String(error)}`);
          fetched = false;
        }
        if (fetched && (await received.said) && !options.fetchSignal?.aborted) {
          installing = true;
          child.stdin.end(`${STAGE_INSTALL_LINE}\n`);
        } else child.stdin.end();
      } else child.stdin.end();
      const code = await exited;
      if (out.split("\n").includes(STAGE_KEPT_LINE))
        // i18n-exempt: the folder's own log, which no person is shown
        log("could not confirm the package's folder was removed");
      if (mayNot) return { refused: "cannot-install" };
      if (wrong) return { wrong: true };
      if (!fetched) return { failed: "fetch" };
      if (!installing)
        return code === STAGE_MISMATCH_EXIT ? { failed: "mismatch" } : { failed: "fetch" };
      if (code === 0) return { installed: true };
      if (code === ROOT_INSTALL_MISMATCH) return { failed: "mismatch" };
      // i18n-exempt: the folder's own log, which no person is shown
      log(`the package's installer ended with ${String(code)}`);
      return { failed: "install" };
    } finally {
      clearTimeout(limit);
      options.signal?.removeEventListener("abort", stop);
    }
  } finally {
    password.fill(0);
  }
}

/**
 * The home's deb, written into root's step as it arrives and counted: the
 * step's input stays open after it, for the install line.
 */
async function fetchDeb(options: PackageInstallOptions, into: Writable): Promise<number> {
  let sent = 0;
  // A sink that refuses a piece stops the request, never the process: its
  // error is heard here and the answer is let go.
  const cancel = new AbortController();
  const stop = () => cancel.abort();
  let refused: Error | undefined;
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      sent += chunk.length;
      if (sent > options.order.size) {
        done(new Error("The package was larger than its home said."));
        return;
      }
      if (into.destroyed) {
        done(new Error("Root's step stopped before the package arrived."));
        return;
      }
      if (into.write(chunk)) {
        done();
        return;
      }
      const go = () => {
        into.off("drain", go);
        into.off("close", go);
        done();
      };
      into.once("drain", go);
      into.once("close", go);
    },
  });
  sink.once("error", (error) => {
    refused = error;
    stop();
  });
  const signal = options.fetchSignal ?? options.signal;
  if (signal?.aborted) stop();
  else signal?.addEventListener("abort", stop, { once: true });
  // Root's step that ended, or was stopped at its time limit, lets the transfer go.
  into.once("close", stop);
  const dial = homeDialOptions(options.dataDir, options.grant, options.now);
  try {
    await fetchFromHome(
      options.grant,
      sink,
      { ...dial, signal: cancel.signal },
      {
        path: FETCH_APP_PATH,
        body: { system: "linux", chip: thisDeviceSystem().chip, package: "deb" },
      },
    );
    // The answer can end while the sink still holds pieces root's step has
    // not read: the count is whole only once the sink wrote every one.
    await finished(sink);
  } catch (error) {
    throw refused ?? error;
  } finally {
    signal?.removeEventListener("abort", stop);
    into.off("close", stop);
  }
  if (refused) throw refused;
  return sent;
}

/** A line root's step says once, or that it never will: the first answer stands. */
function heard(): { said: Promise<boolean>; hear: (yes: boolean) => void } {
  let hear: (yes: boolean) => void = () => {};
  const said = new Promise<boolean>((resolve) => {
    hear = resolve;
  });
  return { said, hear };
}
