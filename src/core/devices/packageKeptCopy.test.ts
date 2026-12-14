import { execFile, execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { HOME_APP, stops, world } from "../../../tests/helpers/computerUpdateWorld";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { execStart } from "../../../tests/helpers/unitExecStart";

import { type BackgroundContext, readInstalled, rewriteInBackground } from "../helper/background";
import { cleanUp } from "../helper/cleanUp";
import * as packageCopy from "../helper/packageCopy";
import {
  beginTrial,
  endTrial,
  keptCopyRefusedPath,
  packageRoutePath,
  previousOf,
  putBack,
  setAside,
  setAsidePath,
  trialPathOf,
} from "../helper/updateTrial";
import { hostEnv } from "../hostEnv";
import * as platform from "../platform";
import { SANDBOX_PROBE } from "./farSystems";

const mounts = vi.hoisted(() => ({ paths: null as { work: string; config: string } | null }));
vi.mock("node:fs", async (actual) => {
  const fs = await actual<typeof import("node:fs")>();
  return {
    ...fs,
    renameSync: (...args: Parameters<typeof fs.renameSync>) => {
      const paths = mounts.paths;
      if (
        paths &&
        String(args[0]).startsWith(paths.work) &&
        String(args[1]).startsWith(paths.config)
      )
        throw Object.assign(new Error("Invalid cross-device link"), { code: "EXDEV" });
      return fs.renameSync(...args);
    },
  };
});

vi.setConfig({ testTimeout: 10_000 });
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  mounts.paths = null;
  vi.restoreAllMocks();
});

const oldVersion = "0.1.20";
const build = "#!/bin/sh\nexit 1\n";

// INF-7881's kept-copy route: the real home connection and watcher shell,
// with a controllable Linux probe and user's service manager on test hosts.
async function joinedPackage(
  eligible: boolean,
  nudge: boolean,
  trialSeconds = 1,
  workSave: Pick<NonNullable<Parameters<typeof world>[0]>, "schedule" | "pauseTasks"> = {},
) {
  vi.spyOn(platform, "hostPlatform").mockReturnValue("linux");
  vi.spyOn(platform, "thisDeviceSystem").mockReturnValue({ system: "linux", chip: "x64" });
  const eligibility = vi.spyOn(packageCopy, "canKeepPackageCopy").mockResolvedValue(eligible);
  const linuxAppImage = join(scratchDir("infinitary-image-source-"), "infinitary.AppImage");
  writeFileSync(linuxAppImage, build, { mode: 0o700 });
  const at = await world({ linuxAppImage, nudge, fromAnotherMac: true, ...workSave });
  const sys = scratchDir("infinitary-systemd-");
  const request = join(sys, "systemd-request");
  const commands = join(sys, "systemctl-log");
  const systemctl = join(sys, "systemctl");
  const transientUnit = join(sys, "transient-unit");
  writeFileSync(
    systemctl,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${commands}'\nif [ "$3" = is-active ]; then test -f '${transientUnit}' && test "$(cat '${transientUnit}')" = "$4"; fi\n`,
    { mode: 0o700 },
  );
  const systemdRun = join(sys, "systemd-run");
  const armedFrom = join(sys, "armed-from.service");
  writeFileSync(
    systemdRun,
    `#!/bin/sh\nshift 3\nprintf '%s' "\${1#--unit=}" > '${transientUnit}'\nshift 2\nprintf '%s' "$3" > '${request}'\ncp '${join(sys, "infinitary-work.service")}' '${armedFrom}'\n`,
    { mode: 0o700 },
  );
  let onReload = () => Promise.resolve();
  const holdReload = (hold: () => Promise<void>) => {
    onReload = hold;
  };
  const context: BackgroundContext = {
    flavor: "release",
    dataDir: at.dataDir,
    uid: 1000,
    homeDir: sys,
    configHome: sys,
    runtime: () => "systemd",
    systemctl: Object.assign(
      async (args: readonly string[]) => {
        if (args.includes("daemon-reload")) await onReload();
        return { ok: true, output: args.includes("show") ? "active" : "" };
      },
      { program: systemctl },
    ),
  };
  const service = { label: "infinitary-work.service", file: join(sys, "infinitary-work.service") };
  const executable = join(sys, "infinitary");
  writeFileSync(executable, "#!/bin/sh\nprintf '0.1.20\\n'\n", { mode: 0o700 });
  rewriteInBackground(context, service, { launcher: { executable, args: [] }, app: null, env: {} });
  const unit = readFileSync(service.file, "utf8");
  const record = readFileSync(join(at.dataDir, "installed.json"), "utf8");
  const old = () =>
    at.start(
      {
        appVersion: oldVersion,
        readsInstallation: true,
        packageKind: "deb",
        trialSeconds,
        system: { system: "linux", chip: "x64" },
      },
      context,
    );
  const run = old();
  // Read from every list the home pushed, not the list as it reads now: with
  // the nudge on, an eligible package's update starts as the home hears its
  // version, and its run can end, leaving the list, between two of a poll's looks.
  const listedVersion = () =>
    at.pushed.flat().find((device) => device.id === at.deviceId && device.otherVersion)
      ?.otherVersion?.app;
  await expect.poll(listedVersion).toBe(oldVersion);
  return {
    at,
    run,
    old,
    service,
    executable,
    unit,
    record,
    request,
    commands,
    context,
    armedFrom,
    systemdRun,
    transientUnit,
    eligibility,
    holdReload,
  };
}

