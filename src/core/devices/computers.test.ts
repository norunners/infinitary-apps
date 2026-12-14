import { APP_UPDATE_LIVE } from "@shared/appFollow";
import {
  computerPresenceOf,
  type DeviceKind,
  type DeviceSystem,
  type DeviceView,
  deviceLabel,
  parsePairingLink,
} from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { englishOf, type Said, said } from "@shared/i18n/said";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { WORK_REACH_GRACE_MS, WORK_SETUP_LIVE } from "@shared/workSetup";
import {
  UPDATE_SAVE_LIMIT_MS,
  WORK_PROGRESS_ORDER,
  WORK_RESTART_CHANGE,
  WORK_SOURCE_ORDER,
} from "@shared/workUpdate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { homeAt, PORT, shown, stops } from "../../../tests/helpers/computersHome";
import { rowsRead } from "../../../tests/helpers/database";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { WorkDeviceVersion } from "../connection/connection";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { diagnosticsLines } from "../feedback/diagnostics";
import { startHomeFeedback } from "../feedback/feedbackHost";
import { guardMatches } from "../feedback/guard";
import { foldProof } from "../helper/fromWindow";
import { seedTask } from "../tasks/seedTask";
import type { TaskService } from "../tasks/taskService";
import type { Computers } from "./computers";
import { DeviceUpdateNudge } from "./deviceUpdateNudge";
import { createKeyIdentity } from "./identity";
import type { DevicePairing } from "./pairing";
import { RemoteLoginRefusedError } from "./remoteLogin";

afterEach(() => {
  for (const stop of stops.splice(0).reverse()) stop();
});

/**
 * Settings -> Devices' list while this Mac's network moves (docs/devices.md,
 * "Where devices find this Mac" and "Finding the home again"): the real
 * pairing following a stand-in network on a clock the test moves, the real
 * `WorkDevices` and `Computers`, and a stand-in for where the connection
 * listens, since a test never listens on this Mac's own network
 * (docs/e2e-contracts.md). That the connection listens anew when pairing's
 * address moves is src/core/connection/connection.test.ts.
 */

describe("a Mac that both controls this Firstmate and runs work", () => {
  it("reads its work, and whether Firstmate is open on it, on one row", () => {
    const { pairing, connection, computers, deviceId: miniId } = homeAt("192.168.65.2");
    const joined = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
        kind: "mac",
        name: "iMac",
        user: { name: "sam", uid: 501 },
        window: true,
      },
      shown(createKeyIdentity("iMac"), "::ffff:192.168.65.9"),
    );
    if (!joined.ok) throw new Error(joined.reason);
    const deviceId = joined.grant.deviceId;
    const imac = () => computers.list().find((device) => device.id === deviceId);
    expect(imac()).toMatchObject({ kind: "mac", inReach: false, controlling: false, tasks: 0 });
    // INF-1066: a native view receives only public identity/reach from these real pairing readings.
    expect(computerPresenceOf(computers.list())).toEqual([
      { id: miniId, name: "Mac mini", inReach: false },
      { id: deviceId, name: "iMac", inReach: false },
    ]);
    // Its work in reach, then Firstmate opened there.
    connection.tell({ deviceId, contact: "in-reach" });
    expect(imac()).toMatchObject({ inReach: true, controlling: false });
    expect(computerPresenceOf(computers.list())).toEqual([
      { id: miniId, name: "Mac mini", inReach: false },
      { id: deviceId, name: "iMac", inReach: true },
    ]);
    connection.tellView({ deviceId, contact: "in-reach" });
    expect(imac()).toMatchObject({ inReach: true, controlling: true, runs: [] });
    // Closing its window leaves its work in reach.
    connection.tellView({ deviceId, contact: "gone" });
    expect(imac()).toMatchObject({ inReach: true, controlling: false });
  });
});

/**
 * Each copy's version (docs/devices.md, "Each copy's version"; INF-5372's plan,
 * piece 1): the version each app open on a device said in its hello, measured
 * against this computer's, beside its work's. The user's three copies: a Mac
 * that runs work, a Mac user that only controls, still on 0.8.3, and a phone.
 */
describe("each copy's version", () => {
  const HOME = { app: "0.8.4", contract: PROTOCOL_VERSION };
  /** A device that joined with `kind`, as pairing keeps one, said to be `system` by its hello. */
  const joinAs = (
    pairing: DevicePairing,
    kind: DeviceKind,
    name: string,
    system: "macos" | "ios",
  ) => {
    const joined = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind }).link).code,
        kind,
        name,
        ...(kind === "mac" ? { user: { name: "sam", uid: 501 }, window: true } : {}),
      },
      shown(createKeyIdentity(name), "::ffff:192.168.65.9"),
    );
    if (!joined.ok) throw new Error(joined.reason);
    pairing.noteSystem(joined.grant.deviceId, { system });
    return joined.grant.deviceId;
  };

  it("lists the version of each app open now, marks one behind this computer's, and leaves a phone's unmeasured", () => {
    const { pairing, connection, computers } = homeAt("192.168.65.2", HOME);
    const second = joinAs(pairing, "view", "MacBook Pro", "macos");
    const imac = joinAs(pairing, "mac", "iMac", "macos");
    const phone = joinAs(pairing, "view", "Kun's iPhone", "ios");
    const row = (id: string) => computers.list().find((device) => device.id === id);
    const open = (deviceId: string, version: string | null) => {
      connection.running.push({ deviceId, role: "view", version });
      connection.tellView({ deviceId, contact: "in-reach" });
    };
    expect(row(second)?.appVersion).toBeUndefined();

    open(second, "0.8.3");
    expect(row(second)?.appVersion).toEqual({ app: "0.8.3", than: "older" });
    open(phone, "0.1.0 (212)");
    expect(row(phone)?.appVersion).toEqual({ app: "0.1.0 (212)" });

    connection.tell({ deviceId: imac, contact: "in-reach" });
    connection.tellVersion(imac, { contract: PROTOCOL_VERSION, app: "0.8.4", takesWork: true });
    open(imac, "0.8.4");
    expect(row(imac)).toMatchObject({
      workVersion: "0.8.4",
      appVersion: { app: "0.8.4", same: true },
    });
    expect(row(imac)?.otherVersion).toBeUndefined();

    // A second app of the same device, from before apps said their version, reads as the older.
    open(imac, null);
    expect(row(imac)?.appVersion).toEqual({});
  });

  // INF-5372's plan, piece 2: the home's row follows an app catching up by itself, and the
  // captain's "i think we should still provide a manual update flow in the devices view".
  it("says an app's step of catching up while it is behind, sends Update app to it, and forgets the step when it goes", async () => {
    const { pairing, connection, computers } = homeAt("192.168.65.2", HOME);
    const second = joinAs(pairing, "view", "MacBook Pro", "macos");
    const row = () => computers.list().find((device) => device.id === second);
    connection.running.push({ deviceId: second, role: "view", version: "0.8.3" });
    connection.tellView({ deviceId: second, contact: "in-reach" });
    const view = { kind: "captain" as const, view: second };

    await computers.appFollowAsked([{ version: "0.8.4", step: "getting", percent: 40 }], view);
    expect(row()?.appVersion).toEqual({
      app: "0.8.3",
      than: "older",
      follow: { version: "0.8.4", step: "getting", percent: 40 },
    });
    // A step of another version than this computer's is not this computer's to show.
    await computers.appFollowAsked([{ version: "0.8.5", step: "waiting" }], view);
    expect(row()?.appVersion?.follow).toBeUndefined();
    // Only that app's own connection tells it.
    await expect(
      computers.appFollowAsked([{ version: "0.8.4", step: "waiting" }], { kind: "captain" }),
    ).rejects.toThrow();

    expect(computers.updateApp(second)).toBe(true);
    expect(connection.live.at(-1)).toEqual({
      deviceId: second,
      channel: APP_UPDATE_LIVE,
      payload: { deviceId: second },
    });

    await computers.appFollowAsked([{ version: "0.8.4", step: "waiting" }], view);
    connection.tellView({ deviceId: second, contact: "gone" });
    connection.running.splice(0);
    connection.running.push({ deviceId: second, role: "view", version: "0.8.3" });
    connection.tellView({ deviceId: second, contact: "in-reach" });
    expect(row()?.appVersion).toEqual({ app: "0.8.3", than: "older" });
    connection.tellView({ deviceId: second, contact: "gone" });
    expect(computers.updateApp(second)).toBe(false);
  });
});

