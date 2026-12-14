import { spawn } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { policyOf } from "@shared/managedPolicy";
import { describe, expect, it, vi } from "vitest";
import { REPO_ROOT } from "../../../scripts/moduleRunner.ts";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type ChannelPolicy, channelPolicyOf } from "./channelLock";
import type { MacUpdateDriver } from "./macUpdates";
import { buildUpdateTarget, INFINITARY_TAP, targetsUrlOf } from "./updateChannels";
import { createInstalledUpdateChecker, runCaskUpgrade } from "./updateChecker";

// INF-12006's approved plan, part B: a Homebrew copy open on another
// computer follows the first mate's version by running its cask's upgrade
// while the cask offers that version (docs/view.md, "Following the home's
// version"); never a newer one, since only the home's own update, which a
// person clicks, moves the version every copy follows. The upgrade runs a
// shell with a stand-in brew.

// Integration budget (docs/test-cohorts.md): the slowest case, which starts
// a Node app through the module runner, measured 1.02 s; five times that,
// rounded up to a whole 5 s.
vi.setConfig({ testTimeout: 10_000 });

const HOME_VERSION = "0.8.19-alpha.3";

/**
 * A scratch `brew` that records each call and fails `upgrade` when asked to.
 * With `quits`, its upgrade ends the app whose process number that file
 * holds and waits until it ended, as the cask's quit does, then writes its
 * output and marks the file `moved`, as moving the new app into place.
 */