it("automatically fetches the Mac's AppImage before stopping the package and reports the kept copy when back", async () => {
  const { at, run, service, executable, context, armedFrom, unit } = await joinedPackage(
    true,
    true,
  );
  expect(await run.ended).toBe("updated");
  const kept = join(at.dataDir, "app", "infinitary.AppImage");
  expect(readInstalled(at.dataDir)).toEqual({ service, app: kept });
  expect(readFileSync(kept, "utf8")).toBe(build);
  expect(readFileSync(armedFrom, "utf8")).toBe(unit);
  expect(readFileSync(service.file, "utf8")).toContain(kept);
  expect(readFileSync(service.file, "utf8")).not.toContain(`"${executable}"`);
  expect(execFileSync(executable, { env: hostEnv(), encoding: "utf8" }).trim()).toBe(oldVersion);
  expect(existsSync(trialPathOf(at.dataDir))).toBe(true);
  at.start({ appVersion: HOME_APP, system: { system: "linux", chip: "x64" } }, context);
  await expect.poll(() => at.view()).toMatchObject({ workVersion: HOME_APP, keepsOwnCopy: true });
  await expect.poll(() => existsSync(trialPathOf(at.dataDir))).toBe(false);
  expect(at.nudged.updates).toEqual([at.deviceId]);
});

it("puts back the package unit and record when the trial expires without contact", async () => {
  const { at, run, old, service, unit, record, request, commands } = await joinedPackage(
    true,
    false,
  );
  const update = at.computers.update(at.deviceId);
  void update.catch(() => {});
  expect(await run.ended).toBe("updated");
  const kept = join(at.dataDir, "app", "infinitary.AppImage");
  expect(existsSync(join(packageRoutePath(at.dataDir), "unit"))).toBe(true);
  execFileSync("/bin/sh", ["-c", readFileSync(request, "utf8")], { env: hostEnv() });
  expect(existsSync(kept)).toBe(false);
  expect(existsSync(packageRoutePath(at.dataDir))).toBe(false);
  expect(readFileSync(service.file, "utf8")).toBe(unit);
  expect(readFileSync(join(at.dataDir, "installed.json"), "utf8")).toBe(record);
  expect(readFileSync(commands, "utf8").trim().split("\n")).toEqual([
    "--user daemon-reload",
    "--user restart infinitary-work.service",
  ]);
  old();
  await expect.poll(() => at.view()?.otherVersion?.app).toBe(oldVersion);
  await update;
});

it("leaves an ineligible package alone and asks for its password only after a click", async () => {
  const { at, service, unit } = await joinedPackage(false, true);
  await expect.poll(() => at.nudged.raised.length).toBeGreaterThan(0);
  expect(at.nudged.updates).toEqual([]);
  expect(
    await at.computers.update(at.deviceId, { connection: true, packageFallback: true }),
  ).toMatchObject({ asks: "password", connection: true });
  expect(readFileSync(service.file, "utf8")).toBe(unit);
  expect(readInstalled(at.dataDir)).toEqual({ service, app: null });
});

it("leaves the original package selected when the watcher cannot arm", async () => {
  const { at, service, unit, record, systemdRun } = await joinedPackage(true, false);
  writeFileSync(systemdRun, "#!/bin/sh\nexit 1\n");
  await expect(at.computers.update(at.deviceId)).rejects.toThrow();
  expect(readFileSync(service.file, "utf8")).toBe(unit);
  expect(readFileSync(join(at.dataDir, "installed.json"), "utf8")).toBe(record);
  expect(existsSync(join(at.dataDir, "app", "infinitary.AppImage"))).toBe(false);
  expect(existsSync(trialPathOf(at.dataDir))).toBe(false);
});