/**
 * A home run from source on the person's own data (`HostAppInfo.sourceOnOwnData`,
 * INF-5635's plan, piece 1): its package.json version names no release, so it
 * names none to compare (src/core/devices/homeDevices.ts), and an installed
 * computer on its contract reads as current, never as newer with an
 * Install older version to offer.
 */
describe("a home run from source", () => {
  it("reads a computer on an installed release as current when both speak one contract", () => {
    const { pairing, connection, computers } = homeAt("192.168.65.2", {
      contract: PROTOCOL_VERSION,
    });
    const joined = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
        kind: "mac",
        name: "Mac mini",
        user: { name: "sam", uid: 501 },
      },
      shown(createKeyIdentity("Mac mini"), "::ffff:192.168.65.9"),
    );
    if (!joined.ok) throw new Error(joined.reason);
    const mini = joined.grant.deviceId;
    connection.tell({ deviceId: mini, contact: "in-reach" });
    connection.tellVersion(mini, {
      contract: PROTOCOL_VERSION,
      app: "0.8.6-alpha.16",
      takesWork: true,
    });
    const row = computers.list().find((device) => device.id === mini);
    expect(row?.otherVersion).toBeUndefined();
    expect(row?.workVersion).toBe("0.8.6-alpha.16");
  });
});

/**
 * A computer on this Mac's major whose hello lacks a change a crewmate turn
 * there needs (INF-5442 behavior 3): a task started there would only wait
 * for its update, so it takes no new work, and its row says so.
 */
describe("a computer behind a change a turn needs", () => {
  it("takes no new work while its hello lacks the project-address change, and takes work once it lists it", () => {
    const { pairing, connection, computers } = homeAt("192.168.65.2", {
      app: "0.8.4",
      contract: PROTOCOL_VERSION,
    });
    const joined = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
        kind: "mac",
        name: "Mac mini",
        user: { name: "sam", uid: 501 },
      },
      shown(createKeyIdentity("Mac mini"), "::ffff:192.168.65.9"),
    );
    if (!joined.ok) throw new Error(joined.reason);
    const mini = joined.grant.deviceId;
    const row = () => computers.list().find((device) => device.id === mini);
    const older = CONTRACT_CHANGES.names.filter((name) => name !== "placed-project-address");
    connection.tell({ deviceId: mini, contact: "in-reach" });
    connection.tellVersion(mini, {
      contract: PROTOCOL_VERSION,
      app: "0.8.2",
      takesWork: true,
      changes: older,
    });
    expect(computers.takesNoWorkUntilUpdated(mini)).toBe(true);
    expect(row()?.otherVersion).toMatchObject({ than: "older", takesWork: false });

    connection.tellVersion(mini, {
      contract: PROTOCOL_VERSION,
      app: "0.8.3",
      takesWork: true,
      changes: CONTRACT_CHANGES.names,
    });
    expect(computers.takesNoWorkUntilUpdated(mini)).toBe(false);
    expect(row()?.otherVersion).toMatchObject({ than: "older", takesWork: true });

    // A newer major lists none of this major's changes, yet this Mac is the one behind.
    const newerMajor = `${Number(PROTOCOL_VERSION.split(".")[0]) + 1}.0.0`;
    connection.tellVersion(mini, {
      contract: newerMajor,
      app: "9.0.0",
      takesWork: false,
      changes: [],
    });
    expect(computers.takesNoWorkUntilUpdated(mini)).toBe(false);
  });
});

/**
 * One computer, one row (docs/devices.md, "One computer, one entry"; INF-4835's
 * piece 3, captain: "Fold them into one row by itself, keeping the one that
 * runs work"): a Mac on the list twice, once for its window and once for
 * its work, asks with its window to fold the window's entry into the work's,
 * signed with the work's key, as `foldProof` writes it on that Mac.
 */
