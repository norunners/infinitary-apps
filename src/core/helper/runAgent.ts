import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writePrivate } from "../devices/identity";
import { windowsRunHolds } from "../placed/windowsProcesses";
import { hostPlatformProfile } from "../platform";
import { bootPlist, bootUnit, launchctlOf, runAgentEnv, type ServiceManager } from "./background";
import { holderAlive, processAlive } from "./lock";
import { endRunByForce, type RunPipes, runPipeSeen, samePipes, wakeRun } from "./runForce";
import {
  jobRunsOf,
  type Launchctl,
  type Launcher,
  launchdLifecycle,
  type MacLoad,
  type MacStartFacts,
  startJobDirectly,
  systemdLifecycle,
  wantedBy,
} from "./serviceLifecycle";
import {
  RUN_RECORD_FILE,
  type RunInstance,
  readRunTask,
  registerRunTask,
  removeRunTask,
  requestRunStop,
  runTaskFile,
  runTaskXml,
  type Schtasks,
  startRunTask,
} from "./windowsTask";

/**
 * The command the window starts (docs/run.md, "The window starts it";
 * INF-1352's plan, piece 7, the captain's answer starter=login-agent: "The
 * window sets it up in the background through the seam a work computer
 * uses, so a crash restarts it and Start at login keeps it"). Opening
 * Infinitary's window with no command running sets `<app> run` up with this
 * account's own service manager, as a computer that runs work sets up
 * `<app> work run` (./background.ts), and the window opens beside it:
 *
 * - **launchd** on a Mac: an agent in this user's session, the same one
 *   `start-at-boot` writes. Its file is in `~/Library/LaunchAgents` while
 *   Start at login is on, so every login starts it; otherwise in the data
 *   folder, which launchd never reads by itself, so it runs until this
 *   session ends.
 * - **systemd** on Linux: the same user service `start-at-boot` writes,
 *   started now, and wanted by the user's login while Start at login is on.
 * - **Task Scheduler** on Windows: the same task `start-at-boot` writes
 *   (./windowsTask.ts), started now, with its sign-in trigger on while Start
 *   at login is on.
 *
 * launchd and systemd start the run again after a failure - a crash, or an
 * update's exit 75 - and never after a clean stop, so Stop ends it until it
 * is started again. Task Scheduler never starts it again by itself.
 */

/** This user's Task Scheduler, and the account its task runs as (`windowsAccount`). */
export type TaskScheduler = { schtasks: Schtasks; account: string };

/** Whichever of the three keeps the run: launchd, systemd or Task Scheduler. */
export type RunManager = ServiceManager | TaskScheduler;

export type RunAgentContext = {
  /** The run's label (`runLabelOf`), the one `start-at-boot` uses too. */
  label: string;
  dataDir: string;
  homeDir: string;
  uid: number;
  /** Where this user's own systemd reads their services (Linux). */
  unitsDir: string;
  launcher: Launcher;
  /** What the run carries of the window's environment: a development run's stand-ins alone. */
  env: Readonly<Record<string, string>>;
  /**
   * Whether a process runs, the system's own unless a test stands in, how
   * long a force stop waits for its run to end (`endRunByForce`), and how a
   * suspended run is let go on to read it.
   */
  processes?: {
    /**
     * Whether a program runs under `pid`; with `birth`, the run's recorded
     * Windows birth, whether that same program still does, null where that
     * cannot be told (`runIdentity`).
     */
    alive: (pid: number, birth?: string) => boolean | null;
    forceWaitMs?: number;
    /**
     * Lets a suspended run go on to read its force stop (`wakeRun`), on a Mac
     * or Linux only through the pipes found as `seen`.
     */
    wake?: (run: RunInstance, birth?: string, seen?: RunPipes | null) => void;
    /**
     * On a Mac or Linux, the run's own pipe in the folder of force stops: whether it is there
     * (`runPipeThere`) and whether a program holds it.
     */
    pipe?: { there: (run: RunInstance) => boolean; held: (run: RunInstance) => boolean };
  };
} & RunManager;

/** The agent's file in the data folder while Start at login is off. */
export const SESSION_AGENT_FILE = "run-agent.plist";

/** What the run started by a Mac's agent says, in the data folder. */
export const RUN_AGENT_LOG = "run.log";

