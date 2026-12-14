import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { keepsOneAccount } from "@shared/providers";
import { hostEnv } from "../hostEnv";
import { killGroup } from "../jobs/jobManager";
import { windowsJobs } from "../placed/windowsProcesses";
import { hostPlatform } from "../platform";
import type { PushedWindow } from "../quota/pushedQuota";
import { resolveAgyExecutable } from "./agyExecutable";
import {
  buildAgyFolderLaunch,
  dropAgyOwnSignInLink,
  hasAntigravityTokenFile,
  linkAgyOwnSignIn,
  prepareAntigravityReadHome,
  removeAntigravityReadHome,
  usageEnv,
} from "./antigravityFolder";
import { parseUsageReport } from "./usageReport";

export { usageEnv };

/**
 * The Antigravity allowance (INF-7957, the captain's approved plan;
 * docs/antigravity-client.md, "The allowance"). The program's own
 * print-mode usage report (`agy -p /usage --output-format json`) answers
 * without starting a turn, spending any of the plan or leaving a
 * conversation behind, so it is the one read: it runs every five minutes
 * while a crewmate's turn runs on the program and whenever the person opens
 * Subscriptions or presses Recheck allowance, never while the account is
 * signed out and with the program's own automatic update switched off for
 * the run. Nothing here reads the program's saved sign-in or calls Google.
 *
 * A read starts nothing of the person's (#716, INF-10041's lab): the
 * program starts every tool server named in its home's `~/.gemini`, so it
 * runs in a home of the app's own; a signed-out print-mode run opens
 * Google's sign-in in the browser, so the program's `agy usage` subcommand,
 * which exits at once when signed out and opens nothing, goes first; and
 * the program never stops the servers it starts, so each run gets a process
 * group of its own, stopped whole when the run ends.
 */

/** How long the program may take to answer; its own limit, `--print-timeout`, is shorter. */
const REPORT_WAIT_MS = 30_000;

/** How long the sign-in check may take; a signed-out program answers within a second or two. */
const CHECK_WAIT_MS = 15_000;

/** The program's own limit on the report, passed as `--print-timeout`. */
const PRINT_TIMEOUT = "20s";

/** How long a stopped report may take to exit before it is killed. */
export const STOP_GRACE_MS = 2_000;

/** More output than a usage report ever prints: the read stops there. */
const REPORT_OUTPUT_MAX_BYTES = 1024 * 1024;

/** The sign-in check: exits non-zero with no browser when the program has no usable sign-in. */
const USAGE_CHECK_ARGS = ["usage", "--json"] as const;

const USAGE_REPORT_ARGS = [
  "-p",
  "/usage",
  "--output-format",
  "json",
  "--print-timeout",
  PRINT_TIMEOUT,
] as const;

/**
 * The program a read starts, found in the person's own environment; the read
 * adds its arguments. A stand-in replaces it in tests.
 */
export type AgyUsageLaunch = (
  env: NodeJS.ProcessEnv,
) => { command: string; args: string[] } | undefined;

export const defaultAgyUsageLaunch: AgyUsageLaunch = (env) => {
  const command = resolveAgyExecutable(env);
  return command ? { command, args: [] } : undefined;
};

/** What one read found: the plan's windows, or why there are none. */
export type UsageRead =
  | { status: "ok"; windows: PushedWindow[] }
  | { status: "missing" }
  | { status: "unreadable"; detail: string };

/**
 * Runs the program's sign-in check and then its usage report once, in a
 * home of the app's own, and reads the report's windows.
 */
