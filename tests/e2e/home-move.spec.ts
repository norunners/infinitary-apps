import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { createServer as createTlsServer } from "node:tls";
import { expect, test } from "@playwright/test";
import { HomeLink } from "../../src/core/devices/homeLink";
import { readHomeNumber } from "../../src/core/devices/homeNumber";
import { createKeyIdentity } from "../../src/core/devices/identity";
import { JoinedHome } from "../../src/core/devices/joinedHome";
import { joinHome } from "../../src/core/helper/join";
import { HOME_MOVE_WORDS } from "../../src/core/homeMove/words";
import { MOVE_SPACE_ASKED_OPENING } from "../../src/core/orchestrator/noticeWakes";
import { createClientTailscaleDialer } from "../../src/core/tailscale/clientDialer";
import { writeTailscaleEnabledFile } from "../../src/core/tailscale/tailscaleService";
import { CONNECTION_PORT } from "../../src/shared/connection";
import { buildPairingLink, parsePairingLink, splitDialAddress } from "../../src/shared/devices";
import type { HomeMoved } from "../../src/shared/homeMove";
import * as m from "../../src/shared/i18n/messages.generated";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { writeTailscaleStandIn } from "../helpers/tailscaleStandIn";
import { endCommands } from "./commandRun";
import { abilitySwitch, BUILDER, openDevices, selectDevice } from "./deviceFixtures";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { appVersion, MACBOOK, moveNow, projectRepository } from "./homeMoveFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { heroShot, regionShot } from "./pictures";
import { readyAddressRoutes } from "./scenarios/readyAddressRoutes";
import { pressKey } from "./windowKeys";

/**
 * Moving the first mate to another computer while it runs (INF-4207 piece 5,
 * the captain's "let me move my home from macbook to mac mini";
 * docs/devices.md, "Moving the first mate"). The home is the built app on
 * a scratch data folder; the computer that runs work is the work mode in
 * this process, joined to it as another Mac, whose data folder's parent is
 * that computer's app's own. The captain turns on Runs your first mate
 * on its row in Settings, Devices, reads the Ready list and presses Move
 * now, by keys. The old home stops and its process ends; the work mode puts
 * the record in place and starts the first mate there, which this journey
 * does by launching the built app on that folder at the address the work
 * mode gave. The old home's window then opens as a window of the new home
 * with no new link, the work mode that ran there ends once the first mate
 * took its work over, so the computer is one device (docs/devices.md, "The
 * work already there"), and the new home keeps the project the old one
 * kept, cloned with its branches.
 *
 * Promised result: the move ends with the new home at number 2 holding the
 * old record, the old home's process ended and its window controlling the
 * new home, and the work mode there ended. While the work mode starts the
 * first mate, the move panel's start row says so from its answer
 * (INF-13037's approved plan, part move-start-steps: the start counts
 * "files checked, the record put in place, project i of n cloned, then the
 * first mate starting").
 * Data: a scratch home with one project repository with a second branch.
 * Completion signal: the window's Remote control reads in reach of the new
 * home, and the work mode's run ended as stopped.
 * Platform prerequisites: none beyond git; it runs on Linux and the Mac.
 * Shared resources: two loopback ports this journey claims.
 */

const apps: LaunchedApp[] = [];
const runs: HelperRun[] = [];
test.afterEach(async () => {
  for (const run of runs.splice(0)) await run.stop();
  for (const app of apps.splice(0).reverse()) await app.close().catch(() => {});
  endCommands();
});

