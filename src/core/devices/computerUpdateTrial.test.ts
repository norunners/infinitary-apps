import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { workLabelOf } from "@shared/codeNames";
import { remoteLoginWords } from "@shared/remoteLogin";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bundle, HOME_APP, stops, world } from "../../../tests/helpers/computerUpdateWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type BackgroundContext,
  launchctlAt,
  readInstalled,
  startInBackground,
} from "../helper/background";
import { fetchedLauncher } from "../helper/join";
import { setAsidePath } from "../helper/updateTrial";
import * as platform from "../platform";
import { DeviceUpdateNudge } from "./deviceUpdateNudge";
import { JoinedHome } from "./joinedHome";

// Integration budget (docs/test-cohorts.md): real TLS on loopback and the
// Mac's own tar, a computer's run started again on the real clock, and an
// update's watcher in the system's shell with a stand-in launchctl. A poll
// waits for a computer that crosses the connection and starts again, so it
// waits for the rest of the test's budget (tests/helpers/waitWindow.ts).
vi.setConfig({ testTimeout: 10_000 });

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/**
 * The Infinitary rename (FI3-1780 step 2): a home that moved to Infinitary
 * writes its channel names in Infinitary's spelling, keeps the update order's
 * one name, and sends its own app, `Infinitary.app`. This computer keeps that
 * app beside its own and moves its background to it in one step, under that
 * app's label. Its background answers through a stand-in launchctl, which
 * writes down what it was asked.
 */
