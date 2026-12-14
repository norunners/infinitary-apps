import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { writePrivate } from "../devices/identity";
import { linuxStartup, type SystemdRuntime } from "./linuxStartup";

/**
 * One service lifecycle for every agent this app keeps with a user's own
 * service manager (docs/helper.md, "In the background"; docs/run.md, "The
 * window starts it" and "Starting at boot"): the work computer's agent
 * (./background.ts), the window's run agent (./runAgent.ts) and
 * `start-at-boot` (src/main/startAtBoot.ts) write, start at login, load,
 * stop with a check and restart through these, with one plist and one unit
 * text whose keep-alive rule is a parameter. Task Scheduler's one lifecycle
 * is ./windowsTask.ts.
 */

/** How this app starts itself: its executable, and before `work` the folder an unpackaged run loads. */
export type Launcher = { executable: string; args: readonly string[] };

/**
 * What one call to the service manager answered: `launchctl`, or `systemctl
 * --user`; `code` is its exit status, absent where it did not exit on its own,
 * as one that timed out or could not be run.
 */
export type LaunchctlResult = { ok: boolean; output: string; code?: number };

/**
 * Asks the service manager; `program` names the one it runs, which a
 * process of its own can run too (`reloadInBackground`), and is absent for
 * a stand-in asked in this process.
 */
export type Launchctl = ((args: readonly string[]) => Promise<LaunchctlResult>) & {
  readonly program?: string;
  /**
   * How long a job just loaded or asked to start is watched for its start
   * (`watchJobStart`); a stand-in that answers at once shortens it.
   */
  readonly startWaitMs?: number;
};

/** `systemctl`, which every systemd step here asks with `--user` first. */
export type Systemctl = Launchctl;

/** Startup outcome: running, verified next login, refusal, unsupported setup, or unreadable facts. */
export type InBackgroundNow = "running" | "at-login" | "failed" | "unavailable" | "unknown";

/**
 * A Mac agent's load, as `loadAgent` answers it: as `InBackgroundNow`, or
 * `never-ran` where launchd took the job and never started it, even when
 * asked directly.
 */
export type MacLoad = InBackgroundNow | "never-ran";

/** An agent's label and the file it is set up by. */
export type Agent = { label: string; file: string };

/**
 * What a stop answered: `kept` while the service manager may still hold the
 * job and start its run again, with its own words; a caller that needs the
 * job gone says so, and one that waits on the data folder's lock instead
 * reads that.
 */
export type StopAnswer = { kept: boolean; said: string };

/**
 * When the service manager starts the run again by itself. `whilePresent`:
 * whenever it ends while any of these files is there, as the work computer's
 * agent runs while its grant is (launchd's `PathState`, systemd's
 * `ExecCondition` with `Restart=always`). `afterFailure`: only after an end
 * that is not a clean stop, an update's 75 among them (launchd's
 * `SuccessfulExit`, systemd's `Restart=on-failure`), and on Linux never after
 * one of `preventExits` (`RestartPreventExitStatus`), which launchd cannot
 * spare.
 */
export type KeepAlive =
  | { whilePresent: readonly string[] }
  | { afterFailure: { preventExits?: readonly number[] } };

const xml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One `<string>` of an agent plist as `agentPlist` writes it. */
export function plistString(text: string): string {
  return xml(text);
}

/** The lines that start an agent's run at the priority of an app the person started. */
const STARTS_AS_APP = ["\t<key>ProcessType</key>", "\t<string>Interactive</string>"];

/**
 * A Mac agent's file: `launcher` then `command` run at load and kept alive
 * by `keepAlive`. `aqua` keeps it to the logged-in session, never a remote
 * connection's. Named `interactive`, launchd starts the run as an app the
 * person started; unnamed, as a throttled daemon, where it and every process
 * under it - a crewmate's builds and tests among them - run below the
 * computer's other work and starve while it is busy (INF-247). What it says
 * goes to `log`; `env` is what it carries of the starting process's
 * environment.
 */