export async function readUsageReport(options: {
  launch?: AgyUsageLaunch;
  env?: NodeJS.ProcessEnv;
  /** The folder account's `.gemini` directory (`<account>/home/.gemini`); sets HOME/USERPROFILE and file-token storage. */
  geminiDir?: string;
  /** A Terminal-sign-in account's read home (`<account>/usage-home`), made afresh for the read and removed after it. */
  readHome?: string;
  platform?: NodeJS.Platform;
  waitMs?: number;
  now?: () => number;
}): Promise<UsageRead> {
  const baseEnv = options.env ?? hostEnv();
  const platform = options.platform ?? hostPlatform();
  const program = (options.launch ?? defaultAgyUsageLaunch)(baseEnv);
  if (!program) return { status: "missing" };
  let env: NodeJS.ProcessEnv;
  if (options.geminiDir) {
    env = buildAgyFolderLaunch({
      kind: "usage",
      baseArgs: [],
      geminiDir: options.geminiDir,
      env: baseEnv,
      platform,
    }).env;
  } else if (options.readHome) {
    try {
      prepareAntigravityReadHome(options.readHome, baseEnv.HOME ?? homedir(), platform);
      // On agy's own sign-in, a sign-in agy keeps as a file is linked in, never read.
      if (keepsOneAccount(ANTIGRAVITY_PROVIDER_ID))
        linkAgyOwnSignIn(join(options.readHome, ".gemini"), baseEnv, platform);
    } catch (caught) {
      // i18n-exempt: a log detail for developers
      return { status: "unreadable", detail: `read home: ${(caught as Error).message}` };
    }
    env = {
      ...usageEnv(baseEnv),
      HOME: options.readHome,
      ...(platform === "win32" ? { USERPROFILE: options.readHome } : {}),
    };
  } else {
    // i18n-exempt: a log detail for developers
    return { status: "unreadable", detail: "no home of the app's own to read in" };
  }
  try {
    const checked = await runAgy(
      program.command,
      [...program.args, ...USAGE_CHECK_ARGS],
      env,
      CHECK_WAIT_MS,
    );
    if (checked instanceof Error) return { status: "unreadable", detail: checked.message };
    if (checked.code !== 0) {
      // i18n-exempt: a log detail for developers
      return { status: "unreadable", detail: `sign-in check exit ${checked.code ?? "signal"}` };
    }
    const output = await runAgy(
      program.command,
      [...program.args, ...USAGE_REPORT_ARGS],
      env,
      options.waitMs ?? REPORT_WAIT_MS,
    );
    if (output instanceof Error) return { status: "unreadable", detail: output.message };
    // i18n-exempt: a log detail for developers
    if (output.code !== 0)
      return { status: "unreadable", detail: `exit ${output.code ?? "signal"}` };
    const windows = parseUsageReport(output.stdout, (options.now ?? Date.now)());
    // i18n-exempt: a log detail for developers
    return windows
      ? { status: "ok", windows }
      : { status: "unreadable", detail: "no plan windows" };
  } finally {
    if (!options.geminiDir && options.readHome) {
      dropAgyOwnSignInLink(join(options.readHome, ".gemini"));
      try {
        removeAntigravityReadHome(options.readHome);
      } catch {
        // The next read makes the home afresh.
      }
    }
  }
}

/**
 * Runs the program once in a process group of its own (on Windows, a job of
 * its own) and answers its exit code and output. When the run ends, by
 * its answer, its time limit or its output limit, the group is stopped whole.
 */
function runAgy(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  waitMs: number,
): Promise<{ code: number | null; stdout: string } | Error> {
  const windows = hostPlatform() === "win32";
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        env,
        stdio: ["ignore", "pipe", "ignore"],
        detached: !windows,
        windowsHide: true,
      });
    } catch (caught) {
      resolve(caught as Error);
      return;
    }
    // The program may start a tool server before it joins its job; `lead`
    // puts what it already started in the job too. Its answer, the birth of
    // the program that leads the job, ties every later stop to this run.
    const group: RunGroup = {
      child,
      windows,
      led: windows && child.pid ? windowsJobs.lead(child.pid) : undefined,
    };
    let stdout = "";
    let bytes = 0;
    // A program that ignores SIGTERM is killed, and the read ends then even
    // when a program it started still holds its output open: "close" waits
    // for every holder of the pipe, so the pipe is let go here.
    let hard: NodeJS.Timeout | undefined;
    const stop = () => {
      stopGroup(group, "SIGTERM");
      hard ??= setTimeout(() => {
        stopGroup(group, "SIGKILL");
        child.stdout?.destroy();
        resolve({ code: null, stdout });
      }, STOP_GRACE_MS);
      hard.unref?.();
    };
    const timer = setTimeout(stop, waitMs);
    timer.unref?.();
    child.stdout?.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > REPORT_OUTPUT_MAX_BYTES) {
        stop();
        return;
      }
      stdout += chunk.toString("utf8");
    });
    child.once("error", (caught) => {
      clearTimeout(timer);
      clearTimeout(hard);
      resolve(caught);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      clearTimeout(hard);
      endLeftovers(group);
      resolve({ code, stdout });
    });
  });
}

type RunGroup = {
  child: ReturnType<typeof spawn>;
  windows: boolean;
  /** On Windows, the birth `WindowsJobs.lead` answered: the run leads a job of its own. */
  led: string | undefined;
};

/**
 * Stops the run's group. On Windows it ends the job this run leads, by the
 * leader's birth, since Windows may already have given an exited program's
 * number to another program or another owner's job; with no job of its own,
 * or one Windows would not end, only a program that has not exited is ended,
 * with its tree.
 */
function stopGroup(group: RunGroup, signal: NodeJS.Signals): void {
  if (!group.windows) {
    killGroup(group, signal);
    return;
  }
  const pid = group.child.pid;
  if (pid && group.led !== undefined && windowsJobs.end(pid, group.led)) return;
  if (group.child.exitCode === null && group.child.signalCode === null) {
    killGroup(group, signal);
  }
}

