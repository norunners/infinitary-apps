import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { escapeHtml } from "@shared/cardBodyMarkup";
import type { DeviceGrant, DeviceView } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { said, saidMark } from "@shared/i18n/said";
import { type RemoteLoginPasswordQuestion, remoteLoginWords } from "@shared/remoteLogin";
import {
  type SystemPackageKind,
  UPDATE_SAVE_LIMIT_MS,
  WORK_PACKAGE_ORDER,
  WORK_PROGRESS_ORDER,
} from "@shared/workUpdate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOME_APP, stops, world } from "../../../tests/helpers/computerUpdateWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type Account,
  debFile,
  PASSWORD,
  standInSudo,
  userSystemd,
} from "../../../tests/helpers/ubuntuPackage";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { installPackageHere, packageKindHere } from "../helper/packageInstall";
import * as platform from "../platform";
import { PACKAGE_TYPE_FILE } from "../update/linuxInstall";
import { RemoteLoginRefusedError } from "./remoteLogin";

/**
 * A joined Linux computer that runs Infinitary from its Ubuntu package, with
 * no SSH server there, updated from this Mac over its own connection
 * (docs/devices.md, "Updating a package over the connection"). INF-7875's
 * report: such a computer under WSL stayed on its old version after Update,
 * since only Remote Login could install its package.
 */

// Integration budget (docs/test-cohorts.md): real TLS on loopback, a real
// staging step under a stand-in sudo, and the computer's run started again.
vi.setConfig({ testTimeout: 20_000 });

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  vi.restoreAllMocks();
});

const OLD = "0.1.20";
const LINE =
  "curl -fsSL https://example.invalid/infinitary.deb -o /tmp/i.deb && sudo apt install /tmp/i.deb";
const RPM_LINE =
  "curl -fsSL https://example.invalid/infinitary.rpm -o /tmp/i.rpm && sudo dnf install /tmp/i.rpm";

/** Every file under these folders that holds these bytes. */
function filesHolding(text: string, ...folders: string[]): string[] {
  const found: string[] = [];
  const look = (path: string) => {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) look(join(path, name));
      return;
    }
    if (stat.isFile() && readFileSync(path).includes(text)) found.push(path);
  };
  for (const folder of folders) look(folder);
  return found;
}

type ByAddress = NonNullable<NonNullable<Parameters<typeof world>[0]>["updateByAddress"]>;

async function ubuntuComputer(
  account: Account,
  options: {
    changes?: readonly string[];
    nudge?: boolean;
    /** A SHA-256 the order names that the deb does not match. */
    named?: string;
    /** What its own resources say it was installed from. */
    packageKind?: SystemPackageKind | null;
    /** Bytes the deb carries beyond its small fixture. */
    extra?: number;
    /** Remote Login reaches it at an address, and updates it there. */
    sshServer?: boolean;
    /** The crew's save there, and the home's timers, in place of the world's. */
    pauseTasks?: NonNullable<Parameters<typeof world>[0]>["pauseTasks"];
    schedule?: NonNullable<Parameters<typeof world>[0]>["schedule"];
  } = {},
) {
  vi.spyOn(platform, "hostPlatform").mockReturnValue("linux");
  vi.spyOn(platform, "thisDeviceSystem").mockReturnValue({ system: "linux", chip: "x64" });
  const bytes = debFile(scratchDir("infinitary-package-order-deb-"), options.extra);
  let started: { stop: () => Promise<void>; runOn: (app: string) => unknown } | undefined;
  // Without an SSH server, no Remote Login reaches it. With one, Remote
  // Login installs this Mac's package there (remoteLoginUbuntu.test.ts) and
  // its service starts the new program.
  const updateByAddress = vi.fn<ByAddress>(async (_id, asked) => {
    if (!options.sshServer)
      throw new RemoteLoginRefusedError("unreachable", [
        `Could not reach ${asked?.address}.`,
        "Check that Remote Login is on there, then ask again.",
      ]);
    await started?.stop();
    started?.runOn(HOME_APP);
    return at.view() as DeviceView;
  });
  const at = await world({
    fromAnotherMac: true,
    waitMs: 5_000,
    ...(options.nudge ? { nudge: true } : {}),
    updateByAddress,
    ...(options.pauseTasks ? { pauseTasks: options.pauseTasks } : {}),
    ...(options.schedule ? { schedule: options.schedule } : {}),
    deb: {
      bytes,
      lines: { deb: LINE, rpm: RPM_LINE },
      ...(options.named ? { named: options.named } : {}),
    },
  });
  const there = standInSudo(account);
  const background = userSystemd(at.dataDir, at.appData);
  const runOn = (app: string) =>
    at.start(
      {
        appVersion: app,
        systemPackage: true,
        packageKind: options.packageKind === undefined ? "deb" : options.packageKind,
        sudo: there.sudo,
        ...(options.changes ? { changes: options.changes } : {}),
      },
      background,
    );
  const run = runOn(OLD);
  started = { stop: async () => run.stop(), runOn };
  await expect.poll(() => run.state().contact).toBe("in-reach");
  await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
  return { at, there, bytes, run, runOn, updateByAddress };
}