describe("a Mac on your list twice", () => {
  const ADDRESS = "192.168.65.2";

  /** Another Mac claims a `mac` link as `user`, keeping the grant its window or work would keep. */
  function claimMac(home: ReturnType<typeof homeAt>, user: string, kind: DeviceKind = "mac") {
    const identity = createKeyIdentity("iMac");
    const joined = home.pairing.claim(
      {
        code: parsePairingLink(home.pairing.invite({ kind }).link).code,
        kind,
        name: "iMac",
        user: { name: user, uid: 501 },
        window: true,
      },
      shown(identity, "::ffff:192.168.65.9"),
    );
    if (!joined.ok) throw new Error(joined.reason);
    return {
      version: 1 as const,
      name: "iMac",
      joinedAt: 0,
      grant: {
        at: `${ADDRESS}:${PORT}`,
        homeKey: home.pairing.identity().pin,
        deviceId: joined.grant.deviceId,
        kind: joined.grant.kind,
        key: identity.key,
        cert: identity.cert,
      },
    };
  }

  it("folds the window's row into the one its work keeps, moving each live task's Runs on, with one feed line", async () => {
    const home = homeAt(ADDRESS);
    const window = claimMac(home, "sam");
    const work = claimMac(home, "sam");
    seedTask(home.tasks, {
      id: "waits",
      title: "Fix the footer",
      status: "queued",
      shape: { kind: "fix", runs_on_ask: window.grant.deviceId },
    });
    seedTask(home.tasks, {
      id: "here",
      title: "Fix the header",
      status: "queued",
      shape: { kind: "fix", runs_on_ask: "this-mac" },
    });
    home.connection.tell({ deviceId: work.grant.deviceId, contact: "in-reach" });
    home.connection.tellView({ deviceId: window.grant.deviceId, contact: "in-reach" });
    const fold = foldProof(window, work);
    if (!fold) throw new Error("no fold");

    const kept = await home.computers.foldAsked([fold], {
      kind: "captain",
      view: window.grant.deviceId,
    });

    expect(kept).toMatchObject({ id: work.grant.deviceId, name: "iMac", kind: "mac" });
    expect(home.computers.list().map((device) => device.id)).toEqual([
      home.deviceId,
      work.grant.deviceId,
    ]);
    expect(home.tasks.get("waits")?.shape?.runs_on_ask).toBe(work.grant.deviceId);
    expect(home.tasks.get("here")?.shape?.runs_on_ask).toBe("this-mac");
    // The task that moved goes where it would start now, as after any change to its Runs on.
    expect(home.moved).toEqual(["waits"]);
    expect(home.lines).toEqual([
      expect.objectContaining({ deviceId: work.grant.deviceId, stage: "done", tone: "info" }),
    ]);
  });

  it("refuses a fold not signed by the row it keeps, another user's row, a phone's ask, and a row with a working copy", async () => {
    const home = homeAt(ADDRESS);
    const window = claimMac(home, "sam");
    const work = claimMac(home, "sam");
    const other = claimMac(home, "alex");
    const asWindow = { kind: "captain" as const, view: window.grant.deviceId };
    const listed = () => home.computers.list().map((device) => device.id);
    const before = listed();

    const forged = foldProof(window, { ...work, grant: { ...work.grant, key: window.grant.key } });
    await expect(home.computers.foldAsked([forged], asWindow)).rejects.toThrow(/not signed/);
    // Another user on the same Mac stays its own row.
    await expect(home.computers.foldAsked([foldProof(window, other)], asWindow)).rejects.toThrow(
      /same user|one user/,
    );
    await expect(
      home.computers.foldAsked([foldProof(window, work)], { kind: "captain" }),
    ).rejects.toThrow(/own window/);
    // The row that would go keeps a working copy there.
    seedTask(home.tasks, {
      id: "there",
      title: "Fix the footer",
      status: "idle",
      worktreeDir: "/work/footer",
      deviceId: window.grant.deviceId,
    });
    await expect(home.computers.foldAsked([foldProof(window, work)], asWindow)).rejects.toThrow(
      /working copy/,
    );
    expect(listed()).toEqual(before);
    expect(home.lines).toEqual([]);
  });

  it("removes a row only its window holds, waiting to be removed when it is back, once that window connects", async () => {
    const home = homeAt(ADDRESS);
    const window = claimMac(home, "sam");
    const id = window.grant.deviceId;
    await home.computers.remove(id, "when-back");
    expect(home.computers.list().find((device) => device.id === id)).toMatchObject({
      removal: "when-back",
    });

    home.connection.tellView({ deviceId: id, contact: "in-reach" });
    // Its work connecting while that removal runs starts no second one.
    home.connection.tell({ deviceId: id, contact: "in-reach" });

    await vi.waitFor(() =>
      expect(home.computers.list().map((device) => device.id)).toEqual([home.deviceId]),
    );
    const stages = home.pushed.flatMap((list) =>
      list.filter((device) => device.id === id).map((device) => device.removal),
    );
    expect(stages).toContain("cleaning-up");
    expect(stages).not.toContain("bringing-work");
  });
});

