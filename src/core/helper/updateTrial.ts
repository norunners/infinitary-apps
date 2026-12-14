import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { UPDATE_RETURN_MS } from "@shared/workUpdate";
import { z } from "zod";
import { writePrivate } from "../devices/identity";
import { shellWord } from "../devices/shellWord";
import { hostEnv } from "../hostEnv";
import type { BackgroundContext, Service } from "./background";
import { reloadAgentCommand } from "./serviceLifecycle";

/**
 * A copy that does not start (docs/helper.md, "A copy that does not start").
 * An update over the connection keeps the copy it replaces beside the new
 * one (`<app>.previous`) and writes a trial (`app/trial.json`). The new
 * copy's run ends the trial the first time it reaches the home: the
 * previous copy goes. Should it not reach the home within the update's
 * wait (`UPDATE_RETURN_MS`) - it exits at start, or starts and never
 * connects - a watcher the old run left behind puts the previous copy back
 * at the same path, keeps what failed (`app/went-back.json`) and has the
 * service manager start the background again, now from the previous copy.
 * That run's hello tells the home that the copy it sent did not start here,
 * once: the home names its own version, the one it sent.
 *
 * A Mac's first update, an update across the rename and an update over
 * Remote Login rewrite more than the copy: they set aside what they replace
 * (`setAside`, in `app/before-update`) and the watcher puts each thing back,
 * takes away what the new copy set up and has the service manager read the
 * agent anew (`TrialRestore`).
 *
 * The watcher and helper claim the same unique file by rename. The record
 * still signals an active trial until restoration has finished.
 */

const TRIAL_FILE = "trial.json";
const WENT_BACK_FILE = "went-back.json";
const PREVIOUS = ".previous";
const SET_ASIDE = "before-update";
const PACKAGE_ROUTE = "package-route";
const KEPT_COPY_REFUSED = "kept-copy-refused";

const trialSchema = z.strictObject({
  version: z.literal(1),
  id: z.uuid().optional(),
  packageInstaller: z.number().int().positive().optional(),
  /** The copy the background starts: the new one while the trial lasts. */
  app: z.string().min(1),
  /** The copy it replaced, kept until the new one reached the home. */
  previous: z.string().min(1),
});
type Trial = z.infer<typeof trialSchema>;

export function previousOf(app: string): string {
  return `${app}${PREVIOUS}`;
}

/** Where the trial is written: gone once the new copy reached the home, or the watcher went back. */
export function trialPathOf(dataDir: string): string {
  return trialPath(dataDir);
}

export function trialInProgress(dataDir: string): boolean {
  const path = trialPath(dataDir);
  return existsSync(path) || existsSync(`${path}.going`) || existsSync(`${path}.ending`);
}

function trialPath(dataDir: string): string {
  return join(dataDir, "app", TRIAL_FILE);
}

function wentBackPath(dataDir: string): string {
  return join(dataDir, "app", WENT_BACK_FILE);
}

function claimPath(path: string, trial: Trial | null): string {
  return trial?.id ? `${path}.${trial.id}` : path;
}

