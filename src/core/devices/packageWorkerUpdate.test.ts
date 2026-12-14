import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { wordSaidMarks } from "@shared/i18n/said";
import { remoteLoginWords } from "@shared/remoteLogin";
import { type UpdateDownload, WORK_SAVE_ORDER } from "@shared/workUpdate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOME_APP, stops, world } from "../../../tests/helpers/computerUpdateWorld";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { DeviceOutOfReachError } from "../connection/connection";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import * as platform from "../platform";
import { createManagedPolicy } from "../policy/managedPolicy";
import type { RootUpdater } from "../update/rootUpdater";
import { readUpdateMarker } from "../update/updateChannels";
import { rememberUpdateChannel } from "../update/updateDownload";
import { RemoteLoginRefusedError } from "./remoteLogin";
import { saveThereFor } from "./saveThere";

/**
 * A joined Linux computer whose update order over the connection may meet a
 * system package with no copy of its own to replace (docs/devices.md,
 * "Updating"): nothing saves its crew's work or asks it anything before the
 * captain's click, and only the package route over Remote Login updates a
 * known package, on Ubuntu, which may ask for the password of its account there.
 */

/** A Linux computer from before its hello said whether it keeps a copy (`system-package-hello`). */
const BEFORE_PACKAGE_HELLO = CONTRACT_CHANGES.names.filter(
  (name) => name !== "system-package-hello",
);
const LINUX = { system: "linux", chip: "x64" } as const;

// Integration budget (docs/test-cohorts.md): real TLS on loopback, in
// computerUpdate.test.ts's world, whose polls wait out the rest of the budget.
vi.setConfig({ testTimeout: 10_000 });

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  vi.restoreAllMocks();
});