// The captain's ask (INF-4835): "Set it up again by itself, and say why when it still cannot".
describe("a Mac whose window is connected and whose work is not in reach", () => {
  function joinedMac(more: Parameters<typeof homeAt>[2] = {}) {
    const home = homeAt("192.168.65.2", undefined, more);
    // Joined with its window from another Mac, dialing this Mac on the local network.
    const joined = home.pairing.claim(
      {
        code: parsePairingLink(home.pairing.invite({ kind: "mac" }).link).code,
        kind: "mac",
        name: "iMac",
        user: { name: "sam", uid: 501 },
        window: true,
      },
      shown(createKeyIdentity("iMac"), "::ffff:192.168.65.2"),
    );
    if (!joined.ok) throw new Error(joined.reason);
    const deviceId = joined.grant.deviceId;
    const imac = () => home.pushed.at(-1)?.find((device) => device.id === deviceId);
    const listed = () => home.computers.list().find((device) => device.id === deviceId);
    return { ...home, deviceId, imac, listed };
  }

  it("says why its window could not set up its work, until its work is in reach or its window goes", () => {
    const { connection, computers, deviceId, listed } = joinedMac();
    connection.tellView({ deviceId, contact: "in-reach" });
    expect(listed()).toMatchObject({ inReach: false, controlling: true });
    expect(listed()).not.toHaveProperty("workSetup");

    computers.heardWorkSetup(deviceId, { state: "blocked", reason: "background-off" });
    expect(listed()?.workSetup).toEqual({ state: "blocked", reason: "background-off" });

    connection.tell({ deviceId, contact: "in-reach" });
    expect(listed()).not.toHaveProperty("workSetup");
    connection.tell({ deviceId, contact: "gone" });
    expect(listed()?.workSetup).toEqual({ state: "blocked", reason: "background-off" });
    // Its window goes: what it found is said again at its next connection.
    connection.tellView({ deviceId, contact: "gone" });
    expect(listed()).not.toHaveProperty("workSetup");
    connection.tellView({ deviceId, contact: "in-reach" });
    expect(listed()).not.toHaveProperty("workSetup");
  });

  it("reads a run its window found or asked for as starting, then from the work's own contact as held on the local network", () => {
    const { clock, connection, computers, deviceId, imac, listed } = joinedMac();
    connection.tellView({ deviceId, contact: "in-reach" });
    // Its window's own connection never says its work's dial reached this Mac.
    expect(listed()).toMatchObject({ heldOnLocalNetwork: true });

    computers.heardWorkSetup(deviceId, { state: "running" });
    expect(imac()?.workSetup).toEqual({ state: "starting" });
    clock.advance(WORK_REACH_GRACE_MS);
    // The list is pushed again once the run had its moment.
    expect(imac()?.workSetup).toEqual({ state: "blocked", reason: "local-network" });

    // Once its work reached this Mac, a later run that does not is not named.
    connection.tell({ deviceId, contact: "in-reach" });
    connection.tell({ deviceId, contact: "gone" });
    computers.heardWorkSetup(deviceId, { state: "running" });
    clock.advance(WORK_REACH_GRACE_MS);
    expect(imac()?.workSetup).toEqual({ state: "blocked", reason: "not-reached" });

    // A run asked for that never took the folder is not left setting up.
    computers.heardWorkSetup(deviceId, { state: "starting" });
    expect(imac()?.workSetup).toEqual({ state: "starting" });
    clock.advance(WORK_REACH_GRACE_MS);
    expect(imac()?.workSetup).toEqual({ state: "blocked", reason: "not-reached" });
  });

  // The captain's report on INF-13093: a new Mac's window plainly reached this
  // Mac while this Mac updated its work, and its notice said the work had not.
  it("reads nothing of its work's reach while this Mac follows a restart of that work, and reads it again once the restart is over", async () => {
    const save = deferred<"saved">();
    const { clock, connection, computers, deviceId, imac, listed } = joinedMac({
      pauseTasks: () => save.promise,
    });
    connection.tellView({ deviceId, contact: "in-reach" });
    connection.tell({ deviceId, contact: "in-reach" });
    connection.tellVersion(deviceId, {
      contract: PROTOCOL_VERSION,
      app: "0.8.4",
      takesWork: true,
      changes: [...CONTRACT_CHANGES.names, WORK_RESTART_CHANGE],
    });
    computers.heardWorkSetup(deviceId, { state: "running" });

    const restarting = computers.restart(deviceId);
    expect(listed()).toMatchObject({ updating: true, restarting: true });
    connection.tell({ deviceId, contact: "gone" });
    connection.tellVersion(deviceId, null);
    clock.advance(WORK_REACH_GRACE_MS);
    expect(imac()).toMatchObject({ inReach: false, updating: true });
    expect(imac()).not.toHaveProperty("workSetup");

    // Its crew's work is saved; the restart order finds its work out of reach and ends.
    save.resolve("saved");
    expect(await restarting).toMatchObject({ refused: "out-of-reach" });
    expect(listed()).not.toHaveProperty("updating");
    expect(listed()?.workSetup).toEqual({ state: "blocked", reason: "not-reached" });
  });

  // INF-5468's plan, piece 2: a background whose recorded copy was deleted
  // starts the app there instead, and the home says so once.
  it("says once in the feed that its work starts from the app there now, its recorded copy gone", () => {
    const { connection, computers, deviceId, lines, listed } = joinedMac();
    connection.tellView({ deviceId, contact: "in-reach" });
    const said = () => lines.filter((line) => line.deviceId === deviceId).map((line) => line.text);
    computers.heardWorkSetup(deviceId, { state: "starting", copyGone: true });
    const name = deviceLabel(listed() as DeviceView);
    expect(said()).toEqual([m.devicesWorkCopyGone({ device: name })]);
    computers.heardWorkSetup(deviceId, { state: "running" });
    expect(said()).toEqual([m.devicesWorkCopyGone({ device: name })]);
  });

  it("asks its window, connected now, to set its work up again on Fix it", () => {
    const { connection, computers, deviceId } = joinedMac();
    expect(computers.fixWork(deviceId)).toBe(false);
    connection.tellView({ deviceId, contact: "in-reach" });
    expect(computers.fixWork(deviceId)).toBe(true);
    expect(connection.live.at(-1)).toEqual({
      deviceId,
      channel: WORK_SETUP_LIVE,
      payload: { deviceId },
    });
  });

  it("refuses a report for a computer that is not a Mac with a window", () => {
    const { computers } = joinedMac();
    // The Mac mini a command added runs work and has no window here.
    const mini = computers.list().find((device) => device.kind === "work");
    expect(() => computers.heardWorkSetup(mini?.id ?? "", { state: "running" })).toThrow();
  });
});

describe("your devices while this Mac's network moves", () => {
  it("says a computer out of reach still looks at the old address once the connection listens where this Mac is now", () => {
    // Another Mac joined with a command, and last reached this Mac at 192.168.65.2.
    const { clock, pairing, connection, computers, pushed, key, deviceId, moveTo } =
      homeAt("192.168.65.2");
    pairing.admit(shown(key, "::ffff:192.168.65.2"));
    const mini = () => pushed.at(-1)?.find((device) => device.id === deviceId)?.addressChanged;
    const unfollow = pairing.followNetwork();
    stops.push(unfollow);
    expect(computers.list()[0]).not.toHaveProperty("addressChanged");

    // This Mac moves to another network, and pairing hears it once the move holds.
    moveTo("192.168.65.77");
    clock.advance(5_000);
    clock.advance(5_000);
    expect(pairing.address()).toBe("192.168.65.77");
    // Until the connection listens there, nothing says the address changed.
    expect(mini()).toBeUndefined();

    connection.listensAt([`127.0.0.1:${PORT}`, `192.168.65.77:${PORT}`]);
    expect(mini()).toBe(true);
  });

  it("says macOS holds a computer a command added on the local network until its work is in reach, and a new address strands it first", () => {
    const { clock, pairing, connection, computers, deviceId, moveTo } = homeAt("192.168.65.2");
    const mini = () => computers.list().find((device) => device.id === deviceId);
    // Joined from another Mac at this Mac's local-network address, and never in reach since.
    expect(mini()).toMatchObject({ inReach: false, heldOnLocalNetwork: true });
    expect(mini()).not.toHaveProperty("addressChanged");

    // This Mac moves: it is stranded at the old address, which is the way back to say.
    const unfollow = pairing.followNetwork();
    stops.push(unfollow);
    moveTo("192.168.65.77");
    clock.advance(5_000);
    clock.advance(5_000);
    connection.listensAt([`127.0.0.1:${PORT}`, `192.168.65.77:${PORT}`]);
    expect(mini()).toMatchObject({ addressChanged: true });
    expect(mini()).not.toHaveProperty("heldOnLocalNetwork");
    moveTo("192.168.65.2");
    clock.advance(5_000);
    clock.advance(5_000);
    connection.listensAt([`127.0.0.1:${PORT}`, `192.168.65.2:${PORT}`]);
    expect(mini()).toMatchObject({ heldOnLocalNetwork: true });

    connection.tell({ deviceId, contact: "in-reach" });
    expect(mini()).toMatchObject({ inReach: true });
    expect(mini()).not.toHaveProperty("heldOnLocalNetwork");
    connection.tell({ deviceId, contact: "gone" });
    expect(mini()).toMatchObject({ inReach: false });
    expect(mini()).not.toHaveProperty("heldOnLocalNetwork");
  });
});

