import { execFile } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { LINUX_APP_FILE, SANDBOX_PROBE } from "../devices/farSystems";
import { writePrivate } from "../devices/identity";
import { UBUNTU_PACKAGE_BIN } from "../devices/ubuntuPackage";
import { hostEnv } from "../hostEnv";
import {
  type BackgroundContext,
  backgroundState,
  readInstalled,
  rewriteInBackground,
  type Service,
  serviceUnit,
  writeInstalled,
} from "./background";
import { fetchedLauncher, keepApp } from "./join";
import { type Launcher, unitWord } from "./serviceLifecycle";
import {
  beginTrial,
  disarmTrial,
  keptCopyRefusedPath,
  packageRoutePath,
  packageTrialWatch,
  putBack,
  reservePackageSwitch,
  setAside,
  setAsidePath,
  trialInProgress,
  trialPathOf,
  trialWatchOf,
  watchTrial,
} from "./updateTrial";

// FUSE 2's library alone does not give the user's AppImage a mount device.
// i18n-exempt: shell probe, not a displayed message.
const FUSE_PROBE = `test -c /dev/fuse && test -r /dev/fuse && test -w /dev/fuse && PATH="$PATH:/sbin:/usr/sbin" ldconfig -p | grep -q '^[[:space:]]*libfuse[.]so[.]2[[:space:]]'`;

/**
 * The kept copy's launcher, after the trial's guard while one can be open
 * (`packageTrialWatch`). The copy starts only with Chromium's sandbox, since
 * the service must not let an AppImage fall back to none. Where the sandbox
 * cannot start, as once user namespaces are restricted after the copy was
 * kept, and no trial is open, whose watcher decides then, it puts the
 * package's own record and unit back, takes the copy away, notes that it
 * went back, and has systemd read the unit anew and start the package's
 * program (docs/helper.md, "A kept copy that loses its sandbox"). The record
 * goes back first: a launcher stopped between the two finds the route still
 * saved at its next start and puts both back again. Its words, in order: the
 * trial's record, the saved package route, the record, the unit, the note,
 * systemctl and the unit's label, then the copy's own command.
 */
// i18n-exempt: the systemd launcher's shell command, one line as ExecStart holds it.
const KEPT_LAUNCH = [
  `if ${SANDBOX_PROBE}; then shift 7; exec "$@"; fi`,
  `for f in "$1" "$1".*; do if [ -e "$f" ]; then exit 1; fi; done`,
  `if [ ! -f "$2/unit" ] || [ ! -f "$2/installed.json" ]; then exit 1; fi`,
  `t=$(mktemp "$(dirname "$3")/.infinitary-restore.XXXXXX") && cp -p "$2/installed.json" "$t" && mv -f "$t" "$3" || { rm -f "$t"; exit 1; }`,
  `t=$(mktemp "$(dirname "$4")/.infinitary-restore.XXXXXX") && cp -p "$2/unit" "$t" && mv -f "$t" "$4" || { rm -f "$t"; exit 1; }`,
  `: > "$5"`,
  `rm -f "$8"`,
  `rm -rf "$2"`,
  // i18n-exempt: a line in the service's own log, never shown
  `echo "the kept copy cannot start its sandbox here, so the package runs again"`,
  `"$6" --user daemon-reload`,
  `"$6" --user --no-block restart "$7"`,
  "exit 1",
].join("; ");

/**
 * What every kept copy's launcher said from the first version that kept one
 * until it could go back to its package: once the sandbox could not start,
 * the service exited every ten seconds with no end.
 */
// i18n-exempt: shell command a unit held, not a displayed message.
const STRANDED_LAUNCH = unitWord(`${SANDBOX_PROBE} || exit 1; exec "$@"`).slice(1, -1);

function keptLauncher(
  dataDir: string,
  service: Service,
  systemctl: string,
  copy: Launcher,
  guarded?: { guard: string; args: readonly string[] },
): Launcher {
  return {
    executable: "/bin/sh",
    args: [
      "-c",
      guarded ? `${guarded.guard} ${KEPT_LAUNCH}` : KEPT_LAUNCH,
      "infinitary",
      ...(guarded?.args ?? []),
      trialPathOf(dataDir),
      packageRoutePath(dataDir),
      join(dataDir, "installed.json"),
      service.file,
      keptCopyRefusedPath(dataDir),
      systemctl,
      service.label,
      copy.executable,
      ...copy.args,
    ],
  };
}