test("the captain moves the live first mate to a computer that runs work: the old home stops and opens as a window of the new one, and the work mode there hands its work over", async () => {
  test.setTimeout(300_000);
  const proDir = scratchDir("infinitary-home-move-pro-");
  const pro = await launchApp({
    userDataDir: proDir,
    env: MACBOOK,
  });
  apps.push(pro);
  const project = projectRepository();
  await pro.page.evaluate(
    (path) => window.infinitary.repos.setup({ kind: "adopt", path, name: "website" }),
    project,
  );

  // The computer that runs work: its app's data folder, with the work folder inside it.
  const miniRoot = scratchDir("infinitary-home-move-mini-");
  const dataDir = join(miniRoot, "work");
  const miniPort = await claimedPort();
  const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Mac mini", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  let mini: Promise<LaunchedApp> | null = null;
  let starting = () => {};
  const startAsked = new Promise<void>((resolve) => {
    starting = resolve;
  });
  let releaseStart = () => {};
  const startHeld = new Promise<void>((resolve) => {
    releaseStart = resolve;
  });
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    appVersion: appVersion(),
    homeAddresses: () => [`127.0.0.1:${miniPort}`],
    homeFolder: join(miniRoot, "home"),
    // The destination reads a disk with a terabyte free, so its room never depends on the runner's own disk.
    homeMoveFree: () => 1024 ** 4,
    // The first mate starts there as the app on that folder, at the address the work mode gave,
    // once the journey has read the move panel's start row while it starts.
    startHome: async () => {
      starting();
      await startHeld;
      mini = launchApp({
        userDataDir: dirname(dataDir),
        env: {
          INFINITARY_DEVICE_NAME: "Mac mini",
          INFINITARY_CONNECTION_LOOPBACK_PORT: String(miniPort),
        },
      });
      void mini.then((app) => apps.push(app));
      return true;
    },
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");

  const ready = pro.page.locator(`[data-home-move="${joined.grant.deviceId}"]`);
  await test.step("the Ready list names what differs on the computer before the click", async () => {
    await openDevices(pro.page);
    await selectDevice(pro.page, joined.grant.deviceId);
    const ask = abilitySwitch(pro.page, joined.grant.deviceId, "runs");
    // Runs your first mate is off there until the move ends.
    await expect(ask).toHaveAttribute("aria-checked", "false");
    await pressKey(ask, "Space");
    await expect(ready).toBeVisible();
    await expect(ready.getByRole("button", { name: m.settingsDevicesMoveNow() })).toBeEnabled();
    // Nothing blocks: every line is a note.
    await expect(ready.locator('[data-level="blocks"]')).toHaveCount(0);
    // The Ready list as the captain sees it, kept with the run's evidence.
    await regionShot(ready, test.info().outputPath("home-move-ready.png"));
  });

  const exited = new Promise<void>((resolve) => pro.app.process().once("exit", () => resolve()));
  await test.step("Move now: the old home stops and its process ends", async () => {
    await pressKey(ready.getByRole("button", { name: m.settingsDevicesMoveNow() }), "Enter");
    const panel = ready.locator("[data-home-move-panel]");
    await expect(panel).toBeVisible();
    await startAsked;
    // While Mac mini starts the first mate, the start's row says so from its own answer.
    const start = panel.locator('li[data-step="start"]');
    await expect(start).toHaveAttribute("data-state", "now");
    await expect(start).toHaveAttribute("data-phase", "starting", { timeout: 30_000 });
    await expect(start).toContainText(m.devicesMoveStepLaunching());
    // Its segment shows what the destination counted: three of its four steps, no stripe.
    const segment = panel.locator('[role="progressbar"] [data-step="start"]');
    await expect(segment).not.toHaveAttribute("data-busy");
    // The fill the panel set from the step's count, read as the page keeps it: 75% to 99.x%.
    await expect(segment.locator("i")).toHaveAttribute("style", /width: (7[5-9]|[89]\d)(\.\d+)?%/);
    expect(Number(await panel.getByRole("progressbar").getAttribute("aria-valuenow"))).toBeLessThan(
      100,
    );
    await regionShot(panel, test.info().outputPath("home-move-starting.png"));
    // The release note's hero picture pair (docs/release-notes.md, "Hero pictures").
    await heroShot(pro.app, pro.page, { region: panel, name: "move-start-steps" });
    releaseStart();
    await exited;
    expect(readHomeNumber(join(miniRoot, "devices"))).toBe(2);
    // The old home kept a window's grant to the new home, at its next number.
    const kept = new JoinedHome(join(proDir, "joined"), () => {});
    expect(kept.read()?.grant).toMatchObject({ at: `127.0.0.1:${miniPort}`, kind: "mac" });
    expect(kept.homeNumber()).toBe(2);
    // Its own record went aside, deleted nowhere.
    expect(existsSync(join(proDir, "firstmate.db"))).toBe(false);
    expect(existsSync(join(proDir, "moved-away"))).toBe(true);
  });

  await test.step("the new home keeps the record: the project, cloned with its branches", async () => {
    if (!mini) throw new Error("The work mode never started the first mate.");
    const home = await mini;
    const repos = await home.page.evaluate(() => window.infinitary.repos.list());
    const website = repos.find((repo) => repo.name === "website");
    expect(website?.path).toBe(join(miniRoot, "fleet", "website"));
    const branches = execFileSync("git", ["branch", "--format=%(refname:short)"], {
      cwd: website?.path,
      encoding: "utf8",
    });
    expect(branches.split("\n")).toContain("footer");
  });

  // #341, part 3: "The computer the first mate left keeps Can run on", and Runs turned on
  // elsewhere leaves Can control on there too.
  await test.step("the new home lists the old one with Can run and Can control on", async () => {
    if (!mini) throw new Error("The work mode never started the first mate.");
    const home = await mini;
    const left = (await home.page.evaluate(() => window.infinitary.devices.list())).find(
      (device) => device.name === MACBOOK.INFINITARY_DEVICE_NAME,
    );
    expect(left?.abilities?.control).toMatchObject({ on: true });
    const named = JSON.parse(readFileSync(join(miniRoot, "devices", "standbys.json"), "utf8")) as {
      standbys: { deviceId: string }[];
    };
    expect(named.standbys.map((each) => each.deviceId)).toContain(left?.id);
  });

  await test.step("the old home opens as a window of the new home, and the work mode there ended", async () => {
    // The work mode's own run ends once the first mate took its work over.
    let ended: string | undefined;
    void started.run.ended.then((how) => {
      ended = how;
    });
    const window = await launchApp({
      userDataDir: proDir,
      env: MACBOOK,
    });
    apps.push(window);
    await expect(window.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 90_000 },
    );
    await expect.poll(() => ended, { timeout: 90_000 }).toBe("stopped");
    await openDevices(window.page);
    await expect(window.page.locator('[data-device-row="this-mac"]')).toContainText(
      m.settingsDevicesLivesThere(),
    );
  });
});

/**
 * A computer the old home cannot reach at the address it would give your
 * devices (outside request #386: after moving the first mate from a Mac to a
 * Linux guest that offered only its private address, the Mac's window had
 * nothing to show; docs/devices.md, "The Ready list"). The home is the built
 * app; Mac mini is the work mode in this process, offering first only
 * 172.31.254.77, an address no computer here holds, then that address and
 * its own loopback one.
 *
 * Promised result: while Mac mini answers at none of its addresses, the
 * Ready list blocks with each address tried and why, and Move now stays off;
 * once it answers at one, the move goes ahead, the old home's window keeps
 * the address that answered first and reaches the new home there.
 * Data: a scratch home with no project.
 * Completion signal: the old home, opened again, reads the new home in reach
 * through a grant at Mac mini's loopback address.
 * Platform prerequisites: none; it runs on Linux and the Mac.
 * Shared resources: one loopback port this journey claims.
 */