function standInBrew(how: { upgradeFails?: boolean; quits?: string; moved?: string } = {}) {
  const dir = scratchDir("inf-brew-stand-in-");
  const calls = join(dir, "calls.txt");
  const brew = join(dir, "brew");
  writeFileSync(
    brew,
    [
      "#!/bin/sh",
      `echo "$*" >> '${calls}'`,
      ...(how.quits
        ? [
            `if [ "$1" = upgrade ]; then app="$(cat '${how.quits}')"; kill "$app"`,
            'while kill -0 "$app" 2>/dev/null; do sleep 0.1; done',
            // A write that fails ends it, as Ruby raises on a broken pipe.
            `echo "==> Moving App 'Infinitary.app'" || exit 1; touch '${how.moved}'; fi`,
          ]
        : []),
      ...(how.upgradeFails ? ['[ "$1" = upgrade ] && exit 1'] : []),
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(brew, 0o755);
  const env = { PATH: `${dir}:/bin:/usr/bin` };
  const recorded = () =>
    existsSync(calls)
      ? readFileSync(calls, "utf8")
          .split("\n")
          .filter((line) => line.length > 0)
      : [];
  return { env, recorded };
}

function homebrewCopy(
  caskVersion: string | (() => string),
  brew: ReturnType<typeof standInBrew>,
  policy?: ChannelPolicy,
) {
  const driver: MacUpdateDriver = {
    installation: { kind: "homebrew", channel: "alpha", tap: INFINITARY_TAP },
    check: async () => null,
    download: async () => {},
    install: async () => {},
  };
  const offered = typeof caskVersion === "string" ? () => caskVersion : caskVersion;
  const target = () =>
    buildUpdateTarget({
      version: offered(),
      assetName: `Infinitary-${offered()}-universal.zip`,
      sha256: "a".repeat(64),
      sourceCommit: "c".repeat(40),
    });
  // Under a policy the stable cask offers a version the home could follow,
  // so only the channel tells a copy locked to it apart.
  const stableTarget = buildUpdateTarget({
    version: "0.8.19",
    assetName: "Infinitary-0.8.19-universal.zip",
    sha256: "b".repeat(64),
    sourceCommit: "d".repeat(40),
  });
  const relaunch = vi.fn();
  const updates = createInstalledUpdateChecker({
    app: { version: "0.8.18", packaged: true, userDataDir: scratchDir("inf-brew-data-") },
    openExternal: () => {},
    env: {},
    macDriver: driver,
    fetchImpl: (async (input: string | URL | Request) =>
      String(input) === targetsUrlOf(INFINITARY_TAP)
        ? Response.json({
            schemaVersion: 1,
            targets: { alpha: target(), ...(policy ? { stable: stableTarget } : {}) },
          })
        : new Response("not here", { status: 404 })) as typeof fetch,
    relaunch,
    runCask: (command, options) => runCaskUpgrade(command, { ...options, env: brew.env }),
    ...(policy ? { policy } : {}),
  });
  return { updates, relaunch };
}

describe("a Homebrew copy open on another computer follows the home's version", () => {
  it("runs its own cask's upgrade once the cask offers the home's version, then starts again", async () => {
    const brew = standInBrew();
    const f = homebrewCopy(HOME_VERSION, brew);
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({ ok: true });
    expect(await f.updates.installFollowed?.(HOME_VERSION, () => true)).toEqual({ ok: true });
    expect(brew.recorded()).toEqual([
      "update",
      "upgrade --cask infinitary-labs/tap/infinitary@alpha",
    ]);
    expect(f.relaunch).toHaveBeenCalledTimes(1);
  });

  it("asks for the home's update first and runs no brew while the cask offers a newer version than the home's", async () => {
    const brew = standInBrew();
    const f = homebrewCopy("0.8.19-alpha.5", brew);
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({
      ok: false,
      reason: "home-first",
    });
    expect(await f.updates.installFollowed?.(HOME_VERSION, () => true)).toMatchObject({
      ok: false,
    });
    expect(brew.recorded()).toEqual([]);
    expect(f.relaunch).not.toHaveBeenCalled();
  });

  it("runs no brew when a newer release reached the cask while the work was saved", async () => {
    const brew = standInBrew();
    let cask = HOME_VERSION;
    const f = homebrewCopy(() => cask, brew);
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({ ok: true });
    cask = "0.8.19-alpha.5";
    expect(await f.updates.installFollowed?.(HOME_VERSION, () => true)).toMatchObject({
      ok: false,
    });
    expect(brew.recorded()).toEqual([]);
    expect(f.relaunch).not.toHaveBeenCalled();
  });

  it("answers cannot while the cask offers an older version than the home's", async () => {
    const brew = standInBrew();
    const f = homebrewCopy("0.8.19-alpha.1", brew);
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({
      ok: false,
      reason: "package-manager",
    });
    expect(f.relaunch).not.toHaveBeenCalled();
  });

  it("keeps running and names the command when the upgrade fails", async () => {
    const brew = standInBrew({ upgradeFails: true });
    const f = homebrewCopy(HOME_VERSION, brew);
    await f.updates.follow?.(HOME_VERSION);
    const result = await f.updates.installFollowed?.(HOME_VERSION, () => true);
    expect(result).toMatchObject({ ok: false });
    expect(result && "problem" in result ? result.problem : "").toContain(
      "brew update && brew upgrade --cask infinitary-labs/tap/infinitary@alpha",
    );
    expect(f.relaunch).not.toHaveBeenCalled();
  });

  it("answers cannot under a policy that locks another channel than its cask's, and runs no brew", async () => {
    const brew = standInBrew();
    const policy = policyOf([
      {
        kind: "file",
        location: "/etc/infinitary/managed-policy.json",
        state: "read",
        values: { updateChannel: "stable" },
        unknownKeys: [],
        unknownValues: [],
      },
    ]);
    const f = homebrewCopy(
      "0.8.20-alpha.1",
      brew,
      channelPolicyOf({ current: () => policy, subscribe: () => () => {} }),
    );
    expect(await f.updates.follow?.("0.8.19")).toEqual({ ok: false, reason: "package-manager" });
    expect(brew.recorded()).toEqual([]);
  });
});

// The Careful review of the Homebrew follow: Homebrew 5.1.12 to 6.0.21 quits
// the app while it replaces it, so the upgrade must outlive the app.
describe("a cask upgrade that quits the app", () => {
  // The app is the shell's parent here, as the installed copy is: a Node
  // process that runs runCaskUpgrade and stays open until the stand-in brew
  // ends it, closing the pipe the shell answers on, and then goes on
  // writing its output and moving the new app into place.
  it("finishes the upgrade after the app that started it ended", async () => {
    const dir = scratchDir("inf-cask-app-");
    const pidFile = join(dir, "app.pid");
    const moved = join(dir, "moved");
    const brew = standInBrew({ quits: pidFile, moved });
    const appScript = `
import { writeFileSync } from "node:fs";
const { openModuleRunner } = await import(${JSON.stringify(pathToFileURL(join(REPO_ROOT, "scripts/moduleRunner.ts")).href)});
const runner = await openModuleRunner();
const { runCaskUpgrade } = await runner.import(${JSON.stringify(join(REPO_ROOT, "src/core/update/updateChecker.ts"))});
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => {}, 60_000);
await runCaskUpgrade("brew update && brew upgrade --cask infinitary-labs/tap/infinitary", {
  env: ${JSON.stringify(brew.env)},
});
`;
    const appProcess = spawn(process.execPath, ["--input-type=module", "--eval", appScript], {
      stdio: "ignore",
    });
    const ended = new Promise<NodeJS.Signals | null>((done) =>
      appProcess.once("exit", (_code, signal) => done(signal)),
    );
    try {
      expect(await ended).toBe("SIGTERM");
      await vi.waitFor(() => expect(existsSync(moved)).toBe(true), { timeout: 5_000 });
      expect(brew.recorded()).toEqual(["update", "upgrade --cask infinitary-labs/tap/infinitary"]);
    } finally {
      appProcess.kill();
    }
  });
});