it("cannot let a first-copy watcher claim a later trial, and removes an outstanding trial before its service", async () => {
  const { at, run, service, request, executable } = await joinedPackage(true, false);
  const update = at.computers.update(at.deviceId);
  void update.catch(() => {});
  expect(await run.ended).toBe("updated");
  const kept = join(at.dataDir, "app", "infinitary.AppImage");
  const oldWatcher = readFileSync(request, "utf8");
  expect(endTrial(at.dataDir)).toBe(true);
  const previous = previousOf(kept);
  writeFileSync(previous, build, { mode: 0o700 });
  beginTrial(at.dataDir, kept, previous);
  execFileSync("/bin/sh", ["-c", oldWatcher], { env: hostEnv() });
  expect(existsSync(trialPathOf(at.dataDir))).toBe(true);
  expect(readFileSync(previous, "utf8")).toBe(build);
  expect(await cleanUp({ dataDir: at.dataDir, background: null })).toEqual({ kept: [] });
  expect(existsSync(trialPathOf(at.dataDir))).toBe(false);
  expect(existsSync(previous)).toBe(false);
  expect(existsSync(kept)).toBe(false);
  expect(existsSync(packageRoutePath(at.dataDir))).toBe(false);
  expect(existsSync(service.file)).toBe(false);
  expect(execFileSync(executable, { env: hostEnv(), encoding: "utf8" }).trim()).toBe(oldVersion);
  await update;
});

it("restores a saved unit without renaming it across mounts", () => {
  const work = scratchDir("infinitary-work-mount-");
  const config = scratchDir("infinitary-config-mount-");
  const unit = join(config, "infinitary-work.service");
  writeFileSync(unit, "[Service]\nExecStart=/opt/infinitary/infinitary work run\n");
  const previous = setAsidePath(work);
  const pairs = setAside(previous, [{ path: unit }]);
  writeFileSync(unit, "[Service]\nExecStart=/home/sam/app/infinitary.AppImage work run\n");
  mounts.paths = { work, config };
  putBack(pairs, previous);
  expect(readFileSync(unit, "utf8")).toBe(
    "[Service]\nExecStart=/opt/infinitary/infinitary work run\n",
  );
  expect(existsSync(previous)).toBe(false);
});

it("recovers an interrupted unarmed first copy when the package restarts and lets the next update run", async () => {
  const { at, run, old, service, unit, record } = await joinedPackage(true, false);
  await run.stop();
  await run.ended;
  const kept = join(at.dataDir, "app", "infinitary.AppImage");
  const previous = setAsidePath(at.dataDir);
  setAside(previous, [{ path: service.file }, { path: join(at.dataDir, "installed.json") }]);
  writeFileSync(kept, build, { mode: 0o700 });
  beginTrial(at.dataDir, kept, previous, process.pid);
  const restarted = old();
  expect(readFileSync(service.file, "utf8")).toBe(unit);
  expect(readFileSync(join(at.dataDir, "installed.json"), "utf8")).toBe(record);
  expect(existsSync(trialPathOf(at.dataDir))).toBe(false);
  expect(existsSync(previous)).toBe(false);
  expect(existsSync(kept)).toBe(false);
  await expect.poll(() => restarted.state().contact).toBe("in-reach");
  const update = at.computers.update(at.deviceId);
  void update.catch(() => {});
  expect(await restarted.ended).toBe("updated");
});

it("keeps the expired watcher from restoring while the installer is reloading the unit", async () => {
  const { at, run, unit, service, request, holdReload } = await joinedPackage(true, false, 0);
  const reload = deferred<void>();
  const reloading = deferred<void>();
  holdReload(() => {
    reloading.resolve();
    return reload.promise;
  });
  const update = at.computers.update(at.deviceId);
  void update.catch(() => {});
  await reloading.promise;
  const observed = join(scratchDir("infinitary-watcher-wait-"), "waiting");
  const env = hostEnv();
  const watcher = new Promise<void>((resolve, reject) => {
    execFile(
      "/bin/sh",
      [
        "-c",
        `sleep() { touch '${observed}'; command sleep "$@"; }\n${readFileSync(request, "utf8")}`,
      ],
      { env, timeout: 4000 },
      (error) => (error ? reject(error) : resolve()),
    );
  });
  try {
    const state = await Promise.race([
      expect
        .poll(() => existsSync(observed))
        .toBe(true)
        .then(() => "waiting"),
      watcher.then(() => "restored"),
    ]);
    expect(state).toBe("waiting");
    expect(readFileSync(service.file, "utf8")).toContain("infinitary.AppImage");
  } finally {
    reload.resolve();
    await watcher;
  }
  expect(await run.ended).toBe("updated");
  expect(readFileSync(service.file, "utf8")).toBe(unit);
});

