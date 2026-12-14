import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { ALLOW_UPDATES, ROOT_UPDATER } from "@shared/passwordFreeUpdates";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createLinuxInstaller, type LinuxInstallPlan } from "./linuxInstall";
import { createRootUpdater } from "./rootUpdater";
import { readUpdateMarker } from "./updateChannels";

// INF-12012 (INF-12006's approved allowed-once route, part C): with the
// person's one yes a deb or rpm installs through the package's own updater
// with no password; without it, today's password routes stay.

/**
 * Stand-in `sudo` and `pkexec` that act as the system's do on the rule's
 * paths: `allowed` is the rule, which `pkexec … on` writes and `sudo -n … off`
 * removes; `sudo -n -k <updater> check` answers whether it stands;
 * `sudo -n <updater> <channel> <version>` answers as `updater` says. Every call is logged, one per line.
 */
function system(
  updater = { code: 0, out: "infinitary:installed=0.9.0\n", err: "" },
  pkexecCode = 0,
) {
  const dir = scratchDir("inf-root-updater-");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "calls.log");
  const rule = join(dir, "allowed");
  writeFileSync(join(dir, "out"), updater.out);
  writeFileSync(join(dir, "err"), updater.err);
  const script = (body: string) =>
    `#!/bin/sh\nprintf '%s\\n' "$(basename "$0") $*" >> '${log}'\n${body}\n`;
  writeFileSync(
    join(bin, "sudo"),
    script(`
case "$*" in
  "-n -k ${ROOT_UPDATER} check") [ -e '${rule}' ] && exit 0; echo "sudo: a password is required" >&2; exit 1 ;;
  "-n ${ALLOW_UPDATES} off") [ -e '${rule}' ] || { echo "sudo: a password is required" >&2; exit 1; }; rm -f '${rule}'; exit 0 ;;
  "-n ${ROOT_UPDATER} "*) [ -e '${rule}' ] || { echo "sudo: a password is required" >&2; exit 1; }
    cat '${join(dir, "out")}'; cat '${join(dir, "err")}' >&2; exit ${updater.code} ;;
esac
exit 1`),
  );
  writeFileSync(
    join(bin, "pkexec"),
    script(`
[ "$*" = "${ALLOW_UPDATES} on" ] || exit 1
[ ${pkexecCode} = 0 ] && : > '${rule}'
exit ${pkexecCode}`),
  );
  chmodSync(join(bin, "sudo"), 0o755);
  chmodSync(join(bin, "pkexec"), 0o755);
  const root = createRootUpdater({
    env: () => ({ PATH: "/usr/bin:/bin" }),
    commands: { sudo: join(bin, "sudo"), pkexec: join(bin, "pkexec") },
    ships: () => true,
  });
  return {
    dir,
    root,
    allow: () => writeFileSync(rule, ""),
    allowed: () => existsSync(rule),
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
  };
}

const BYTES = "the new package's bytes";

function linuxInstaller(s: ReturnType<typeof system>) {
  const dataRoot = join(s.dir, "data");
  mkdirSync(dataRoot);
  const fetchImpl = vi.fn(async () => new Response(BYTES));
  const relaunch = vi.fn();
  const install = createLinuxInstaller({
    dataRoot,
    fetchImpl,
    env: () => ({ PATH: "/usr/bin:/bin" }),
    relaunch,
    // A deb without the rule installs through pkexec as today: the same stand-in logs it.
    spawnImpl: ((_command: string, args: string[], options: object) =>
      spawn(join(s.dir, "bin", "pkexec"), args, options)) as never,
    rootUpdater: s.root,
  });
  const plan = (extra: Partial<LinuxInstallPlan> = {}): LinuxInstallPlan => ({
    package: "deb",
    version: "0.8.20",
    channel: "stable",
    download: {
      url: "https://example.invalid/infinitary_0.8.20_amd64.deb",
      sha256: createHash("sha256").update(BYTES).digest("hex"),
    },
    ...extra,
  });
  return { install, plan, fetchImpl, relaunch, dataRoot };
}