async function reachMoveFixture() {
  const proDir = scratchDir("infinitary-home-move-reach-pro-");
  const pro = await launchApp({ userDataDir: proDir, env: MACBOOK });
  apps.push(pro);

  const miniRoot = scratchDir("infinitary-home-move-reach-mini-");
  const dataDir = join(miniRoot, "work");
  const miniPort = await claimedPort();
  const unreachable = `172.31.254.77:${miniPort}`;
  const loopback = `127.0.0.1:${miniPort}`;
  let offered = [unreachable];
  let destination: Promise<LaunchedApp> | undefined;
  const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Mac mini", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    appVersion: appVersion(),
    homeAddresses: () => offered,
    homeFolder: join(miniRoot, "home"),
    homeMoveFree: () => 1024 ** 4,
    // No firewall to report, whatever the runner's own reads.
    homeFirewall: async () => null,
    startHome: async () => {
      destination = launchApp({
        userDataDir: dirname(dataDir),
        env: {
          INFINITARY_DEVICE_NAME: "Mac mini",
          INFINITARY_CONNECTION_LOOPBACK_PORT: String(miniPort),
        },
      }).then((app) => {
        apps.push(app);
        return app;
      });
      return true;
    },
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");

  const ready = pro.page.locator(`[data-home-move="${joined.grant.deviceId}"]`);
  const moveNow = ready.getByRole("button", { name: m.settingsDevicesMoveNow() });
  const openReady = async () => {
    await pressKey(abilitySwitch(pro.page, joined.grant.deviceId, "runs"), "Space");
    await expect(ready).toBeVisible();
  };

  return {
    pro,
    proDir,
    miniRoot,
    miniPort,
    unreachable,
    loopback,
    ready,
    moveNow,
    openReady,
    offerLoopback: (available = true) => {
      offered = available ? [unreachable, loopback] : [unreachable];
    },
    destination: () => destination,
    deviceId: joined.grant.deviceId,
  };
}

test("a computer that answers at none of the addresses it would give your devices: the Ready list says so and Move now stays off, and a move goes to the address that answered", async () => {
  test.setTimeout(300_000);
  const {
    pro,
    proDir,
    miniRoot,
    unreachable,
    loopback,
    ready,
    moveNow,
    openReady,
    offerLoopback,
    deviceId,
  } = await reachMoveFixture();

  await test.step("Mac mini answers at none of its addresses: the Ready list blocks, naming each", async () => {
    await openDevices(pro.page);
    await selectDevice(pro.page, deviceId);
    await openReady();
    const reach = ready.locator('[data-gap="reach"]');
    await expect(reach).toHaveAttribute("data-level", "blocks", { timeout: 30_000 });
    await expect(reach).toContainText(m.devicesMoveReachNone({ computer: "Mac mini" }));
    await expect(reach.locator("[data-home-move-tried] li")).toHaveText([
      `${unreachable}${m.devicesMoveReachNotHere({ computer: "Mac mini" })}`,
    ]);
    await expect(moveNow).toBeDisabled();
    await pro.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await regionShot(ready, test.info().outputPath("home-move-reach-blocks.png"));
    if (test.info().repeatEachIndex === 0 && process.env.INFINITARY_TASK_EVIDENCE_DIR)
      await heroShot(pro.app, pro.page, {
        region: ready,
        name: "move-checks-new-computer-answers",
      });
    await pressKey(ready.getByRole("button", { name: m.settingsDevicesMoveNotNow() }), "Enter");
    await expect(ready).toHaveCount(0);
  });

  const exited = new Promise<void>((resolve) => pro.app.process().once("exit", () => resolve()));
  await test.step("once Mac mini answers at one, the move goes ahead, and the window keeps that address first", async () => {
    offerLoopback();
    await openReady();
    await expect(moveNow).toBeEnabled({ timeout: 30_000 });
    await expect(ready.locator('[data-gap="reach"]')).toHaveCount(0);
    await regionShot(ready, test.info().outputPath("home-move-reach-ready.png"));
    await pressKey(moveNow, "Enter");
    await exited;
    expect(readHomeNumber(join(miniRoot, "devices"))).toBe(2);
    const kept = new JoinedHome(join(proDir, "joined"), () => {});
    expect(kept.read()?.grant).toMatchObject({ at: loopback, also: [unreachable] });
  });

  await test.step("the old home opens as a window that reaches the new home", async () => {
    const window = await launchApp({ userDataDir: proDir, env: MACBOOK });
    apps.push(window);
    await expect(window.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 90_000 },
    );
    await openDevices(window.page);
    await expect(window.page.locator('[data-device-row="this-mac"]')).toContainText(
      m.settingsDevicesLivesThere(),
    );
  });
});

/** The approved Ready list recovery (#386): the old home checks a forwarded
 * port end to end before moving, then opens at that port as a window again. */