/** A Mac's agent file while Start at login is on: read by launchd at every login. */
export function loginAgentFile(context: Pick<RunAgentContext, "homeDir" | "label">): string {
  return join(context.homeDir, "Library", "LaunchAgents", `${context.label}.plist`);
}

/** A Mac's agent file while Start at login is off: the data folder's, read only when loaded. */
export function sessionAgentFile(context: Pick<RunAgentContext, "dataDir">): string {
  return join(context.dataDir, SESSION_AGENT_FILE);
}

/** The Linux user service, the one `start-at-boot` writes. */
function unitFile(context: Pick<RunAgentContext, "unitsDir" | "label">): string {
  return join(context.unitsDir, `${context.label}.service`);
}

export function runAgentInPlace(context: RunAgentContext): boolean {
  if ("schtasks" in context) return existsSync(runTaskFile(context.dataDir));
  return "launchctl" in context
    ? existsSync(loginAgentFile(context)) || existsSync(sessionAgentFile(context))
    : existsSync(unitFile(context));
}

/** One `<string>` of a plist as `bootPlist` escapes it, read back. */
function plistText(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

/**
 * What a Mac's agent file keeps when it is written again: the `--settings`
 * file and the log `start-at-boot` gave the same agent, if it wrote this one
 * (`bootPlist`), as a Linux unit keeps its settings file (`ensureUnit`).
 */
function macAgentKept(file: string): { settings?: string; log?: string } {
  if (!existsSync(file)) return {};
  const text = readFileSync(file, "utf8");
  const settings = /<string>--settings<\/string>\s*<string>([^<]*)<\/string>/.exec(text)?.[1];
  const log = /<key>StandardOutPath<\/key>\s*<string>([^<]*)<\/string>/.exec(text)?.[1];
  return {
    ...(settings === undefined ? {} : { settings: plistText(settings) }),
    ...(log === undefined ? {} : { log: plistText(log) }),
  };
}

/** This user's launchd or systemd, as the run's agent asks it (./serviceLifecycle.ts). */
function launchdOf(context: RunAgentContext) {
  return launchdLifecycle(launchctlOf(context), context.uid);
}

function systemdOf(context: RunAgentContext) {
  if (!("systemctl" in context)) throw new Error("systemd is not this computer's service manager.");
  return systemdLifecycle(context.systemctl, context.uid, context.runtime);
}

function writeMacAgent(context: RunAgentContext, file: string, from = file): void {
  const kept = macAgentKept(from);
  launchdOf(context).write(
    { label: context.label, file },
    // The boot entry's run as an agent in this user's own session: no UserName or HOME.
    bootPlist({
      label: context.label,
      launcher: context.launcher,
      settings: kept.settings,
      log: kept.log ?? join(context.dataDir, RUN_AGENT_LOG),
      env: runAgentEnv(context.label, context.env),
    }),
  );
}

function registerWindowsTask(
  context: RunAgentContext & TaskScheduler,
  atLogin: boolean,
  settings?: string,
): Promise<boolean> {
  return registerRunTask(context.schtasks, {
    label: context.label,
    file: runTaskFile(context.dataDir),
    xml: runTaskXml({
      launcher: context.launcher,
      account: context.account,
      atLogin,
      settings,
      agent: context.label,
    }),
  });
}

/** The `--settings` file a unit's command names, as `bootUnit` quotes it, if any. */
function unitSettings(text: string): string | undefined {
  const quoted = /"--settings" "((?:[^"\\]|\\.)*)"/.exec(text)?.[1];
  return quoted?.replace(/\$\$/g, "$").replace(/\\(.)/g, "$1").replace(/%%/g, "%");
}

/**
 * The Linux unit, written again whenever it is not the one this window
 * would write, as a Mac's agent is: a moved AppImage or a collected Nix path
 * leaves another program in its command, and a run for another data folder
 * leaves that folder in its settings. It keeps the settings file a unit
 * `start-at-boot` wrote names.
 */
function ensureUnit(context: RunAgentContext): void {
  const file = unitFile(context);
  const was = existsSync(file) ? readFileSync(file, "utf8") : null;
  const settings = was === null ? undefined : unitSettings(was);
  const text = bootUnit({
    launcher: context.launcher,
    env: runAgentEnv(context.label, context.env),
    settings,
  });
  if (was !== text) systemdOf(context).write(file, text);
}

