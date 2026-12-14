import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { readHomeNumber } from "../../src/core/devices/homeNumber";
import { JoinedHome } from "../../src/core/devices/joinedHome";
import { joinHome } from "../../src/core/helper/join";
import { SESSION_AGENT_FILE } from "../../src/core/helper/runAgent";
import { HOME_MOVE_WORDS } from "../../src/core/homeMove/words";
import {
  RUN_LAST_STOP,
  RUN_UPDATED_EXIT,
  RUN_WORDS,
  RunStopSchema,
} from "../../src/main/runCommand";
import { COMMAND_NOTICE_WORDS } from "../../src/shared/commandNotice";
import * as m from "../../src/shared/i18n/messages.generated";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { endCommands, run, runEnv } from "./commandRun";
import { BUILDER, openDevices } from "./deviceFixtures";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { appVersion, MACBOOK, moveNow } from "./homeMoveFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { regionShot } from "./pictures";
import { pressKey } from "./windowKeys";
import { writeWorkServiceManager } from "./workFixtures";

const apps: LaunchedApp[] = [];
const runs: HelperRun[] = [];
test.afterEach(async () => {
  for (const run of runs.splice(0)) await run.stop();
  for (const app of apps.splice(0).reverse()) await app.close().catch(() => {});
  endCommands();
});

/**
 * The first mate started by a command, with its window beside it, as a Mac
 * runs it by default (docs/run.md, "The window opened beside it"), and a
 * computer that runs work joined to it, in reach. The command's service
 * manager is a stand-in that writes down what it was asked, and its data
 * folder holds the agent file Start at login keeps while it is off, so a
 * journey reads what the move does to the command's background.
 */
async function commandHome(options: {
  commandEnv?: Record<string, string>;
  windowEnv?: Record<string, string>;
  startHome: (miniRoot: string, dataDir: string, miniPort: number) => Promise<boolean>;
}) {
  const proDir = scratchDir("infinitary-home-move-run-");
  writeFileSync(
    join(proDir, SESSION_AGENT_FILE),
    "the agent Start at login keeps while it is off\n",
  );
  const env = await runEnv(proDir, {
    ...MACBOOK,
    ...options.commandEnv,
  });
  const systemd = process.platform === "linux";
  const manager = writeWorkServiceManager(env.HOME as string, systemd);
  env[systemd ? "INFINITARY_SYSTEMCTL" : "INFINITARY_LAUNCHCTL"] = manager.manager;
  const command = run(env);
  await command.started();
  const beside = await launchApp({
    userDataDir: proDir,
    env: { ...MACBOOK, ...options.windowEnv },
  });
  apps.push(beside);

  const miniRoot = scratchDir("infinitary-home-move-mini-");
  const dataDir = join(miniRoot, "work");
  const miniPort = await claimedPort();
  const invite = await beside.page.evaluate(() =>
    window.infinitary.devices.invite({ kind: "work" }),
  );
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
    homeAddresses: () => [`127.0.0.1:${miniPort}`],
    homeFolder: join(miniRoot, "home"),
    // The destination reads a disk with a terabyte free, so its room never depends on the runner's own disk.
    homeMoveFree: () => 1024 ** 4,
    startHome: () => options.startHome(miniRoot, dataDir, miniPort),
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  const managerAsked = () =>
    existsSync(manager.asked) ? readFileSync(manager.asked, "utf8").trim().split("\n") : [];
  return { proDir, command, beside, joined, run: started.run, miniRoot, miniPort, managerAsked };
}

const windowEnded = (opened: LaunchedApp) =>
  new Promise<void>((resolve) => opened.app.process().once("exit", () => resolve()));