describe("your devices after a task changes", () => {
  // INF-2240: every task write refreshes this list. Each computer's count
  // comes from where its running tasks run, never from composing their records.
  it("counts each computer's running tasks from where they run, without composing a task record", () => {
    const { computers, pushed, db, tasks, deviceId } = homeAt("192.168.65.2");
    const tasksOn = (list: DeviceView[] | undefined) =>
      list?.find((device) => device.id === deviceId)?.tasks;
    const measured = () => {
      const parse = vi.spyOn(JSON, "parse");
      try {
        let list: DeviceView[] = [];
        const rows = rowsRead(db, () => {
          list = computers.list();
        });
        return { rows, parses: parse.mock.calls.length, tasks: tasksOn(list) };
      } finally {
        parse.mockRestore();
      }
    };
    // Each record keeps what it was asked, as a real one does.
    const seed = (id: string, status: "idle" | "running" | "queued" | "cancelled", on?: string) =>
      seedTask(tasks, {
        id,
        title: "Fix the footer",
        status,
        intent: { goal: "Fix the footer", userWords: "the footer is broken" },
        ...(on ? { deviceId: on } : {}),
      });
    seed("there-0", "idle", deviceId);
    seed("there-1", "running", deviceId);
    const before = measured();
    expect(before.tasks).toBe(2);

    for (let index = 0; index < 20; index += 1) {
      seed(`more-${index}`, "idle", deviceId);
      seed(`here-${index}`, "idle");
    }
    for (let index = 0; index < 10; index += 1) {
      seed(`waits-${index}`, "queued", deviceId);
      seed(`closed-${index}`, "cancelled", deviceId);
    }
    const after = measured();
    console.info(JSON.stringify({ intent: "INF-2240 device task counts", before, after }));
    expect(after.tasks).toBe(22);
    // One row for each task running there, and no record composed for any of them.
    expect(after.rows - before.rows).toBe(20);
    expect(after.parses).toBe(before.parses);

    seed("started", "idle", deviceId);
    expect(tasksOn(pushed.at(-1))).toBe(23);
    tasks.placement.setDevice("more-0", null);
    expect(tasksOn(pushed.at(-1))).toBe(22);
    tasks.close("there-0", { status: "dropped", reason: "cancelled", actor: "host" });
    expect(tasksOn(pushed.at(-1))).toBe(21);
    expect(computers.list().find((device) => device.id === deviceId)?.tasks).toBe(21);
  });
});

/**
 * A computer that joined again under a new key (docs/devices.md, "Joined
 * again"; INF-5468's piece 1): its data folder gone, Mac mini joins as a
 * new entry while its earlier one is out of reach with a task started
 * there. The real pairing, task record and `Computers`; the move of each
 * task stands in for `TaskMoves.requestComputerMove`, whose own tests own
 * the move itself.
 */