/**
 * Sets the agent up and starts the run now: `running` once the service
 * manager took it, `at-login` with no login session to give it to, and
 * `failed`, `unavailable` or `unknown` when it cannot start here, or on a
 * Mac `never-ran` where launchd took it and never started it (`loadAgent`),
 * where the window runs its first mate itself instead. A Mac's file is
 * written anew where it is, so it starts the program this window is,
 * keeping the settings file and log `start-at-boot` gave it.
 */
export async function startRunAgent(context: RunAgentContext): Promise<MacLoad> {
  if ("schtasks" in context) {
    // Registered anew, so it runs the program this window is, keeping the
    // settings file and sign-in trigger the task in place had.
    const kept = readRunTask(runTaskFile(context.dataDir));
    if (!(await registerWindowsTask(context, kept?.atLogin ?? false, kept?.settings)))
      return "failed";
    return (await startRunTask(context.schtasks, context.label)) ? "running" : "failed";
  }
  if ("launchctl" in context) {
    const atLogin = existsSync(loginAgentFile(context));
    const file = atLogin ? loginAgentFile(context) : sessionAgentFile(context);
    writeMacAgent(context, file);
    // A run that ended stays loaded: launchd reads the file again only once it is let go.
    const loaded = await launchdOf(context).load({ label: context.label, file }, (facts) =>
      writeMacStart(context.dataDir, facts),
    );
    // The window runs the first mate itself next, so a held job is let go: a start launchd gave it
    // later would be refused the folder's lock, and KeepAlive would retry and raise the window.
    if (loaded === "never-ran") await stopRunAgent(context, { forget: false });
    return loaded;
  }
  // A run going under an earlier unit stops first, as a Mac's load lets the job go first.
  return await systemdOf(context).load(context.label, () => ensureUnit(context));
}

/**
 * Whether this user's systemd can be asked to start the run now, read as its
 * start reads it first (`linuxStartup`): false wherever that start would not
 * run, as where systemd does not run, waits for this user's login or cannot
 * be read.
 */
export async function runAgentStartable(context: RunAgentContext): Promise<boolean> {
  return (await systemdOf(context).readiness()) === "available";
}

/** Whether the run starts at this user's login: what Start at login says while the window stands beside it. */
export function runAgentAtLogin(context: RunAgentContext): boolean {
  if ("schtasks" in context) return readRunTask(runTaskFile(context.dataDir))?.atLogin === true;
  return "launchctl" in context
    ? existsSync(loginAgentFile(context))
    : systemdOf(context).startsAtLogin(unitFile(context));
}

/**
 * Start at login, for the command: a Mac's agent file moves between
 * `~/Library/LaunchAgents` and the data folder, and a Linux unit gains or
 * loses the link its user's login reads. The run going now is left as it is.
 */
export function setRunAgentAtLogin(context: RunAgentContext, enabled: boolean): void {
  if ("schtasks" in context) {
    const kept = readRunTask(runTaskFile(context.dataDir));
    // The file says the switch at once; Task Scheduler takes it in the background.
    void registerWindowsTask(context, enabled, kept?.settings).catch(() => false);
    return;
  }
  if ("launchctl" in context) {
    const [to, from] = enabled
      ? [loginAgentFile(context), sessionAgentFile(context)]
      : [sessionAgentFile(context), loginAgentFile(context)];
    writeMacAgent(context, to, existsSync(from) ? from : to);
    rmSync(from, { force: true });
    return;
  }
  if (enabled) ensureUnit(context);
  systemdOf(context).atLogin(unitFile(context), enabled);
}

/**
 * Takes the agent's files away and leaves its run going, for a run whose
 * first mate moved to another computer (docs/devices.md, "Moving the first
 * mate"): the run ends by itself with 0, which nothing starts again, and no
 * login starts one here again.
 */
export function forgetRunAgentFiles(
  context: Pick<RunAgentContext, "label" | "dataDir" | "homeDir" | "unitsDir">,
): void {
  rmSync(loginAgentFile(context), { force: true });
  rmSync(sessionAgentFile(context), { force: true });
  rmSync(wantedBy(unitFile(context)), { force: true });
  rmSync(unitFile(context), { force: true });
}