test("the Ready list checks another address and the move gives it to devices first", async () => {
  test.setTimeout(300_000);
  const {
    pro,
    proDir,
    miniPort,
    unreachable: fixtureUnreachable,
    ready,
    moveNow,
    openReady,
    offerLoopback,
    destination,
    deviceId,
  } = await reachMoveFixture();
  const viewerDir = scratchDir("infinitary-home-move-witness-");
  const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
  const joined = await joinHome({
    text: invite.link,
    dataDir: viewerDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "MacBook Air", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const notices: HomeMoved[] = [];
  const witness = new HomeLink({
    grant: joined.grant,
    as: "view",
    onPush: () => {},
    onMoved: (notice) => {
      notices.push(notice);
    },
  });

  const { given, otherAt, closed, setForwarding, close } = await readyAddressRoutes(miniPort);
  try {
    witness.start();
    await expect
      .poll(() => witness.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");
    await openDevices(pro.page);
    await selectDevice(pro.page, deviceId);
    await openReady();
    const open = ready.getByRole("button", { name: m.devicesMoveGiveAddress() });
    await expect(open).toBeVisible({ timeout: 30_000 });
    await expect(moveNow).toBeDisabled();
    await regionShot(ready, test.info().outputPath("ready-address-blocked.png"));
    await pressKey(open, "Enter");
    const field = ready.getByLabel(m.settingsDevicesAddressTitle());
    await expect(field).toBeFocused();
    await field.press("Escape");
    await expect(open).toBeFocused();
    await pressKey(open, "Enter");
    await field.fill(closed);
    await field.press("Enter");
    const alert = ready.getByRole("alert");
    await expect(alert).toHaveText(m.settingsControllingReachNoAnswer({ address: closed }), {
      timeout: 30_000,
    });
    await expect(moveNow).toBeDisabled();
    await regionShot(ready, test.info().outputPath("ready-address-no-answer.png"));
    await field.fill(otherAt);
    await field.press("Enter");
    await expect(alert).toHaveText(
      m.settingsControllingReachOtherKey({ name: "Mac mini", address: otherAt }),
      { timeout: 30_000 },
    );
    await expect(moveNow).toBeDisabled();
    await regionShot(ready, test.info().outputPath("ready-address-other-key.png"));
    // The temporary reach listener now has a loopback interface to listen on;
    // the typed port forwards to it rather than being one of its own addresses.
    offerLoopback();
    await field.fill(given);
    await regionShot(ready, test.info().outputPath("ready-address-field.png"));
    await field.press("Enter");
    await expect(ready.getByRole("status")).toHaveText(
      m.devicesMoveGivenAddressReached({ name: "Mac mini", address: given }),
      { timeout: 30_000 },
    );
    await expect(ready.locator('[data-gap="reach"]')).toHaveCount(0);
    await expect(moveNow).toBeEnabled();
    await regionShot(ready, test.info().outputPath("ready-address-checked.png"));

    setForwarding(false);
    offerLoopback(false);
    await pressKey(moveNow, "Enter");
    await expect(alert).toHaveText(m.settingsControllingReachNoAnswer({ address: given }), {
      timeout: 30_000,
    });
    await expect(open).toBeVisible({ timeout: 30_000 });
    await expect(moveNow).toBeDisabled();
    await regionShot(ready, test.info().outputPath("ready-address-expired.png"));

    setForwarding(true);
    offerLoopback();
    await pressKey(open, "Enter");
    await field.fill(given);
    await field.press("Enter");
    await expect(moveNow).toBeEnabled({ timeout: 30_000 });
    await expect(alert).toHaveCount(0);
    const exited = new Promise<void>((resolve) => pro.app.process().once("exit", () => resolve()));
    await pressKey(moveNow, "Enter");
    await exited;
    expect(new JoinedHome(join(proDir, "joined"), () => {}).read()?.grant.at).toBe(given);
    await expect
      .poll(() => notices.map(({ addresses }) => addresses))
      .toEqual([[given, `127.0.0.1:${miniPort}`, fixtureUnreachable]]);
    const home = await destination();
    if (!home) throw new Error("The work mode never started the first mate.");
    const oldWindow = await launchApp({ userDataDir: proDir, env: MACBOOK });
    apps.push(oldWindow);
    await expect(oldWindow.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 90_000 },
    );
    const { added } = await home.page.evaluate(() => window.infinitary.devices.addresses());
    expect(added?.map(({ address }) => address)).toEqual([given]);
  } finally {
    witness.close();
    close();
  }
});

/**
 * A window stranded by a move reaches the new first mate at an address it is
 * given (outside request #386: the first mate moved from a Mac to a Linux
 * guest of a Windows PC, whose only offered address the Mac could not reach;
 * INF-10489's approved plan, part reach-another-address; docs/view.md, "Out
 * of reach: another address"). The destination answers the move check at a
 * temporary port, but serves the moved first mate at another loopback port.
 * After the move the old home opens as a window of
 * the new one, out of reach; the captain opens Settings, Devices, presses
 * Reach Mac mini at another address, types the address by name and presses
 * Enter, all by keys.
 *
 * Promised result: the window says Mac mini answered there with its own
 * key, reads in reach, keeps the address in its grant, and the new home
 * offers it to its other devices under Addresses your devices gave.
 * Data: a scratch home with one project repository.
 * Completion signal: the new home's addresses list the given one.
 * Platform prerequisites: none beyond git; it runs on Linux and the Mac.
 * Shared resources: one loopback port this journey claims.
 */
test("a window a move left out of reach reaches the new first mate at an address the captain types", async () => {
  test.setTimeout(300_000);
  const proDir = scratchDir("infinitary-home-move-reach-pro-");
  const pro = await launchApp({ userDataDir: proDir, env: MACBOOK });
  apps.push(pro);
  const project = projectRepository();
  await pro.page.evaluate(
    (path) => window.infinitary.repos.setup({ kind: "adopt", path, name: "website" }),
    project,
  );
  const miniRoot = scratchDir("infinitary-home-move-reach-mini-");
  const dataDir = join(miniRoot, "work");
  const miniPort = await claimedPort();
  const staleAddress = `127.0.0.1:${await claimedPort()}`;
  const given = `localhost:${miniPort}`;
  const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Mac mini", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const destination: { mini?: Promise<LaunchedApp> } = {};
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    appVersion: appVersion(),
    homeAddresses: () => [staleAddress],
    homeFolder: join(miniRoot, "home"),
    homeMoveFree: () => 1024 ** 4,
    homeFirewall: async () => null,
    startHome: async () => {
      destination.mini = launchApp({
        userDataDir: dirname(dataDir),
        env: {
          INFINITARY_DEVICE_NAME: "Mac mini",
          INFINITARY_CONNECTION_LOOPBACK_PORT: String(miniPort),
        },
      });
      void destination.mini.then((app) => apps.push(app));
      return true;
    },
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");

  const exited = new Promise<void>((resolve) => pro.app.process().once("exit", () => resolve()));
  await moveNow(pro.page, joined.grant.deviceId);
  await exited;
  const kept = new JoinedHome(join(proDir, "joined"), () => {});
  expect(kept.read()?.grant.at).toBe(staleAddress);
  if (!destination.mini) throw new Error("The work mode never started the first mate.");
  const home = await destination.mini;

  const stranded = await launchApp({ userDataDir: proDir, env: MACBOOK });
  apps.push(stranded);
  const remote = stranded.page.locator("[data-remote-control]");
  await test.step("the old home opens as a window of Mac mini, out of reach", async () => {
    await expect(remote).toHaveAttribute("data-remote-control", /lost|closed/, {
      timeout: 60_000,
    });
  });

  const reach = stranded.page.locator("[data-reach-another]");
  await test.step("Reach Mac mini at another address takes the address by keys", async () => {
    await stranded.page.getByRole("button", { name: "Settings", exact: true }).click();
    await stranded.page.getByRole("tab", { name: "Devices", exact: true }).click();
    const open = reach.getByRole("button", {
      name: m.settingsControllingReachOpen({ name: "Mac mini" }),
    });
    await pressKey(open, "Enter");
    const field = stranded.page.getByLabel(m.settingsControllingReachLabel({ name: "Mac mini" }));
    await expect(field).toBeFocused();
    // Escape closes the field and gives the button its focus back.
    await field.press("Escape");
    await expect(open).toBeFocused();
    await pressKey(open, "Enter");
    // Another address nothing answers at keeps nothing and says so.
    await field.fill(`127.0.0.1:${await claimedPort()}`);
    await field.press("Enter");
    await expect(reach.locator('[data-reach-answer="no-answer"]')).toBeVisible({ timeout: 30_000 });
    await regionShot(reach, test.info().outputPath("reach-another-no-answer.png"));
    // Another computer's key answering there keeps nothing either.
    const stranger = createKeyIdentity("Another computer");
    const other = createTlsServer({
      key: stranger.key,
      cert: stranger.cert,
      minVersion: "TLSv1.3",
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const otherAt = `127.0.0.1:${(other.address() as AddressInfo).port}`;
    try {
      await field.fill(otherAt);
      await field.press("Enter");
      await expect(reach.locator('[data-reach-answer="other-key"]')).toHaveText(
        m.settingsControllingReachOtherKey({ name: "Mac mini", address: otherAt }),
        { timeout: 30_000 },
      );
      await regionShot(reach, test.info().outputPath("reach-another-other-key.png"));
    } finally {
      other.close();
    }
    expect(new JoinedHome(join(proDir, "joined"), () => {}).read()?.grant.at).toBe(staleAddress);
    await field.fill(given);
    await regionShot(reach, test.info().outputPath("reach-another-open.png"));
    await field.press("Enter");
    await expect(reach.locator('[data-reach-answer="reached"]')).toHaveText(
      m.settingsControllingReachReached({ name: "Mac mini", address: given }),
      { timeout: 30_000 },
    );
    await regionShot(reach, test.info().outputPath("reach-another-reached.png"));
  });

  await test.step("the window reaches Mac mini there and keeps the address", async () => {
    // Settings covers the top line, so the window's own reading says it.
    await expect
      .poll(
        () =>
          stranded.page.evaluate(() =>
            window.infinitary.devices
              .thisMac()
              .then((mac) => (mac?.role === "view" ? mac.contact : null)),
          ),
        { timeout: 60_000 },
      )
      .toBe("in-reach");
    expect(new JoinedHome(join(proDir, "joined"), () => {}).read()?.grant).toMatchObject({
      at: given,
    });
  });

  await test.step("Mac mini offers the address to its other devices, after its own", async () => {
    await expect
      .poll(
        () =>
          home.page.evaluate(() =>
            window.infinitary.devices.addresses().then((said) => said.added?.map((a) => a.address)),
          ),
        { timeout: 30_000 },
      )
      .toEqual([given]);
    await openDevices(home.page);
    const listed = home.page.locator(`[data-added-address="${given}"]`);
    await expect(listed).toBeVisible();
    // Who gave it, by the name the home shows for that window.
    await expect(listed).toContainText(MACBOOK.INFINITARY_DEVICE_NAME);
    await regionShot(
      home.page.locator("[data-added-addresses]"),
      test.info().outputPath("added-addresses.png"),
    );
    const link = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "work" }).then((made) => made.link),
    );
    expect(parsePairingLink(link).at).toBe(`127.0.0.1:${miniPort}`);
    expect(parsePairingLink(link).also).toEqual([given]);
    await pressKey(
      listed.getByRole("button", { name: m.settingsDevicesAddedRemoveNamed({ address: given }) }),
      "Enter",
    );
    await expect(listed).toHaveCount(0);
    const after = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "work" }).then((made) => made.link),
    );
    expect(parsePairingLink(after).also ?? []).toEqual([]);
  });
});

