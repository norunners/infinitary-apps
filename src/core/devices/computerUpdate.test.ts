import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type DeviceView, deviceLabel } from "@shared/devices";
import {
  DEVICE_UPDATE_ACTIONS,
  deviceUpdateActionId,
  deviceUpdateCardId,
} from "@shared/deviceUpdateNudge";
import * as m from "@shared/i18n/messages.generated";
import { remoteLoginWords } from "@shared/remoteLogin";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import {
  BUILDER,
  beforePlacedWork,
  beforeUpdates,
  bundle,
  HOME_APP,
  stops,
  world,
} from "../../../tests/helpers/computerUpdateWorld";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { forwardSocket } from "../../../tests/helpers/socketForward";
import { startConnection, type WorkDeviceVersion } from "../connection/connection";
import type { CoreDispatch } from "../dispatcher";
import { CoreEventBus } from "../events";
import {
  type BackgroundContext,
  readInstalled,
  startInBackground,
  writeInstalled,
} from "../helper/background";
import { fetchedLauncher, keepApp } from "../helper/join";
import { HomeRoute } from "../helper/route";
import { updateHere } from "../helper/update";
import { helperWords } from "../helper/words";
import * as platform from "../platform";
import type { DeviceUpdateEvent } from "./computers";
import { claimLink, HomeRouteMissingError } from "./dial";
import { JoinedHome } from "./joinedHome";
import { DevicePairing } from "./pairing";
import { RemoteLoginRefusedError } from "./remoteLogin";

/**
 * Updating Firstmate on a computer that runs work over the connection
 * (docs/devices.md, "Another version" and "Updating over the connection"),
 * end to end from the home's side: the real pairing and connection, the
 * home's list and Update (`Computers`) over a real task record, and on the
 * other side the work mode's own run (`startHelper`), which gets the home's
 * Firstmate at `/firstmate` with its own key, unpacks it with the Mac's own
 * tar and keeps it. The background that starts a run again is this test:
 * once a run ends updated, it starts the next one, as launchd would.
 */

// Integration budget (docs/test-cohorts.md): real TLS on loopback and the
// Mac's own tar, the slowest case 0.47 s at its fastest of three runs on an
// Apple silicon Mac; on a Mac, a download from a local HTTPS release with
// curl, shasum, ditto and a stand-in codesign, the slowest 3.7 s (a paced
// download, and one that stalls for its two seconds). A poll waits for a
// computer that crosses the connection and starts again, so it waits for the
// rest of the test's budget (tests/helpers/waitWindow.ts).
vi.setConfig({ testTimeout: 10_000 });

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