/**
 * Lets the agent go, which stops its run: for a window that runs its first
 * mate itself after all, so the agent never starts the run beside it, and,
 * with `forget`, for a window that joined a first mate on another computer,
 * so no login starts a run here again. With `run`, a stop asked through the
 * folder is for that run alone, so a run started by hand there stays. On a
 * Mac or Linux the agent's job is ended whichever run it holds. With
 * `force`, Start it here over a run that does not answer: only the run
 * named ends, by its own hand (`endAgentRun`), and the service manager is
 * asked nothing, so a run its job starts again meanwhile keeps going; the
 * window that starts here lets the job go once it holds the folder itself
 * (`retireBesideOwnRun`). Letting it
 * go for good (`forget`), a job the service manager would not end, or a task
 * Task Scheduler would not take away, rejects, so the joining window says so,
 * unless the service manager or Task Scheduler says it holds no such job, or the job is stopped,
 * which is let go quietly; any other stop answers as it always has. A
 * force stop answers what it did (`endAgentRun`), and only `ended` lets the
 * window starting here retire the job.
 */
export async function stopRunAgent(
  context: RunAgentContext,
  options: { forget: boolean; force?: RunInstance; run?: RunInstance | null },
): Promise<AgentRunEnd | undefined> {
  if (options.force) return await endAgentRun(context, options.force);
  if ("schtasks" in context) {
    // Task Scheduler's own end of a task ends its program with no clean stop,
    // so the run is asked to stop itself, as a signal asks it elsewhere. A
    // null `run` names no run: the task is taken away and no stop is asked.
    if (options.run !== null) requestRunStop(context.dataDir, new Date(), options.run);
    if (options.forget)
      await removeRunTask(context.schtasks, {
        label: context.label,
        file: runTaskFile(context.dataDir),
      });
    return;
  }
  // A stop that forgets the agent, or one that names no run and only lets the job go, is a job the
  // caller needs stopped: a refusal is reported to it. An ordinary stop of a run leaves the job to
  // its own rules.
  const checked = options.forget || options.run === null;
  if ("launchctl" in context) {
    if (options.forget) {
      rmSync(loginAgentFile(context), { force: true });
      rmSync(sessionAgentFile(context), { force: true });
    }
    const { kept, said } = await launchdOf(context).stop(context.label);
    if (checked && kept) throw new Error(`launchd did not stop the agent: ${said}`);
    return;
  }
  const systemd = systemdOf(context);
  if (options.forget) await systemd.remove(unitFile(context));
  const { kept, said } = await systemd.stop(context.label);
  if (checked && kept) throw new Error(`systemd did not stop the agent: ${said}`);
}

/**
 * What Restart it did: started a run again; did nothing at all, where the
 * run named is not one this app's own agent started that still runs, or its
 * program cannot be shown to be that run; or ended or asked something and
 * did not start a run again, so the run named may or may not still run.
 */
export type RestartOutcome = "restarted" | "untouched" | "failed";

/**
 * Restart it, on the notice over a window whose command runs and does not
 * answer (docs/run.md, "When the command does not answer"): the run named
 * ends itself by force (`endAgentRun`), since one that does not answer may
 * never act on a polite stop, and once no program runs under its number the
 * agent is asked to start its run, as it would at login: launchd's
 * `kickstart` without `-k`, systemd's `start` or Task Scheduler's `/Run`,
 * each of which starts nothing where the job already runs, so a run started
 * again in the named one's place is never ended.
 */
export async function restartRunAgent(
  context: RunAgentContext,
  run?: RunInstance,
): Promise<RestartOutcome> {
  if (!run) return "untouched";
  const ended = await endAgentRun(context, run);
  if (ended === "untouched") return "untouched";
  // Withdrawn, the run named still runs and its stop never acts: no run is started again. A stop
  // it claimed was waited for until it ended, so a run its end leaves no job to start is started
  // here; one gone on its own is started again as well.
  if (ended === "withdrawn") return "failed";
  if ("schtasks" in context) {
    if (await startRunTask(context.schtasks, context.label)) return "restarted";
    return (await startRunAgent(context)) === "running" ? "restarted" : "failed";
  }
  const started =
    "launchctl" in context
      ? await launchdOf(context).start(context.label)
      : await systemdOf(context).start(context.label);
  return started ? "restarted" : "failed";
}

/**
 * What a direct start of a Mac's agent did (`kickRunAgent`): started a run,
 * or one already ran; never started one, as launchd took the ask and ran
 * nothing; or failed, where launchd does not hold the job or cannot say.
 */
export type KickOutcome = "started" | "never-ran" | "failed";