/**
 * A computer the old home reaches only over built-in Tailscale (outside
 * request #386; docs/devices.md, "Built-in Tailscale" and "The Ready list").
 * The home is the built app with built-in Tailscale on; Mac mini is the work
 * mode in this process, offering as its own only 172.31.254.77, an address no
 * computer here holds, with built-in Tailscale on as 100.64.0.42. Both
 * Tailscale helpers are stand-ins speaking the helper's protocol: Mac mini's
 * hears its tailnet listen on a loopback port, and the home's dials Mac
 * mini's Tailscale address there.
 *
 * Promised result: the Ready list says Mac mini answered over Tailscale at
 * its Tailscale address and Move now is on; the move goes, and the old home's
 * grant keeps that address first, with Mac mini's own after it.
 * Data: a scratch home with no project.
 * Completion signal: the old home's kept grant names Mac mini's Tailscale address first.
 * Platform prerequisites: none; it runs on Linux and the Mac.
 * Shared resources: two loopback ports this journey claims.
 */
test("a computer reached only over its built-in Tailscale: the Ready list says it answered over Tailscale, and the move carries that address", async () => {
  test.setTimeout(300_000);
  const proDir = scratchDir("infinitary-home-move-tailnet-pro-");
  const miniRoot = scratchDir("infinitary-home-move-tailnet-mini-");
  const dataDir = join(miniRoot, "work");
  const miniPort = await claimedPort();
  const tailnetPort = await claimedPort();
  const unreachable = `172.31.254.77:${miniPort}`;
  const tailscaleAt = `100.64.0.42:${CONNECTION_PORT}`;
  const miniDnsName = "infinitary-mac-mini.tail1234.ts.net";
  writeTailscaleEnabledFile(proDir, true);
  const proTailscale = writeTailscaleStandIn(scratchDir("infinitary-home-move-tailnet-pro-ts-"), {
    tailscaleIPs: ["100.64.0.77"],
    dnsName: "infinitary-macbook-pro.tail1234.ts.net",
    dialMap: { [tailscaleAt]: `127.0.0.1:${tailnetPort}` },
  });
  const pro = await launchApp({
    userDataDir: proDir,
    env: { ...MACBOOK, INFINITARY_TAILSCALE_BIN: proTailscale },
  });
  apps.push(pro);

  const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  // With built-in Tailscale on, the link names only the home's Tailscale addresses; Mac mini joins at loopback.
  const link = parsePairingLink(invite.link);
  const homePort = splitDialAddress(link.at)?.port;
  const joined = await joinHome({
    text: buildPairingLink({ ...link, at: `127.0.0.1:${homePort}`, also: [] }),
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Mac mini", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const miniTailscale = createClientTailscaleDialer({
    userDataDir: miniRoot,
    binaryPath: writeTailscaleStandIn(scratchDir("infinitary-home-move-tailnet-mini-ts-"), {
      tailscaleIPs: ["100.64.0.42"],
      dnsName: miniDnsName,
      listenMap: { [String(CONNECTION_PORT)]: `127.0.0.1:${tailnetPort}` },
      dialMap: { [link.at]: `127.0.0.1:${homePort}` },
    }),
    computerName: () => "Mac mini",
    isEnabled: () => true,
    preferExistingProxy: true,
  });
  await miniTailscale.startIfEnabled();
  let miniHome: Promise<LaunchedApp> | undefined;
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    appVersion: appVersion(),
    homeAddresses: () => [unreachable],
    tailscale: miniTailscale,
    dialTailscale: miniTailscale.dial,
    homeFolder: join(miniRoot, "home"),
    homeMoveFree: () => 1024 ** 4,
    // No firewall to report, whatever the runner's own reads.
    homeFirewall: async () => null,
    startHome: async () => {
      miniHome = launchApp({
        userDataDir: dirname(dataDir),
        env: {
          INFINITARY_DEVICE_NAME: "Mac mini",
          INFINITARY_CONNECTION_LOOPBACK_PORT: String(miniPort),
        },
      });
      void miniHome.then((app) => apps.push(app));
      return true;
    },
  });
  if (!started.ok) {
    await miniTailscale.close();
    throw new Error(started.reason);
  }
  runs.push({
    ...started.run,
    stop: async () => {
      await started.run.stop();
      await miniTailscale.close();
    },
  });
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");

  const ready = pro.page.locator(`[data-home-move="${joined.grant.deviceId}"]`);
  const moveNow = ready.getByRole("button", { name: m.settingsDevicesMoveNow() });
  await test.step("the Ready list says Mac mini answered over Tailscale, and Move now is on", async () => {
    await openDevices(pro.page);
    await selectDevice(pro.page, joined.grant.deviceId);
    await pressKey(abilitySwitch(pro.page, joined.grant.deviceId, "runs"), "Space");
    await expect(ready).toBeVisible();
    await expect(ready.locator('[data-gap="reach"], [data-gap="reached"]')).toBeVisible({
      timeout: 30_000,
    });
    await pro.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await regionShot(ready, test.info().outputPath("home-move-tailnet-ready.png"));
    if (test.info().repeatEachIndex === 0 && process.env.INFINITARY_TASK_EVIDENCE_DIR)
      await heroShot(pro.app, pro.page, { region: ready, name: "move-reaches-over-tailscale" });
    const reached = ready.locator('[data-gap="reached"]');
    await expect(reached).toHaveAttribute("data-level", "notes");
    await expect(reached).toHaveText(
      m.devicesMoveReachedTailscale({ computer: "Mac mini", address: tailscaleAt }),
    );
    await expect(ready.locator('[data-gap="reach"]')).toHaveCount(0);
    await expect(moveNow).toBeEnabled();
  });

  const exited = new Promise<void>((resolve) => pro.app.process().once("exit", () => resolve()));
  await test.step("the move goes, and the old home's grant keeps the Tailscale address first", async () => {
    await pressKey(moveNow, "Enter");
    await exited;
    expect(readHomeNumber(join(miniRoot, "devices"))).toBe(2);
    const kept = new JoinedHome(join(proDir, "joined"), () => {});
    expect(kept.read()?.grant).toMatchObject({
      at: tailscaleAt,
      also: [unreachable, `${miniDnsName}:${CONNECTION_PORT}`],
    });
    // The test ends only once Mac mini's app is up: a launch still under way
    // when the apps close fails outside any test and fails the run.
    if (!miniHome) throw new Error("The work mode never started the first mate.");
    await miniHome;
  });
});