export function agentPlist(options: {
  label: string;
  launcher: Launcher;
  command: readonly string[];
  keepAlive: KeepAlive;
  aqua?: boolean;
  interactive: boolean;
  log: string;
  env: Readonly<Record<string, string>>;
}): string {
  const words = [options.launcher.executable, ...options.launcher.args, ...options.command];
  const env = Object.entries(options.env);
  const keep = options.keepAlive;
  // i18n-exempt: a property list launchd reads, never shown to a person.
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "\t<key>Label</key>",
    `\t<string>${xml(options.label)}</string>`,
    "\t<key>ProgramArguments</key>",
    "\t<array>",
    ...words.map((word) => `\t\t<string>${xml(word)}</string>`),
    "\t</array>",
    ...(options.aqua ? ["\t<key>LimitLoadToSessionType</key>", "\t<string>Aqua</string>"] : []),
    "\t<key>RunAtLoad</key>",
    "\t<true/>",
    "\t<key>KeepAlive</key>",
    "\t<dict>",
    ...("whilePresent" in keep
      ? [
          "\t\t<key>PathState</key>",
          "\t\t<dict>",
          ...keep.whilePresent.flatMap((file) => [
            `\t\t\t<key>${xml(file)}</key>`,
            "\t\t\t<true/>",
          ]),
          "\t\t</dict>",
        ]
      : ["\t\t<key>SuccessfulExit</key>", "\t\t<false/>"]),
    "\t</dict>",
    ...(options.interactive ? STARTS_AS_APP : []),
    "\t<key>StandardOutPath</key>",
    `\t<string>${xml(options.log)}</string>`,
    "\t<key>StandardErrorPath</key>",
    `\t<string>${xml(options.log)}</string>`,
    ...(env.length > 0
      ? [
          "\t<key>EnvironmentVariables</key>",
          "\t<dict>",
          ...env.flatMap(([key, value]) => [
            `\t\t<key>${xml(key)}</key>`,
            `\t\t<string>${xml(value)}</string>`,
          ]),
          "\t</dict>",
        ]
      : []),
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

/**
 * Chromium's display system for a Linux unit's run: X11, on the display the
 * run starts of its own (src/main/ownDisplay.ts). Chromium chooses once, at
 * its start, before the app's code runs, so only the command line can choose
 * for it; left to choose, Electron picks Wayland from the session the user's
 * systemd describes, a session the run must outlive and may not reach.
 */
export const OWN_DISPLAY_SWITCH = "--ozone-platform=x11";

/**
 * What a Linux unit does after every end of its run, a refused start, a
 * clean stop and a crash alike: it lets go of this user's AppImage mounts
 * that nothing serves any more (#775). An AppImage's runtime mounts the file
 * with FUSE at `$TMPDIR/.mount_<name>` and serves it from a process of its
 * own beside the app, which takes the mount down once the app has gone. In
 * a unit that process is in the run's group, and `KillMode=mixed` ends
 * everything left there with SIGKILL as soon as the run itself has ended,
 * nearly always before it took the mount down; every end then left a mount
 * that answers "Transport endpoint is not connected", until FUSE's limit on
 * mounts (`mount_max`, 1000 by default) refused every AppImage there.
 *
 * systemd runs it once the group is empty, so the run's own mount reads as
 * not connected by then. Only a FUSE mount of this user's at an AppImage's
 * `.mount_` folder whose server is gone is taken down, lazily, and its empty
 * folder removed: a mount a running AppImage serves still lists, and is left
 * alone, as is one whose folder's name holds a character `/proc` escapes.
 * Its own failure changes nothing of the unit's (`-`), so a clean stop
 * stays clean.
 */
// i18n-exempt: a command systemd runs, never shown to a person.
const LEFT_MOUNTS = [
  'm="$(cat /proc/self/mounts)" || exit 0',
  'u="$(id -u)"',
  `printf '%s\\n' "$m" | while read -r s d t o r; do case "$t" in fuse|fuse.*) ;; *) continue ;; esac`,
  'case "$d" in */.mount_*) ;; *) continue ;; esac',
  'case ",$o," in *",user_id=$u,"*) ;; *) continue ;; esac',
  'LC_ALL=C ls -- "$d" 2>&1 >/dev/null | grep -q "not connected" || continue',
  'fusermount -uz -- "$d" 2>/dev/null || fusermount3 -uz -- "$d" 2>/dev/null || continue',
  'rmdir -- "$d" 2>/dev/null',
  "done",
  "exit 0",
].join("; ");

/**
 * A Linux user service: `launcher` then `command`, started by that user's own
 * systemd whenever they are logged in (`WantedBy=default.target`), and again
 * ten seconds after an end `keepAlive` names; `StartLimitIntervalSec=0` never
 * gives up starting it, as launchd does not. `whilePresent` runs it only while
 * one of its files is there. What it says goes to `log`, or this user's
 * journal without one; `env` is what it carries of the starting process's
 * environment.
 */
export function agentUnit(options: {
  title: string;
  description: string;
  launcher: Launcher;
  command: readonly string[];
  keepAlive: KeepAlive;
  log?: string;
  env: Readonly<Record<string, string>>;
}): string {
  const words = [
    options.launcher.executable,
    ...options.launcher.args,
    OWN_DISPLAY_SWITCH,
    ...options.command,
  ];
  const keep = options.keepAlive;
  const log = options.log === undefined ? undefined : unitValue(options.log);
  return [
    `# ${options.title}`,
    "[Unit]",
    `Description=${options.description}`,
    "StartLimitIntervalSec=0",
    "",
    "[Service]",
    "Type=simple",
    // Its run draws on a display of its own rather than a Wayland session's,
    // which goes when that session does (src/main/ownDisplay.ts).
    "UnsetEnvironment=WAYLAND_DISPLAY",
    ...("whilePresent" in keep
      ? [
          // i18n-exempt: a command systemd runs, never shown to a person.
          `ExecCondition=/bin/sh -c ${unitWord(keep.whilePresent.map((_, at) => `test -e "$${at + 1}"`).join(" || "))} sh ${keep.whilePresent.map(unitWord).join(" ")}`,
        ]
      : []),
    `ExecStart=${words.map(unitWord).join(" ")}`,
    ...("whilePresent" in keep
      ? ["Restart=always", "RestartSec=10"]
      : [
          "Restart=on-failure",
          "RestartSec=10",
          ...(keep.afterFailure.preventExits?.length
            ? [`RestartPreventExitStatus=${keep.afterFailure.preventExits.join(" ")}`]
            : []),
        ]),
    // launchd's own wait before it ends an agent that does not stop. The
    // run hears the stop first; its display goes once the run has.
    "TimeoutStopSec=20",
    "KillMode=mixed",
    // i18n-exempt: a command systemd runs, never shown to a person.
    `ExecStopPost=-/bin/sh -c ${unitWord(LEFT_MOUNTS)}`,
    ...Object.entries(options.env).map(
      ([key, value]) => `Environment=${unitQuoted(`${key}=${value}`)}`,
    ),
    ...(log === undefined ? [] : [`StandardOutput=append:${log}`, `StandardError=append:${log}`]),
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

/** A value a unit file holds as it is: one line, with systemd's specifiers kept literal. */
function unitValue(text: string): string {
  if (/[\n\r\0]/.test(text)) throw new Error("A unit file cannot hold a line break.");
  return text.replace(/%/g, "%%");
}

/** A quoted string in a unit file, its escapes and specifiers kept literal. */
function unitQuoted(text: string): string {
  return `"${unitValue(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** One word of a unit file's command line: quoted, and its variables kept literal too. */
export function unitWord(text: string): string {
  return unitQuoted(text).replace(/\$/g, "$$$$");
}

/**
 * The folder this user's own systemd reads their services from: under the
 * person's `XDG_CONFIG_HOME` when they moved it there, an absolute path,
 * else `~/.config` (the XDG base directory rule systemd follows).
 */
export function userConfigHome(env: NodeJS.ProcessEnv, homeDir: string): string {
  const xdg = env.XDG_CONFIG_HOME?.trim();
  return xdg && isAbsolute(xdg) ? xdg : join(homeDir, ".config");
}

/** This user's systemd services folder under `configHome` (`userConfigHome`). */
export function systemdUserUnits(configHome: string): string {
  return join(configHome, "systemd", "user");
}

export function userUnitsDir(env: NodeJS.ProcessEnv, homeDir: string): string {
  return systemdUserUnits(userConfigHome(env, homeDir));
}

/** The link that has a user's login start a service: beside its file, in `default.target.wants`. */
export function wantedBy(file: string): string {
  return join(dirname(file), "default.target.wants", basename(file));
}

/** What `launchctl print` says of a job's runs: how many it started, and whether one runs now. */
export type JobRuns = { runs: number; running: boolean };

/**
 * A job's runs from `launchctl print <domain>/<label>`: `runs` counts every
 * start launchd tried, a failed one included, and a live run shows its `pid`.
 * Null where the answer names no runs, as a stand-in's or another macOS's.
 */
export function jobRunsOf(print: string): JobRuns | null {
  const runs = /^\s*runs = (\d+)\s*$/m.exec(print)?.[1];
  if (runs === undefined) return null;
  return {
    runs: Number(runs),
    running: /^\s*pid = \d+\s*$/m.test(print) || /^\s*state = running\s*$/m.test(print),
  };
}

/** How long a job is watched for its start. */
const JOB_START_WAIT_MS = 3_000;

/**
 * The pause before the next read of a job not started yet: launchd runs a job
 * at load within a few milliseconds, so the first reads come soon after
 * another and the pause doubles from 10 ms up to 250 ms, which a held job's
 * whole wait then reads at. launchd sends no event a start can wait on.
 */
export function jobStartLookMs(reads: number): number {
  return Math.min(250, 10 * 2 ** Math.max(0, reads - 1));
}

/** What `watchJobStart` saw, with launchd's last answer and, where it names them, the job's runs. */
export type JobStart =
  | { start: "unreadable"; print: string }
  | { start: "started" | "never-started"; print: string; runs: number };

/**
 * Reads the job until launchd started it since `before` (a run now, or more
 * runs than then), until its answer names no runs, or until the wait ends:
 * started, never started, or unreadable, with its last answer.
 */
export async function watchJobStart(
  launchctl: Launchctl,
  job: string,
  before: number,
): Promise<JobStart> {
  const until = Date.now() + (launchctl.startWaitMs ?? JOB_START_WAIT_MS);
  for (let reads = 1; ; reads += 1) {
    const read = await launchctl(["print", job]);
    const runs = read.ok ? jobRunsOf(read.output) : null;
    if (!runs) return { start: "unreadable", print: read.output };
    if (runs.running || runs.runs > before)
      return { start: "started", print: read.output, runs: runs.runs };
    const left = until - Date.now();
    if (left <= 0) return { start: "never-started", print: read.output, runs: runs.runs };
    await new Promise((resolve) => setTimeout(resolve, Math.min(jobStartLookMs(reads), left)));
  }
}

/**
 * A Mac start of a job launchd took, a normal start at load included, as
 * typed facts a problem report carries (docs/feedback.md, "What a report
 * holds"): whether it ran in the end, its run count then, and whether launchd
 * was asked directly to start it.
 */
export type MacStartFacts = {
  outcome: "started" | "never-ran";
  runs: number;
  directStart: boolean;
};

/**
 * Asks launchd directly to start `job` and watches it start since `before`.
 * One still not started is logged with launchd's answers, for a person reading
 * the app's log; a problem report carries only `MacStartFacts`.
 */
export async function startJobDirectly(
  launchctl: Launchctl,
  job: string,
  before: number,
): Promise<JobStart> {
  // Without -k, so a run that started meanwhile is left alone.
  const kick = await launchctl(["kickstart", job]);
  const after = await watchJobStart(launchctl, job, before);
  if (after.start === "never-started")
    console.warn(
      `[launchd] ${job} was asked to start directly and never started (${kick.output || `exit ${kick.code ?? "unknown"}`}):\n${after.print}`,
    );
  return after;
}

/**
 * Loads a Mac agent from its file in this user's session: running once
 * launchd took it and started it, failed when it refused, and at-login with
 * no session. One left loaded goes first, so launchd reads the file again and
 * a run going under the earlier file is replaced. A job launchd took and never
 * started (`runs = 0`), as while its session holds every start at load
 * (launchd's on-demand-only mode), is asked once to start directly, which
 * runs it there; still not started, it is `never-ran`, which each caller
 * answers by what runs instead. An answer that names no runs is taken as
 * started, as before this check.
 */
export async function loadAgent(
  launchctl: Launchctl,
  uid: number,
  agent: Agent,
  started?: (facts: MacStartFacts) => void,
): Promise<MacLoad> {
  const domain = `gui/${uid}`;
  const job = `${domain}/${agent.label}`;
  await launchctl(["bootout", job]);
  if ((await launchctl(["bootstrap", domain, agent.file])).ok) {
    const atLoad = await watchJobStart(launchctl, job, 0);
    if (atLoad.start === "unreadable") return "running";
    if (atLoad.start === "started") {
      started?.({ outcome: "started", runs: atLoad.runs, directStart: false });
      return "running";
    }
    const after = await startJobDirectly(launchctl, job, 0);
    if (after.start === "unreadable") return "running";
    const outcome = after.start === "started" ? "started" : "never-ran";
    started?.({ outcome, runs: after.runs, directStart: true });
    return outcome === "started" ? "running" : "never-ran";
  }
  // launchd knows the domain only while the user is logged in: asking for it
  // tells an absent session from a refusal, without reading launchctl's words.
  const session = await launchctl(["print", domain]);
  return session.ok ? "failed" : "at-login";
}

/** launchctl's exit status for a service its domain does not hold (`launchctl print`). */
const LAUNCHD_NO_SUCH_SERVICE = 113;

/**
 * Whether launchd may still hold a job its `bootout` answered: only a job
 * launchd says it does not hold is let go; one it still holds may start its
 * run again, and one it cannot say about may too.
 */
export async function launchdKeeps(
  launchctl: Launchctl,
  job: string,
  bootout: LaunchctlResult,
): Promise<boolean> {
  return !bootout.ok && (await launchctl(["print", job])).code !== LAUNCHD_NO_SUCH_SERVICE;
}

/** Writes a Mac agent's file; launchd reads `~/Library/LaunchAgents` at every login by itself. */
export function writeAgent(agent: Agent, text: string): void {
  mkdirSync(dirname(agent.file), { recursive: true });
  writePrivate(agent.file, text);
}

/** How long a reload asks launchd to let a label go, and how often: past launchd's own 20 s force. */
const LAUNCHD_LET_GO_MS = 30_000;
const LAUNCHD_ASK_EVERY_MS = 500;

/**
 * Has launchd let an agent's job go and load it again from its file, true
 * once launchd took it. A bootout answers before a run that is still ending
 * has gone, and a bootstrap while launchd still lets that job go answers 5
 * (Input/output error) and loads nothing, so after a refused bootstrap
 * launchd is asked until it lets the label go, never a process number read,
 * and the file is loaded once more.
 */
export async function reloadAgent(
  launchctl: Launchctl,
  uid: number,
  agent: Agent,
): Promise<boolean> {
  const domain = `gui/${uid}`;
  const job = `${domain}/${agent.label}`;
  await launchctl(["bootout", job]);
  if ((await launchctl(["bootstrap", domain, agent.file])).ok) return true;
  for (let waited = 0; waited < LAUNCHD_LET_GO_MS; waited += LAUNCHD_ASK_EVERY_MS) {
    if (!(await launchctl(["print", job])).ok) break;
    await new Promise((resolve) => setTimeout(resolve, LAUNCHD_ASK_EVERY_MS));
  }
  return (await launchctl(["bootstrap", domain, agent.file])).ok;
}

/**
 * `reloadAgent` as one command for the system's own shell, with the same
 * asks in the same order: for a process outside the agent's run, which the
 * bootout ends (`reloadInBackground`, an update trial's watcher).
 */
export function reloadAgentCommand(
  program: string,
  uid: number,
  agent: Agent,
): [string, ...string[]] {
  const asks = LAUNCHD_LET_GO_MS / LAUNCHD_ASK_EVERY_MS;
  const every = LAUNCHD_ASK_EVERY_MS / 1000;
  // i18n-exempt: a shell script for the system's own shell, never words a person reads.
  const script = `"$0" bootout "$1"; "$0" bootstrap "$2" "$3" && exit 0; i=0; while [ "$i" -lt ${asks} ] && "$0" print "$1" >/dev/null 2>&1; do sleep ${every}; i=$((i+1)); done; exec "$0" bootstrap "$2" "$3"`;
  return ["/bin/sh", "-c", script, program, `gui/${uid}/${agent.label}`, `gui/${uid}`, agent.file];
}

/** launchd's lifecycle for this user's agents, in their own session (`gui/<uid>`). */
export function launchdLifecycle(launchctl: Launchctl, uid: number) {
  const domain = `gui/${uid}`;
  const job = (label: string) => `${domain}/${label}`;
  return {
    write: writeAgent,
    load: (agent: Agent, started?: (facts: MacStartFacts) => void) =>
      loadAgent(launchctl, uid, agent, started),
    /** Loads the file again with no check of its start: a resume after a pause that changed nothing. */
    async bootstrap(agent: Agent): Promise<boolean> {
      return (await launchctl(["bootstrap", domain, agent.file])).ok;
    },
    /**
     * Lets the job go, which ends its run: launchd sends it SIGTERM and SIGKILL
     * after its exit timeout, 20 s unless the agent says otherwise.
     */
    async stop(label: string): Promise<StopAnswer> {
      const out = await launchctl(["bootout", job(label)]);
      return { kept: await launchdKeeps(launchctl, job(label), out), said: out.output };
    },
    /** Asks launchd to start the job's run, without `-k`, so a run going is left alone. */
    async start(label: string): Promise<boolean> {
      return (await launchctl(["kickstart", job(label)])).ok;
    },
    /**
     * Stops its run and starts it again from the file as it is, forcing a
     * stop that hangs past launchd's own limit: running once started,
     * at-login with nobody logged in as this user, failed when launchd refused.
     */
    async restart(agent: Agent): Promise<InBackgroundNow> {
      if (!(await launchctl(["print", domain])).ok) return "at-login";
      return (await reloadAgent(launchctl, uid, agent)) ? "running" : "failed";
    },
    /** Whether launchd holds the job in this user's session; at-login with no session. */
    async state(label: string): Promise<InBackgroundNow> {
      if (!(await launchctl(["print", domain])).ok) return "at-login";
      return (await launchctl(["print", job(label)])).ok ? "running" : "failed";
    },
  };
}

/**
 * How a unit's ActiveState reads (systemd.unit(5)): running or about to,
 * deactivating included since it may still run; stopped once it is not
 * running and will not start again on its own (inactive, which a unit systemd
 * does not hold reads too, or failed); unknown for anything else. Read by the
 * property, never by is-active's status, which says a unit waiting to start
 * again is activating.
 */
export function systemdActivity(state: string): "running" | "stopped" | "unknown" {
  const active = state.trim();
  if (["active", "activating", "reloading", "deactivating"].includes(active)) return "running";
  return active === "inactive" || active === "failed" ? "stopped" : "unknown";
}

/**
 * systemd's lifecycle for this user's services: `systemctl` is the program
 * itself, asked with `--user` here, and `runtime` whether systemd runs on
 * this computer (`linuxStartup`).
 */
export function systemdLifecycle(
  systemctl: Systemctl,
  uid: number,
  runtime?: () => SystemdRuntime,
) {
  const user = (args: readonly string[]) => systemctl(["--user", ...args]);
  const activity = async (unit: string) => {
    const read = await user(["show", "--property=ActiveState", "--value", unit]);
    return read.ok ? systemdActivity(read.output) : "unknown";
  };
  const readiness = () => linuxStartup(systemctl, uid, runtime);
  const lifecycle = {
    /** Whether this user's systemd can be asked now, will be at their login, or cannot be at all. */
    readiness,
    /**
     * Writes the unit's file, and with `atLogin` the link that has this user's
     * login start it, made here as `systemctl --user enable` makes it, so it
     * starts at the next login even when their systemd cannot be asked now.
     */
    write(file: string, text: string, atLogin?: boolean): void {
      mkdirSync(dirname(file), { recursive: true });
      writePrivate(file, text);
      if (atLogin !== undefined) lifecycle.atLogin(file, atLogin);
    },
    atLogin(file: string, on: boolean): void {
      const wants = wantedBy(file);
      rmSync(wants, { force: true });
      if (!on) return;
      mkdirSync(dirname(wants), { recursive: true });
      symlinkSync(file, wants);
    },
    startsAtLogin: (file: string) => existsSync(wantedBy(file)),
    /** Takes the unit's link and file away, so no login starts it, and has systemd read that. */
    async remove(file: string): Promise<void> {
      rmSync(wantedBy(file), { force: true });
      rmSync(file, { force: true });
      await user(["daemon-reload"]);
    },
    /** Has systemd read the unit files again. */
    async reload(): Promise<boolean> {
      return (await user(["daemon-reload"])).ok;
    },
    /**
     * Starts the unit now from its file as written: systemd reads the files
     * again and a run going under an earlier file stops first, so the new one
     * runs, as a Mac's load does. Running once started, else as this user's
     * systemd can be reached: re-read after a refusal, since its manager may
     * have stopped meanwhile, and a failed read alone never promises a login.
     * `write`, when given, writes the unit once systemd can be asked, so
     * nothing is written where it cannot start.
     */
    async load(unit: string, write?: () => void): Promise<InBackgroundNow> {
      const ready = await readiness();
      if (ready !== "available") return ready;
      write?.();
      if ((await lifecycle.reload()) && (await user(["restart", unit])).ok) return "running";
      const after = await readiness();
      return after === "available" ? "failed" : after;
    },
    /** Stops the unit's run, waiting for it to end, with whether systemd may still run it. */
    async stop(unit: string): Promise<StopAnswer> {
      const out = await user(["stop", unit]);
      return {
        kept: !out.ok && (await activity(unit)) !== "stopped",
        said: out.output,
      };
    },
    /**
     * Lets the unit go without waiting, for a run that asks it of its own
     * service, whose stop ends this process: systemd reads the files again
     * and forgets an earlier failure first.
     */
    async letGo(unit: string): Promise<void> {
      await user(["daemon-reload"]);
      await user(["reset-failed", unit]);
      await user(["stop", "--no-block", unit]);
    },
    /** Starts the unit's run unless one runs. */
    async start(unit: string): Promise<boolean> {
      return (await user(["start", unit])).ok;
    },
    /** Stops its run and starts it again; the unit's own TimeoutStopSec forces a stop that hangs past 20 s. */
    async restart(unit: string): Promise<InBackgroundNow> {
      const ready = await readiness();
      if (ready !== "available") return ready;
      return (await user(["restart", unit])).ok ? "running" : "failed";
    },
    /** Whether the unit runs now, as this user's systemd holds it. */
    async state(unit: string): Promise<InBackgroundNow> {
      const ready = await readiness();
      if (ready !== "available") return ready;
      const now = await activity(unit);
      return now === "running" ? "running" : now === "stopped" ? "failed" : "unknown";
    },
  };
  return lifecycle;
}