/** Keeps the package's own unit and record for the kept copy's launcher to put back. */
function savePackageRoute(dataDir: string, service: Service, unit: string): void {
  const route = packageRoutePath(dataDir);
  rmSync(route, { recursive: true, force: true });
  writeInstalled(route, { service, app: null });
  writePrivate(join(route, "unit"), unit);
}

// The kept unit's probe's own exits, which `systemd-run --wait` passes on as its own.
const NO_SANDBOX_EXIT = 10;
const NO_FUSE_EXIT = 11;
// i18n-exempt: shell probe, not a displayed message.
const KEPT_UNIT_PROBE = `${SANDBOX_PROBE} || exit ${NO_SANDBOX_EXIT}; ${FUSE_PROBE} || exit ${NO_FUSE_EXIT}`;
// i18n-exempt: lines in the service's own log, never shown.
const KEPT_UNIT_REFUSALS: Readonly<Record<number, string>> = {
  [NO_SANDBOX_EXIT]:
    "a unit of the user's systemd cannot make a user namespace (unshare -Ur true), so the copy could not start its sandbox",
  [NO_FUSE_EXIT]: "FUSE 2 cannot mount an AppImage here",
};

/**
 * Runs the kept copy's probes as a transient unit of the user's own systemd,
 * where the kept unit's launcher runs them. The package's process, and every
 * program it starts, carries the package's AppArmor profile, which lets it
 * make a user namespace that Ubuntu 24.04 and later refuse to a unit of the
 * user's systemd; asked there, the probe passed where the kept copy then
 * could not start (docs/helper.md, "Updated by its home"). Answers why the
 * copy could not start, or null where it could.
 */
function keptUnitProbe(systemdRun: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      systemdRun,
      ["--user", "--wait", "--collect", "--quiet", "--", "/bin/sh", "-c", KEPT_UNIT_PROBE],
      { env: hostEnv(), timeout: 15_000 },
      (error, _stdout, stderr) => {
        if (!error) return resolve(null);
        const refusal = typeof error.code === "number" ? KEPT_UNIT_REFUSALS[error.code] : undefined;
        if (refusal) return resolve(refusal);
        const said = String(stderr).trim().split("\n").at(-1);
        // i18n-exempt: a line in the service's own log, never shown.
        resolve(
          `the user's systemd did not run the check (${error.killed ? "no answer within 15 seconds" : said || `systemd-run ended with ${String(error.code)}`})`,
        );
      },
    );
  });
}

/**
 * Whether this package computer can keep its home's AppImage as its own copy
 * (docs/devices.md, "Keeping a copy on a Linux package computer"). Each answer
 * goes to `log`, the run's own log (`work.log`), with what decided it.
 */
export async function canKeepPackageCopy(
  context: BackgroundContext,
  service: Service,
  log: (line: string) => void = () => {},
): Promise<boolean> {
  if (!("systemctl" in context)) return false;
  const no = (why: string) => {
    // i18n-exempt: a line in the service's own log, never shown.
    log(`keeps no copy of Infinitary of its own: ${why}`);
    return false;
  };
  const systemdRun = trialWatchOf(context, service)?.wrap[0];
  // i18n-exempt: a line in the service's own log, never shown.
  if (!systemdRun) return no("no systemd-run beside systemctl to watch a trial");
  // Its kept copy lost its sandbox here once: the package keeps none again.
  if (existsSync(keptCopyRefusedPath(context.dataDir)))
    // i18n-exempt: a line in the service's own log, never shown.
    return no("a copy kept here before could not start its sandbox");
  if ((await backgroundState(context, service)) !== "running")
    // i18n-exempt: a line in the service's own log, never shown.
    return no("its user service is not running");
  const why = await keptUnitProbe(systemdRun);
  if (why) return no(why);
  // i18n-exempt: a line in the service's own log, never shown.
  log(
    "can keep a copy of Infinitary of its own: a unit of the user's systemd can make a user namespace and FUSE 2 can mount an AppImage",
  );
  return true;
}