/**
 * Asks launchd to start the agent's run now, for a window whose run ended
 * and was not started again in its wait (docs/run.md, "When the command
 * stops"): launchd may hold the start it owes an ended job, as in its
 * on-demand-only mode, and a direct start runs it. `kickstart` without
 * `-k` leaves a run that started meanwhile alone.
 */
export async function kickRunAgent(context: RunAgentContext): Promise<KickOutcome> {
  if (!("launchctl" in context)) return "failed";
  const launchctl = launchctlOf(context);
  const job = `gui/${context.uid}/${context.label}`;
  const before = await launchctl(["print", job]);
  const runs = before.ok ? jobRunsOf(before.output) : null;
  if (!runs) return "failed";
  if (runs.running) return "started";
  const after = await startJobDirectly(launchctl, job, runs.runs);
  if (after.start === "unreadable") return "failed";
  const outcome = after.start === "started" ? "started" : "never-ran";
  writeMacStart(context.dataDir, { outcome, runs: after.runs, directStart: true });
  return outcome;
}

/** The data folder's record of the run agent's latest Mac start (`MacStartFacts`); this module alone writes it. */
const MAC_START_FILE = "mac-start.json";

function writeMacStart(dataDir: string, facts: MacStartFacts): void {
  writePrivate(join(dataDir, MAC_START_FILE), `${JSON.stringify({ version: 1, ...facts })}\n`);
}

/** The run agent's latest Mac start, for a problem report; null while none is recorded or it cannot be read. */
export function readMacStart(dataDir: string): MacStartFacts | null {
  let record: { version?: unknown; outcome?: unknown; runs?: unknown; directStart?: unknown };
  try {
    record = JSON.parse(readFileSync(join(dataDir, MAC_START_FILE), "utf8"));
  } catch {
    return null;
  }
  if (
    record.version !== 1 ||
    (record.outcome !== "started" && record.outcome !== "never-ran") ||
    !Number.isSafeInteger(record.runs) ||
    typeof record.directStart !== "boolean"
  )
    return null;
  return { outcome: record.outcome, runs: record.runs as number, directStart: record.directStart };
}

/** How long an update's end waits for launchd to end it before it ends by itself (`restartOwnJob`). */
const OWN_RESTART_WAIT_MS = 10_000;

/**
 * An update's or restart's end of a run a Mac's agent started (docs/run.md, "After an update"),
 * once its crew stopped: rather than leave its next start to KeepAlive, which launchd may hold, as
 * in its on-demand-only mode, the run asks launchd to start its job again directly. `kickstart
 * -k` ends this process with a stop signal and starts the job anew whatever the exit says, so
 * `exit` runs at that signal, and also once the ask answers or the wait ends, for a launchd that
 * did not end it.
 */
export function restartOwnJob(
  launchctl: Launchctl,
  uid: number,
  label: string,
  exit: () => void,
  signals: {
    once(event: "SIGTERM", listener: () => void): unknown;
    off(event: "SIGTERM", listener: () => void): unknown;
  } = process,
): void {
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    signals.off("SIGTERM", end);
    exit();
  };
  signals.once("SIGTERM", end);
  setTimeout(end, OWN_RESTART_WAIT_MS).unref();
  void launchctl(["kickstart", "-k", `gui/${uid}/${label}`]).then(end, end);
}

/**
 * Whether the run on this data folder is still `run`, by its own record: the
 * same process and start, a process that still runs, and a record written
 * since this computer last started; with whether this app's own agent
 * started it, whether its helper was up to be ended by force (`recovers`), with the pipes it
 * said it holds then on a Mac or Linux (`pipes`), and on Windows its process's own birth, as the
 * run wrote. Null for any other run, a process number
 * reused included, and while none is recorded or its record cannot be read.
 */