describe("a computer that joins again under a new key", () => {
  const ADDRESS = "192.168.65.2";

  /** Mac mini joins again as `user` with a fresh key, a minute after its first join. */
  function joinAgain(home: ReturnType<typeof homeAt>, user = "sam") {
    home.clock.advance(60_000);
    const joined = home.pairing.claim(
      {
        code: parsePairingLink(home.pairing.invite({ kind: "work", command: "another-mac" }).link)
          .code,
        kind: "work",
        name: "Mac mini",
        user: { name: user, uid: 501 },
      },
      shown(createKeyIdentity("Mac mini"), `::ffff:${ADDRESS}`),
    );
    if (!joined.ok) throw new Error(joined.reason);
    home.connection.tell({ deviceId: joined.grant.deviceId, contact: "in-reach" });
    return joined.grant.deviceId;
  }

  function started(home: ReturnType<typeof homeAt>, id: string) {
    seedTask(home.tasks, {
      id,
      title: "Fix the footer",
      status: "running",
      intent: { goal: "Fix the footer", userWords: "the footer is broken" },
      deviceId: home.deviceId,
    });
  }

  it("names the earlier entry on the new one only for the same name and user", () => {
    const home = homeAt(ADDRESS);
    started(home, "footer");
    const again = joinAgain(home);
    const other = joinAgain(home, "builder");
    const row = (id: string) => home.computers.list().find((device) => device.id === id);
    expect(row(again)?.earlier).toEqual([home.deviceId]);
    expect(row(other)?.earlier).toBeUndefined();
    expect(row(home.deviceId)).toMatchObject({ inReach: false, tasks: 1, carriesOn: 1 });
    expect(row(again)?.carriesOn).toBeUndefined();
  });

  it("carries every task on to the new entry, then removes the earlier one", async () => {
    const asked: [string, string][] = [];
    let tasks: TaskService | undefined;
    const home = homeAt(ADDRESS, undefined, {
      // The move finishes at once: the task runs on the new entry.
      carryTask: async (taskId, to) => {
        asked.push([taskId, to]);
        tasks?.placement.setDevice(taskId, to);
        return { ok: true, text: "moving" };
      },
    });
    tasks = home.tasks;
    started(home, "footer");
    started(home, "header");
    // One not started yet names the earlier entry as where it runs.
    seedTask(home.tasks, {
      id: "waits",
      title: "Fix the menu",
      status: "queued",
      shape: { kind: "fix", runs_on_ask: home.deviceId },
    });
    const again = joinAgain(home);

    const label = (id: string) => {
      const row = home.computers.list().find((device) => device.id === id);
      if (!row) throw new Error("not on the list");
      return deviceLabel(row);
    };
    const fact = said("devicesCarryRunsOn", { to: label(again), from: label(home.deviceId) });
    const answer = await home.computers.carryOn(home.deviceId, again);
    await vi.waitFor(() => expect(home.lines).toHaveLength(1));

    expect(answer).toEqual({ moving: 2, stayed: [] });
    expect(asked).toEqual([
      ["footer", again],
      ["header", again],
    ]);
    expect(home.tasks.get("footer")?.deviceId).toBe(again);
    expect(home.computers.list().map((device) => device.id)).toEqual([again]);
    // Its Runs on follows, and its record says why: the carry, not a fold.
    expect(home.tasks.get("waits")?.shape?.runs_on_ask).toBe(again);
    expect(home.moved).toContain("waits");
    const line = home.tasks.timeline("waits").find((event) => event.data?.said);
    expect(line).toMatchObject({ text: englishOf(fact), data: { said: fact } });
    expect(home.lines.at(-1)).toMatchObject({ deviceId: again, stage: "done", tone: "info" });
  });

  it("leaves a review behind uncounted, and Remove now stops it with the earlier entry", async () => {
    const asked: string[] = [];
    const stopped: string[] = [];
    let tasks: TaskService | undefined;
    const home = homeAt(ADDRESS, undefined, {
      carryTask: async (taskId, to) => {
        asked.push(taskId);
        tasks?.placement.setDevice(taskId, to);
        return { ok: true, text: "moving" };
      },
      stopTasks: async (deviceId) => {
        stopped.push(deviceId);
      },
    });
    tasks = home.tasks;
    started(home, "footer");
    // Its builder's independent review runs there too, and follows its builder.
    seedTask(home.tasks, {
      id: "review",
      title: "Review the footer",
      status: "running",
      intent: { goal: "Review the footer", userWords: "the footer is broken" },
      shape: { kind: "review" },
      deviceId: home.deviceId,
    });
    const again = joinAgain(home);
    const row = (id: string) => home.computers.list().find((device) => device.id === id);
    expect(row(home.deviceId)).toMatchObject({ tasks: 2, carriesOn: 1 });

    const answer = await home.computers.carryOn(home.deviceId, again);
    await vi.waitFor(() => expect(home.lines).toHaveLength(1));

    expect(answer).toEqual({ moving: 1, stayed: [] });
    expect(asked).toEqual(["footer"]);
    expect(stopped).toEqual([home.deviceId]);
    expect(home.computers.list().map((device) => device.id)).toEqual([again]);
  });

  it("keeps the earlier entry and says why when a task cannot move", async () => {
    const problems: (string | Said)[] = [];
    const home = homeAt(ADDRESS, undefined, {
      carryTask: async () => ({ ok: false, text: "The footer task holds no commit here." }),
      onProblem: (text) => problems.push(text),
    });
    started(home, "footer");
    const again = joinAgain(home);

    const answer = await home.computers.carryOn(home.deviceId, again);

    expect(answer).toEqual({ moving: 0, stayed: ["The footer task holds no commit here."] });
    const earlier = home.computers.list().find((device) => device.id === home.deviceId);
    expect(earlier).toMatchObject({ carriesOn: 1, tasks: 1 });
    expect(earlier?.carrying).toBeUndefined();
    expect(problems).toEqual([]);
  });

  it("keeps the earlier entry when a move it started ends with the task still there", async () => {
    const problems: (string | Said)[] = [];
    const home = homeAt(ADDRESS, undefined, {
      carryTask: async () => ({ ok: true, text: "moving" }),
      onProblem: (text) => problems.push(text),
    });
    started(home, "footer");
    const again = joinAgain(home);

    const earlier = home.computers.list().find((device) => device.id === home.deviceId);
    if (!earlier) throw new Error("not on the list");
    await home.computers.carryOn(home.deviceId, again);

    expect(home.computers.list().map((device) => device.id)).toContain(home.deviceId);
    // Saved as a fact, worded wherever it is shown.
    expect(problems).toEqual([
      said("devicesCarryStayed", { count: 1, from: deviceLabel(earlier) }),
    ]);
  });

  it("refuses a computer in reach, and a destination out of reach", async () => {
    const home = homeAt(ADDRESS, undefined, { carryTask: async () => ({ ok: true, text: "" }) });
    started(home, "footer");
    const again = joinAgain(home);
    await expect(home.computers.carryOn(again, home.deviceId)).rejects.toThrow(/in reach/);
    home.connection.tell({ deviceId: again, contact: "gone" });
    await expect(home.computers.carryOn(home.deviceId, again)).rejects.toThrow(/out of reach/);
  });
});