describe("a computer whose home moved to Infinitary", () => {
  function inBackground(dataDir: string, refuses?: (args: readonly string[]) => boolean) {
    const asked: string[][] = [];
    const context: BackgroundContext = {
      flavor: "release",
      dataDir,
      homeDir: scratchDir("infinitary-update-agents-"),
      uid: 502,
      launchctl: async (args) => {
        asked.push([...args]);
        return refuses?.(args) ? { ok: false, output: "refused" } : { ok: true, output: "" };
      },
    };
    return { context, asked };
  }

  /**
   * The agent the join set up there, starting the copy it kept: Firstmate
   * 3000's, under its own label, as a computer that joined before the
   * rename has it.
   */
  async function joinedInBackground(context: BackgroundContext, kept: string) {
    const launcher = fetchedLauncher(kept);
    if (!launcher) throw new Error("no launcher");
    await startInBackground({ ...context, spelling: "fm" }, { launcher, env: {}, app: kept });
    const service = readInstalled(context.dataDir).service;
    if (!service) throw new Error("no agent");
    return service;
  }

  it("keeps Infinitary's app, starts its background from it first, and takes its own copy and agent away last", async () => {
    const at = await world({
      kept: true,
      speaks: "inf",
      app: bundle("Infinitary's own copy", "Infinitary"),
    });
    const kept = join(at.dataDir, "app", "Firstmate 3000.app");
    const { context, asked } = inBackground(at.dataDir);
    const before = await joinedInBackground(context, kept);
    expect(before.label).toBe(workLabelOf("fm", "release"));

    const running = at.start({ appVersion: "0.1.20" }, context);
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    asked.length = 0;
    const updating = at.computers.update(at.deviceId);
    // The order kept its one name across the two spellings, so this run answered it.
    expect(await running.ended).toBe("updated");

    const moved = join(at.dataDir, "app", "Infinitary.app");
    const label = workLabelOf("inf", "release");
    const file = join(context.homeDir, "Library", "LaunchAgents", `${label}.plist`);
    expect(readInstalled(at.dataDir)).toEqual({ service: { label, file }, app: moved });
    expect(readFileSync(join(moved, "Contents", "Resources", "marker"), "utf8").trim()).toBe(
      "Infinitary's own copy",
    );
    expect(readFileSync(file, "utf8")).toContain(
      `<string>${join(moved, "Contents", "MacOS", "Infinitary")}</string>`,
    );
    // The new agent started before the old one went, which went last.
    expect(asked).toEqual([
      ["bootout", `gui/502/${label}`],
      ["bootstrap", "gui/502", file],
      ["print", `gui/502/${label}`],
      ["bootout", `gui/502/${before.label}`],
    ]);
    expect(existsSync(before.file)).toBe(false);
    expect(existsSync(kept)).toBe(false);

    // Its background starts it again, on this Mac's version.
    at.start({ appVersion: HOME_APP }, context);
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");
    expect(updated.otherVersion).toBeUndefined();
  });

  it("changes nothing when its background will not move to the new app, and runs on", async () => {
    const at = await world({
      kept: true,
      speaks: "inf",
      app: bundle("Infinitary's own copy", "Infinitary"),
    });
    const kept = join(at.dataDir, "app", "Firstmate 3000.app");
    const label = workLabelOf("inf", "release");
    const { context } = inBackground(
      at.dataDir,
      (args) => args[0] === "bootstrap" && String(args[2]).includes(label),
    );
    const before = await joinedInBackground(context, kept);

    const running = at.start({ appVersion: "0.1.20" }, context);
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    await expect(at.computers.update(at.deviceId)).rejects.toThrow();
    expect(running.state().contact).toBe("in-reach");
    expect(readInstalled(at.dataDir)).toEqual({ service: before, app: kept });
    expect(at.kept()).toBe("the copy it kept");
    expect(existsSync(before.file)).toBe(true);
    expect(existsSync(join(at.dataDir, "app", "Infinitary.app"))).toBe(false);
    expect(existsSync(join(context.homeDir, "Library", "LaunchAgents", `${label}.plist`))).toBe(
      false,
    );
  });

  it("keeping its work in Firstmate 3000's data folder, moves that folder into Infinitary's before its background moves to the copy there", async () => {
    const at = await world({
      kept: true,
      speaks: "inf",
      app: bundle("Infinitary's own copy", "Infinitary"),
      inDataFolder: true,
    });
    writeFileSync(join(at.dataDir, "work.log"), "a note\n");
    const kept = join(at.dataDir, "app", "Firstmate 3000.app");
    const { context, asked } = inBackground(at.dataDir);
    const before = await joinedInBackground(context, kept);

    const running = at.start({ appVersion: "0.1.20" }, context);
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    asked.length = 0;
    const updating = at.computers.update(at.deviceId);
    expect(await running.ended).toBe("updated");

    // The whole folder is in Infinitary's now; Firstmate 3000's is its recovery copy.
    const older = join(at.appData, "firstmate-3000");
    const work = join(at.appData, "infinitary", "work");
    expect(existsSync(join(older, "retired-profile.json"))).toBe(true);
    expect(new JoinedHome(work).read()?.grant.deviceId).toBe(at.deviceId);
    expect(existsSync(join(work, "work.log"))).toBe(false);
    const moved = join(work, "app", "Infinitary.app");
    const label = workLabelOf("inf", "release");
    const file = join(context.homeDir, "Library", "LaunchAgents", `${label}.plist`);
    expect(readInstalled(work)).toEqual({ service: { label, file }, app: moved });
    expect(readFileSync(join(moved, "Contents", "Resources", "marker"), "utf8").trim()).toBe(
      "Infinitary's own copy",
    );
    const plist = readFileSync(file, "utf8");
    expect(plist).toContain(`<string>${join(moved, "Contents", "MacOS", "Infinitary")}</string>`);
    expect(plist).toContain(`<key>${join(work, "home.json")}</key>`);
    expect(plist).not.toContain(older);
    // The new agent started first, in the new folder; the old one went last.
    expect(asked).toEqual([
      ["bootout", `gui/502/${label}`],
      ["bootstrap", "gui/502", file],
      ["print", `gui/502/${label}`],
      ["bootout", `gui/502/${before.label}`],
    ]);
    expect(existsSync(before.file)).toBe(false);
    expect(existsSync(join(work, "app", "Firstmate 3000.app"))).toBe(false);

    // Its background starts it again from the new folder, on this Mac's version.
    at.start({ appVersion: HOME_APP }, { ...context, dataDir: work, spelling: "inf" }, work);
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");
    expect(updated.otherVersion).toBeUndefined();
  });

  it("changes nothing when its folder cannot move, and its own run starts again as it was", async () => {
    const at = await world({
      kept: true,
      speaks: "inf",
      app: bundle("Infinitary's own copy", "Infinitary"),
      inDataFolder: true,
      waitMs: 300,
    });
    // Firstmate 3000's window has the folder open there.
    const older = join(at.appData, "firstmate-3000");
    symlinkSync(`builder-mac-${process.pid}`, join(older, "SingletonLock"));
    const kept = join(at.dataDir, "app", "Firstmate 3000.app");
    const { context, asked } = inBackground(at.dataDir);
    const before = await joinedInBackground(context, kept);

    const running = at.start({ appVersion: "0.1.20" }, context);
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    asked.length = 0;
    await at.computers.update(at.deviceId);
    expect(await running.ended).toBe("updated");
    await expect.poll(() => existsSync(join(at.dataDir, "app", "Infinitary.app"))).toBe(false);
    expect(existsSync(join(at.appData, "infinitary"))).toBe(false);
    expect(existsSync(join(older, "retired-profile.json"))).toBe(false);
    expect(readInstalled(at.dataDir)).toEqual({ service: before, app: kept });
    expect(at.kept()).toBe("the copy it kept");
    expect(asked).toEqual([]);
  });
});