// INF-7881 requires recovery even when the replacement never reaches the Mac.
it.each(["before", "after"] as const)(
  "runs the package after a new user manager starts %s the rollback claim",
  async (phase) => {
    const { at, run, old, service, unit, record, commands, request, transientUnit } =
      await joinedPackage(true, false);
    const update = at.computers.update(at.deviceId);
    void update.catch(() => {});
    expect(await run.ended).toBe("updated");
    const kept = join(at.dataDir, "app", "infinitary.AppImage");
    const watched = readFileSync(transientUnit, "utf8");
    const trialUnit = readFileSync(service.file, "utf8");
    const [launcher, ...args] = execStart(trialUnit);
    const start = () => spawnSync(launcher ?? "", args, { env: hostEnv() }).status;
    if (phase === "after") {
      const interrupted = spawnSync(
        "/bin/sh",
        ["-c", `cp() { exit 77; }\n${readFileSync(request, "utf8")}`],
        { env: hostEnv() },
      );
      expect(interrupted.status).toBe(77);
      expect(start()).toBe(1);
      expect(readFileSync(service.file, "utf8")).toBe(trialUnit);
      expect(existsSync(kept)).toBe(true);
    }
    rmSync(transientUnit);
    expect(start()).toBe(1);
    expect(readFileSync(service.file, "utf8")).toBe(unit);
    expect(readFileSync(join(at.dataDir, "installed.json"), "utf8")).toBe(record);
    expect(existsSync(kept)).toBe(false);
    expect(existsSync(trialPathOf(at.dataDir))).toBe(false);
    expect(readFileSync(commands, "utf8").trim().split("\n")).toEqual([
      ...(phase === "after" ? [`--user --quiet is-active ${watched}`] : []),
      `--user --quiet is-active ${watched}`,
      "--user daemon-reload",
      "--user --no-block restart infinitary-work.service",
    ]);
    const [program, ...packageArgs] = execStart(readFileSync(service.file, "utf8"));
    expect(
      execFileSync(program ?? "", packageArgs, { env: hostEnv(), encoding: "utf8" }).trim(),
    ).toBe(oldVersion);
    const restarted = old();
    await expect.poll(() => restarted.state().contact).toBe("in-reach");
    await update;
  },
);

/**
 * Starts the unit's command as systemd would, with `unshare` standing in for
 * a kernel that lets this user make namespaces (`sandbox`) or not, as
 * Ubuntu's restriction does once it is on again.
 */
function launch(unitFile: string, sandbox: boolean) {
  const bin = scratchDir("infinitary-unshare-");
  writeFileSync(join(bin, "unshare"), `#!/bin/sh\nexit ${sandbox ? 0 : 1}\n`, { mode: 0o700 });
  const env = hostEnv();
  const [program, ...args] = execStart(readFileSync(unitFile, "utf8"));
  return spawnSync(program ?? "", args, {
    env: { ...env, PATH: `${bin}:${env.PATH ?? ""}` },
    encoding: "utf8",
  });
}

/** A kept copy that says it started, with the command the unit gave it. */
function startingCopy(kept: string) {
  writeFileSync(kept, '#!/bin/sh\necho "AppImage started: $*"\n', { mode: 0o700 });
}

type Kept = Awaited<ReturnType<typeof joinedPackage>> & { kept: string };

/** The package kept the home's AppImage, and that copy's run reached the home and ended the trial. */
async function keptAndReached(packageProgram?: string, before?: (world: Kept) => void) {
  const joined = await joinedPackage(true, false);
  const { at, run, context } = joined;
  const update = at.computers.update(at.deviceId);
  void update.catch(() => {});
  expect(await run.ended).toBe("updated");
  const world = { ...joined, kept: join(at.dataDir, "app", "infinitary.AppImage") };
  before?.(world);
  const copy = at.start(
    {
      appVersion: HOME_APP,
      system: { system: "linux", chip: "x64" },
      ...(packageProgram ? { packageProgram } : {}),
    },
    context,
  );
  await expect.poll(() => existsSync(trialPathOf(at.dataDir))).toBe(false);
  await update;
  return { ...world, copy };
}