describe("a joined Linux computer on its system package", () => {
  it("says so on the list, and the update by itself leaves it for the card, which names the package route and its password", async () => {
    const at = await world({ fromAnotherMac: true, nudge: true });
    const orders: string[] = [];
    at.start({
      appVersion: "0.1.20",
      systemPackage: true,
      update: async () => {
        orders.push("update");
        return { restarts: false, needsPackage: true };
      },
    });
    await expect.poll(() => at.nudged.raised.length).toBe(1);
    expect(at.nudged.updates).toEqual([]);
    expect(at.view()?.systemPackage).toBe(true);
    expect(at.nudged.raised[0]?.body).toContain(m.devicesPackageOnlyCard());
    expect(at.crew).toEqual([]);
    expect(orders).toEqual([]);
  });

  it("says so from what joining recorded there, with no copy kept, so nothing pauses it", async () => {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("linux");
    const at = await world({ fromAnotherMac: true, nudge: true });
    at.start({ appVersion: "0.1.20", system: LINUX, readsInstallation: true });
    await expect.poll(() => at.nudged.raised.length).toBe(1);
    expect(at.view()?.systemPackage).toBe(true);
    expect(at.nudged.updates).toEqual([]);
    expect(at.crew).toEqual([]);
  });

  it("is refused at once without the package route, and offered it at once with it, its crew never paused and nothing asked of it", async () => {
    const prepare = vi.fn(async () => null);
    const at = await world({ fromAnotherMac: true, prepare });
    const orders: string[] = [];
    const worker = at.start({
      appVersion: "0.1.20",
      systemPackage: true,
      update: async () => {
        orders.push("update");
        return { restarts: false, needsPackage: true };
      },
    });
    await expect.poll(() => worker.state().contact).toBe("in-reach");
    at.pairing.noteSystem(at.deviceId, LINUX);

    await expect(at.computers.update(at.deviceId)).rejects.toMatchObject({
      lines: remoteLoginWords.packageCopyMissing("Mac mini"),
    });
    expect(at.feed()).toEqual(remoteLoginWords.packageCopyMissing("Mac mini"));
    // Loopback supplies no Remote Login candidate, so the address is asked.
    expect(await at.computers.update(at.deviceId, { packageFallback: true })).toEqual({
      asks: "package-address",
    });
    expect(at.crew).toEqual([]);
    expect(orders).toEqual([]);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("puts only the last refusal on its card, in the words of whoever reads it", async () => {
    const at = await world({ fromAnotherMac: true, nudge: true });
    at.start({ appVersion: "0.1.20", systemPackage: true });
    await expect.poll(() => at.nudged.raised.length).toBe(1);

    for (let attempt = 0; attempt < 2; attempt++) {
      const before = at.nudged.raised.length;
      await expect(at.computers.update(at.deviceId)).rejects.toMatchObject({
        lines: remoteLoginWords.packageCopyMissing("Mac mini"),
      });
      // Each refusal revises the card once, with both its lines.
      expect(at.nudged.raised.length).toBe(before + 1);
    }
    const body = at.nudged.raised.at(-1)?.body ?? "";
    expect(body.split(m.devicesPackageOnly({ device: "Mac mini" })).length - 1).toBe(1);
    const german = inLanguage("de", () => wordSaidMarks(body));
    expect(german).toContain(inLanguage("de", () => m.devicesPackageOnlyCard()));
    expect(german).toContain(inLanguage("de", () => m.devicesPackageOnly({ device: "Mac mini" })));
  });
});

// INF-12012 (INF-12006's approved allowed-once route, part C): a package whose
// own updater the person allowed once updates by itself, with no password and
// no card; without that yes it stays the card's, as above. The captain's rule
// for every update: the home updates first, on a click, and every other
// computer catches up to the home's version, never one of its own choosing.
describe("a joined Ubuntu package computer whose updates need no password", () => {
  /** `refuses` is what the updater says when its run fails, as a refused or failed root run does. */
  function rootUpdater(allowed: boolean, refuses?: string) {
    const ran: [string, string][] = [];
    const updater: RootUpdater = {
      ships: () => true,
      allowed: async () => allowed,
      allow: async () => {},
      turnOff: async () => {},
      run: async (channel, version) => {
        ran.push([channel, version]);
        if (refuses) throw new Error(refuses);
        return version;
      },
    };
    return { updater, ran };
  }

  /** The new version starts, so the home's nudge settles before the world goes. */
  async function restarted(
    at: Awaited<ReturnType<typeof world>>,
    root: ReturnType<typeof rootUpdater>,
    version: string,
  ) {
    at.start({ appVersion: version, systemPackage: true, rootUpdater: root.updater });
    await expect.poll(() => at.view()).toMatchObject({ inReach: true, workVersion: version });
  }

  it("says no system package, so the nudge updates it by itself to exactly the home's version", async () => {
    // In the app's data folder, where the channel it remembers is kept.
    const at = await world({ fromAnotherMac: true, nudge: true, inDataFolder: true });
    const root = rootUpdater(true);
    const before = at.start({
      appVersion: "0.1.20",
      systemPackage: true,
      rootUpdater: root.updater,
    });
    expect(await before.ended).toBe("updated");
    expect(root.ran).toEqual([["stable", HOME_APP]]);
    await restarted(at, root, HOME_APP);
    expect(at.view()?.otherVersion).toBeUndefined();
    expect(at.view()?.systemPackage).toBeUndefined();
    expect(at.nudged.updates).toEqual([at.deviceId]);
    expect(at.nudged.raised).toEqual([]);
  });

  it("follows an alpha home on the alpha channel, and an alpha computer keeps alpha after following a stable home", async () => {
    const alpha = "0.1.30-alpha.2";
    const at = await world({
      fromAnotherMac: true,
      nudge: true,
      inDataFolder: true,
      homeApp: alpha,
    });
    const root = rootUpdater(true);
    const before = at.start({
      appVersion: "0.1.20",
      systemPackage: true,
      rootUpdater: root.updater,
    });
    expect(await before.ended).toBe("updated");
    expect(root.ran).toEqual([["alpha", alpha]]);
    await restarted(at, root, alpha);

    const stable = await world({ fromAnotherMac: true, nudge: true, inDataFolder: true });
    const appFolder = dirname(stable.dataDir);
    // What the app remembers after installing a stable build on the alpha channel.
    await rememberUpdateChannel(appFolder, "alpha", "0.1.20");
    const again = rootUpdater(true);
    const second = stable.start({
      appVersion: "0.1.20",
      systemPackage: true,
      rootUpdater: again.updater,
    });
    expect(await second.ended).toBe("updated");
    expect(again.ran).toEqual([["stable", HOME_APP]]);
    expect(readUpdateMarker(appFolder)).toMatchObject({ channel: "alpha", version: HOME_APP });
    await restarted(stable, again, HOME_APP);
  });

  it("never follows an alpha home past its administrator's Stable lock", async () => {
    const at = await world({ fromAnotherMac: true, inDataFolder: true, homeApp: "0.1.30-alpha.2" });
    const policyDir = scratchDir("package-worker-policy-");
    writeFileSync(join(policyDir, "managed-policy.json"), '{"updateChannel":"stable"}');
    const managedPolicy = await createManagedPolicy({ standIns: { policyDir } });
    const root = rootUpdater(true);
    at.start({
      appVersion: "0.1.20",
      systemPackage: true,
      rootUpdater: root.updater,
      managedPolicy,
    });
    await expect.poll(() => at.view()?.inReach).toBe(true);
    await expect(at.computers.update(at.deviceId)).rejects.toThrow();
    expect(root.ran).toEqual([]);
  });

  it("answers failed when its root run fails, restarting nothing and remembering no new version", async () => {
    const at = await world({ fromAnotherMac: true, inDataFolder: true });
    const root = rootUpdater(
      true,
      "The release source names no package this computer can install.",
    );
    at.start({ appVersion: "0.1.20", systemPackage: true, rootUpdater: root.updater });
    await expect.poll(() => at.view()?.inReach).toBe(true);
    await expect(at.computers.update(at.deviceId)).rejects.toThrow();
    expect(root.ran).toEqual([["stable", HOME_APP]]);
    expect(at.view()).toMatchObject({
      inReach: true,
      otherVersion: { app: "0.1.20", than: "older" },
    });
    expect(readUpdateMarker(dirname(at.dataDir))).toBeNull();
  });

  it("without the yes, stays a system package the card asks a password for, and runs no updater", async () => {
    const at = await world({ fromAnotherMac: true, nudge: true });
    const root = rootUpdater(false);
    at.start({ appVersion: "0.1.20", systemPackage: true, rootUpdater: root.updater });
    await expect.poll(() => at.nudged.raised.length).toBe(1);
    expect(at.view()?.systemPackage).toBe(true);
    expect(at.nudged.updates).toEqual([]);
    expect(root.ran).toEqual([]);
  });
});

describe("an older joined Linux computer that does not say whether it keeps a copy", () => {
  it("waits for a click, with its crew left alone and a card that names both routes", async () => {
    const at = await world({ fromAnotherMac: true, nudge: true });
    const orders: string[] = [];
    at.start({
      appVersion: "0.1.20",
      changes: BEFORE_PACKAGE_HELLO,
      system: LINUX,
      update: async () => {
        orders.push("update");
        return { restarts: false, needsPackage: true };
      },
    });
    await expect.poll(() => at.nudged.raised.length).toBe(1);
    expect(at.view()?.systemPackage).toBe("maybe");
    expect(at.nudged.updates).toEqual([]);
    expect(at.nudged.raised[0]?.body).toContain(m.devicesPackageMaybeCard());
    expect(at.crew).toEqual([]);
    expect(orders).toEqual([]);
  });
});

describe("a Linux computer added by its address", () => {
  it("is still updated by itself over Remote Login, even on its system package", async () => {
    const at = await world({ fromAnotherMac: true, remoteLogin: "sam@box.local", nudge: true });
    at.start({ appVersion: "0.1.20", systemPackage: true, system: LINUX });
    await expect.poll(() => at.nudged.updates).toEqual([at.deviceId]);
    expect(at.overRemoteLogin).toEqual([at.deviceId]);
    expect(at.view()?.systemPackage).toBeUndefined();
  });
});

describe("a computer brought to this Mac's version while its work is saved", () => {
  it("is not asked to update, and the update says it runs this Mac's version", async () => {
    const save = deferred<"saved">();
    const at = await world({ fromAnotherMac: true, pauseTasks: () => save.promise });
    const orders: string[] = [];
    const update = async () => {
      orders.push("update");
      return { restarts: false, needsPackage: true } as const;
    };
    const old = at.start({ appVersion: "0.1.20", changes: BEFORE_PACKAGE_HELLO, update });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    at.pairing.noteSystem(at.deviceId, LINUX);
    const updating = at.computers.update(at.deviceId).then(
      (answer) => answer,
      (error: unknown) => error,
    );
    await expect.poll(() => at.crew).toEqual([`paused ${at.deviceId}`]);
    // Updated by hand there while its work is saved, and its work started again.
    await old.stop();
    const updated = at.start({ appVersion: HOME_APP, update });
    await expect.poll(() => updated.state().contact).toBe("in-reach");
    save.resolve("saved");

    expect(await updating).toMatchObject({ id: at.deviceId, inReach: true });
    expect(at.view()?.otherVersion).toBeUndefined();
    expect(orders).toEqual([]);
    expect(at.feed().at(-1)).toBe(
      remoteLoginWords.updated(at.view() ?? { name: "Mac mini" }, "running"),
    );
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
  });

  // The save there runs as the home runs it (`saveThereFor`); only its first
  // ask is held, standing in for an older connection that drops mid-save or
  // answers it with an error once a newer one is in.
  it.each([
    ["connection", "drop"],
    ["package", "drop"],
    ["connection", "error"],
    ["package", "error"],
  ] as const)(
    "ends its save, asking nothing again and refusing nothing, once the computer runs this Mac's version, on the %s route after an older save's %s",
    async (route, ending) => {
      const asked: string[] = [];
      const dropped = deferred<never>();
      const installs: string[] = [];
      const at = await world({
        fromAnotherMac: true,
        pauseTasks: async (deviceId, { signal, caughtUp }) => {
          const link = {
            inReach: (id: string) => at.work.inReach(id),
            version: (id: string) => at.work.version(id),
            onWorkDevice: at.work.onWorkDevice.bind(at.work),
            ask: (id: string, channel: string, args: unknown) => {
              asked.push(channel);
              return asked.length === 1 ? dropped.promise : at.work.ask(id, channel, args);
            },
          };
          await saveThereFor(link, deviceId, 5_000, caughtUp)?.save(signal);
          return "saved";
        },
        updateByAddress: async (deviceId, options) => {
          await options?.pause?.(() => expect.fail("That computer is out of reach."));
          installs.push(deviceId);
          return at.view() as never;
        },
      });
      const old = at.start({ appVersion: "0.1.20", system: LINUX });
      await expect.poll(() => old.state().contact).toBe("in-reach");
      const updating = at.computers
        .update(at.deviceId, route === "package" ? { address: "sam@box.local" } : undefined)
        .then(
          (answer) => answer,
          (error: unknown) => error,
        );
      await expect.poll(() => asked).toEqual([WORK_SAVE_ORDER]);
      await old.stop();
      await expect.poll(() => at.work.inReach(at.deviceId)).toBe(false);
      if (ending === "drop") dropped.reject(new DeviceOutOfReachError());
      const updated = at.start({ appVersion: HOME_APP, system: LINUX });
      await expect.poll(() => updated.state().contact).toBe("in-reach");
      if (ending === "error") dropped.reject(new Error("The older connection's save failed."));

      expect(await updating).toMatchObject({ id: at.deviceId, inReach: true });
      expect(asked).toEqual([WORK_SAVE_ORDER]);
      expect(installs).toEqual([]);
      expect(at.feed().at(-1)).toBe(
        remoteLoginWords.updated(at.view() ?? { name: "Mac mini" }, "running"),
      );
      expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
    },
  );

  it("is neither refused nor asked once it is brought there while its copy is prepared", async () => {
    const prepared = deferred<"failed">();
    const at = await world({ fromAnotherMac: true, prepare: () => prepared.promise });
    const orders: string[] = [];
    const update = async () => {
      orders.push("update");
      return { restarts: false } as const;
    };
    const old = at.start({ appVersion: "0.1.20", update });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    const updating = at.computers.update(at.deviceId).then(
      (answer) => answer,
      (error: unknown) => error,
    );
    await expect.poll(() => at.crew).toEqual([`paused ${at.deviceId}`]);
    await old.stop();
    const updated = at.start({ appVersion: HOME_APP, update });
    await expect.poll(() => updated.state().contact).toBe("in-reach");
    prepared.resolve("failed");

    expect(await updating).toMatchObject({ id: at.deviceId, inReach: true });
    expect(orders).toEqual([]);
    expect(at.feed().at(-1)).toBe(
      remoteLoginWords.updated(at.view() ?? { name: "Mac mini" }, "running"),
    );
  });

  it("is sent no download once it is brought there while this Mac's release is looked up", async () => {
    const lookup = deferred<UpdateDownload | null>();
    const at = await world({ fromAnotherMac: true, download: () => lookup.promise });
    const mac = { system: "macos", chip: "arm64" } as const;
    const old = at.start({ appVersion: "0.1.20", system: mac });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    const updating = at.computers.update(at.deviceId).then(
      (answer) => answer,
      (error: unknown) => error,
    );
    await expect.poll(() => at.crew).toEqual([`paused ${at.deviceId}`]);
    await old.stop();
    const updated = at.start({ appVersion: HOME_APP, system: mac });
    await expect.poll(() => updated.state().contact).toBe("in-reach");
    lookup.resolve({ url: "https://example.com/Infinitary.zip", sha256: "0".repeat(64) });

    expect(await updating).toMatchObject({ id: at.deviceId, inReach: true });
    const device = at.view() ?? { name: "Mac mini" };
    expect(at.feed()).toEqual([
      remoteLoginWords.updating(device),
      remoteLoginWords.updated(device, "running"),
    ]);
  });

  it.each([
    { late: "that it needs its package", answer: { restarts: false, needsPackage: true } as const },
    { late: "that it must be started again", answer: { restarts: false } as const },
  ])(
    "takes no older connection's late answer $late once a newer one runs this Mac's version",
    async ({ answer: late }) => {
      const answer = deferred<{ restarts: false; needsPackage?: true }>();
      const at = await world({ fromAnotherMac: true });
      const orders: string[] = [];
      const old = at.start({
        appVersion: "0.1.20",
        system: LINUX,
        changes: BEFORE_PACKAGE_HELLO,
        update: () => {
          orders.push("update");
          return answer.promise;
        },
      });
      await expect.poll(() => old.state().contact).toBe("in-reach");
      const updating = at.computers.update(at.deviceId).then(
        (view) => view,
        (error: unknown) => error,
      );
      await expect.poll(() => orders).toEqual(["update"]);
      // A newer connection's hello, on this Mac's version, read while the older
      // connection's order is still out: one computer's run cannot start twice here.
      const reading = at.work.version(at.deviceId);
      if (!reading) expect.fail("The computer is connected.");
      vi.spyOn(at.work, "version").mockReturnValue({ ...reading, app: HOME_APP });
      answer.resolve(late);

      expect(await updating).toMatchObject({ id: at.deviceId });
      expect(at.feed().at(-1)).toBe(
        remoteLoginWords.updated(at.view() ?? { name: "Mac mini" }, "running"),
      );
    },
  );
});

describe("a joined Linux computer answering its package route's question", () => {
  const ADDRESS = "sam@box.local";

  it("is left alone when it already runs this Mac's version", async () => {
    const installs: string[] = [];
    const at = await world({
      fromAnotherMac: true,
      updateByAddress: async (deviceId, asked) => {
        await asked?.pause?.(() => expect.fail("That computer is out of reach."));
        installs.push(deviceId);
        return at.view() as never;
      },
    });
    const current = at.start({ appVersion: HOME_APP, system: LINUX });
    await expect.poll(() => current.state().contact).toBe("in-reach");

    expect(await at.computers.update(at.deviceId, { address: ADDRESS })).toMatchObject({
      id: at.deviceId,
    });
    expect(installs).toEqual([]);
    expect(at.crew).toEqual([]);
  });

  it("finishes as updated, opening no address form, while a restart runs there from another window", async () => {
    const installs: string[] = [];
    const at = await world({
      fromAnotherMac: true,
      // The restart's save holds until Restart later lets it go.
      pauseTasks: (_deviceId, pause) =>
        new Promise((resolve) => {
          pause.waiting(["Fix the login"]);
          pause.signal.addEventListener("abort", () => resolve("withdrawn"));
        }),
      updateByAddress: async (deviceId) => {
        installs.push(deviceId);
        return at.view() as never;
      },
    });
    const current = at.start({ appVersion: HOME_APP, system: LINUX });
    await expect.poll(() => current.state().contact).toBe("in-reach");
    const restarting = at.computers.restart(at.deviceId);
    await expect.poll(() => at.view()?.restarting).toBe(true);

    expect(await at.computers.update(at.deviceId, { address: ADDRESS })).toMatchObject({
      id: at.deviceId,
    });
    expect(installs).toEqual([]);
    expect(at.feed().at(-1)).toBe(
      remoteLoginWords.updated(at.view() ?? { name: "Mac mini" }, "running"),
    );
    expect(at.computers.updateLater(at.deviceId)).toBe(true);
    expect(await restarting).toEqual({ letGo: true });
  });

  it("finishes as updated, opening no address form, when its install fails after it already runs this Mac's version", async () => {
    const lines = ["The install there failed.", "Try again later."] as const;
    const reached = deferred<void>();
    const at = await world({
      fromAnotherMac: true,
      updateByAddress: async () => {
        // The install there fails once its newer run is already in.
        await reached.promise;
        throw new RemoteLoginRefusedError("failed", lines);
      },
    });
    const old = at.start({ appVersion: "0.1.20", system: LINUX });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    const updating = at.computers.update(at.deviceId, { address: ADDRESS });
    await old.stop();
    const updated = at.start({ appVersion: HOME_APP, system: LINUX });
    await expect.poll(() => updated.state().contact).toBe("in-reach");
    reached.resolve();

    expect(await updating).toMatchObject({ id: at.deviceId, inReach: true });
    expect(at.feed().at(-1)).toBe(
      remoteLoginWords.updated(at.view() ?? { name: "Mac mini" }, "running"),
    );
  });

  it("installs nothing once it is brought there while its work is saved", async () => {
    const save = deferred<"saved">();
    const installs: string[] = [];
    const at = await world({
      fromAnotherMac: true,
      pauseTasks: () => save.promise,
      updateByAddress: async (deviceId, asked) => {
        await asked?.pause?.(() => expect.fail("That computer is out of reach."));
        installs.push(deviceId);
        return at.view() as never;
      },
    });
    const old = at.start({ appVersion: "0.1.20", system: LINUX, systemPackage: true });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    const updating = at.computers.update(at.deviceId, { address: ADDRESS });
    await expect.poll(() => at.crew).toEqual([`paused ${at.deviceId}`]);
    await old.stop();
    const updated = at.start({ appVersion: HOME_APP, system: LINUX });
    await expect.poll(() => updated.state().contact).toBe("in-reach");
    save.resolve("saved");

    expect(await updating).toMatchObject({ id: at.deviceId });
    expect(installs).toEqual([]);
    expect(at.feed().at(-1)).toBe(
      remoteLoginWords.updated(at.view() ?? { name: "Mac mini" }, "running"),
    );
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
  });

  it("still installs when the run back during its save names no app version", async () => {
    const save = deferred<"saved">();
    const installs: string[] = [];
    const at = await world({
      fromAnotherMac: true,
      pauseTasks: () => save.promise,
      updateByAddress: async (deviceId, asked) => {
        await asked?.pause?.(() => expect.fail("That computer is out of reach."));
        installs.push(deviceId);
        return at.view() as never;
      },
    });
    const old = at.start({ appVersion: "0.1.20", system: LINUX, systemPackage: true });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    const updating = at.computers.update(at.deviceId, { address: ADDRESS });
    await expect.poll(() => at.crew).toEqual([`paused ${at.deviceId}`]);
    await old.stop();
    // Its hello speaks this Mac's connection version but names no app version.
    const back = at.start({ system: LINUX, systemPackage: true });
    await expect.poll(() => back.state().contact).toBe("in-reach");
    save.resolve("saved");

    await updating;
    expect(installs).toEqual([at.deviceId]);
  });

  it("still installs when the run back during its save is a run from source naming this Mac's version", async () => {
    const save = deferred<"saved">();
    const installs: string[] = [];
    const at = await world({
      fromAnotherMac: true,
      pauseTasks: () => save.promise,
      updateByAddress: async (deviceId, asked) => {
        await asked?.pause?.(() => expect.fail("That computer is out of reach."));
        installs.push(deviceId);
        return at.view() as never;
      },
    });
    const old = at.start({ appVersion: "0.1.20", system: LINUX, systemPackage: true });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    const updating = at.computers.update(at.deviceId, { address: ADDRESS });
    await expect.poll(() => at.crew).toEqual([`paused ${at.deviceId}`]);
    await old.stop();
    const back = at.start({
      appVersion: HOME_APP,
      build: { commit: "a".repeat(40), source: true },
      system: LINUX,
      systemPackage: true,
    });
    await expect.poll(() => back.state().contact).toBe("in-reach");
    // Devices lists it as not this Mac's release.
    await expect.poll(() => at.view()?.otherVersion).toBeDefined();
    save.resolve("saved");

    await updating;
    expect(installs).toEqual([at.deviceId]);
    // Its return is not taken as this Mac's release either: the update is not confirmed.
    expect(at.feed().at(-1)).toBe(
      remoteLoginWords.stillOnVersion(at.view() ?? { name: "Mac mini" }, HOME_APP),
    );
  });

  it("pauses nothing once it is brought there while its host is confirmed", async () => {
    const confirmed = deferred<void>();
    const installs: string[] = [];
    const at = await world({
      fromAnotherMac: true,
      updateByAddress: async (deviceId, asked) => {
        await confirmed.promise;
        await asked?.pause?.(() => expect.fail("That computer is out of reach."));
        installs.push(deviceId);
        return at.view() as never;
      },
    });
    const old = at.start({ appVersion: "0.1.20", system: LINUX, systemPackage: true });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    const updating = at.computers.update(at.deviceId, { address: ADDRESS });
    await old.stop();
    const updated = at.start({ appVersion: HOME_APP, system: LINUX });
    await expect.poll(() => updated.state().contact).toBe("in-reach");
    confirmed.resolve();

    expect(await updating).toMatchObject({ id: at.deviceId });
    expect(installs).toEqual([]);
    expect(at.crew).toEqual([]);
    expect(at.feed().at(-1)).toBe(
      remoteLoginWords.updated(at.view() ?? { name: "Mac mini" }, "running"),
    );
  });

  it("installs nothing once it is brought there while its package is sent", async () => {
    const sent = deferred<void>();
    const installs: string[] = [];
    const at = await world({
      fromAnotherMac: true,
      updateByAddress: async (deviceId, asked) => {
        await asked?.pause?.(() => expect.fail("That computer is out of reach."));
        await sent.promise;
        asked?.stillNeeded?.();
        installs.push(deviceId);
        return at.view() as never;
      },
    });
    const old = at.start({ appVersion: "0.1.20", system: LINUX, systemPackage: true });
    await expect.poll(() => old.state().contact).toBe("in-reach");
    const updating = at.computers.update(at.deviceId, { address: ADDRESS });
    await expect.poll(() => at.crew).toEqual([`paused ${at.deviceId}`]);
    await old.stop();
    const updated = at.start({ appVersion: HOME_APP, system: LINUX });
    await expect.poll(() => updated.state().contact).toBe("in-reach");
    sent.resolve();

    expect(await updating).toMatchObject({ id: at.deviceId });
    expect(installs).toEqual([]);
    expect(at.feed().at(-1)).toBe(
      remoteLoginWords.updated(at.view() ?? { name: "Mac mini" }, "running"),
    );
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
  });
});