/**
 * A destination that drops out part way through the copy and comes back
 * (INF-9988's approved plan, part resume-move: a user's 12-hour move failed
 * at 88% when the destination went out of reach; docs/devices.md, "Out of
 * reach before the stop"). The home is the built app with a record of
 * 320 MB that does not compress; Mac mini is the work mode in this process.
 * The captain presses Move now; once the record is crossing, the work mode
 * stops, and later starts again on the same folder.
 *
 * Promised result: the move does not fail while Mac mini is gone: the move
 * panel's copy row turns to waiting and its line says it waits for Mac mini,
 * a Devices tab opened again meanwhile shows the panel as it stands (the
 * captain: a reopened tab showed a step long finished; INF-13037's plan,
 * part move-panel), and once Mac mini is back the copy carries on and the
 * first mate moves there with every file whole.
 * Data: a scratch home with 160 files of 2 MB of random bytes.
 * Completion signal: the old home's process ends and Mac mini holds home
 * number 2 with the record's files.
 * Platform prerequisites: none beyond git; it runs on Linux and the Mac.
 * Shared resources: two loopback ports this journey claims.
 */
test("a destination that drops out part way through the copy: the move waits for it, saying so, and carries on once it is back", async () => {
  test.setTimeout(300_000);
  const proDir = scratchDir("infinitary-home-move-pause-");
  const evidence = join(proDir, "crewmates", "task-big", "evidence");
  mkdirSync(evidence, { recursive: true });
  const files = new Map<string, string>();
  for (let index = 0; index < 160; index++) {
    const bytes = randomBytes(2 * 1024 * 1024);
    writeFileSync(join(evidence, `photo-${index}.bin`), bytes);
    files.set(`photo-${index}.bin`, createHash("sha256").update(bytes).digest("hex"));
  }
  const pro = await launchApp({ userDataDir: proDir, env: MACBOOK });
  apps.push(pro);

  const miniRoot = scratchDir("infinitary-home-move-mini-");
  const dataDir = join(miniRoot, "work");
  const miniPort = await claimedPort();
  const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Mac mini", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  let miniHome: Promise<LaunchedApp> | undefined;
  const startMini = () => {
    const started = startHelper({
      dataDir,
      say: () => {},
      retryMs: [50],
      log: () => {},
      appVersion: appVersion(),
      homeAddresses: () => [`127.0.0.1:${miniPort}`],
      homeFolder: join(miniRoot, "home"),
      // The destination reads a disk with a terabyte free, so its room never depends on the runner's own disk.
      homeMoveFree: () => 1024 ** 4,
      startHome: async () => {
        miniHome = launchApp({
          userDataDir: dirname(dataDir),
          env: {
            INFINITARY_DEVICE_NAME: "Mac mini",
            INFINITARY_CONNECTION_LOOPBACK_PORT: String(miniPort),
          },
        });
        void miniHome.then((app) => apps.push(app));
        return true;
      },
    });
    if (!started.ok) throw new Error(started.reason);
    runs.push(started.run);
    return started.run;
  };
  const first = startMini();
  await expect
    .poll(() => first.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");

  const exited = new Promise<void>((resolve) => pro.app.process().once("exit", () => resolve()));
  const ready = await moveNow(pro.page, joined.grant.deviceId);
  const panel = ready.locator("[data-home-move-panel]");
  const copy = panel.locator('li[data-step="copy"]');
  const copied = () =>
    panel
      .getByRole("progressbar")
      .locator('[data-step="copy"] > i')
      .evaluate((fill) => Number.parseFloat((fill as HTMLElement).style.width));

  await test.step("Mac mini stops while the record crosses: the move waits for it, saying so", async () => {
    await expect(copy).toHaveAttribute("data-state", "now", { timeout: 120_000 });
    // Earlier steps read done once the copy runs: none stays current behind it.
    for (const step of ["tasks", "projects", "list"])
      await expect(panel.locator(`li[data-step="${step}"]`)).toHaveAttribute("data-state", "done");
    // Part of the record has crossed, so carrying on is distinct from starting over.
    await expect.poll(copied, { timeout: 120_000 }).toBeGreaterThan(0);
    await first.stop();
    await expect(copy).toHaveAttribute("data-state", "waiting", { timeout: 60_000 });
    await regionShot(ready, test.info().outputPath("home-move-waits.png"));
    await expect(panel.locator('[role="status"]')).toContainText(
      HOME_MOVE_WORDS.waitingInCopy("Mac mini"),
    );
    await expect(ready.getByRole("button", { name: m.settingsDevicesMoveCancel() })).toBeVisible();
    // The release note's hero picture pair (docs/release-notes.md, "Hero pictures").
    await heroShot(pro.app, pro.page, { region: ready, name: "home-move-picks-up" });
  });

  await test.step("Devices opened again while it waits: the panel shows where the move stands", async () => {
    const share = await panel.getByRole("progressbar").getAttribute("aria-valuenow");
    await pro.page.getByRole("tab", { name: "Projects", exact: true }).click();
    await expect(panel).toHaveCount(0);
    await pro.page.getByRole("tab", { name: "Devices", exact: true }).click();
    await selectDevice(pro.page, joined.grant.deviceId);
    await expect(copy).toHaveAttribute("data-state", "waiting");
    expect(
      Number(await panel.getByRole("progressbar").getAttribute("aria-valuenow")),
    ).toBeGreaterThanOrEqual(Number(share));
  });

  await test.step("Mac mini starts again: the copy carries on and the first mate moves there", async () => {
    startMini();
    await exited;
    expect(readHomeNumber(join(miniRoot, "devices"))).toBe(2);
    for (const [file, sha256] of files)
      expect(
        createHash("sha256")
          .update(readFileSync(join(miniRoot, "crewmates", "task-big", "evidence", file)))
          .digest("hex"),
        file,
      ).toBe(sha256);
    // The test ends only once Mac mini's app is up: a launch still under way
    // when the apps close fails outside any test and fails the run.
    if (!miniHome) throw new Error("The work mode never started the first mate.");
    await miniHome;
  });
});

/**
 * Look for space to free (the captain: "when disk space is not enough, i
 * think we should offer to start a crewmate to look into cleanup
 * opportunities"; INF-7293's plan, change 2; docs/devices.md, "The Ready
 * list"). The home is the built app with the mock model provider; the
 * computer that runs work is the work mode in this process, whose disk
 * reads 5 GB free, short of what the move writes. The captain opens the
 * Ready list, reaches Look for space to free under the space line by keys
 * and presses it; the first mate hears the press, and with Computer cleanup
 * off the line offers nothing. Computer cleanup starts off on a new install
 * (docs/runbooks.md, "Built-ins"), so the journey turns it on first.
 *
 * Promised result: the press says the first mate is starting a look there,
 * turns the button off, and the first mate's next request carries the
 * move-space notice with that computer's figures.
 * Data: a scratch home and a joined work mode with a stood-in disk.
 * Completion signal: the mock provider receives the notice.
 * Platform prerequisites: none; it runs on Linux and the Mac.
 * Shared resources: none beyond the work mode's contact with the home.
 */
test("a computer short of space for the move offers Look for space to free, which tells the first mate once, only while Computer cleanup is on", async () => {
  test.setTimeout(240_000);
  const pro = await launchApp({
    userDataDir: scratchDir("infinitary-home-move-look-"),
    env: MACBOOK,
    withMockProvider: true,
  });
  apps.push(pro);
  const miniRoot = scratchDir("infinitary-home-move-look-mini-");
  const dataDir = join(miniRoot, "work");
  const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Mac mini", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    appVersion: appVersion(),
    homeFolder: join(miniRoot, "home"),
    // 5 GB free: less than the 20 GB the move keeps free alone, so the line stands whatever the record weighs.
    homeMoveFree: () => 5 * 1024 ** 3,
    startHome: async () => false,
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  const deviceId = joined.grant.deviceId;
  const ready = pro.page.locator(`[data-home-move="${deviceId}"]`);
  const space = ready.locator('[data-gap="space"]');
  const look = space.getByRole("button", { name: m.settingsDevicesMoveLookForSpace() });
  const openReady = async () => {
    await selectDevice(pro.page, deviceId);
    await pressKey(abilitySwitch(pro.page, deviceId, "runs"), "Space");
    await expect(space).toHaveAttribute("data-level", "blocks", { timeout: 30_000 });
  };

  await test.step("the space line offers Look for space to free, a Tab stop before Not now", async () => {
    await pro.page.evaluate(() => window.infinitary.settings.setRunbook("computer-cleanup", true));
    await openDevices(pro.page);
    await openReady();
    await expect(look).toBeVisible();
    // Not now holds focus; Move now is off while the line blocks, so one Shift+Tab reaches the look.
    const notNow = ready.getByRole("button", { name: m.settingsDevicesMoveNotNow() });
    await pressKey(notNow, "Shift+Tab");
    await expect(look).toBeFocused();
  });

  await test.step("the press says the first mate is starting a look, turns the button off, and the first mate hears the figures", async () => {
    await pressKey(look, "Enter");
    await expect(space.getByRole("status")).toHaveText(
      m.devicesMoveLookStarted({ computer: "Mac mini" }),
    );
    await expect(look).toHaveAttribute("aria-disabled", "true");
    const told = () =>
      (pro.mockProvider?.requestBodies() ?? []).some(
        (body) =>
          body.includes(MOVE_SPACE_ASKED_OPENING) &&
          body.includes(`Mac mini (computer id ${deviceId}): it has 5.0 GB free`),
      );
    await expect.poll(told, { timeout: 30_000 }).toBe(true);
    await regionShot(ready, test.info().outputPath("home-move-look-pressed.png"));
    if (test.info().repeatEachIndex === 0 && process.env.INFINITARY_TASK_EVIDENCE_DIR) {
      await pro.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await heroShot(pro.app, pro.page, { region: ready, name: "move-look-for-space" });
    }
    await pressKey(ready.getByRole("button", { name: m.settingsDevicesMoveNotNow() }), "Enter");
    await expect(ready).toHaveCount(0);
  });

  await test.step("with Computer cleanup off, the same line offers nothing", async () => {
    await pro.page.evaluate(() => window.infinitary.settings.setRunbook("computer-cleanup", false));
    await openReady();
    await expect(look).toHaveCount(0);
    await regionShot(ready, test.info().outputPath("home-move-look-off.png"));
  });
});