it("goes back to the package once the kept copy loses its sandbox, and keeps no copy again", async () => {
  const { at, old, kept, copy, service, unit, record, commands, executable, eligibility } =
    await keptAndReached();
  await copy.stop();
  await copy.ended;
  startingCopy(kept);
  const keptUnit = readFileSync(service.file, "utf8");
  const started = launch(service.file, true);
  expect(started.stdout).toContain("AppImage started: --ozone-platform=x11 work run --background");
  expect(readFileSync(service.file, "utf8")).toBe(keptUnit);
  rmSync(commands, { force: true });

  const lost = launch(service.file, false);
  expect(lost.status).toBe(1);
  expect(lost.stdout).not.toContain("AppImage started");
  expect(readFileSync(service.file, "utf8")).toBe(unit);
  expect(readFileSync(join(at.dataDir, "installed.json"), "utf8")).toBe(record);
  expect(existsSync(kept)).toBe(false);
  expect(existsSync(packageRoutePath(at.dataDir))).toBe(false);
  expect(existsSync(keptCopyRefusedPath(at.dataDir))).toBe(true);
  expect(readFileSync(commands, "utf8").trim().split("\n")).toEqual([
    "--user daemon-reload",
    "--user --no-block restart infinitary-work.service",
  ]);
  const [program, ...packageArgs] = execStart(readFileSync(service.file, "utf8"));
  expect(program).toBe(executable);
  expect(
    execFileSync(program ?? "", packageArgs, { env: hostEnv(), encoding: "utf8" }).trim(),
  ).toBe(oldVersion);

  // The package's own answer, no longer the stand-in's: it keeps no copy here again.
  eligibility.mockRestore();
  const restarted = old();
  await expect.poll(() => restarted.state().contact).toBe("in-reach");
  await expect
    .poll(() => at.view())
    .toMatchObject({ systemPackage: true, otherVersion: { app: oldVersion } });
  expect(at.view()?.keepsOwnCopy).toBeUndefined();
});

it("leaves an open trial's kept copy to its watcher when the sandbox cannot start", async () => {
  const { at, kept, copy, service } = await keptAndReached();
  await copy.stop();
  await copy.ended;
  const previous = previousOf(kept);
  writeFileSync(previous, build, { mode: 0o700 });
  beginTrial(at.dataDir, kept, previous);
  const keptUnit = readFileSync(service.file, "utf8");
  expect(launch(service.file, false).status).toBe(1);
  expect(readFileSync(service.file, "utf8")).toBe(keptUnit);
  expect(existsSync(kept)).toBe(true);
  expect(existsSync(join(packageRoutePath(at.dataDir), "unit"))).toBe(true);
  expect(existsSync(keptCopyRefusedPath(at.dataDir))).toBe(false);
});

it("gives a copy an earlier version kept the way back to its package once it reaches the home", async () => {
  // As every version from the first kept copy wrote its unit: the trial's
  // guard, then a probe that exits with no way back, and no package route.
  const stranded = ({ at, kept, service, context }: Kept) => {
    const [, , script = "", , ...words] = execStart(readFileSync(service.file, "utf8"));
    const guard = script.slice(0, script.indexOf("shift 4;") + "shift 4;".length);
    rewriteInBackground(context, service, {
      launcher: {
        executable: "/bin/sh",
        args: [
          "-c",
          `${guard} ${SANDBOX_PROBE} || exit 1; exec "$@"`,
          "infinitary",
          ...words.slice(0, 4),
          kept,
        ],
      },
      env: {},
      app: kept,
    });
    rmSync(packageRoutePath(at.dataDir), { recursive: true, force: true });
  };
  const program = join(scratchDir("infinitary-package-program-"), "infinitary");
  writeFileSync(program, "#!/bin/sh\nprintf 'package\\n'\n", { mode: 0o700 });
  let before = "";
  const { at, kept, copy, service, record } = await keptAndReached(program, (world) => {
    stranded(world);
    before = readFileSync(world.service.file, "utf8");
  });
  await expect.poll(() => existsSync(join(packageRoutePath(at.dataDir), "unit"))).toBe(true);
  expect(readFileSync(service.file, "utf8")).not.toBe(before);
  await copy.stop();
  await copy.ended;
  startingCopy(kept);
  expect(launch(service.file, true).stdout).toContain("AppImage started");

  expect(launch(service.file, false).status).toBe(1);
  expect(existsSync(kept)).toBe(false);
  expect(existsSync(keptCopyRefusedPath(at.dataDir))).toBe(true);
  expect(readFileSync(join(at.dataDir, "installed.json"), "utf8")).toBe(record);
  const [packageStart, ...packageArgs] = execStart(readFileSync(service.file, "utf8"));
  expect(packageStart).toBe(program);
  expect(
    execFileSync(packageStart ?? "", packageArgs, { env: hostEnv(), encoding: "utf8" }).trim(),
  ).toBe("package");
});