describe("a joined Ubuntu package computer with no SSH server", () => {
  it("asks its account's password before anything is saved, then installs this Mac's package over the connection and comes back on this Mac's version", async () => {
    const { at, there, bytes, run, runOn, updateByAddress } = await ubuntuComputer("password");
    expect(at.view()?.packageOrder).toBe(true);

    const asked = await at.computers.update(at.deviceId, {
      packageFallback: true,
      connection: true,
    });
    expect(asked).toEqual({
      asks: "password",
      address: "Mac mini",
      for: "update",
      deviceId: at.deviceId,
      connection: true,
    });
    expect(at.crew).toEqual([]);
    expect(there.asked()).toBe("");

    // Its service starts the new program once the old run ends.
    void run.ended.then(() => runOn(HOME_APP));
    const answer = at.computers.update(at.deviceId, {
      password: PASSWORD,
      packageFallback: true,
      connection: true,
    });
    await expect(answer).resolves.toMatchObject({ id: at.deviceId });
    expect(at.work.version(at.deviceId)?.app).toBe(HOME_APP);
    expect(there.installed()).toEqual(bytes);
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
    expect(updateByAddress).not.toHaveBeenCalled();

    // The password lives only in that call: no feed line, list, note, run line or file holds it.
    const said = JSON.stringify([at.said, at.notes(), at.lines, at.pushed]);
    expect(said).not.toContain(PASSWORD);
    expect(filesHolding(PASSWORD, at.dataDir, at.appData, at.userData)).toEqual([]);
  });

  // INF-12196: an update's save cuts what still runs there at 2 minutes on
  // every route a computer is updated by, and the update goes on.
  it("cuts what still runs there when its save passes 2 minutes, then installs this Mac's package", async () => {
    const limits: (() => void)[] = [];
    const cuts: boolean[] = [];
    const { at, there, bytes, run, runOn } = await ubuntuComputer("password", {
      schedule: (ms, fire) => {
        if (ms !== UPDATE_SAVE_LIMIT_MS) {
          const timer = setTimeout(fire, ms);
          return () => clearTimeout(timer);
        }
        limits.push(fire);
        return () => {};
      },
      pauseTasks: async (_deviceId, { signal, waiting, cut }) =>
        new Promise((resolve) => {
          waiting(["Fix the footer"]);
          signal.addEventListener("abort", () => resolve("withdrawn"), { once: true });
          cut?.addEventListener(
            "abort",
            () => {
              cuts.push(true);
              resolve("saved");
            },
            { once: true },
          );
        }),
    });
    const asked = { password: PASSWORD, packageFallback: true, connection: true } as const;

    void run.ended.then(() => runOn(HOME_APP));
    const update = at.computers.update(at.deviceId, asked);
    await expect.poll(() => limits.length).toBe(1);
    await expect.poll(() => at.view()?.updateWork?.tasks).toEqual(["Fix the footer"]);
    expect(there.installed()).toBeNull();
    limits[0]?.();
    await expect(update).resolves.toMatchObject({ id: at.deviceId });
    expect(cuts).toEqual([true]);
    expect(there.installed()).toEqual(bytes);
    expect(at.work.version(at.deviceId)?.app).toBe(HOME_APP);
  });

  it("asks the password again when sudo did not take it, and installs nothing", async () => {
    const { at, there } = await ubuntuComputer("password");
    const answer = await at.computers.update(at.deviceId, {
      password: "not the password",
      packageFallback: true,
      connection: true,
    });
    expect((answer as RemoteLoginPasswordQuestion).asks).toBe("password");
    expect((answer as RemoteLoginPasswordQuestion).wrong).toBe(true);
    expect(there.installed()).toBeNull();
    expect(at.work.version(at.deviceId)?.app).toBe(OLD);
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
  });

  it("asks the password again when the connection drops before the answer, and never sends the order again", async () => {
    const { at, there } = await ubuntuComputer("held");
    const sent = vi.spyOn(at.work, "ask");
    const answer = at.computers.update(at.deviceId, {
      password: PASSWORD,
      packageFallback: true,
      connection: true,
    });
    await expect.poll(() => there.asked()).not.toBe("");
    await at.drop();
    await expect(answer).resolves.toMatchObject({ asks: "password", connection: true });
    there.release();
    const orders = sent.mock.calls.filter(([, order]) => order === "inf:package:install");
    expect(orders).toHaveLength(1);
    expect(there.installed()).toBeNull();
    expect(at.work.version(at.deviceId)?.app).toBe(OLD);
  });

  // The review of the package install order: under an account sudo asks no
  // password of, the password must never reach root's step's input.
  it("never writes the password to root's step when sudo asks none, and still installs", async () => {
    const { at, there, bytes, run, runOn } = await ubuntuComputer("no-password");
    void run.ended.then(() => runOn(HOME_APP));
    const answer = at.computers.update(at.deviceId, {
      password: PASSWORD,
      packageFallback: true,
      connection: true,
    });
    await expect(answer).resolves.toMatchObject({ id: at.deviceId });
    expect(there.installed()).toEqual(bytes);
    expect(there.input()?.includes(bytes)).toBe(true);
    expect(there.input()?.includes(PASSWORD)).toBe(false);
  });

  // The review of the package install order: root's step that reads the
  // deb more slowly than the home sends it holds the transfer back, and
  // still receives the deb whole.
  it("installs the deb whole when root's step reads it more slowly than this Mac sends it", async () => {
    const { at, there, bytes, run, runOn } = await ubuntuComputer("slow-reader", {
      extra: 4 * 1024 * 1024,
    });
    void run.ended.then(() => runOn(HOME_APP));
    const answer = at.computers.update(at.deviceId, {
      password: PASSWORD,
      packageFallback: true,
      connection: true,
    });
    await expect(answer).resolves.toMatchObject({ id: at.deviceId });
    expect(there.installed()?.equals(bytes)).toBe(true);
  });

  it("refuses an account that cannot install software with the line for someone who can", async () => {
    const { at, there } = await ubuntuComputer("not-a-sudoer");
    const answer = at.computers.update(at.deviceId, {
      password: PASSWORD,
      packageFallback: true,
      connection: true,
    });
    await expect(answer).rejects.toThrow(m.devicesPackageAdminLine({ line: LINE }));
    await expect(answer).rejects.toThrow(m.devicesPackageCannotInstall({ device: "Mac mini" }));
    expect(there.installed()).toBeNull();
    expect(at.work.version(at.deviceId)?.app).toBe(OLD);
  });

  it("leaves an older computer to Remote Login, and with none reaching it names the line that updates it there", async () => {
    const { at, there } = await ubuntuComputer("password", {
      changes: CONTRACT_CHANGES.names.filter((name) => name !== "package-install-order"),
      // A hello older than the change names no package kind.
      packageKind: null,
    });
    expect(at.view()?.packageOrder).toBeUndefined();
    await expect.poll(() => at.view()?.packageLine).toBe(LINE);
    // Its older hello names no package kind, so the line is marked as Ubuntu's guess.
    expect(at.view()?.packageLineUbuntu).toBe(true);
    const answer = await at.computers.update(at.deviceId, {
      packageFallback: true,
      connection: true,
    });
    // The answer carries its own Ubuntu guess beside its line, as the row does.
    expect(answer).toMatchObject({ asks: "package-address", line: LINE, lineUbuntu: true });
    expect(there.asked()).toBe("");
  });

  it("leaves an older computer that Remote Login reaches to Remote Login, which updates it", async () => {
    const { at, there } = await ubuntuComputer("password", {
      changes: CONTRACT_CHANGES.names.filter((name) => name !== "package-install-order"),
      // A hello older than the change names no package kind.
      packageKind: null,
      sshServer: true,
    });
    const sent = vi.spyOn(at.work, "ask");
    const answer = await at.computers.update(at.deviceId, { address: "sam@192.0.2.10" });
    expect(answer).toMatchObject({ id: at.deviceId });
    await expect.poll(() => at.work.version(at.deviceId)?.app).toBe(HOME_APP);
    expect(sent.mock.calls.filter(([, order]) => order === WORK_PACKAGE_ORDER)).toEqual([]);
    expect(there.asked()).toBe("");
  });

  it("names the line for an rpm package on a computer that runs Infinitary from one, and sends it no order", async () => {
    const { at, there } = await ubuntuComputer("password", { packageKind: "rpm" });
    expect(at.view()?.packageOrder).toBeUndefined();
    await expect.poll(() => at.view()?.packageLine).toBe(RPM_LINE);
    expect(at.view()?.packageLineUbuntu).toBeUndefined();
    const answer = await at.computers.update(at.deviceId, {
      packageFallback: true,
      connection: true,
    });
    expect(answer).toEqual({ asks: "package-address", line: RPM_LINE });
    expect(there.asked()).toBe("");
  });

  // The review of the package install order: a computer whose hello lists the
  // order but names no package kind gets no guessed line, in its row or its
  // address question alike.
  it("names no line for a computer whose hello lists the order but names no package kind", async () => {
    const { at } = await ubuntuComputer("password", { packageKind: null });
    expect(at.view()?.packageLine).toBeUndefined();
    const answer = await at.computers.update(at.deviceId, {
      packageFallback: true,
      connection: true,
    });
    expect(answer).toEqual({ asks: "package-address" });
  });

  it("refuses a package that does not match the SHA-256 the order named, and installs nothing", async () => {
    const { at, there } = await ubuntuComputer("password", { named: "0".repeat(64) });
    const answer = at.computers.update(at.deviceId, {
      password: PASSWORD,
      packageFallback: true,
      connection: true,
    });
    const [unverified] = remoteLoginWords.refused("build-unverified", {
      address: "Mac mini",
      name: "Mac mini",
      doing: "update",
    });
    await expect(answer).rejects.toThrow(unverified);
    expect(there.asked()).not.toBe("");
    expect(there.installed()).toBeNull();
    expect(at.work.version(at.deviceId)?.app).toBe(OLD);
  });

  it("starts no sudo for an order sent to a run that is not from the Ubuntu package", async () => {
    const { at, there, bytes } = await ubuntuComputer("password", { packageKind: null });
    expect(at.view()?.packageOrder).toBeUndefined();
    const answer = await at.work.ask(
      at.deviceId,
      WORK_PACKAGE_ORDER,
      [{ password: PASSWORD, size: bytes.length, sha256: "0".repeat(64) }],
      { anyVersion: true, secret: true },
    );
    expect(answer).toEqual({ failed: "install" });
    expect(there.asked()).toBe("");
  });

  it("names the line that updates an older computer there on its card, when nothing reaches it", async () => {
    const { at } = await ubuntuComputer("password", {
      changes: CONTRACT_CHANGES.names.filter((name) => name !== "package-install-order"),
      // A hello older than the change names no package kind.
      packageKind: null,
      nudge: true,
    });
    await expect.poll(() => at.view()?.packageLine).toBe(LINE);
    // The card's words are HTML, so the line's `&&` reads `&amp;&amp;` there.
    const shown = escapeHtml(LINE);
    await expect.poll(() => at.nudged.raised.some((card) => card.body.includes(shown))).toBe(true);
    // Update it opens that computer's row, which asks its address with the line and Copy (DevicesTab.test.tsx).
    const card = at.nudged.raised.find((raised) => raised.body.includes(shown));
    // Its older hello names no package kind, so the card says the line is for Ubuntu's.
    expect(card?.body).toContain(saidMark(said("devicesPackageLineUbuntu")));
    expect(card?.actions.find((action) => action.default)?.effect).toEqual({
      kind: "open",
      target: "devices",
      update: at.deviceId,
    });
  });

  it("is never updated by itself, which raises the card naming its password over the connection", async () => {
    const { at, there } = await ubuntuComputer("password", { nudge: true });
    await expect.poll(() => at.nudged.raised.length).toBe(1);
    expect(at.nudged.updates).toEqual([]);
    expect(at.nudged.raised[0]?.body).toContain(m.devicesPackageOrderCard());
    expect(at.crew).toEqual([]);
    expect(there.asked()).toBe("");
  });
});

describe("the computer's own side of the package install order", () => {
  it("reads which package it runs from the file its package keeps in its resources", () => {
    const resources = scratchDir("infinitary-package-kind-");
    expect(packageKindHere(resources)).toBeNull();
    writeFileSync(join(resources, PACKAGE_TYPE_FILE), "deb\n");
    expect(packageKindHere(resources)).toBe("deb");
  });

  it("zeroes the password's bytes once they are on sudo's input, before root's step ends", async () => {
    const there = standInSudo("held");
    const password = Buffer.from(PASSWORD, "utf8");
    const installing = installPackageHere({
      dataDir: scratchDir("infinitary-package-zeroed-"),
      grant: {} as DeviceGrant,
      order: { size: 10, sha256: "0".repeat(64) },
      password,
      sudo: there.sudo,
    });
    await expect.poll(() => there.asked()).not.toBe("");
    // Well before the held step lets go by itself, ten seconds in.
    await expect.poll(() => password.every((byte) => byte === 0), { timeout: 2_000 }).toBe(true);
    there.release();
    await expect(installing).resolves.toEqual({ failed: "fetch" });
  });
});