describe("a computer that runs work on another version of Firstmate", () => {
  it("says so on the list while it is connected, older or newer, and whether it still takes work", async () => {
    const at = await world();
    expect(at.view()?.otherVersion).toBeUndefined();

    const older = at.start({ appVersion: "0.1.20" });
    await expect
      .poll(() => at.view()?.otherVersion)
      .toEqual({
        app: "0.1.20",
        than: "older",
        takesWork: true,
        updateBy: "connection",
      });
    expect(at.view()).toMatchObject({ inReach: true });
    expect(at.pushed.at(-1)?.[0]?.otherVersion).toMatchObject({ app: "0.1.20" });
    await older.stop();
    // Out of reach, this Mac cannot tell its version.
    await expect.poll(() => at.view()?.otherVersion).toBeUndefined();
    expect(at.view()).toMatchObject({ inReach: false });

    // Too old to hold work or take the update order: in reach, and it says so.
    const tooOld = at.start({ protocolVersion: beforePlacedWork(), appVersion: "0.1.12" });
    await expect
      .poll(() => at.view()?.otherVersion)
      .toEqual({
        app: "0.1.12",
        than: "older",
        takesWork: false,
        updateBy: "command",
      });
    expect(at.view()).toMatchObject({ inReach: false });
    expect(at.view()?.seenAt).toBeGreaterThan(0);
    await tooOld.stop();

    await expect.poll(() => at.view()?.otherVersion).toBeUndefined();
    const newer = at.start({ appVersion: "0.1.31" });
    await expect.poll(() => at.view()?.otherVersion?.than).toBe("newer");
    await newer.stop();
    await expect.poll(() => at.view()?.inReach).toBe(false);
    at.start({ appVersion: HOME_APP });
    await expect.poll(() => at.view()?.inReach).toBe(true);
    expect(at.view()?.otherVersion).toBeUndefined();
  });

  it("is updated over the connection: it gets this Mac's Firstmate with its own key, keeps it, and starts again on this Mac's version", async () => {
    const at = await world({ kept: true });
    const before = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");

    const updating = at.computers.update(at.deviceId);
    expect(await before.ended).toBe("updated");
    expect(at.kept()).toBe("the home's own copy");
    // Its crew paused before its run ended, and waits for it to be back (INF-721 friction 9).
    expect(at.crew).toEqual([`paused ${at.deviceId}`]);
    expect(at.pushed.flat().some((device) => device.updateWork)).toBe(false); // Cut, never saved.
    expect(at.lines).toEqual(
      expect.arrayContaining(helperWords.updated({ thisMac: true, host: "127.0.0.1" }, null, true)),
    );
    // Its background starts it again, on this Mac's version.
    at.start({ appVersion: HOME_APP });
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");
    expect(updated).toMatchObject({ id: at.deviceId, inReach: true });
    expect(updated.otherVersion).toBeUndefined();
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
    const builder = { name: "Mac mini", user: "builder", onThisMac: true };
    const label = deviceLabel(builder);
    // What this Mac sent it is counted as it goes, in one line rewritten in place.
    const sent = at.said.filter((event) => event.copy?.state === "sending");
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent.map((event) => event.run?.id)).size).toBe(1);
    expect(sent.at(-1)?.text).toBe(
      remoteLoginWords.sendingRow(label, sent.at(-1)?.copy?.sent ?? 0),
    );
    expect(sent.at(-1)?.copy?.sent).toBeGreaterThan(0);
    expect(at.said.filter((event) => !sent.includes(event)).map((event) => event.text)).toEqual([
      remoteLoginWords.updating(builder),
      remoteLoginWords.starting(label),
      remoteLoginWords.updated(builder, "running"),
    ]);
    // Nothing of the copy it got is left beside the one it kept.
    expect(readdirSync(at.dataDir).filter((entry) => entry.startsWith("update-"))).toEqual([]);
  });

  // The ask: an update over the connection or Remote Login saves the computer's crew work first.
  it.each(["connection", "remote-login"] as const)(
    "over %s, says on its row that its crew's work is being saved, naming what it waits for, and Update later lets the update go with nothing replaced there",
    async (route) => {
      const replaced: string[] = [];
      const byAddress: NonNullable<Parameters<typeof world>[0]>["updateByAddress"] = async (
        deviceId,
        asked,
      ) => {
        // As RemoteLogin does: the save runs once nothing refused, and only then is the copy there replaced.
        await asked?.pause?.(() => assert.fail("That computer is out of reach."));
        replaced.push(deviceId);
        return at.view() as DeviceView;
      };
      const at = await world({
        kept: true,
        pauseTasks: (_deviceId, { signal, waiting }) =>
          new Promise((resolve) => {
            waiting(["Fix the footer"]);
            signal.addEventListener("abort", () => resolve("withdrawn"), { once: true });
          }),
        ...(route === "remote-login"
          ? { remoteLogin: "sam@mini.local", updateByAddress: byAddress }
          : {}),
      });
      at.start({ appVersion: "0.1.20" });
      await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe(route);

      const updating = at.computers.update(at.deviceId);
      await expect
        .poll(() => at.view()?.updateWork)
        .toEqual({ state: "saving", tasks: ["Fix the footer"], until: expect.any(Number) });
      // Its crew paused for the update: it reads updating while its work is saved, until let go.
      expect(at.view()?.updating).toBe(true);
      expect(at.computers.updateLater(at.deviceId)).toBe(true);

      const answered = await updating;
      if ("asks" in answered) throw new Error("Update asked a question.");
      // Nothing there was replaced: it keeps its own copy, its run goes on, and its crew carries on.
      expect(at.kept()).toBe("the copy it kept");
      expect(replaced).toEqual([]);
      expect(at.view()).toMatchObject({ inReach: true, otherVersion: { updateBy: route } });
      expect(at.view()?.updateWork).toBeUndefined();
      expect(at.view()).not.toHaveProperty("updating");
      expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
      // This list says an update over the connection began; RemoteLogin says its own.
      const builder = { name: "Mac mini", user: "builder", onThisMac: true };
      expect(at.said.map((event) => event.text)).toEqual([
        ...(route === "connection" ? [remoteLoginWords.updating(builder)] : []),
        m.devicesUpdateLetGo({ device: deviceLabel(builder) }),
      ]);
      // Nothing is being saved any more, so a second Update later does nothing.
      expect(at.computers.updateLater(at.deviceId)).toBe(false);
    },
  );

  it("stopped while it gets this Mac's Firstmate, lets the copy go and leaves no temporary folder beside its work (INF-3307 audit)", async () => {
    const at = await world({ kept: true });
    let reached!: () => void;
    const getting = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const before = at.start({
      appVersion: "0.1.20",
      // As `updateHere` gets the copy: into a folder of its own beside the
      // work, taken away whatever happens, from a home that never finishes
      // sending it; only a stop ends it.
      update: async (_grant, signal) => {
        const into = mkdtempSync(join(at.dataDir, "update-"));
        try {
          reached();
          await new Promise((_, reject) => {
            signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true });
          });
          throw new Error("unreachable");
        } finally {
          rmSync(into, { recursive: true, force: true });
        }
      },
    });
    await expect.poll(() => at.view()?.inReach).toBe(true);
    const asked = at.work.ask(at.deviceId, "fm:firstmate:update", [], { anyVersion: true });
    asked.catch(() => undefined);
    await getting;

    await before.stop();
    expect(await before.ended).toBe("stopped");
    expect(readdirSync(at.dataDir).filter((entry) => entry.startsWith("update-"))).toEqual([]);
    expect(at.kept()).toBe("the copy it kept");
  });

  it("running this Mac's own app, gets nothing and starts again", async () => {
    const at = await world({ app: null });
    const before = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => at.view()?.otherVersion).toBeDefined();
    const updating = at.computers.update(at.deviceId);
    expect(await before.ended).toBe("updated");
    expect(existsSync(join(at.dataDir, "app"))).toBe(false);
    at.start({ appVersion: HOME_APP });
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");
    expect(updated.otherVersion).toBeUndefined();
  });

  // INF-1752, the captain's "Keep a copy" for every Mac that joined by its
  // link: its agent starts the Mac's own installed app, so an update that got
  // nothing came back on the old version.
  it("joined by its link on another Mac, keeps this Mac's copy as its first, starts its agent from it and comes back on this Mac's version", async () => {
    // The portable launchd fixture must take the first-copy path on Linux CI too.
    const runnerPlatform = vi.spyOn(platform, "hostPlatform").mockReturnValue("linux");
    stops.push(() => {
      runnerPlatform.mockRestore();
    });
    const at = await world({ fromAnotherMac: true });
    const asked: string[][] = [];
    const context: BackgroundContext = {
      flavor: "release",
      dataDir: at.dataDir,
      homeDir: scratchDir("infinitary-update-agents-"),
      uid: 502,
      launchctl: async (args) => {
        asked.push([...args]);
        return { ok: true, output: "" };
      },
    };
    // What the window's join set up there: an agent that starts the Mac's own app.
    const installedApp = bundle("the Mac's own app");
    const ownLauncher = fetchedLauncher(installedApp);
    if (!ownLauncher) throw new Error("no launcher");
    await startInBackground(
      { ...context, spelling: "fm" },
      { launcher: ownLauncher, env: {}, app: null },
    );
    const service = readInstalled(at.dataDir).service;
    if (!service) throw new Error("no agent");

    const before = at.start({ appVersion: "0.1.20" }, context);
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    asked.length = 0;
    const updating = at.computers.update(at.deviceId);
    expect(await before.ended).toBe("updated");

    const kept = join(at.dataDir, "app", "Firstmate 3000.app");
    expect(readInstalled(at.dataDir)).toEqual({ service, app: kept });
    expect(readFileSync(join(kept, "Contents", "Resources", "marker"), "utf8").trim()).toBe(
      "the home's own copy",
    );
    const agent = readFileSync(service.file, "utf8");
    expect(agent).toContain(
      `<string>${join(kept, "Contents", "MacOS", "Firstmate 3000")}</string>`,
    );
    expect(agent).not.toContain(ownLauncher.executable);
    // launchd read the agent anew once the run let the folder go.
    expect(asked).toEqual([
      ["bootout", `gui/502/${service.label}`],
      ["bootstrap", "gui/502", service.file],
    ]);
    expect(readFileSync(join(installedApp, "Contents", "Resources", "marker"), "utf8").trim()).toBe(
      "the Mac's own app",
    );

    // The agent starts the kept copy, on this Mac's version, within the wait.
    at.start({ appVersion: HOME_APP }, context);
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");
    expect(updated.otherVersion).toBeUndefined();
    const builder = { name: "Mac mini", user: "builder", onThisMac: false };
    expect(at.feed().at(-1)).toBe(remoteLoginWords.updated(builder, "running"));
  });

  it("reports an old-version return without claiming the update installed", async () => {
    const at = await world({ waitMs: 500 });
    const oldApp = "0.1.20";
    const worker = at.start({ appVersion: oldApp });
    await expect.poll(() => worker.state().contact).toBe("in-reach");
    const updating = at.computers.update(at.deviceId);
    expect(await worker.ended).toBe("updated");
    const returned = at.start({ appVersion: oldApp });
    await expect.poll(() => returned.state().contact).toBe("in-reach");
    expect(await updating).toHaveProperty("otherVersion.app", oldApp);
    expect(at.said.at(-1)).toMatchObject({
      tone: "warn",
      text: remoteLoginWords.stillOnVersion(
        { name: "Mac mini", user: "builder", onThisMac: true },
        oldApp,
      ),
    });
  });

  it("offers package fallback only after a legacy Linux worker restarts unchanged without a copy", async () => {
    const at = await world({ fromAnotherMac: true, waitMs: 60_000 });
    const old = at.start({ appVersion: "0.1.20", update: async () => ({ restarts: true }) });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    at.pairing.noteSystem(at.deviceId, { system: "linux", chip: "x64" });
    const updating = at.computers.update(at.deviceId, { packageFallback: true });
    expect(await old.ended).toBe("updated");
    await expect.poll(() => at.work.version(at.deviceId)).toBeUndefined();
    const returned = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => returned.state().contact).toBe("in-reach");
    expect(await updating).toEqual({ asks: "package-address" });
    expect(at.overRemoteLogin).toEqual([]); // Loopback supplies no Remote Login candidate.
  });

  // The captain's choice on INF-5136's review: the app's own update hands an unchanged
  // package worker to the card at once, never after the whole return wait.
  it("without the package route, refuses a legacy Linux worker as soon as it restarts unchanged without a copy", async () => {
    // The wait outlasts the test's own limit, so only a prompt answer passes.
    const at = await world({ fromAnotherMac: true, waitMs: 60_000 });
    const old = at.start({ appVersion: "0.1.20", update: async () => ({ restarts: true }) });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    at.pairing.noteSystem(at.deviceId, { system: "linux", chip: "x64" });
    // Its refusal comes as the worker returns, so it is held from the start.
    const updating = at.computers.update(at.deviceId).then(
      () => "updated",
      (error: unknown) => error,
    );
    expect(await old.ended).toBe("updated");
    await expect.poll(() => at.work.version(at.deviceId)).toBeUndefined();
    const returned = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => returned.state().contact).toBe("in-reach");
    expect(await updating).toMatchObject({
      lines: remoteLoginWords.packageCopyMissing("Mac mini"),
    });
    expect(at.overRemoteLogin).toEqual([]);
  });

  // INF-5136 review: a reconnect while the order is still being prepared is not that order's return.
  it("a Linux worker that reconnects before its update order is sent still waits for that order's own return", async () => {
    let release: () => void = () => {};
    const prepare = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          release = () => resolve(null);
        }),
    );
    const at = await world({ fromAnotherMac: true, kept: true, prepare });
    const worker = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => worker.state().contact).toBe("in-reach");
    at.pairing.noteSystem(at.deviceId, { system: "linux", chip: "x64" });
    const updating = at.computers.update(at.deviceId).then(
      (answer) => answer,
      (error: unknown) => error,
    );
    await expect.poll(() => prepare.mock.calls.length).toBe(1);
    // The network drops and it comes back on the same version before anything is asked of it.
    await at.drop();
    await expect.poll(() => at.work.version(at.deviceId)?.app).toBe("0.1.20");
    release();
    expect(await worker.ended).toBe("updated");
    expect(at.kept()).toBe("the home's own copy");
    expect(at.crew).toEqual([`paused ${at.deviceId}`]);
    at.start({ appVersion: HOME_APP });
    expect(await updating).toMatchObject({ id: at.deviceId, inReach: true });
    expect(at.view()?.otherVersion).toBeUndefined();
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
    expect(at.feed()).toContain(
      remoteLoginWords.updated(at.view() ?? { name: "Mac mini" }, "running"),
    );
  });

  // INF-5136 review: a drop before the order is not remembered, so a welcome after it
  // from a second connection, with no new drop, is not the order's return.
  it("a Linux worker dropped before its update order is not taken as back unchanged on a later overlapping welcome", async () => {
    let release: () => void = () => {};
    const prepare = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          release = () => resolve(null);
        }),
    );
    const at = await world({ fromAnotherMac: true, waitMs: 60_000, prepare });
    let ordered: () => void = () => {};
    const orderSeen = new Promise<void>((resolve) => {
      ordered = resolve;
    });
    let restart: () => void = () => {};
    const restarting = new Promise<void>((resolve) => {
      restart = resolve;
    });
    const worker = at.start({
      appVersion: "0.1.20",
      update: async () => {
        ordered();
        await restarting;
        return { restarts: true };
      },
    });
    await expect.poll(() => worker.state().contact).toBe("in-reach");
    at.pairing.noteSystem(at.deviceId, { system: "linux", chip: "x64" });
    let settled = false;
    const updating = at.computers.update(at.deviceId).then(
      (answer) => {
        settled = true;
        return answer;
      },
      (error: unknown) => {
        settled = true;
        return error;
      },
    );
    await expect.poll(() => prepare.mock.calls.length).toBe(1);
    await at.drop();
    await expect.poll(() => at.work.version(at.deviceId)?.app).toBe("0.1.20");
    release();
    await orderSeen;
    // A second connection's welcome on the same version while the first is still up:
    // the connection publishes its version as it does at every welcome, with no drop.
    const version = at.work.version(at.deviceId);
    if (!version) throw new Error("The worker is not connected.");
    (at.work as unknown as { heard(id: string, version: WorkDeviceVersion): void }).heard(
      at.deviceId,
      version,
    );
    // Whatever that welcome settles has run by the next turn of the loop.
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    expect(at.crew).toEqual([`paused ${at.deviceId}`]);
    restart();
    expect(await worker.ended).toBe("updated");
    at.start({ appVersion: HOME_APP });
    expect(await updating).toMatchObject({ id: at.deviceId, inReach: true });
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
  });

  // Unreachable, or reached but another account, worker or package there: each is correctable.
  it.each([
    "unreachable",
    "key-refused",
    "host-changed",
    "password-wrong",
    "another-computer",
    "cannot-install",
  ] as const)(
    "prefills the peer address with why after a %s refusal without stopping the worker",
    async (refusal) => {
      const updateByAddress = vi.fn(async () => {
        throw new RemoteLoginRefusedError(refusal, [
          "Could not use the address.",
          "Choose another address.",
        ]);
      });
      const at = await world({ fromAnotherMac: true, updateByAddress });
      const worker = at.start({
        appVersion: "0.1.20",
        update: async () => ({ restarts: false, needsPackage: true }),
      });
      await expect.poll(() => worker.state().contact).toBe("in-reach");
      at.pairing.noteSystem(at.deviceId, { system: "linux", chip: "x64" });
      vi.spyOn(at.pairing, "packageUpdatePeer").mockReturnValue("192.168.1.42");
      await expect(at.computers.update(at.deviceId)).rejects.toMatchObject({
        lines: remoteLoginWords.packageCopyMissing("Mac mini"),
      });
      expect(updateByAddress).not.toHaveBeenCalled();
      expect(await at.computers.update(at.deviceId, { packageFallback: true })).toEqual({
        asks: "package-address",
        address: "builder@192.168.1.42",
        lines: ["Could not use the address.", "Choose another address."],
      });
      expect(updateByAddress).toHaveBeenCalledExactlyOnceWith(
        at.deviceId,
        expect.objectContaining({ address: "builder@192.168.1.42" }),
      );
      expect(worker.state().contact).toBe("in-reach");
      expect(at.said.some((event) => event.copy?.state === "starting")).toBe(false);
    },
  );

  it("asks a Linux worker that may need the Ubuntu package without getting its AppImage first", async () => {
    const updateByAddress = vi.fn(async () => {
      throw new RemoteLoginRefusedError("unreachable", ["Could not reach it.", "Choose another."]);
    });
    const prepare = vi.fn(async () => "no-build" as const);
    const at = await world({ fromAnotherMac: true, updateByAddress, prepare });
    const worker = at.start({
      appVersion: "0.1.20",
      update: async () => ({ restarts: false, needsPackage: true }),
    });
    await expect.poll(() => worker.state().contact).toBe("in-reach");
    at.pairing.noteSystem(at.deviceId, { system: "linux", chip: "x64" });
    vi.spyOn(at.pairing, "packageUpdatePeer").mockReturnValue("192.168.1.42");
    // Without the package fallback, the missing AppImage still refuses before it is asked.
    await expect(at.computers.update(at.deviceId)).rejects.toMatchObject({ refusal: "no-build" });
    expect(prepare).toHaveBeenCalledTimes(1);
    // With it, the worker is asked at once, and the AppImage is fetched only if it asks.
    expect(await at.computers.update(at.deviceId, { packageFallback: true })).toEqual({
      asks: "package-address",
      address: "builder@192.168.1.42",
      lines: ["Could not reach it.", "Choose another."],
    });
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it("keeps the warning of an install that may already have run on the address it tried, with nothing to try again", async () => {
    const said = remoteLoginWords.uncertain("Ubuntu builder");
    const updateByAddress = vi.fn(async () => {
      throw new RemoteLoginRefusedError("failed", said, said.join("\n"), true);
    });
    const at = await world({ fromAnotherMac: true, updateByAddress });
    const worker = at.start({
      appVersion: "0.1.20",
      update: async () => ({ restarts: false, needsPackage: true }),
    });
    await expect.poll(() => worker.state().contact).toBe("in-reach");
    at.pairing.noteSystem(at.deviceId, { system: "linux", chip: "x64" });
    vi.spyOn(at.pairing, "packageUpdatePeer").mockReturnValue("192.168.1.42");
    await expect(at.computers.update(at.deviceId, { packageFallback: true })).rejects.toMatchObject(
      { refusal: "failed", lines: said, uncertain: true },
    );
    expect(updateByAddress).toHaveBeenCalledOnce();
  });

  it("says when it has not started again, or will only once it is started by hand", async () => {
    const late = await world({ waitMs: 100 });
    late.start({ appVersion: "0.1.20" });
    await expect.poll(() => late.view()?.otherVersion).toBeDefined();
    await late.computers.update(late.deviceId);
    const builder = { name: "Mac mini", user: "builder", onThisMac: true };
    expect(late.said.map(({ text, tone }) => [text, tone])).toEqual([
      [remoteLoginWords.updating(builder), "info"],
      [remoteLoginWords.starting(deviceLabel(builder)), "info"],
      ...remoteLoginWords.notBack(builder).map((line) => [line, "warn"]),
    ]);

    const byHand = await world({ background: false });
    byHand.start({ appVersion: "0.1.20" });
    await expect.poll(() => byHand.view()?.otherVersion).toBeDefined();
    await byHand.computers.update(byHand.deviceId);
    expect(byHand.feed()).toEqual([
      remoteLoginWords.updating(builder),
      remoteLoginWords.updatedByHand(builder),
    ]);
  });

  it("added by its address, is updated over Remote Login, never the connection", async () => {
    const at = await world({ kept: true, remoteLogin: "sam@mini.local" });
    const running = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("remote-login");
    // The home lists its version as it welcomes it, before the computer
    // hears the welcome: both sides are in reach before the update.
    await expect.poll(() => running.state().contact).toBe("in-reach");
    await at.computers.update(at.deviceId);
    expect(at.overRemoteLogin).toEqual([at.deviceId]);
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
    expect(at.said).toEqual([]);
    expect(at.kept()).toBe("the copy it kept");
    expect(running.state().contact).toBe("in-reach");
  });

  // The captain's ask: a work computer being updated reads updating, never out of reach.
  it("reads updating from its crew's pause until the update ends, then its own reach", async () => {
    const at = await world({ kept: true });
    const before = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    expect(at.view()).not.toHaveProperty("updating");
    const updating = at.computers.update(at.deviceId);
    await expect.poll(() => at.view()?.updating).toBe(true);
    expect(await before.ended).toBe("updated");
    await expect.poll(() => at.view()?.inReach).toBe(false);
    expect(at.view()?.updating).toBe(true);
    at.start({ appVersion: HOME_APP });
    await updating;
    expect(at.view()).not.toHaveProperty("updating");
    expect(at.pushed.some((list) => list.some((device) => device.updating))).toBe(true);
  });

  it("reads out of reach once nothing is heard from an update for its wait, and updating again once a step is heard", async () => {
    const [held, paused] = [deferred<void>(), deferred<void>()];
    const at = await world({
      kept: true,
      remoteLogin: "sam@mini.local",
      waitMs: 300,
      updateByAddress: async (_deviceId, asked) => {
        await asked?.pause?.(() => assert.fail("That computer is out of reach."));
        paused.resolve();
        return held.promise.then(() => at.view() as DeviceView);
      },
    });
    const updating = at.computers.update(at.deviceId);
    await paused.promise;
    expect(at.view()?.updating).toBe(true);
    await expect.poll(() => at.view()?.updating).toBeUndefined();
    at.computers.heardFrom(at.deviceId);
    expect(at.pushed.at(-1)?.find((device) => device.id === at.deviceId)?.updating).toBe(true);
    held.resolve();
    await updating;
    expect(at.view()).not.toHaveProperty("updating");
  });

  it("reads its own reach once its update failed, and never updating when refused before its crew paused", async () => {
    const at = await world({
      kept: true,
      remoteLogin: "sam@mini.local",
      updateByAddress: async (_deviceId, asked) => {
        await asked?.pause?.(() => assert.fail("That computer is out of reach."));
        throw new RemoteLoginRefusedError("failed", ["It failed.", "Nothing changed."], "failed");
      },
    });
    await expect(at.computers.update(at.deviceId)).rejects.toThrow("failed");
    expect(at.view()).not.toHaveProperty("updating");
    expect(at.pushed.some((list) => list.some((device) => device.updating))).toBe(true);
    const refused = await world({ kept: true });
    await expect(refused.computers.update(refused.deviceId)).rejects.toThrow();
    expect(refused.pushed.some((list) => list.some((device) => device.updating))).toBe(false);
  });

  it("refuses what it cannot update, in two lines here and in the feed, and changes nothing there", async () => {
    const builder = { name: "Mac mini", user: "builder", onThisMac: true };
    const refused = (refusal: Parameters<typeof remoteLoginWords.refused>[0]) =>
      remoteLoginWords.refused(refusal, {
        address: "Running as Builder",
        name: "Running as Builder",
        doing: "update",
      });

    const at = await world({ kept: true });
    await expect(at.computers.update(at.deviceId)).rejects.toThrow(
      refused("out-of-reach").join(" "),
    );
    const current = at.start({ appVersion: HOME_APP });
    await expect.poll(() => at.view()?.inReach).toBe(true);
    await expect(at.computers.update(at.deviceId)).rejects.toThrow(refused("current").join(" "));
    await current.stop();
    await expect.poll(() => at.view()?.inReach).toBe(false);

    at.start({ protocolVersion: beforeUpdates(), appVersion: "0.1.25" });
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("command");
    await expect(at.computers.update(at.deviceId)).rejects.toThrow(
      refused("not-updatable").join(" "),
    );
    expect(at.feed()).toEqual([
      ...refused("out-of-reach"),
      ...refused("current"),
      ...refused("not-updatable"),
    ]);
    expect(at.said.every(({ stage, tone }) => stage === "refused" && tone === "warn")).toBe(true);
    expect(at.kept()).toBe("the copy it kept");
    // Refused before anything there stops, its crew never paused.
    expect(at.crew).toEqual([]);

    // This Mac has no Firstmate to send: the computer could not get it, kept
    // its own, and runs on.
    const none = await world({ app: null, kept: true });
    const running = none.start({ appVersion: "0.1.20" });
    await expect.poll(() => none.view()?.otherVersion).toBeDefined();
    await expect(none.computers.update(none.deviceId)).rejects.toThrow(refused("failed").join(" "));
    expect(none.feed()).toEqual([remoteLoginWords.updating(builder), ...refused("failed")]);
    expect(none.kept()).toBe("the copy it kept");
    expect(running.state().contact).toBe("in-reach");
    expect(none.crew).toEqual([`paused ${none.deviceId}`, `resumed ${none.deviceId}`]);
  });
});