// INF-5635's plan, piece 3: "Match brings a Mac to the home's commit; a failing build leaves it
// on its old copy and says why".
describe("matching a computer to this Mac's source", () => {
  const HOME = "a".repeat(40);
  const OTHER = "b".repeat(40);
  const sourceHome = () => {
    const home = homeAt("192.168.65.2", {
      contract: PROTOCOL_VERSION,
      build: { commit: HOME, source: true },
    });
    home.connection.tell({ deviceId: home.deviceId, contact: "in-reach" });
    return home;
  };
  /** The Mac mini's hello: its build, and whether it lists the source builds change. */
  const hello = (build: WorkDeviceVersion["build"], builds = true): WorkDeviceVersion => ({
    contract: PROTOCOL_VERSION,
    app: "0.8.6-alpha.16",
    takesWork: true,
    changes: builds ? [...CONTRACT_CHANGES.names] : [],
    ...(build ? { build } : {}),
  });

  it("names this Mac's commit on a row running another build, and none once it runs that commit", () => {
    const { connection, computers, deviceId } = sourceHome();
    connection.tellVersion(deviceId, hello({ commit: OTHER, source: true }));
    const row = () => computers.list().find((device) => device.id === deviceId);
    expect(row()?.otherVersion?.source).toEqual({ commit: HOME });
    connection.tellVersion(deviceId, hello({ commit: HOME, source: true }));
    expect(row()?.otherVersion).toBeUndefined();
  });

  it("asks the computer to build this Mac's commit, says each step, and answers once it runs it", async () => {
    const { connection, computers, deviceId, lines } = sourceHome();
    connection.tellVersion(deviceId, hello({ commit: OTHER }));
    const asked: { channel: string; args: unknown }[] = [];
    let state = "fetching";
    connection.link.ask = async (_deviceId, channel, args) => {
      asked.push({ channel, args });
      if (channel === WORK_PROGRESS_ORDER) return { received: 0, state };
      state = "building";
      await new Promise((resolve) => setTimeout(resolve, 30));
      // It restarts on the build, and its hello names this Mac's commit.
      setImmediate(() => connection.tellVersion(deviceId, hello({ commit: HOME, source: true })));
      return { restarts: true };
    };
    const view = await computers.update(deviceId);
    expect(asked.find((ask) => ask.channel === WORK_SOURCE_ORDER)?.args).toEqual([
      { commit: HOME },
    ]);
    expect("otherVersion" in view && view.otherVersion).toBeFalsy();
    const said = lines.map((line) => line.text);
    expect(said).toContain(m.devicesSourceFetching({ device: "Mac mini" }));
    expect(said.at(-1)).toContain("Mac mini");
    expect(lines.at(-1)?.stage).toBe("done");
  });

  it("says the step a build failed at, and that the computer keeps its version", async () => {
    const { connection, computers, deviceId, lines } = sourceHome();
    connection.tellVersion(deviceId, hello({ commit: OTHER }));
    connection.link.ask = async (_deviceId, channel) =>
      channel === WORK_SOURCE_ORDER
        ? { failed: "install", detail: "ERR_PNPM_FETCH_404" }
        : { received: 0, state: "installing" };
    const refused = await computers.update(deviceId).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(RemoteLoginRefusedError);
    expect((refused as RemoteLoginRefusedError).lines).toEqual([
      m.devicesSourceFailedInstall({ device: "Mac mini" }),
      m.devicesSourceKeepsVersion(),
    ]);
    expect(lines.filter((line) => line.stage === "refused").map((line) => line.text)).toEqual([
      m.devicesSourceFailedInstall({ device: "Mac mini" }),
      m.devicesSourceKeepsVersion(),
    ]);
  });

  // The captain's pick covers an update the home starts by itself: a match
  // whose save still waits at its limit cuts what still runs there, with no
  // click, and goes on to build this Mac's commit there.
  it("cuts what still runs at its save's limit in a match it started by itself, and builds", async () => {
    const limits: (() => void)[] = [];
    const cuts: boolean[] = [];
    let at: ReturnType<typeof homeAt> | undefined;
    at = homeAt(
      "192.168.65.2",
      { contract: PROTOCOL_VERSION, build: { commit: HOME, source: true } },
      {
        schedule: (ms, run) => {
          if (ms !== UPDATE_SAVE_LIMIT_MS) return at?.clock.schedule(ms, run) ?? (() => {});
          limits.push(run);
          return () => {};
        },
        pauseTasks: async (_deviceId, { signal, waiting, cut }) => {
          waiting(["Fix the footer"]);
          return new Promise((resolve) => {
            signal.addEventListener("abort", () => resolve("withdrawn"), { once: true });
            cut?.addEventListener(
              "abort",
              () => {
                cuts.push(true);
                resolve("saved");
              },
              { once: true },
            );
          });
        },
      },
    );
    const { connection, computers, deviceId } = at;
    connection.tell({ deviceId, contact: "in-reach" });
    const orders: string[] = [];
    connection.link.ask = async (_deviceId, channel) => {
      orders.push(channel);
      return { received: 0, state: "fetching" };
    };
    const matches: Promise<unknown>[] = [];
    const nudge = new DeviceUpdateNudge({
      devices: () => computers.list(),
      homeApp: () => undefined,
      sourceAllowed: (id) => computers.sourceAllowed(id),
      failedHere: (id) => computers.failedHere(id),
      update: (id) => {
        const matching = computers.update(id);
        void matching.catch(() => {});
        matches.push(matching);
        return matching;
      },
      cards: {
        raise: () => {},
        withdraw: () => {},
        has: () => false,
        chosenAction: () => undefined,
      },
      broadcastEvent: () => undefined,
    });
    connection.tellVersion(deviceId, hello({ commit: OTHER, source: true }));
    // The captain's earlier Match let it run this Mac's source: it is matched by itself.
    computers.allowSource(deviceId);
    nudge.refresh(deviceId);

    await vi.waitFor(() => expect(limits).toHaveLength(1));
    expect(matches).toHaveLength(1);
    expect(cuts).toEqual([]);
    expect(orders).toEqual([]);
    limits[0]?.();
    await vi.waitFor(() => expect(orders).toContain(WORK_SOURCE_ORDER));
    expect(cuts).toEqual([true]);
    expect(computers.list().find((device) => device.id === deviceId)?.updateLetGo).toBeUndefined();
  });

  it("refuses a computer too old to build source, sending it nothing", async () => {
    const { connection, computers, deviceId } = sourceHome();
    connection.tellVersion(deviceId, hello(undefined, false));
    const asked: string[] = [];
    connection.link.ask = async (_deviceId, channel) => {
      asked.push(channel);
      return {};
    };
    const refused = await computers.update(deviceId).catch((error: unknown) => error);
    expect((refused as RemoteLoginRefusedError).lines).toEqual([
      m.devicesSourceTooOld({ device: "Mac mini" }),
      m.devicesSourceTooOldNext(),
    ]);
    expect(asked).toEqual([]);
  });

  it("builds this Mac's commit on a Mac added by its address, without going over Remote Login", async () => {
    const overRemoteLogin: string[] = [];
    const home = homeAt(
      "192.168.65.2",
      { contract: PROTOCOL_VERSION, build: { commit: HOME, source: true } },
      {
        updateOverRemoteLogin: async (deviceId) => {
          overRemoteLogin.push(deviceId);
          throw new Error("went over Remote Login");
        },
      },
    );
    const { connection, computers, deviceId, pairing } = home;
    // As the list keeps a Mac added by its address.
    const list = pairing.list.bind(pairing);
    pairing.list = () =>
      list().map((device) =>
        device.id === deviceId ? { ...device, remoteLogin: "sam@mini.local" } : device,
      );
    connection.tell({ deviceId, contact: "in-reach" });
    connection.tellVersion(deviceId, hello({ commit: OTHER }));
    const asked: string[] = [];
    connection.link.ask = async (_deviceId, channel) => {
      asked.push(channel);
      return channel === WORK_SOURCE_ORDER
        ? { failed: "build" }
        : { received: 0, state: "building" };
    };
    await computers.update(deviceId).catch(() => undefined);
    expect(asked).toContain(WORK_SOURCE_ORDER);
    expect(overRemoteLogin).toEqual([]);
  });

  // The captain's choice on this change's review: other accounts on this Mac are left out of matching.
  it("leaves another account on this Mac out of matching by build, comparing it by version alone", () => {
    const { connection, computers, deviceId, pairing } = sourceHome();
    const list = pairing.list.bind(pairing);
    pairing.list = () =>
      list().map((device) => (device.id === deviceId ? { ...device, onThisMac: true } : device));
    connection.tellVersion(deviceId, hello({ commit: OTHER, source: true }));
    const row = () => computers.list().find((device) => device.id === deviceId);
    expect(row()?.otherVersion).toBeUndefined();
    computers.allowSource(deviceId);
    expect(computers.sourceAllowed(deviceId)).toBe(false);
  });

  it("refuses a computer that is not a Mac, sending it nothing and keeping no yes", async () => {
    const { connection, computers, deviceId, pairing } = sourceHome();
    pairing.noteSystem(deviceId, { system: "linux" });
    connection.tellVersion(deviceId, hello({ commit: OTHER }));
    const asked: string[] = [];
    connection.link.ask = async (_deviceId, channel) => {
      asked.push(channel);
      return {};
    };
    const refused = await computers.update(deviceId).catch((error: unknown) => error);
    expect((refused as RemoteLoginRefusedError).lines).toEqual([
      m.devicesSourceNotMac({ device: "Mac mini" }),
      m.devicesSourceKeepsVersion(),
    ]);
    expect(asked).toEqual([]);
    computers.allowSource(deviceId);
    expect(computers.sourceAllowed(deviceId)).toBe(false);
  });

  it("keeps the captain's Match as that computer's yes to running source, and only then", () => {
    const { connection, computers, deviceId } = sourceHome();
    connection.tellVersion(deviceId, hello({ commit: HOME, source: true }));
    computers.allowSource(deviceId);
    expect(computers.sourceAllowed(deviceId)).toBe(false);
    connection.tellVersion(deviceId, hello({ commit: OTHER }));
    computers.allowSource(deviceId);
    expect(computers.sourceAllowed(deviceId)).toBe(true);
  });
});

