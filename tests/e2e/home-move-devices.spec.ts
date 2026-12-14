import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { HomeDialTimeoutError } from "../../src/core/devices/dial";
import { readHomeNumber } from "../../src/core/devices/homeNumber";
import { joinHome } from "../../src/core/helper/join";
import * as m from "../../src/shared/i18n/messages.generated";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { abilitySwitch, BUILDER, openDevices, selectDevice } from "./deviceFixtures";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { builtAppDir, type LaunchedApp, launchApp } from "./launch";
import { heroShot, regionShot } from "./pictures";
import { pressKey } from "./windowKeys";

/**
 * The MacBook Pro the first mate moves from. Every computer that joins it
 * stands in for another Mac, so Mac mini reads as a computer of its own.
 */
const MACBOOK = { INFINITARY_DEVICE_NAME: "MacBook Pro", INFINITARY_JOINS_FROM_ANOTHER_MAC: "1" };

const apps: LaunchedApp[] = [];
const runs: HelperRun[] = [];
test.afterEach(async () => {
  for (const run of runs.splice(0)) await run.stop();
  for (const app of apps.splice(0).reverse()) await app.close().catch(() => {});
});

/** The built app's own version, which the home and the work mode must share for a move. */
function appVersion(): string {
  return JSON.parse(readFileSync(join(builtAppDir(), "package.json"), "utf8")).version;
}

/**
 * Your other devices check the computer the first mate moves to (outside
 * request #386: after a move, the Mac's window could not reach the new
 * computer and had nothing to show; the approved plan's part
 * move-devices-check, with the captain's answer that a device that could not
 * reach it warns and Move now still goes; docs/devices.md, "The Ready list").
 * The home is the built app; Mac mini, the destination, and Linux box are
 * the work mode in this process, and MacBook Air is a second built app
 * joined as a window of the home. Linux box's dials to Mac mini time out, as
 * on a network that does not route there; Old laptop joined and is not
 * connected.
 *
 * Promised result: the Ready list says MacBook Air reached Mac mini, warns
 * that Linux box could not with each address it tried and why, says Old
 * laptop was not checked, keeps Move now on, and the move goes ahead.
 * Data: a scratch home with no project.
 * Completion signal: the old home's process ends and Mac mini holds home
 * number 2.
 * Platform prerequisites: none; it runs on Linux and the Mac.
 * Shared resources: one loopback port this journey claims.
 */