export async function keepPackageCopy(
  { context, env }: { context: BackgroundContext; env: Readonly<Record<string, string>> },
  service: Service,
  bundle: string,
  seconds?: number,
): Promise<void> {
  const watch = trialWatchOf(context, service);
  const systemctl = "systemctl" in context ? context.systemctl.program : undefined;
  if (
    !("systemctl" in context) ||
    !systemctl ||
    !watch?.wrap.length ||
    basename(bundle) !== LINUX_APP_FILE
  )
    throw new Error("This run cannot start the home's AppImage on trial.");
  const { dataDir } = context;
  const route = packageRoutePath(dataDir);
  const previous = setAsidePath(dataDir);
  const pairs = setAside(previous, [
    { path: service.file },
    { path: join(dataDir, "installed.json") },
  ]);
  if (pairs.length !== 2) {
    rmSync(previous, { recursive: true, force: true });
    throw new Error("This run cannot save its package service and install record.");
  }
  let kept: string | undefined;
  let trial = false;
  let switching = false;
  const reload = () => context.systemctl(["--user", "daemon-reload"]);
  try {
    kept = keepApp(bundle, dataDir);
    const copy = fetchedLauncher(kept);
    if (!copy) throw new Error("This run could not keep the home's AppImage.");
    savePackageRoute(dataDir, service, readFileSync(service.file, "utf8"));
    beginTrial(dataDir, kept, previous, process.pid);
    trial = true;
    const restore = { restore: pairs, remove: [kept, route], commands: watch.reload(service) };
    const guarded = packageTrialWatch(dataDir, watch, systemctl, restore, [
      [systemctl, "--user", "daemon-reload"],
      [systemctl, "--user", "--no-block", "restart", service.label],
    ]);
    const launcher = keptLauncher(dataDir, service, systemctl, copy, guarded);
    await watchTrial(dataDir, guarded.watch, { seconds, required: true, restore });
    const release = reservePackageSwitch(dataDir);
    switching = true;
    rewriteInBackground(context, service, { launcher, env, app: kept, recordFirst: true });
    // Reload without stopping this run; systemd starts the new unit when the run exits.
    if (!(await reload()).ok) throw new Error("The user service could not read the new unit.");
    release();
  } catch (error) {
    if (trial && !disarmTrial(dataDir, switching)) throw error;
    if (switching) putBack(pairs, previous);
    else rmSync(previous, { recursive: true, force: true });
    if (kept) rmSync(kept, { force: true });
    rmSync(route, { recursive: true, force: true });
    if (switching && !(await reload()).ok)
      throw new Error("The package unit is back on disk, but systemd could not reload it.", {
        cause: error,
      });
    throw error;
  }
}

/**
 * Gives a kept copy whose unit an earlier version wrote (`STRANDED_LAUNCH`)
 * the way back to its package, once that copy reached the home and no trial
 * is open: the package's own unit, as its program writes one, and its record
 * are saved, and the unit is written anew with this launcher. Answers whether
 * it did; any other unit, or a computer whose package's program is gone, is
 * left as it is.
 */
export async function giveWayBackToPackage(
  { context, env }: { context: BackgroundContext; env: Readonly<Record<string, string>> },
  packageProgram: string = UBUNTU_PACKAGE_BIN,
): Promise<boolean> {
  if (!("systemctl" in context) || !context.systemctl.program) return false;
  const { dataDir } = context;
  const { service, app } = readInstalled(dataDir);
  const copy = fetchedLauncher(app);
  if (!service || !copy || !app?.endsWith(".AppImage") || trialInProgress(dataDir)) return false;
  let unit: string;
  try {
    unit = readFileSync(service.file, "utf8");
    accessSync(packageProgram, constants.X_OK);
  } catch {
    return false;
  }
  if (!unit.includes(STRANDED_LAUNCH)) return false;
  const launcher = { executable: packageProgram, args: [] };
  savePackageRoute(dataDir, service, serviceUnit({ dataDir, launcher, env }));
  rewriteInBackground(context, service, {
    launcher: keptLauncher(dataDir, service, context.systemctl.program, copy),
    env,
    app,
  });
  return (await context.systemctl(["--user", "daemon-reload"])).ok;
}