/**
 * A copy that does not start (INF-4207's plan, piece 3; docs/helper.md, "A
 * copy that does not start"): an update over the connection keeps the copy
 * it replaces until the new one has reached this Mac once, and goes back to
 * it by itself otherwise; this Mac then names the version that did not start
 * and does not send it there again. The background answers through a
 * stand-in launchctl that is a program of its own, as the watcher the old
 * run leaves behind runs it, writing down what it was asked; the test plays
 * launchd, starting each copy the agent names.
 */
describe("a computer whose update brought a copy that does not start", () => {
  /** A background whose launchctl is a stand-in program of the test's, writing down each ask. */
  function standInBackground(dataDir: string) {
    const dir = scratchDir("infinitary-update-launchctl-");
    const log = join(dir, "asked.log");
    const program = join(dir, "launchctl");
    // Once `loggedOut` runs, launchd knows no session there: agents start at the next login.
    const away = join(dir, "logged-out");
    writeFileSync(
      program,
      `#!/bin/sh\necho "$*" >> "${log}"\nif [ -e "${away}" ]; then case "$1" in bootstrap|print) exit 113;; esac; fi\n`,
      { mode: 0o755 },
    );
    const context: BackgroundContext = {
      flavor: "release",
      dataDir,
      homeDir: scratchDir("infinitary-update-agents-"),
      uid: 502,
      launchctl: launchctlAt(program),
    };
    const asked = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
    return { context, asked, loggedOut: () => writeFileSync(away, "") };
  }

  it("goes back to the copy it kept when the new one exits at start, and this Mac names that version and does not send it again", async () => {
    const at = await world({
      kept: true,
      app: bundle("the home's own copy"),
      waitMs: 200,
    });
    const { context, asked } = standInBackground(at.dataDir);
    const service = readInstalled(at.dataDir).service;
    if (!service) throw new Error("no agent");
    const appDir = join(at.dataDir, "app");
    const kept = join(appDir, "Firstmate 3000.app");

    const before = at.start({ appVersion: "0.1.20", trialSeconds: 2 }, context);
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    const updating = at.computers.update(at.deviceId);
    expect(await before.ended).toBe("updated");
    expect(at.kept()).toBe("the home's own copy");
    expect(
      readFileSync(join(`${kept}.previous`, "Contents", "Resources", "marker"), "utf8").trim(),
    ).toBe("the copy it kept");

    // As launchd would, the new copy starts, and exits at once: it never reaches this Mac.
    const program = join(kept, "Contents", "MacOS", "Firstmate 3000");
    expect(spawnSync(program, ["work", "run"]).status).toBe(1);
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");

    // The watcher put the previous copy back and had launchd start the agent again.
    await expect.poll(() => at.kept(), { timeout: 8_000 }).toBe("the copy it kept");
    await expect.poll(asked, { timeout: 8_000 }).toEqual([`kickstart -k gui/502/${service.label}`]);
    expect(readdirSync(appDir).sort()).toEqual(["Firstmate 3000.app", "went-back.json"]);

    // That copy's run tells this Mac, which says once which version did not
    // start there: its own, the one it sent. Once heard, it is not said again.
    const builder = { name: "Mac mini", user: "builder", onThisMac: true };
    at.start({ appVersion: "0.1.20" }, context);
    await expect
      .poll(() => at.feed().slice(-2))
      .toEqual(remoteLoginWords.wentBack(builder, HOME_APP));
    expect(at.computers.failedHere(at.deviceId)).toBe(true);
    await expect.poll(() => readdirSync(appDir)).toEqual(["Firstmate 3000.app"]);

    // Nothing sends that version there by itself and no update card asks
    // for it, where any other gap is updated by itself.
    const nudged = (failedHere: (deviceId: string) => boolean) => {
      const done = { cards: [] as string[], updates: [] as string[] };
      new DeviceUpdateNudge({
        devices: () => at.computers.list(),
        homeApp: () => HOME_APP,
        failedHere,
        // Started and never answered: what it began is all this reads.
        update: (deviceId) => {
          done.updates.push(deviceId);
          return new Promise(() => {});
        },
        cards: {
          raise: (card) => void done.cards.push(card.id),
          withdraw: () => undefined,
          has: () => false,
          chosenAction: () => undefined,
        },
        broadcastEvent: () => undefined,
      }).refresh(at.deviceId);
      return done;
    };
    expect(nudged((deviceId) => at.computers.failedHere(deviceId))).toEqual({
      cards: [],
      updates: [],
    });
    expect(nudged(() => false)).toEqual({ cards: [], updates: [at.deviceId] });
    const said = at.said.length;
    await expect(at.computers.update(at.deviceId)).rejects.toThrow(
      remoteLoginWords.failedHere(builder, HOME_APP).join(" "),
    );
    expect(at.said.length).toBe(said);
    expect(at.kept()).toBe("the copy it kept");
  });

  it("keeps the new copy and lets the previous one go once the new one reaches this Mac", async () => {
    const at = await world({
      kept: true,
      app: bundle("the home's own copy"),
    });
    const { context, asked } = standInBackground(at.dataDir);
    const appDir = join(at.dataDir, "app");

    // Its wait outlasts any start here; the watcher ends as soon as the trial does.
    const before = at.start({ appVersion: "0.1.20", trialSeconds: 60 }, context);
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    const updating = at.computers.update(at.deviceId);
    expect(await before.ended).toBe("updated");
    expect(readdirSync(appDir)).toContain("Firstmate 3000.app.previous");

    // The new copy's run reaches this Mac: the trial ends, and the previous copy goes.
    at.start({ appVersion: HOME_APP }, context);
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");
    expect(updated.otherVersion).toBeUndefined();
    await expect.poll(() => readdirSync(appDir)).toEqual(["Firstmate 3000.app"]);
    expect(at.kept()).toBe("the home's own copy");
    expect(at.computers.failedHere(at.deviceId)).toBe(false);
    // The watcher found the trial ended, so it went back on nothing.
    expect(asked()).toEqual([]);
  });

  // A Mac's first update and an update across the rename keep the trial too
  // (INF-5468's plan, piece 2): what they rewrote is put back, not only the copy.
  it("on a Mac's first update, takes the copy away and has the agent start the Mac's own app again", async () => {
    const runnerPlatform = vi.spyOn(platform, "hostPlatform").mockReturnValue("linux");
    stops.push(() => {
      runnerPlatform.mockRestore();
    });
    const at = await world({ fromAnotherMac: true, waitMs: 200 });
    const { context, asked } = standInBackground(at.dataDir);
    const installedApp = bundle("the Mac's own app");
    const ownLauncher = fetchedLauncher(installedApp);
    if (!ownLauncher) throw new Error("no launcher");
    await startInBackground(
      { ...context, spelling: "fm" },
      { launcher: ownLauncher, env: {}, app: null },
    );
    const service = readInstalled(at.dataDir).service;
    if (!service) throw new Error("no agent");
    const agentBefore = readFileSync(service.file, "utf8");
    const record = readFileSync(join(at.dataDir, "installed.json"), "utf8");

    const setUp = asked().length;
    const before = at.start({ appVersion: "0.1.20", trialSeconds: 2 }, context);
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    const updating = at.computers.update(at.deviceId);
    expect(await before.ended).toBe("updated");
    const kept = join(at.dataDir, "app", "Firstmate 3000.app");
    expect(readInstalled(at.dataDir)).toEqual({ service, app: kept });
    expect(readFileSync(service.file, "utf8")).not.toBe(agentBefore);

    // The kept copy exits at start: it never reaches this Mac.
    expect(
      spawnSync(join(kept, "Contents", "MacOS", "Firstmate 3000"), ["work", "run"]).status,
    ).toBe(1);
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");

    await expect.poll(() => existsSync(kept), { timeout: 8_000 }).toBe(false);
    // launchd read it once for the new copy, then once more for the one put back.
    const readAnew = [`bootout gui/502/${service.label}`, `bootstrap gui/502 ${service.file}`];
    await expect
      .poll(() => asked().slice(setUp), { timeout: 8_000 })
      .toEqual([...readAnew, ...readAnew]);
    expect(readFileSync(service.file, "utf8")).toBe(agentBefore);
    expect(readFileSync(join(at.dataDir, "installed.json"), "utf8")).toBe(record);
    expect(readdirSync(join(at.dataDir, "app"))).toEqual(["went-back.json"]);
    expect(readFileSync(join(installedApp, "Contents", "Resources", "marker"), "utf8").trim()).toBe(
      "the Mac's own app",
    );
  });

  // A computer running the home's source is brought back to a release when the
  // home runs one (docs/devices.md, "Matching the home's build"): the release
  // replaces the copy kept at the same path, and the trial puts the build back.
  it("brings a computer running the home's source back to the release, and goes back to its build when the release does not start", async () => {
    // On another Mac: another account on this Mac is compared by version alone, never by build.
    const at = await world({
      kept: true,
      app: bundle("the home's own copy"),
      waitMs: 200,
      fromAnotherMac: true,
    });
    const { context, asked } = standInBackground(at.dataDir);
    const kept = join(at.dataDir, "app", "Firstmate 3000.app");
    // Its agent starts a build of the home's source, as a source match leaves it.
    const build = scratchDir("infinitary-update-source-build-");
    await startInBackground(
      { ...context, spelling: "fm" },
      { launcher: { executable: "/bin/sh", args: [build] }, env: {}, app: kept },
    );
    const service = readInstalled(at.dataDir).service;
    if (!service) throw new Error("no agent");
    const agentBefore = readFileSync(service.file, "utf8");
    expect(agentBefore).toContain(build);
    const record = readFileSync(join(at.dataDir, "installed.json"), "utf8");

    const setUp = asked().length;
    const before = at.start(
      {
        appVersion: HOME_APP,
        trialSeconds: 2,
        sourceRun: build,
        build: { commit: "a".repeat(40), source: true },
      },
      context,
    );
    // The home runs a release, so the computer's own source run is not the same build.
    await expect.poll(() => at.view()?.otherVersion?.source).toBeUndefined();
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    const updating = at.computers.update(at.deviceId);
    expect(await before.ended).toBe("updated");
    // The home's copy replaced the one kept there, which is set aside whole, and the agent starts it.
    expect(at.kept()).toBe("the home's own copy");
    expect(readFileSync(service.file, "utf8")).not.toContain(build);
    expect(
      readFileSync(
        join(setAsidePath(at.dataDir), "2-Firstmate 3000.app", "Contents", "Resources", "marker"),
        "utf8",
      ).trim(),
    ).toBe("the copy it kept");

    // The release exits at start: it never reaches this Mac.
    expect(
      spawnSync(join(kept, "Contents", "MacOS", "Firstmate 3000"), ["work", "run"]).status,
    ).toBe(1);
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");

    // The kept copy, the agent's file and the record are back, and launchd read the agent anew.
    await expect.poll(() => at.kept(), { timeout: 8_000 }).toBe("the copy it kept");
    await expect
      .poll(() => asked().slice(setUp).includes(`bootstrap gui/502 ${service.file}`), {
        timeout: 8_000,
      })
      .toBe(true);
    expect(readFileSync(service.file, "utf8")).toBe(agentBefore);
    expect(readFileSync(join(at.dataDir, "installed.json"), "utf8")).toBe(record);
    expect(existsSync(build)).toBe(true);
  });

  it("across the rename, keeps the new copy with no trial when its agent starts only at the next login", async () => {
    const at = await world({
      kept: true,
      speaks: "inf",
      app: bundle("Infinitary's own copy", "Infinitary"),
      waitMs: 200,
    });
    const { context, loggedOut } = standInBackground(at.dataDir);
    const kept = join(at.dataDir, "app", "Firstmate 3000.app");
    const launcher = fetchedLauncher(kept);
    if (!launcher) throw new Error("no launcher");
    await startInBackground({ ...context, spelling: "fm" }, { launcher, env: {}, app: kept });

    const running = at.start({ appVersion: "0.1.20", trialSeconds: 1 }, context);
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    loggedOut();
    const updating = at.computers.update(at.deviceId);
    expect(await running.ended).toBe("updated");
    await updating.catch(() => undefined);
    const moved = join(at.dataDir, "app", "Infinitary.app");
    const label = workLabelOf("inf", "release");
    const file = join(context.homeDir, "Library", "LaunchAgents", `${label}.plist`);
    expect(readInstalled(at.dataDir)).toEqual({ service: { label, file }, app: moved });
    await expect.poll(() => readdirSync(join(at.dataDir, "app"))).toEqual(["Infinitary.app"]);
  });

  it("across the rename, takes the new copy and its agent away and starts the old agent and copy again", async () => {
    const at = await world({
      kept: true,
      speaks: "inf",
      app: bundle("Infinitary's own copy", "Infinitary"),
      waitMs: 200,
    });
    const { context, asked } = standInBackground(at.dataDir);
    const kept = join(at.dataDir, "app", "Firstmate 3000.app");
    const launcher = fetchedLauncher(kept);
    if (!launcher) throw new Error("no launcher");
    await startInBackground({ ...context, spelling: "fm" }, { launcher, env: {}, app: kept });
    const old = readInstalled(at.dataDir).service;
    if (!old) throw new Error("no agent");
    const agentBefore = readFileSync(old.file, "utf8");

    const running = at.start({ appVersion: "0.1.20", trialSeconds: 2 }, context);
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    const updating = at.computers.update(at.deviceId);
    expect(await running.ended).toBe("updated");
    const moved = join(at.dataDir, "app", "Infinitary.app");
    const label = workLabelOf("inf", "release");
    const file = join(context.homeDir, "Library", "LaunchAgents", `${label}.plist`);
    expect(readInstalled(at.dataDir)).toEqual({ service: { label, file }, app: moved });

    // The new copy exits at start: it never reaches this Mac.
    expect(spawnSync(join(moved, "Contents", "MacOS", "Infinitary"), ["work", "run"]).status).toBe(
      1,
    );
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");

    await expect.poll(() => existsSync(moved), { timeout: 8_000 }).toBe(false);
    // The watcher lets the new agent go, then has launchd read the old one anew.
    await expect
      .poll(() => asked().slice(-3), { timeout: 8_000 })
      .toEqual([
        `bootout gui/502/${label}`,
        `bootout gui/502/${old.label}`,
        `bootstrap gui/502 ${old.file}`,
      ]);
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(old.file, "utf8")).toBe(agentBefore);
    expect(readInstalled(at.dataDir)).toEqual({ service: old, app: kept });
    expect(at.kept()).toBe("the copy it kept");
    expect(readdirSync(join(at.dataDir, "app")).sort()).toEqual([
      "Firstmate 3000.app",
      "went-back.json",
    ]);
  });
});