/**
 * The program never stops the tool servers it started, even when it exits
 * on its own, and one that ignores its closed input outlives it, so what is
 * left in its group is stopped as the run ends, and killed if it lingers.
 * Windows has no gentler stop, so the run's own job is ended whole at once.
 */
function endLeftovers(group: RunGroup): void {
  if (group.windows) {
    const pid = group.child.pid;
    if (pid && group.led !== undefined) windowsJobs.end(pid, group.led);
    return;
  }
  killGroup(group, "SIGTERM");
  setTimeout(() => killGroup(group, "SIGKILL"), STOP_GRACE_MS).unref?.();
}

/** How often the allowance is read while work runs on the program. */
export const WORKING_READ_MS = 5 * 60_000;

export type AntigravityAccount = {
  id: string;
  enabled: boolean;
  signedOut: boolean;
  geminiDir?: string;
  readHome?: string;
};

export type AntigravityAllowanceDeps = {
  /**
   * The connected Antigravity accounts, each with whether a session found it
   * signed out, its folder when own-folder and the home a Terminal-sign-in
   * account's read runs in.
   */
  accounts: () => AntigravityAccount[];
  /**
   * The active Antigravity account's id (`AccountVault.pin`), or undefined when
   * none is active. When omitted (single-account unit tests), the first
   * enabled signed-in account stands in as active.
   */
  activeAccountId?: () => string | undefined;
  /** Keeps one window's reading for the account (`PushedQuotaStore.record`). */
  record: (accountId: string, window: PushedWindow) => void;
  /** Called once per successful reading after its windows are recorded, so a hold can end when room returns. */
  onReading?: (accountId: string, windows: readonly PushedWindow[]) => void;
  /** A background read (working turn or active run-out) kept a new reading, so the shown allowance can move. */
  onWorkingRead?: () => void;
  /** Called when a folder account's token file is missing before a usage read starts. */
  onSignedOut?: (accountId: string) => void;
  /** Optional stand-in launcher passed to the default `readUsageReport` when `read` is omitted. */
  launch?: AgyUsageLaunch;
  read?: (account?: AntigravityAccount) => Promise<UsageRead>;
  now?: () => number;
  /** Starts a repeating timer and answers how to stop it; a stand-in replaces it in tests. */
  every?: (run: () => void, ms: number) => () => void;
};

const defaultEvery = (run: () => void, ms: number) => {
  const timer = setInterval(run, ms);
  timer.unref?.();
  return () => clearInterval(timer);
};

/**
 * Reads the Antigravity allowance:
 * - While work runs on the active account, reads the active account alone every
 *   five minutes (and at turn start when five minutes have passed).
 * - On the person's press (opening Intelligence, Refresh, or finishing a
 *   sign-in), reads every enabled signed-in Antigravity account, one at a time.
 * - When the active account runs out (`no_headroom`), reads the other enabled
 *   signed-in accounts once for that run-out episode so the switch card can
 *   name one with room.
 * Only one `agy -p /usage` process runs at a time.
 */
export class AntigravityAllowance {
  private pressInFlight: Promise<boolean> | undefined;
  private activeInFlight: Promise<boolean> | undefined;
  private queue: Promise<void> | undefined;
  private lastReadAt: number | undefined;
  private running = 0;
  private stopTimer: (() => void) | undefined;
  /** Active account ids whose current run-out episode already read other accounts. */
  private readonly runOutRead = new Set<string>();

  constructor(private readonly deps: AntigravityAllowanceDeps) {}

  /**
   * Opening Subscriptions, pressing Refresh / Recheck allowance, or finishing
   * a sign-in: read every enabled signed-in Antigravity account once, active
   * first, sequentially. True when at least one new reading was kept.
   */
  onPress(): Promise<boolean> {
    if (this.pressInFlight) return this.pressInFlight;
    const targets = this.orderedCandidates();
    if (targets.length === 0) return Promise.resolve(false);
    const activeId = this.activeId();
    const run = this.enqueue(async () => {
      let keptAny = false;
      for (const account of targets) {
        const kept = await this.readOne(account);
        if (kept) {
          keptAny = true;
          if (activeId === undefined || account.id === activeId) {
            this.lastReadAt = (this.deps.now ?? Date.now)();
          }
        }
      }
      return keptAny;
    }).finally(() => {
      if (this.pressInFlight === run) this.pressInFlight = undefined;
    });
    this.pressInFlight = run;
    return run;
  }