/**
 * The captain's "let me move my home from macbook to mac mini", where the
 * MacBook's first mate is started by a command with its window beside it,
 * as a Mac runs it by default (docs/devices.md, "Every device follows";
 * docs/run.md). Promised result: Move now pressed in that window ends the
 * command for good, forgetting its background so nothing starts it again;
 * the command leaves the window a grant of a Mac of the new home at its
 * next number and starts this computer's work for it; the window starts
 * over and opens as a window of the new home, and the work mode that ran
 * on the new home's computer ends once the first mate took its work over
 * (docs/devices.md, "The work already there"). Data: a scratch home with
 * the agent file Start at login keeps while it is off. Completion signal:
 * the window's Remote control reads in reach of the new home, and the work
 * mode's run ended as stopped.
 * Platform prerequisites: none beyond the command's own (Xvfb on Linux).
 * Shared resources: a loopback port for each launch and the work mode, each claimed.
 */
test("a first mate started by a command moves from the window beside it: the command ends for good, and the window follows as a Mac of the new home", async () => {
  test.setTimeout(300_000);
  let mini: Promise<LaunchedApp> | null = null;
  const home = await commandHome({
    startHome: async (miniRoot, dataDir, miniPort) => {
      mini = launchApp({
        userDataDir: dirname(dataDir),
        env: {
          INFINITARY_DEVICE_NAME: "Mac mini",
          INFINITARY_CONNECTION_LOOPBACK_PORT: String(miniPort),
        },
      });
      void mini.then((app) => apps.push(app));
      return Boolean(miniRoot);
    },
  });
  const { proDir, command, beside } = home;

  await test.step("Move now in the window: the command ends for good and forgets its background", async () => {
    const ended = windowEnded(beside);
    await moveNow(beside.page, home.joined.grant.deviceId);
    expect(await command.exited, command.error()).toBe(0);
    expect(command.lines()).toEqual([RUN_WORDS.started, RUN_WORDS.movedAway, RUN_WORDS.stopped]);
    expect(existsSync(join(proDir, SESSION_AGENT_FILE))).toBe(false);
    // The window beside it starts over once the command has ended.
    await ended;
  });

  await test.step("the command left a Mac of the new home: its grant, its number and its work", async () => {
    expect(readHomeNumber(join(home.miniRoot, "devices"))).toBe(2);
    const kept = new JoinedHome(join(proDir, "joined"), () => {});
    expect(kept.read()?.grant).toMatchObject({ at: `127.0.0.1:${home.miniPort}`, kind: "mac" });
    expect(kept.homeNumber()).toBe(2);
    // This computer's work keeps the same grant and starts in the background.
    const work = new JoinedHome(join(proDir, "work"), () => {});
    expect(work.read()?.grant.deviceId).toBe(kept.read()?.grant.deviceId);
    expect(work.homeNumber()).toBe(2);
    expect(home.managerAsked().join("\n")).toMatch(
      process.platform === "linux" ? /--user .*start/ : /bootstrap/,
    );
    expect(existsSync(join(proDir, "moved-away"))).toBe(true);
  });

  await test.step("the window opens as a window of the new home, and the work mode there ended", async () => {
    if (!mini) throw new Error("The work mode never started the first mate.");
    // The work mode's own run ends once the first mate took its work over.
    let ended: string | undefined;
    void home.run.ended.then((how) => {
      ended = how;
    });
    await mini;
    const again = await launchApp({
      userDataDir: proDir,
      env: MACBOOK,
    });
    apps.push(again);
    await expect(again.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 90_000 },
    );
    await expect.poll(() => ended, { timeout: 90_000 }).toBe("stopped");
    await openDevices(again.page);
    await expect(again.page.locator('[data-device-row="this-mac"]')).toContainText(
      m.settingsDevicesLivesThere(),
    );
  });
});

/**
 * The captain's answer on a destination that never answers: after a long
 * wait, a confirmed Start my first mate here again (docs/devices.md, "A
 * destination that never answers"), here from the window beside a command,
 * whose words pass the move's hold over the local door. Promised result:
 * while the move holds, the window's other changes are refused with the
 * holding words; once the destination has stayed out of reach through the
 * offer's wait, the confirmed start ends the command for its starter to
 * start again, in words of its own and never an update's, and the command
 * started again runs the first mate on its own record at the home number
 * above the move's. Data: the offer's wait shortened to three seconds, as a
 * development run may, a destination that stops as it is told to start the
 * first mate, and a stand-in start entry, which this journey plays by
 * starting the command again. Completion signal: the command started again
 * runs with home number 3 and the window's notice goes.
 * Platform prerequisites: none beyond the command's own (Xvfb on Linux).
 * Shared resources: a loopback port for each launch and the work mode, each claimed.
 */