/**
 * An administrator's lock at Stable on the computer (docs/managed-policy.md,
 * "The update channel"): the home refuses to send it an alpha, says why, and
 * touches nothing there; a computer nothing keeps on Stable is updated.
 */
describe("a computer its organization keeps on stable releases", () => {
  const ALPHA = "0.1.30-alpha.2";

  it("is refused this Mac's alpha up front, with the organization's reason, its crew never paused", async () => {
    const asked: string[] = [];
    const at = await world({
      kept: true,
      homeApp: ALPHA,
      keepsStable: (deviceId) => {
        asked.push(deviceId);
        return true;
      },
    });
    at.start({ appVersion: "0.1.20" });
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    const builder = { name: "Mac mini", user: "builder", onThisMac: true };
    await expect(at.computers.update(at.deviceId)).rejects.toThrow(
      remoteLoginWords.policyStable(deviceLabel(builder), ALPHA).join(" "),
    );
    expect(asked).toEqual([at.deviceId]);
    expect(at.kept()).toBe("the copy it kept");
    expect(at.crew).toEqual([]);
  });

  it("gets this Mac's alpha when nothing keeps it on Stable", async () => {
    const at = await world({ kept: true, homeApp: ALPHA, keepsStable: () => false });
    const before = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    const updating = at.computers.update(at.deviceId);
    expect(await before.ended).toBe("updated");
    expect(at.kept()).toBe("the home's own copy");
    at.start({ appVersion: ALPHA });
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked for a password.");
    expect(updated.otherVersion).toBeUndefined();
  });
});