// Intent: docs/feedback.md, "What a report holds": a report names the other computers by system
// and app version. INF-7190 reproduced every one printing "unknown": the report read the saved
// list, which keeps no version, and missed a computer on another version than this one's.
describe("a feedback report's other computers", () => {
  const HOME = { app: "0.8.8", contract: PROTOCOL_VERSION };
  const joinAs = (pairing: DevicePairing, kind: DeviceKind, name: string, system: DeviceSystem) => {
    const joined = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind }).link).code,
        kind,
        name,
        user: { name: "sam", uid: 501 },
        ...(kind === "mac" ? { window: true } : {}),
      },
      shown(createKeyIdentity(name), "::ffff:192.168.65.9"),
    );
    if (!joined.ok) throw new Error(joined.reason);
    pairing.noteSystem(joined.grant.deviceId, { system });
    return joined.grant.deviceId;
  };
  const none = () => [];
  const feedbackOf = (
    computers: Computers,
    chosenName: () => string | undefined = () => undefined,
  ) =>
    startHomeFeedback({
      host: {
        app: {
          version: HOME.app,
          userDataDir: scratchDir("infinitary-feedback-"),
          packaged: false,
          platform: "darwin",
          resourcesDir: "",
        },
      } as Parameters<typeof startHomeFeedback>[0]["host"],
      computerName: "Home Mac",
      chosenName,
      computers: () => computers,
      vault: { list: none },
      repos: { list: none },
      forgeSignIns: {
        view: () => ({ signIns: [] }),
        isSignedIn: () => false,
        loginOf: () => null,
      } as unknown as Parameters<typeof startHomeFeedback>[0]["forgeSignIns"],
      accountForge: () => {
        throw new Error("no GitHub read in this test");
      },
      secrets: () => undefined,
      integrations: { view: () => ({ integrations: [] }) } as unknown as Parameters<
        typeof startHomeFeedback
      >[0]["integrations"],
      tasks: { byKey: () => undefined, policiesOf: () => null },
      timeline: { entries: none },
      githubGateway: { keepFeedback: () => "ask" },
    });

  it("names each computer's system and the version it runs, on this computer's version or another", () => {
    const { pairing, connection, computers, deviceId: mini } = homeAt("192.168.65.2", HOME);
    pairing.noteSystem(mini, { system: "macos" });
    // A Windows PC on a newer alpha with no app open there, and a Linux computer on this version.
    const pc = joinAs(pairing, "mac", "Windows PC", "windows");
    const linux = joinAs(pairing, "work", "Ubuntu box", "linux");
    connection.tell({ deviceId: pc, contact: "in-reach" });
    connection.tellVersion(pc, {
      contract: PROTOCOL_VERSION,
      app: "0.8.9-alpha.42",
      takesWork: true,
    });
    connection.tell({ deviceId: linux, contact: "in-reach" });
    connection.tellVersion(linux, { contract: PROTOCOL_VERSION, app: "0.8.8", takesWork: true });

    const facts = feedbackOf(computers).diagnostics();
    if ("unknownTask" in facts) throw new Error("no task was asked for");
    expect(diagnosticsLines(facts)).toContain(
      "- Other computers: linux 0.8.8, macos unknown, windows 0.8.9-alpha.42",
    );
  });
  // Intent: docs/feedback.md, "The guard" refuses the computer and device names; a name the
  // person chose (docs/devices.md, "A name the person chooses") leaves every one of them held.
  it("refuses a renamed computer's own name and the name chosen for this one", async () => {
    const { pairing, computers } = homeAt("192.168.65.2", HOME);
    const maria = joinAs(pairing, "work", "Maria’s MacBook Air", "macos");
    pairing.rename(maria, "Build box", "Home Mac");
    pairing.rename("this", "Studio desk", "Home Mac");
    const held = await feedbackOf(computers, () => pairing.names.own()).held();
    const draft = "Maria's MacBook Air, Build box and Studio desk all show it.";
    expect(guardMatches(draft, held)).toEqual(
      expect.arrayContaining([
        { kind: "device name", text: "Maria's MacBook Air" },
        { kind: "device name", text: "Build box" },
        { kind: "computer name", text: "Studio desk" },
      ]),
    );
  });

  // INF-9428's captain pick: computers.ts list() reads resumingTasks() only when the inbox
  // changed, not on every task write.
  it("skips re-reading resumingTasks on task writes while the inbox version is unchanged", () => {
    let inboxVersion = 0;
    let reads = 0;
    let currentResuming = new Map<string, string[]>();
    const { computers, tasks, deviceId } = homeAt("192.168.65.2", HOME, {
      resumingTasks: () => {
        reads += 1;
        return currentResuming;
      },
      resumingVersion: () => inboxVersion,
    });
    const readsAfterJoin = reads;

    // Repeated list() calls and task writes with no inbox change do not re-read resumingTasks.
    computers.list();
    computers.list();
    seedTask(tasks, { id: "t-1", title: "Work", status: "idle" });
    tasks.turns.setActivity("t-1", "running");
    expect(reads).toBe(readsAfterJoin);

    // An inbox write bumps resumingVersion synchronously, so the next list() re-reads once.
    currentResuming = new Map([[deviceId, ["Work"]]]);
    inboxVersion += 1;
    const withResuming = computers.list().find((device) => device.id === deviceId);
    expect(withResuming?.updateWork).toEqual({ state: "resuming", tasks: ["Work"] });
    expect(reads).toBe(readsAfterJoin + 1);

    // Another list() with no task or inbox change reuses the cached resuming map.
    computers.list();
    expect(reads).toBe(readsAfterJoin + 1);

    // Clearing the resuming row bumps inboxVersion again and drops resuming on the next list().
    currentResuming = new Map();
    inboxVersion += 1;
    const cleared = computers.list().find((device) => device.id === deviceId);
    expect(cleared?.updateWork).toBeUndefined();
    expect(reads).toBe(readsAfterJoin + 2);
  });
});