test("a destination that never answers: Start my first mate here again from the window beside a command starts it here at the next number", async () => {
  test.setTimeout(300_000);
  const startEntry = join(scratchDir("infinitary-home-move-entry-"), "start-entry");
  writeFileSync(startEntry, "a stand-in start entry\n");
  const commandEnv = { INFINITARY_HOME_MOVE_OFFER_MS: "3000" };
  let stopping: HelperRun | null = null;
  const home = await commandHome({
    commandEnv,
    windowEnv: { INFINITARY_RUN_START_ENTRY: startEntry },
    // The destination stops as it is told to start the first mate, and never answers.
    startHome: () => {
      if (stopping) void stopping.stop();
      return new Promise<boolean>(() => {});
    },
  });
  stopping = home.run;
  const { proDir, command, beside } = home;
  const page = beside.page;
  const ready = await moveNow(page, home.joined.grant.deviceId);

  await test.step("while the move holds, the window's other changes are refused with the holding words", async () => {
    await expect(ready.locator('[role="status"]')).toHaveText(
      HOME_MOVE_WORDS.waitingFor("Mac mini"),
      {
        timeout: 120_000,
      },
    );
    const refused = await page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "work" }).then(
        () => "",
        (error: Error) => error.message,
      ),
    );
    expect(refused).toContain(HOME_MOVE_WORDS.holding("Mac mini"));
  });

  await test.step("after the wait, the confirmed Start my first mate here again ends the command in words of its own", async () => {
    const offer = ready.getByRole("button", { name: m.settingsDevicesMoveStartHere() });
    await expect(offer).toBeVisible({ timeout: 60_000 });
    await pressKey(offer, "Enter");
    const keep = ready.getByRole("button", { name: m.settingsDevicesMoveKeepWaiting() });
    await expect(keep).toBeFocused();
    await expect(ready.locator("[data-home-move-sure]")).toBeVisible();
    await regionShot(ready, test.info().outputPath("home-move-start-here.png"));
    await pressKey(keep, "Shift+Tab");
    const confirm = ready.getByRole("button", { name: m.settingsDevicesMoveStartHereConfirm() });
    await expect(confirm).toBeFocused();
    await pressKey(confirm, "Enter");
    expect(await command.exited, command.error()).toBe(RUN_UPDATED_EXIT);
    expect(command.lines()).toEqual([RUN_WORDS.started, ...RUN_WORDS.restart, RUN_WORDS.stopped]);
    expect(
      RunStopSchema.parse(JSON.parse(readFileSync(join(proDir, RUN_LAST_STOP), "utf8"))).reason,
    ).toBe("restart");
    // The window waits for the start entry, saying the command stopped: never that it updates.
    const notice = page.locator("[data-command-stopped]");
    await expect(notice).toHaveAttribute("data-command-stopped", "waiting", { timeout: 60_000 });
    await expect(notice.getByRole("alertdialog")).toHaveAccessibleName(
      COMMAND_NOTICE_WORDS.title({ state: "waiting", ending: "restart" }),
    );
  });

  await test.step("the command started again runs the first mate here, above the move's number", async () => {
    expect(readHomeNumber(join(proDir, "devices"))).toBe(3);
    expect(existsSync(join(proDir, "firstmate.db"))).toBe(true);
    const ended = windowEnded(beside);
    const again = run(await runEnv(proDir, { ...MACBOOK, ...commandEnv }));
    await again.started();
    // The window joins the command started again, or starts over to join it.
    await Promise.race([
      expect(page.locator("[data-command-stopped]")).toHaveCount(0, { timeout: 60_000 }),
      ended,
    ]);
    expect(again.child.exitCode).toBeNull();
    expect(readHomeNumber(join(proDir, "devices"))).toBe(3);
  });
});