/**
 * The captain's ask on INF-2115: "The work computer installs the update the
 * home installed on its own, with no card to click" (docs/devices.md,
 * "Updating by itself"). The home's nudge, wired as the home wires it, over
 * the same real connection and run as the updates above.
 */
describe("a computer that connects on an older version than the home's", () => {
  const builder = { name: "Mac mini", user: "builder", onThisMac: true };

  it("is updated by itself as it connects, its crew paused and carried on, with no card to click", async () => {
    const at = await world({ kept: true, nudge: true });
    const before = at.start({ appVersion: "0.1.20" });
    expect(await before.ended).toBe("updated");
    expect(at.kept()).toBe("the home's own copy");
    at.start({ appVersion: HOME_APP });
    await expect.poll(() => at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
    expect(at.view()).toMatchObject({ inReach: true });
    expect(at.view()?.otherVersion).toBeUndefined();
    expect(at.nudged.updates).toEqual([at.deviceId]);
    expect(at.nudged.raised).toEqual([]);
    const counts = (event: DeviceUpdateEvent) => event.copy?.state === "sending";
    expect(at.said.filter((event) => !counts(event)).map((event) => event.text)).toEqual([
      remoteLoginWords.updating(builder),
      remoteLoginWords.starting(deviceLabel(builder)),
      remoteLoginWords.updated(builder, "running"),
    ]);
  });

  it("whose update does not go through gets the card once, with what refused it, and is not tried again for that gap", async () => {
    // This Mac has no Firstmate to send, so the computer cannot get it.
    const at = await world({ app: null, kept: true, nudge: true });
    const running = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => at.nudged.raised.length).toBe(1);
    const refusal = remoteLoginWords.refused("failed", {
      address: deviceLabel(builder),
      name: deviceLabel(builder),
      doing: "update",
    });
    expect(at.nudged.raised[0]?.id).toBe(deviceUpdateCardId(at.deviceId));
    expect(at.nudged.raised[0]?.body).toContain(
      `The last update was refused. ${refusal.join(" ")}`,
    );
    expect(at.nudged.updates).toEqual([at.deviceId]);
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
    expect(at.kept()).toBe("the copy it kept");
    expect(running.state().contact).toBe("in-reach");

    await at.drop();
    await expect.poll(() => at.nudged.raised.length).toBe(2);
    expect(at.nudged.standing.has(deviceUpdateCardId(at.deviceId))).toBe(true);
    expect(at.nudged.updates).toEqual([at.deviceId]);
  });

  it("is left on its version once the captain said Not now for that gap, and a task's wait recalls the card, not an update", async () => {
    const at = await world({ kept: true, nudge: true });
    const id = deviceUpdateCardId(at.deviceId);
    at.nudged.chosen.set(
      id,
      deviceUpdateActionId(DEVICE_UPDATE_ACTIONS.notNow, `${HOME_APP}>0.1.20`),
    );
    const running = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => at.view()?.otherVersion?.than).toBe("older");
    await expect.poll(() => running.state().contact).toBe("in-reach");
    expect(at.nudged.updates).toEqual([]);
    expect(at.nudged.raised).toEqual([]);
    // A task waiting for it recalls the card as it starts to wait.
    at.nudge?.refresh(at.deviceId, true);
    expect(at.nudged.raised.map((card) => card.id)).toEqual([id]);
    expect(at.nudged.updates).toEqual([]);
    expect(at.kept()).toBe("the copy it kept");
  });

  it("whose card was closed by the old close control, which names no version, is still updated by itself", async () => {
    const at = await world({ kept: true, nudge: true });
    at.nudged.chosen.set(deviceUpdateCardId(at.deviceId), "dismissed");
    const before = at.start({ appVersion: "0.1.20" });
    expect(await before.ended).toBe("updated");
    // Back on this Mac's version, the update ends inside the test, its crew carried on.
    at.start({ appVersion: HOME_APP });
    await expect.poll(() => at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
    expect(at.view()?.otherVersion).toBeUndefined();
    expect(at.nudged.updates).toEqual([at.deviceId]);
    expect(at.nudged.raised).toEqual([]);
  });

  it("too old to take the update order, gets the card to make its command, with nothing tried", async () => {
    const at = await world({ kept: true, nudge: true });
    at.start({ protocolVersion: beforeUpdates(), appVersion: "0.1.25" });
    await expect.poll(() => at.nudged.raised.length).toBe(1);
    expect(at.view()?.otherVersion?.updateBy).toBe("command");
    expect(at.nudged.updates).toEqual([]);
    expect(at.said).toEqual([]);
  });

  it("added by its address, is updated over Remote Login by itself, and gets the card when that asks a password there", async () => {
    const at = await world({
      kept: true,
      remoteLogin: "sam@mini.local",
      asksPassword: true,
      nudge: true,
    });
    at.start({ appVersion: "0.1.20" });
    await expect.poll(() => at.nudged.raised.length).toBe(1);
    expect(at.overRemoteLogin).toEqual([at.deviceId]);
    expect(at.nudged.updates).toEqual([at.deviceId]);
    // Asked before anything there stops, its crew never paused.
    expect(at.crew).toEqual([]);
    expect(at.nudged.raised[0]?.body).not.toContain("The last update was refused.");
  });
});