function readTrial(path: string): Trial {
  return trialSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

export function beginTrial(
  dataDir: string,
  app: string,
  previous = previousOf(app),
  packageInstaller?: number,
): void {
  if (trialInProgress(dataDir)) throw new Error("An update is already on trial.");
  const trial: Trial = { version: 1, id: randomUUID(), app, previous, packageInstaller };
  const path = trialPath(dataDir);
  const claim = claimPath(path, trial);
  const text = `${JSON.stringify(trial, null, 2)}\n`;
  writePrivate(claim, text);
  try {
    writePrivate(path, text);
  } catch (error) {
    rmSync(claim, { force: true });
    throw error;
  }
}

/** Once reserved, the switch keeps the claim until its last write or the installer exits. */
export function reservePackageSwitch(dataDir: string): () => void {
  const path = trialPath(dataDir);
  const claim = claimPath(path, readTrial(path));
  const switching = `${claim}.switching`;
  renameSync(claim, switching);
  return () => renameSync(switching, claim);
}

function takeTrial(
  dataDir: string,
  finish?: (trial: Trial) => void,
  ownsSwitch = false,
  abandonedRollback = false,
): "ended" | "restoring" | "none" {
  const path = trialPath(dataDir);
  const record = existsSync(path) ? path : `${path}.ending`;
  if (!existsSync(record)) return existsSync(`${path}.going`) ? "restoring" : "none";
  let trial: Trial | null = null;
  try {
    trial = readTrial(record);
  } catch {
    // A record that predates the claim, or is unreadable, uses the record itself.
  }
  const claim = claimPath(path, trial);
  const ending = `${claim}.ending`;
  try {
    renameSync(claim, ending);
  } catch {
    if (!existsSync(ending)) {
      if (!ownsSwitch || !trial?.packageInstaller) return "restoring";
      try {
        renameSync(`${claim}.switching`, ending);
      } catch {
        if (!abandonedRollback) return "restoring";
        try {
          renameSync(`${claim}.going`, ending);
        } catch {
          return "restoring";
        }
      }
    }
  }
  if (trial) finish?.(trial);
  rmSync(path, { force: true });
  rmSync(ending, { force: true });
  return "ended";
}

/** A synchronous rollback owns the trial but still needs its backup. */
export function disarmTrial(dataDir: string, ownsSwitch = false): boolean {
  return takeTrial(dataDir, undefined, ownsSwitch) !== "restoring";
}

function discardBackup(trial: Trial): void {
  rmSync(trial.previous, { recursive: true, force: true });
}

function packageWatcherUnit(trial: Trial): string {
  return `infinitary-update-${trial.id}.service`;
}

/** The package can start after its unit was restored but before the watcher finished. */
export function packageRollbackWatcher(dataDir: string): string | undefined {
  const path = trialPath(dataDir);
  if (!existsSync(path)) return;
  const trial = readTrial(path);
  if (trial.packageInstaller && existsSync(`${claimPath(path, trial)}.going`))
    return packageWatcherUnit(trial);
}

/** A restarted package holds the worker lock: its prior installer cannot still write. */
export function recoverPackageTrial(
  dataDir: string,
  unit: string,
  abandonedRollback = false,
): boolean {
  const path = trialPath(dataDir);
  if (!existsSync(path) || !readTrial(path).packageInstaller) return false;
  return (
    takeTrial(
      dataDir,
      (trial) => {
        putBack(
          savedFiles(trial.previous, [unit, join(dataDir, "installed.json")]),
          trial.previous,
        );
        rmSync(trial.app, { force: true });
        rmSync(packageRoutePath(dataDir), { recursive: true, force: true });
      },
      true,
      abandonedRollback,
    ) === "ended"
  );
}

export function endTrial(dataDir: string): boolean {
  if (takeTrial(dataDir, discardBackup) !== "ended") return false;
  forgetWentBack(dataDir);
  return true;
}

/** Do not remove units while a watcher that won the claim can still restore them. */
export function cancelTrialForRemoval(dataDir: string): boolean {
  if (takeTrial(dataDir, discardBackup) === "restoring") return false;
  forgetWentBack(dataDir);
  return true;
}

/**
 * Whether a watcher went back here from a copy the home sent, which the next
 * hello says until the home has heard it (`forgetWentBack`).
 */
export function readWentBack(dataDir: string): boolean {
  return existsSync(wentBackPath(dataDir));
}

/** The home heard that the copy it sent did not start here: it is not said again. */
export function forgetWentBack(dataDir: string): void {
  rmSync(wentBackPath(dataDir), { force: true });
}

/**
 * What a watcher puts back when it goes back: each thing the update set
 * aside inside the trial's previous, at its own place (`restore`, in order),
 * what the new copy set up that goes (`remove`), and the service manager's
 * commands that start the background again from what was put back (`commands`,
 * run last). A copy kept at the same path puts back that one copy and asks
 * for a restart; an update that rewrote the agent puts its file and record
 * back too and has the agent read anew (`TrialWatch.reload`).
 */
type RestorePair = { from: string; to: string; copy?: true };

export type TrialRestore = {
  restore: readonly RestorePair[];
  remove: readonly string[];
  commands: readonly (readonly string[])[];
};

/**
 * The watcher, in the system's own shell so it needs nothing of the copy it
 * watches: it waits while the trial is open, up to its seconds; a trial
 * still open then is taken (one rename), each thing set aside is put back at
 * its place without first deleting the current copy, what the new copy set
 * up goes, the trial is kept as what went back,
 * and the service manager's own commands run last.
 */
export function watcherScript(
  at: {
    trial: string;
    claim: string;
    previous: string;
    back: string;
    seconds: number;
    packageInstaller?: number;
    lostWatcher?: true;
  },
  restore: TrialRestore,
): string {
  const q = shellWord;
  const trial = q(at.trial);
  const claim = q(at.claim);
  const going = q(`${at.claim}.going`);
  const switching = q(`${at.claim}.switching`);
  // i18n-exempt: shell condition; the second claim check covers a switch that just released it.
  const pending = at.packageInstaller
    ? `{ [ -e ${claim} ] || [ -e ${switching} ] || [ -e ${claim} ]; }`
    : `[ -e ${claim} ]`;
  // i18n-exempt: a shell script for the system's own shell, never words a person reads.
  const lines = [
    "i=0",
    `while ${pending} && [ "$i" -lt ${Math.max(0, Math.floor(at.seconds))} ]; do sleep 1; i=$((i+1)); done`,
    ...(at.lostWatcher
      ? [
          `[ -e ${going} ] || mv ${claim} ${going} 2>/dev/null || mv ${switching} ${going} 2>/dev/null || exit 0`,
        ]
      : at.packageInstaller
        ? [
            `while ! mv ${claim} ${going} 2>/dev/null; do`,
            `  if [ ! -e ${switching} ]; then mv ${claim} ${going} 2>/dev/null || exit 0; break; fi`,
            `  if ! kill -0 ${at.packageInstaller} 2>/dev/null; then mv ${switching} ${going} 2>/dev/null || exit 0; break; fi`,
            "  sleep 1",
            "done",
          ]
        : [`mv ${claim} ${going} 2>/dev/null || exit 0`]),
    ...(at.packageInstaller || at.lostWatcher
      ? []
      : [
          `trap ${q(`rm -f ${trial} ${going}`)} EXIT`,
          `if [ ! -e ${q(at.previous)} ]; then exit 0; fi`,
        ]),
  ];
  for (const { from, to, copy } of restore.restore) {
    if (copy) {
      // i18n-exempt: shell commands; stage on the destination filesystem before replacing a file.
      lines.push(
        `if [ -e ${q(from)} ]; then`,
        `  tmp=$(mktemp ${q(join(dirname(to), ".infinitary-restore.XXXXXX"))}) || exit 1`,
        `  if ! cp -p ${q(from)} "$tmp" || ! mv -f "$tmp" ${q(to)}; then rm -f "$tmp"; exit 1; fi`,
        "fi",
      );
      continue;
    }
    const failed = q(`${to}.failed`);
    // i18n-exempt: shell lines.
    lines.push(
      `if [ -e ${q(from)} ]; then`,
      `  rm -rf ${failed}`,
      `  if [ -e ${q(to)} ]; then mv ${q(to)} ${failed} || exit 1; fi`,
      `  mv ${q(from)} ${q(to)} || { mv ${failed} ${q(to)}; rm -f ${going}; exit 1; }`,
      `  rm -rf ${failed}`,
      "fi",
    );
  }
  // i18n-exempt: shell lines.
  for (const path of restore.remove) lines.push(`rm -rf ${q(path)}`);
  // i18n-exempt: shell lines.
  lines.push(
    `rm -rf ${q(at.previous)}`,
    `rm -f ${trial}`,
    `mv ${going} ${q(at.back)}`,
    "trap - EXIT",
  );
  for (const command of restore.commands) lines.push(command.map(q).join(" "));
  return lines.join("\n");
}

/**
 * How this computer's service manager starts the background again from
 * outside its run, and how a process outlives that run: none when it cannot
 * be asked from a program of its own, and then no trial is kept.
 *
 * On a Mac a shell in a session of its own outlives the agent's run, as
 * `reloadInBackground`'s does, and `launchctl kickstart -k` starts the
 * agent again. On Linux the service's own stop takes every process it
 * started with it, so the watcher runs as a transient service of the
 * user's own systemd (`systemd-run`), and `systemctl --user restart` starts
 * the service again.
 */
export type TrialWatch = {
  wrap: readonly string[];
  restart: readonly string[];
  /** Has the service manager read an agent's file anew and start it: after its file was put back. */
  reload: (service: Service) => string[][];
  /** Lets an agent go by its label, its file already gone: one the new copy set up under another. */
  unload: (label: string) => string[];
};

export function trialWatchOf(context: BackgroundContext, service: Service): TrialWatch | null {
  if ("launchctl" in context) {
    const program = context.launchctl.program;
    if (!program) return null;
    const domain = `gui/${context.uid}`;
    return {
      wrap: [],
      restart: [program, "kickstart", "-k", `${domain}/${service.label}`],
      reload: (agent) => [reloadAgentCommand(program, context.uid, agent)],
      unload: (label) => [program, "bootout", `${domain}/${label}`],
    };
  }
  // A Windows PC gets a newer Infinitary only by an install there, with no trial here.
  if ("schtasks" in context) return null;
  const program = context.systemctl.program;
  if (!program) return null;
  // The system's own systemd-run sits beside its systemctl; a stand-in
  // systemctl with none beside it keeps no trial.
  const run = join(dirname(program), "systemd-run");
  if (!existsSync(run)) return null;
  return {
    wrap: [run, "--user", "--collect", "--quiet", "--"],
    restart: [program, "--user", "restart", service.label],
    reload: (unit) => [
      [program, "--user", "daemon-reload"],
      [program, "--user", "restart", unit.label],
    ],
    unload: (label) => [program, "--user", "stop", label],
  };
}

/** A first-copy launcher can recover the same trial if its transient service was lost. */
export function packageTrialWatch(
  dataDir: string,
  watch: TrialWatch,
  systemctl: string,
  restore: TrialRestore,
  recoveryCommands: TrialRestore["commands"],
): { watch: TrialWatch; guard: string; args: string[] } {
  const path = trialPath(dataDir);
  const trial = readTrial(path);
  const claim = claimPath(path, trial);
  const unit = packageWatcherUnit(trial);
  const recovery = watcherScript(
    {
      trial: path,
      claim,
      previous: trial.previous,
      back: wentBackPath(dataDir),
      seconds: 0,
      lostWatcher: true,
    },
    { ...restore, commands: recoveryCommands },
  );
  return {
    watch: { ...watch, wrap: [...watch.wrap.slice(0, -1), `--unit=${unit}`, "--"] },
    // i18n-exempt: a shell launch guard. Recovery must not wait for a restart of its own unit.
    guard: `if [ -e "$1" ] || [ -e "$1.switching" ] || [ -e "$1.going" ]; then if ! "$2" --user --quiet is-active "$3"; then /bin/sh -c "$(printf '%b' "$4")"; exit 1; fi; if [ -e "$1.going" ]; then exit 1; fi; fi; shift 4;`,
    // systemd command arguments are single lines; printf decodes just the shell program.
    args: [claim, systemctl, unit, recovery.replace(/\\/g, "\\\\").replace(/\n/g, "\\n")],
  };
}

/**
 * Leaves the watcher running once the run let the folder go: what an update
 * that kept a trial does last. The watcher itself is never waited for; a
 * wrapped one (`systemd-run`) is waited for until its transient service
 * started, since the run's own service stop takes the wrapper with it.
 */
export async function watchTrial(
  dataDir: string,
  watch: TrialWatch,
  options: { seconds?: number; restore?: TrialRestore; required?: boolean } = {},
): Promise<void> {
  const path = trialPath(dataDir);
  let trial: Trial;
  try {
    trial = readTrial(path);
  } catch (error) {
    if (options.required) throw error;
    return;
  }
  const seconds = options.seconds ?? Math.ceil(UPDATE_RETURN_MS / 1000);
  const restore: TrialRestore = options.restore ?? {
    restore: [{ from: trial.previous, to: trial.app }],
    remove: [],
    commands: [watch.restart],
  };
  const script = watcherScript(
    {
      trial: path,
      claim: claimPath(path, trial),
      previous: trial.previous,
      back: wentBackPath(dataDir),
      seconds,
      packageInstaller: trial.packageInstaller,
    },
    restore,
  );
  const args = ["/bin/sh", "-c", script, "infinitary-update-watch"];
  const [program, ...rest] = [...watch.wrap, ...args] as [string, ...string[]];
  const child = spawn(program, rest, { detached: true, stdio: "ignore", env: hostEnv() });
  if (watch.wrap.length === 0) {
    child.unref();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    child.once("exit", (code) => {
      if (options.required && code !== 0) reject(new Error("The update watcher did not start."));
      else resolve();
    });
    child.once("error", (error) => {
      if (options.required) reject(error);
      else resolve();
    });
  });
}