test("your devices check the computer the first mate moves to: the Ready list names who reached it, warns of one that could not, and Move now still goes", async () => {
  test.setTimeout(300_000);
  const proDir = scratchDir("infinitary-home-move-devices-pro-");
  const pro = await launchApp({ userDataDir: proDir, env: MACBOOK });
  apps.push(pro);

  const workComputer = async (name: string) => {
    const root = scratchDir("infinitary-home-move-devices-work-");
    const dataDir = join(root, "work");
    const invite = await pro.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "work" }),
    );
    const joined = await joinHome({
      text: invite.link,
      dataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: { name, user: BUILDER },
      timeoutMs: 5_000,
    });
    if (!joined.ok) throw new Error(joined.reason);
    return { root, dataDir, joined };
  };

  const miniPort = await claimedPort();
  const loopback = `127.0.0.1:${miniPort}`;
  const mini = await workComputer("Mac mini");
  let miniHome: Promise<LaunchedApp> | undefined;
  const miniRun = startHelper({
    dataDir: mini.dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    appVersion: appVersion(),
    homeAddresses: () => [loopback],
    homeFolder: join(mini.root, "home"),
    homeMoveFree: () => 1024 ** 4,
    homeFirewall: async () => null,
    startHome: async () => {
      miniHome = launchApp({
        userDataDir: dirname(mini.dataDir),
        env: {
          INFINITARY_DEVICE_NAME: "Mac mini",
          INFINITARY_CONNECTION_LOOPBACK_PORT: String(miniPort),
        },
      });
      void miniHome.then((app) => apps.push(app));
      return true;
    },
  });
  if (!miniRun.ok) throw new Error(miniRun.reason);
  runs.push(miniRun.run);

  // Its dials to Mac mini never answer, as on a network that does not route there.
  const linux = await workComputer("Linux box");
  const linuxRun = startHelper({
    dataDir: linux.dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    appVersion: appVersion(),
    homeMoveDial: async (_address: string, _pin: string, timeoutMs: number) => {
      await new Promise((resolve) => setTimeout(resolve, timeoutMs));
      throw new HomeDialTimeoutError(`no answer in ${timeoutMs} ms`);
    },
  });
  if (!linuxRun.ok) throw new Error(linuxRun.reason);
  runs.push(linuxRun.run);

  await workComputer("Old laptop");

  const viewInvite = await pro.page.evaluate(() =>
    window.infinitary.devices.invite({ kind: "mac" }),
  );
  const air = await launchApp({
    userDataDir: scratchDir("infinitary-home-move-devices-air-"),
    env: { INFINITARY_DEVICE_NAME: "MacBook Air" },
  });
  apps.push(air);
  // Joining starts the window over, so its answer may never return to this page.
  await air.page.evaluate((link) => {
    void window.infinitary.devices.join(link);
  }, viewInvite.link);
  await expect(air.page.locator("[data-remote-control]")).toHaveAttribute(
    "data-remote-control",
    "in-reach",
    { timeout: 90_000 },
  );
  for (const run of [miniRun.run, linuxRun.run])
    await expect
      .poll(() => run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");

  const deviceId = mini.joined.grant.deviceId;
  const ready = pro.page.locator(`[data-home-move="${deviceId}"]`);
  const moveNow = ready.getByRole("button", { name: m.settingsDevicesMoveNow() });

  await test.step("the Ready list names who reached Mac mini, warns of Linux box, and says Old laptop was not checked", async () => {
    await openDevices(pro.page);
    await selectDevice(pro.page, deviceId);
    await pressKey(abilitySwitch(pro.page, deviceId, "runs"), "Space");
    await expect(moveNow).toBeEnabled({ timeout: 60_000 });
    await pro.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await regionShot(ready, test.info().outputPath("home-move-devices-ready.png"));
    if (test.info().repeatEachIndex === 0 && process.env.INFINITARY_TASK_EVIDENCE_DIR)
      await heroShot(pro.app, pro.page, { region: ready, name: "move-devices-check-new-computer" });
    await expect(ready.locator('[data-gap="devices-reached"]')).toHaveText(
      m.devicesMoveReachDevices({ computer: "Mac mini", devices: "MacBook Air" }),
    );
    const linuxLine = ready.locator(`[data-gap="device-reach-${linux.joined.grant.deviceId}"]`);
    await expect(linuxLine).toHaveAttribute("data-level", "notes");
    await expect(linuxLine).toHaveAttribute("data-tone", "warn");
    await expect(linuxLine).toContainText(
      m.devicesMoveReachDeviceNone({ device: "Linux box", computer: "Mac mini" }),
    );
    await expect(linuxLine.locator("[data-home-move-tried] li")).toHaveText([
      `${loopback}${m.devicesMoveReachNoAnswer()}`,
    ]);
    await expect(ready.locator('[data-gap="devices-unchecked"]')).toHaveText(
      m.devicesMoveReachUnchecked({ computer: "Mac mini", devices: "Old laptop" }),
    );
    await expect(ready.locator('[data-level="blocks"]')).toHaveCount(0);
  });

  const exited = new Promise<void>((resolve) => pro.app.process().once("exit", () => resolve()));
  await test.step("Move now still goes: the first mate moves to Mac mini", async () => {
    await pressKey(moveNow, "Enter");
    await exited;
    expect(readHomeNumber(join(mini.root, "devices"))).toBe(2);
    // The test ends only once Mac mini's app is up: a launch still under way
    // when the apps close fails outside any test and fails the run.
    if (!miniHome) throw new Error("The work mode never started the first mate.");
    await miniHome;
  });
});