describe("a computer that reaches its home through the home's SSH connection", () => {
  it("gets this Mac's Firstmate through the route that connection keeps, never at an address", async () => {
    const pairing = new DevicePairing({
      dir: join(scratchDir("infinitary-update-home-"), "devices"),
      onProblem: () => {},
      interfaces: () => ({}),
      ownUid: 501,
      port: await claimedPort(),
    });
    stops.push(() => pairing.dispose());
    const connection = startConnection({
      dispatch: (async (channel: string) => {
        throw new Error(`Rejected ${channel}`);
      }) as CoreDispatch,
      events: new CoreEventBus(),
      devices: pairing,
      port: pairing.port,
      app: () => bundle("the home's own copy"),
    });
    stops.push(() => connection.close());
    const forward = await forwardSocket(pairing.port);
    stops.push(() => forward.close());
    const { link } = pairing.invite(
      { kind: "work" },
      { remoteLogin: "builder@mini.local", via: "ssh", locality: "elsewhere" },
    );
    await connection.settled();
    const grant = await claimLink(
      link,
      { kind: "work", name: "Mac mini", user: BUILDER },
      { target: { socket: forward.socket } },
    );
    const dataDir = scratchDir("infinitary-update-computer-");
    new JoinedHome(dataDir).join(grant, Date.now());
    const app = keepApp(bundle("the copy it kept"), dataDir);
    writeInstalled(dataDir, { service: null, app });
    const kept = () => readFileSync(join(app, "Contents", "Resources", "marker"), "utf8").trim();

    await expect(updateHere({ dataDir, grant })).rejects.toBeInstanceOf(HomeRouteMissingError);
    expect(kept()).toBe("the copy it kept");
    expect(forward.carried()).toBe(1);

    const route = new HomeRoute(dataDir);
    route.publish(route.begin(), {
      socket: forward.socket,
      homeKey: grant.homeKey,
      deviceId: grant.deviceId,
    });
    await expect(updateHere({ dataDir, grant })).resolves.toEqual({ restarts: false });
    expect(kept()).toBe("the home's own copy");
    expect(forward.carried()).toBe(2);
  });
});