/**
 * Where an update that rewrites the agent, or keeps a copy under another
 * path, sets aside what it replaces until the new copy reached the home:
 * the trial's previous, which ending the trial takes away whole.
 */
export function setAsidePath(dataDir: string): string {
  return join(dataDir, "app", SET_ASIDE);
}

/**
 * Where a Linux package computer that keeps its own AppImage keeps its
 * package's own unit (`unit`) and record (`installed.json`) for as long as it
 * keeps the copy, so the copy's launcher can put them back when it cannot
 * start Chromium's sandbox (docs/helper.md, "A kept copy that loses its
 * sandbox").
 */
export function packageRoutePath(dataDir: string): string {
  return join(dataDir, "app", PACKAGE_ROUTE);
}

/**
 * Written by that launcher as it puts the package back: this computer's kept
 * copy could not start its sandbox, so its package keeps no copy again.
 */
export function keptCopyRefusedPath(dataDir: string): string {
  return join(dataDir, "app", KEPT_COPY_REFUSED);
}

/**
 * Sets aside what an update is about to replace, inside `previous`: a file
 * copied (an agent's file, the record), or a copy of the app moved, in
 * order. Answers where each goes back. A path that is not there is skipped,
 * so nothing is put back in its place.
 */
export function setAside(
  previous: string,
  items: readonly { path: string; move?: boolean }[],
): RestorePair[] {
  mkdirSync(previous, { recursive: true, mode: 0o700 });
  const pairs: RestorePair[] = [];
  items.forEach(({ path, move }, index) => {
    if (!existsSync(path)) return;
    const from = join(previous, `${index}-${basename(path)}`);
    rmSync(from, { recursive: true, force: true });
    if (move) renameSync(path, from);
    else cpSync(path, from, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    pairs.push({ from, to: path, ...(move ? {} : { copy: true as const }) });
  });
  return pairs;
}

function savedFiles(previous: string, paths: readonly string[]): RestorePair[] {
  return paths.map((to, index) => ({
    from: join(previous, `${index}-${basename(to)}`),
    to,
    copy: true,
  }));
}

/** Puts back at once what `setAside` set aside, for an update that stopped before its trial began. */
export function putBack(pairs: readonly RestorePair[], previous: string): void {
  for (const { from, to, copy } of pairs) {
    if (!existsSync(from)) continue;
    if (copy) {
      const temp = mkdtempSync(join(dirname(to), ".infinitary-restore-"));
      const staged = join(temp, basename(to));
      try {
        cpSync(from, staged, { verbatimSymlinks: true, preserveTimestamps: true });
        renameSync(staged, to);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    } else {
      rmSync(to, { recursive: true, force: true });
      renameSync(from, to);
    }
  }
  rmSync(previous, { recursive: true, force: true });
}