describe("the package's own updater", () => {
  // Review of INF-12012 (F1, the captain's pick): the updater itself answers, so a rule sudo lists but would not run reads as not allowed.
  it("reads the rule through the updater's check word, never a password typed a moment ago", async () => {
    const s = system();
    expect(await s.root.allowed()).toBe(false);
    s.allow();
    expect(await s.root.allowed()).toBe(true);
    expect(s.calls()).toEqual([
      `sudo -n -k ${ROOT_UPDATER} check`,
      `sudo -n -k ${ROOT_UPDATER} check`,
    ]);
  });

  // Review of INF-12012 (F4): the read runs at each hello and status read, so a sudo that hangs ends it.
  it("reads a sudo that never answers as not allowed, within its time limit", async () => {
    const dir = scratchDir("inf-root-updater-hangs-");
    const sudo = join(dir, "sudo");
    writeFileSync(sudo, "#!/bin/sh\nexec sleep 30\n");
    chmodSync(sudo, 0o755);
    const root = createRootUpdater({
      env: () => ({ PATH: "/usr/bin:/bin" }),
      commands: { sudo, pkexec: join(dir, "pkexec") },
      ships: () => true,
      allowedReadMs: 200,
    });
    const started = Date.now();
    expect(await root.allowed()).toBe(false);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  // Review of INF-12012 (F8): sudo runs with root as its real user, so the account's kill can fail.
  it("reads not allowed at its limit even when sudo cannot be killed, and runs one read at a time", async () => {
    const spawned: string[][] = [];
    const spawnImpl = ((_command: string, args: string[]) => {
      spawned.push(args);
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        kill: () => {
          throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
        },
      });
      return child;
    }) as never;
    const root = createRootUpdater({
      env: () => ({ PATH: "/usr/bin:/bin" }),
      spawnImpl,
      ships: () => true,
      allowedReadMs: 100,
    });
    const reads = [root.allowed(), root.allowed()];
    expect(await Promise.all(reads)).toEqual([false, false]);
    expect(spawned).toEqual([["-n", "-k", ROOT_UPDATER, "check"]]);
  });

  it("allows it with the one password prompt, and Turn off takes it back with none", async () => {
    const s = system();
    await s.root.allow();
    expect(s.allowed()).toBe(true);
    await s.root.turnOff();
    expect(s.allowed()).toBe(false);
    expect(s.calls()).toEqual([`pkexec ${ALLOW_UPDATES} on`, `sudo -n ${ALLOW_UPDATES} off`]);
  });

  it("says the prompt was closed when the person closed it, and writes no rule", async () => {
    const s = system(undefined, 126);
    await expect(s.root.allow()).rejects.toThrow(m.updateRootPromptClosed());
    expect(s.allowed()).toBe(false);
  });

  it("installs the version it is given with no password and answers the version it installed", async () => {
    const s = system();
    s.allow();
    expect(await s.root.run("alpha", "0.9.0")).toBe("0.9.0");
    expect(s.calls()).toEqual([`sudo -n ${ROOT_UPDATER} alpha 0.9.0`]);
  });

  it("says nothing newer is published when the updater refuses to go back or reinstall", async () => {
    const s = system({ code: 3, out: "infinitary:current=0.9.0 given=0.9.0\n", err: "" });
    s.allow();
    await expect(s.root.run("stable", "0.9.0")).rejects.toThrow(m.updateRootNothingNewer());
  });

  it("says the download did not match when the updater's checksum refused it", async () => {
    const s = system({ code: 65, out: "", err: "" });
    s.allow();
    await expect(s.root.run("stable", "0.9.0")).rejects.toThrow(m.updateDownloadChecksum());
  });

  it("says the password is asked again when the rule is gone", async () => {
    const s = system();
    await expect(s.root.run("stable", "0.9.0")).rejects.toThrow(m.updateRootAsksAgain());
  });

  it("quotes what the system's installer said when it stopped", async () => {
    const s = system({ code: 100, out: "", err: "E: dpkg was interrupted\n" });
    s.allow();
    await expect(s.root.run("stable", "0.9.0")).rejects.toThrow(
      m.updateRootStopped({ said: "E: dpkg was interrupted" }),
    );
  });
});

describe("a deb install with the package's own updater", () => {
  it("asks no password once allowed: saves the work, runs the updater, downloads nothing itself", async () => {
    const s = system();
    s.allow();
    const f = linuxInstaller(s);
    const order: string[] = [];
    await f.install(f.plan(), async () => {
      order.push(`saved after ${s.calls().length} calls`);
    });
    expect(f.fetchImpl).not.toHaveBeenCalled();
    expect(s.calls()).toEqual([
      `sudo -n -k ${ROOT_UPDATER} check`,
      `sudo -n ${ROOT_UPDATER} stable 0.8.20`,
    ]);
    // The save came after the rule was read and before the updater ran.
    expect(order).toEqual(["saved after 1 calls"]);
    // The version offered and clicked, the only one the updater installs, is the one remembered.
    expect(readUpdateMarker(f.dataRoot)?.version).toBe("0.8.20");
    expect(f.relaunch).toHaveBeenCalledTimes(1);
  });

  it("with the tick, asks the password once to allow it, then installs with none", async () => {
    const s = system();
    const f = linuxInstaller(s);
    await f.install(f.plan({ allowPasswordFree: true }), async () => {});
    expect(s.calls()).toEqual([
      `sudo -n -k ${ROOT_UPDATER} check`,
      `pkexec ${ALLOW_UPDATES} on`,
      `sudo -n -k ${ROOT_UPDATER} check`,
      `sudo -n ${ROOT_UPDATER} stable 0.8.20`,
    ]);
    expect(f.relaunch).toHaveBeenCalledTimes(1);
  });

  it("with the tick and a closed prompt, saves nothing, installs nothing and says why", async () => {
    const s = system(undefined, 126);
    const f = linuxInstaller(s);
    const beforeReplace = vi.fn(async () => {});
    await expect(f.install(f.plan({ allowPasswordFree: true }), beforeReplace)).rejects.toThrow(
      m.updateRootPromptClosed(),
    );
    expect(beforeReplace).not.toHaveBeenCalled();
    expect(f.fetchImpl).not.toHaveBeenCalled();
    expect(f.relaunch).not.toHaveBeenCalled();
  });

  it("without the rule or the tick, keeps today's route: its own download under the password prompt", async () => {
    const s = system();
    const f = linuxInstaller(s);
    // The stand-in pkexec refuses the root install's script, so the install stops there.
    await expect(f.install(f.plan(), async () => {})).rejects.toThrow();
    expect(f.fetchImpl).toHaveBeenCalledTimes(1);
    // The root install's script spans many lines of the stand-in's log; its first names pkexec.
    const [read, asked] = s.calls();
    expect(read).toBe(`sudo -n -k ${ROOT_UPDATER} check`);
    expect(asked).toMatch(/^pkexec \/bin\/sh -c /);
  });
});