function recordedRun(
  context: RunAgentContext,
  run: RunInstance,
): { agent: boolean; recovers: boolean; pipes?: RunPipes; birth?: string } | null {
  const path = join(context.dataDir, RUN_RECORD_FILE);
  let record: {
    pid?: unknown;
    startedAt?: unknown;
    agent?: unknown;
    recovers?: unknown;
    pipes?: unknown;
    birth?: unknown;
  } | null;
  try {
    record = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
  if (record?.pid !== run.pid || record.startedAt !== run.startedAt) return null;
  const alive = context.processes?.alive;
  if (!holderAlive(path, run.pid, alive ? (pid) => alive(pid) !== false : processAlive))
    return null;
  return {
    agent: record.agent === true,
    recovers: record.recovers === true,
    ...(pipesOf(record.pipes) ? { pipes: pipesOf(record.pipes) as RunPipes } : {}),
    ...(typeof record.birth === "string" ? { birth: record.birth } : {}),
  };
}

/** The run's pipes as its record keeps them, or none where the record keeps no such reading. */
function pipesOf(value: unknown): RunPipes | undefined {
  const seen = (pipe: unknown) => {
    const { ino, dev } = (pipe ?? {}) as { ino?: unknown; dev?: unknown };
    return typeof ino === "number" && typeof dev === "number" ? { ino, dev } : null;
  };
  const { wake, life } = (value ?? {}) as { wake?: unknown; life?: unknown };
  const [w, l] = [seen(wake), seen(life)];
  return w && l ? { wake: w, life: l } : undefined;
}

/**
 * Ends `run` by force where it is the run this app's own agent started and
 * its record says a force stop can end it, read as the stop is asked
 * (`recordedRun`): the run is asked to end itself, by
 * its process and start (`endRunByForce`), which no other program reads, so
 * a program that took its number and a run its job started again both keep
 * going, and nothing is asked of the service manager. Untouched for any
 * other run, a run already gone at the press included - a number another
 * program holds by then, as its birth shows on Windows and its pipe on a Mac
 * or Linux - and where the stop could not be asked; otherwise as
 * `endRunByForce` answers (`AgentRunEnd`).
 */
async function endAgentRun(context: RunAgentContext, run: RunInstance): Promise<AgentRunEnd> {
  // Its pipes are found before its record is read, and are its own only as the files its record
  // says it holds (below).
  const piped = context.processes?.pipe?.there(run) ?? runPipeSeen(context.dataDir, run);
  const recorded = recordedRun(context, run);
  // Read as the stop is asked, never from the notice the window drew: a run whose reading or helper
  // stopped since says no longer that a force stop can end it, and is asked nothing.
  if (!recorded?.agent || !recorded.recovers) return "untouched";
  // On a Mac or Linux only the pipes the run said it holds as it said a force stop can end it are
  // its own: pipes found at their names that are other files, as where something took their place
  // before the press, are no run's to ask, wake or read, whatever the note still says.
  if (
    typeof piped === "object" &&
    piped !== null &&
    !(recorded.pipes && samePipes(piped, recorded.pipes))
  )
    return "untouched";
  const wake =
    context.processes?.wake ??
    ((named, birth, seen) => wakeRun(context.dataDir, named, birth, seen));
  const alive = context.processes?.alive ?? runIdentity;
  // Asked only of a run its number is seen to be: one whose birth cannot be read is asked nothing.
  if (alive(run.pid, recorded.birth) !== true) return "untouched";
  // A run already gone at the press, as a program under its number that is not it, is asked
  // nothing (`unasked`), so the stop's own wait tells only the named run's end as an exit.
  const ended = await endRunByForce(
    context.dataDir,
    run,
    (pid) => alive(pid, recorded.birth) !== false,
    context.processes?.forceWaitMs,
    () => wake(run, recorded.birth, typeof piped === "object" ? piped : null),
    piped,
    context.processes?.pipe ? () => context.processes?.pipe?.held(run) ?? false : undefined,
  );
  return ended === "unasked" ? "untouched" : ended;
}

/**
 * Whether the run under `pid` is the one its record names: false once no
 * program holds the number or, on Windows with the birth its record keeps,
 * another program does; null where Windows cannot open it or read its birth.
 * A record without a birth, from an earlier version, and a Mac or Linux run
 * are read by their number alone. Only true lets a reader treat the run as
 * its own - to join beside it, stop it or ask it to end - while a wait for its
 * end reads null as still running.
 */
export function runIdentity(pid: number, birth?: string): boolean | null {
  if (!processAlive(pid)) return false;
  if (!birth || !hostPlatformProfile().windows) return true;
  return windowsRunHolds(pid, birth);
}

/**
 * What a force stop of the agent's own run did, as `endRunByForce` answers:
 * `ended` by its stop, `gone` on its own with its stop never acted on,
 * `withdrawn` where it still runs and its stop never acts; `untouched`
 * where nothing was asked of it. A stop it claimed is waited for until one
 * of these is known.
 */
export type AgentRunEnd = "ended" | "gone" | "untouched" | "withdrawn";