  /**
   * The active Antigravity account ran out (`no_headroom`): read the other
   * enabled signed-in Antigravity accounts once for this run-out episode so
   * the switch card can name one with room. Returns true when at least one
   * new reading was kept.
   */
  onActiveRunOut(activeAccountId: string): Promise<boolean> {
    if (this.runOutRead.has(activeAccountId)) return Promise.resolve(false);
    this.runOutRead.add(activeAccountId);
    const others = this.deps
      .accounts()
      .filter(
        (candidate) =>
          candidate.enabled && !candidate.signedOut && candidate.id !== activeAccountId,
      );
    if (others.length === 0) return Promise.resolve(false);
    return this.enqueue(async () => {
      let keptAny = false;
      for (const account of others) {
        if (await this.readOne(account)) keptAny = true;
      }
      if (keptAny) this.deps.onWorkingRead?.();
      return keptAny;
    });
  }

  /** Clears the run-out read guard once an account is no longer cut off with `no_headroom`. */
  clearRunOut(accountId: string): void {
    this.runOutRead.delete(accountId);
  }

  /**
   * A crewmate's turn on the program started (true) or ended (false). While
   * any turn runs the active account's allowance is read every five minutes,
   * and a turn that starts more than five minutes after the last reading reads
   * at once. Inactive accounts are never read here.
   */
  onTurn(running: boolean): void {
    if (!running) {
      this.running = Math.max(0, this.running - 1);
      if (this.running === 0) {
        this.stopTimer?.();
        this.stopTimer = undefined;
      }
      return;
    }
    this.running += 1;
    if (this.running > 1) return;
    this.stopTimer = (this.deps.every ?? defaultEvery)(() => this.workingRead(), WORKING_READ_MS);
    const now = (this.deps.now ?? Date.now)();
    if (this.lastReadAt === undefined || now - this.lastReadAt >= WORKING_READ_MS) {
      this.workingRead();
    }
  }

  private workingRead(): void {
    void this.readActive().then((kept) => {
      if (kept) this.deps.onWorkingRead?.();
    });
  }

  private activeId(): string | undefined {
    return this.deps.activeAccountId ? this.deps.activeAccountId() : undefined;
  }

  private activeCandidate(): AntigravityAccount | undefined {
    const enabled = this.deps
      .accounts()
      .filter((candidate) => candidate.enabled && !candidate.signedOut);
    if (!this.deps.activeAccountId) return enabled[0];
    const active = this.deps.activeAccountId();
    return active ? enabled.find((candidate) => candidate.id === active) : undefined;
  }

  private orderedCandidates(): AntigravityAccount[] {
    const enabled = this.deps
      .accounts()
      .filter((candidate) => candidate.enabled && !candidate.signedOut);
    const active = this.activeId();
    if (!active) return enabled;
    return [
      ...enabled.filter((candidate) => candidate.id === active),
      ...enabled.filter((candidate) => candidate.id !== active),
    ];
  }

  private readActive(): Promise<boolean> {
    if (this.activeInFlight) return this.activeInFlight;
    const account = this.activeCandidate();
    if (!account) return Promise.resolve(false);
    const run = this.enqueue(async () => {
      const kept = await this.readOne(account);
      if (kept) this.lastReadAt = (this.deps.now ?? Date.now)();
      return kept;
    }).finally(() => {
      if (this.activeInFlight === run) this.activeInFlight = undefined;
    });
    this.activeInFlight = run;
    return run;
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue ? this.queue.then(work, work) : work();
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.queue = tail;
    void tail.finally(() => {
      if (this.queue === tail) this.queue = undefined;
    });
    return run;
  }

  private async readOne(account: AntigravityAccount): Promise<boolean> {
    if (account.geminiDir && !hasAntigravityTokenFile(account.geminiDir)) {
      this.deps.onSignedOut?.(account.id);
      return false;
    }
    const read = await (
      this.deps.read ??
      (() =>
        readUsageReport({
          geminiDir: account.geminiDir,
          readHome: account.readHome,
          ...(this.deps.launch ? { launch: this.deps.launch } : {}),
        }))
    )(account).catch(
      // i18n-exempt: a log detail for developers
      (): UsageRead => ({ status: "unreadable", detail: "the read failed" }),
    );
    if (read.status !== "ok") return false;
    for (const window of read.windows) this.deps.record(account.id, window);
    this.deps.onReading?.(account.id, read.windows);
    return true;
  }
}

/** The vault accounts the allowance reads for. */
export function antigravityAccounts(
  list: () => { id: string; providerId: string; enabled: boolean }[],
  signedOut: (accountId: string) => boolean,
  geminiDir?: (accountId: string) => string | undefined,
  readHome?: (accountId: string) => string | undefined,
): () => AntigravityAccount[] {
  return () =>
    list()
      .filter((account) => account.providerId === ANTIGRAVITY_PROVIDER_ID)
      .map((account) => {
        const dir = geminiDir?.(account.id);
        const home = dir ? undefined : readHome?.(account.id);
        return {
          id: account.id,
          enabled: account.enabled,
          signedOut: signedOut(account.id),
          ...(dir ? { geminiDir: dir } : {}),
          ...(home ? { readHome: home } : {}),
        };
      });
}
