import { execFileSync } from "node:child_process";
import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  randomUUID,
  sign,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { createServer as createTlsServer } from "node:tls";
import { expect, type Page, test } from "@playwright/test";
import { readHomeNumber } from "../../src/core/devices/homeNumber";
import { createKeyIdentity } from "../../src/core/devices/identity";
import { JoinedHome } from "../../src/core/devices/joinedHome";
import { joinHome } from "../../src/core/helper/join";
import { SESSION_AGENT_FILE } from "../../src/core/helper/runAgent";
import { HOME_MOVE_WORDS } from "../../src/core/homeMove/words";
import { MOVE_SPACE_ASKED_OPENING } from "../../src/core/orchestrator/noticeWakes";
import { decisionMessage, type FreshAuthentication } from "../../src/core/secrets/approvals";
import { readSealedSecrets, readStandbyLocks } from "../../src/core/standby/sealedSecrets";
import {
  RUN_LAST_STOP,
  RUN_UPDATED_EXIT,
  RUN_WORDS,
  RunStopSchema,
} from "../../src/main/runCommand";
import { COMMAND_NOTICE_WORDS } from "../../src/shared/commandNotice";
import { parsePairingLink } from "../../src/shared/devices";
import * as m from "../../src/shared/i18n/messages.generated";
import { secretName } from "../../src/shared/secretNames";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_DEVICE_WORDS,
  SECRETS_WORDS,
  secretsNamed,
} from "../../src/shared/secrets";
import { claimedPort } from "../helpers/claimedPort";
import { disposableCustody } from "../helpers/disposableCustody";
import { scratchDir } from "../helpers/scratchDirs";
import { endCommands, run, runEnv } from "./commandRun";
import { BUILDER, openDevices, rowAction, selectDevice } from "./deviceFixtures";
import { cardBody } from "./frames";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { builtAppDir, type LaunchedApp, launchApp } from "./launch";
import { heroShot, regionShot } from "./pictures";
import { launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { shownCard } from "./stack";
import { pressKey, runFromSearch } from "./windowKeys";
import { writeWorkServiceManager } from "./workFixtures";

/**
 * Moving the first mate to another computer while it runs (INF-4207 piece 5,
 * the captain's "let me move my home from macbook to mac mini";
 * docs/devices.md, "Moving the first mate"). The home is the built app on
 * a scratch data folder; the computer that runs work is the work mode in
 * this process, joined to it as another Mac, whose data folder's parent is
 * that computer's app's own. The captain presses Move your first mate here
 * on its row in Settings, Devices, reads the Ready list and presses Move
 * now, by keys. The old home stops and its process ends; the work mode puts
 * the record in place and starts the first mate there, which this journey
 * does by launching the built app on that folder at the address the work
 * mode gave. The old home's window then opens as a window of the new home
 * with no new link, the computer that runs work follows the new home, and
 * the new home keeps the project the old one kept, cloned with its branches.
 *
 * Promised result: the move ends with the new home at number 2 holding the
 * old record, the old home's process ended and its window controlling the
 * new home, and the work computer in reach of the new home.
 * Data: a scratch home with one project repository with a second branch.
 * Completion signal: the window's Remote control reads in reach, and the
 * work mode reads in reach, both of the new home.
 * Platform prerequisites: none beyond git; it runs on Linux and the Mac.
 * Shared resources: two loopback ports this journey claims.
 */

/**
 * The MacBook Pro the first mate moves from. Every computer that joins it
 * stands in for another Mac, so Mac mini reads as a computer of its own, as
 * in the captain's MacBook to Mac mini move, never as another user here.
 */
const MACBOOK = { INFINITARY_DEVICE_NAME: "MacBook Pro", INFINITARY_JOINS_FROM_ANOTHER_MAC: "1" };

const apps: LaunchedApp[] = [];
const runs: HelperRun[] = [];
test.afterEach(async () => {
  for (const run of runs.splice(0)) await run.stop();
  for (const app of apps.splice(0).reverse()) await app.close().catch(() => {});
  endCommands();
});

/** The built app's own version, which the home and the work mode must share for a move. */
function appVersion(): string {
  return JSON.parse(readFileSync(join(builtAppDir(), "package.json"), "utf8")).version;
}

/** A project repository with a second branch, as a home adopts one. */
function projectRepository(): string {
  const path = join(scratchDir("infinitary-home-move-code-"), "website");
  mkdirSync(path, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: path, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(path, "README.md"), "website\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  git("branch", "footer");
  return path;
}

test("the captain moves the live first mate to a computer that runs work: the old home stops and opens as a window of the new one, and the work computer follows", async () => {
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
    // The first mate starts there as the app on that folder, at the address the work mode gave.
    startHome: async () => {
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
    const ask = await rowAction(pro.page, joined.grant.deviceId, "home-move");
    await expect(ask).toHaveText(m.settingsDevicesMoveHere());
    await pressKey(ask, "Enter");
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
    await expect(ready.locator('[role="status"]')).toBeVisible();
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

  await test.step("the old home opens as a window of the new home, and the work computer follows it", async () => {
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
    await expect.poll(() => started.run.state().contact, { timeout: 90_000 }).toBe("in-reach");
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
test("a computer that answers at none of the addresses it would give your devices: the Ready list says so and Move now stays off, and a move goes to the address that answered", async () => {
  test.setTimeout(300_000);
  const proDir = scratchDir("infinitary-home-move-reach-pro-");
  const pro = await launchApp({ userDataDir: proDir, env: MACBOOK });
  apps.push(pro);

  const miniRoot = scratchDir("infinitary-home-move-reach-mini-");
  const dataDir = join(miniRoot, "work");
  const miniPort = await claimedPort();
  const unreachable = `172.31.254.77:${miniPort}`;
  const loopback = `127.0.0.1:${miniPort}`;
  let offered = [unreachable];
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
      void launchApp({
        userDataDir: dirname(dataDir),
        env: {
          INFINITARY_DEVICE_NAME: "Mac mini",
          INFINITARY_CONNECTION_LOOPBACK_PORT: String(miniPort),
        },
      }).then((app) => apps.push(app));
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
    const ask = await rowAction(pro.page, joined.grant.deviceId, "home-move");
    await pressKey(ask, "Enter");
    await expect(ready).toBeVisible();
  };

  await test.step("Mac mini answers at none of its addresses: the Ready list blocks, naming each", async () => {
    await openDevices(pro.page);
    await selectDevice(pro.page, joined.grant.deviceId);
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
    offered = [unreachable, loopback];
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
 * A destination that drops out part way through the copy and comes back
 * (INF-9988's approved plan, part resume-move: a user's 12-hour move failed
 * at 88% when the destination went out of reach; docs/devices.md, "Out of
 * reach before the stop"). The home is the built app with a record of
 * 320 MB that does not compress; Mac mini is the work mode in this process.
 * The captain presses Move now; once the record is crossing, the work mode
 * stops, and later starts again on the same folder.
 *
 * Promised result: the move does not fail while Mac mini is gone: the step
 * line says it waits for Mac mini, and once Mac mini is back the copy
 * carries on and the first mate moves there with every file whole.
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
        void launchApp({
          userDataDir: dirname(dataDir),
          env: {
            INFINITARY_DEVICE_NAME: "Mac mini",
            INFINITARY_CONNECTION_LOOPBACK_PORT: String(miniPort),
          },
        }).then((app) => apps.push(app));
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
  const status = ready.locator('[role="status"]');

  await test.step("Mac mini stops while the record crosses: the move waits for it, saying so", async () => {
    await expect(status).toContainText(HOME_MOVE_WORDS.copying("Mac mini"), { timeout: 120_000 });
    // Part of the record has crossed, so carrying on is distinct from starting over.
    await expect(status).toContainText(/\b[1-9]\d?%/, { timeout: 120_000 });
    await first.stop();
    await expect(status).not.toContainText(HOME_MOVE_WORDS.copying("Mac mini"), {
      timeout: 60_000,
    });
    await regionShot(ready, test.info().outputPath("home-move-waits.png"));
    await expect(status).toContainText(HOME_MOVE_WORDS.waitingInCopy("Mac mini"));
    await expect(ready.getByRole("button", { name: m.settingsDevicesMoveCancel() })).toBeVisible();
    // The release note's hero picture pair (docs/release-notes.md, "Hero pictures").
    await heroShot(pro.app, pro.page, { region: ready, name: "home-move-picks-up" });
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
  });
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

async function moveNow(page: Page, deviceId: string) {
  await openDevices(page);
  await selectDevice(page, deviceId);
  await pressKey(await rowAction(page, deviceId, "home-move"), "Enter");
  const ready = page.locator(`[data-home-move="${deviceId}"]`);
  const now = ready.getByRole("button", { name: m.settingsDevicesMoveNow() });
  await expect(now).toBeEnabled({ timeout: 30_000 });
  await pressKey(now, "Enter");
  await expect(ready.locator('[role="status"]')).toBeVisible();
  return ready;
}

const windowEnded = (opened: LaunchedApp) =>
  new Promise<void>((resolve) => opened.app.process().once("exit", () => resolve()));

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
    await pressKey(await rowAction(pro.page, deviceId, "home-move"), "Enter");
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

/**
 * The captain's "let me move my home from macbook to mac mini", where the
 * MacBook's first mate is started by a command with its window beside it,
 * as a Mac runs it by default (docs/devices.md, "Every device follows";
 * docs/run.md). Promised result: Move now pressed in that window ends the
 * command for good, forgetting its background so nothing starts it again;
 * the command leaves the window a grant of a Mac of the new home at its
 * next number and starts this computer's work for it; the window starts
 * over and opens as a window of the new home, and the computer that runs
 * work follows. Data: a scratch home with the agent file Start at login
 * keeps while it is off. Completion signal: the window's Remote control
 * reads in reach of the new home, and the work mode reads in reach of it.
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

  await test.step("the window opens as a window of the new home, and the work computer follows it", async () => {
    if (!mini) throw new Error("The work mode never started the first mate.");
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
    await expect.poll(() => home.run.state().contact, { timeout: 90_000 }).toBe("in-reach");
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

/**
 * Secrets go along with the move (INF-7294's approved plan, part 1, from the
 * captain's "can we truly not move secrets? that's a huge pain if the user
 * needs to manually move them"; docs/devices.md, "Secrets in a move"). The
 * old home is the built app with stand-in Secrets custody and confirmation,
 * keeping one secret; Mac mini is the work mode in this process with a
 * stand-in lock custody and confirmation of its own, keeping no copy. The
 * captain reads the Ready list, presses Move now and refuses the
 * confirmation here once, then presses it again and confirms. The new home
 * starts on Mac mini's folder with the lock Mac mini made, and runs an
 * approved use with the secret's value. Part 2 of the same plan: a phone
 * the old home enrolled, and the old home's own approval key, cross with
 * them (docs/devices.md, "Approving devices in a move").
 *
 * Promised result: the Ready list says the Secrets and approving devices go
 * once the captain confirms here; a refusal starts no move and leaves Mac
 * mini no lock; after the yes the record carries the values sealed to Mac
 * mini's lock alone, Mac mini asked nobody, the new home sends the value on
 * Allow once with no restore by hand, and a signed Allow from the phone or
 * the old computer passes there while one from a key never enrolled does not.
 * Data: an invented calendar credential; a broker whose transport records
 * what it would send instead of reaching the network.
 * Completion signal: the Ready list's secrets line, Mac mini's lock custody,
 * the new home's sealed file, and the use's completed state there.
 * Platform prerequisites: none beyond git; it runs on Linux and the Mac.
 * Shared resources: two loopback ports this journey claims.
 */
test("Secrets go along: one confirmation on the old home at Move now, and the new home runs an approved use with no restore by hand", async () => {
  test.setTimeout(300_000);
  const TOKEN = "ya29.invented-moved-calendar";
  const SECRET = { ref: "planning-calendar", label: "Planning calendar", environment: "Personal" };
  const proDir = scratchDir("infinitary-home-move-secrets-pro-");
  const approvalKey = () => {
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const key = pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    return { privateKey: pair.privateKey, key };
  };
  const phone = { device: randomUUID(), label: "Pocket phone", ...approvalKey() };
  const own = { device: randomUUID(), ...approvalKey() };
  const pro = await launchSecrets({
    userDataDir: proDir,
    approver: Buffer.from(
      JSON.stringify({
        device: own.device,
        privateKey: own.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
        publicKey: own.key,
      }),
    ),
    env: { ...MACBOOK, INFINITARY_CONNECTION_LOOPBACK_PORT: String(await claimedPort()) },
  });
  apps.push(pro);
  await pro.app.evaluate(
    async (_electron, { secret, value }) => {
      await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.put({
        ...secret,
        value,
        expectedVersion: 0,
        expectedRevision: null,
      });
    },
    { secret: SECRET, value: TOKEN },
  );
  // A sign-in kept as Google's is, in a hidden entry (docs/secrets.md, "App services").
  const signIn = await pro.app.evaluate(async () => {
    const settings = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets;
    return settings.keepHidden({
      label: "Google sign-in",
      value: Buffer.from("1//invented-google-refresh-token"),
    });
  });
  if (!signIn) throw new Error("Secrets kept no sign-in.");
  /**
   * A calendar broker that adds a meeting: not a read, so its card offers
   * Always allow. Both homes register the same one, so a decision saved
   * here would match its uses there.
   */
  const addingBroker = (app: LaunchedApp["app"]) =>
    app.evaluate(async (_electron, ref) => {
      const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
      fixture.core.services.secrets.registerBroker(
        fixture.httpBroker({
          id: "calendar-add",
          label: "Planning calendar",
          resolve: () => ({
            url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
            method: "POST",
            body: JSON.stringify({ summary: "Planning" }),
            credentials: {
              access: {
                ref,
                delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
              },
            },
            operation: "Add a planning meeting",
            read: false,
            result: "The new meeting's id to the trusted owner only",
          }),
          send: async (_url, options) => {
            const probe = fixture.readProbe;
            if (probe) {
              probe.deliveries += 1;
              probe.credentialMatched &&=
                new Headers(options?.headers).get("authorization") ===
                "Bearer ya29.invented-moved-calendar";
            }
            return new Response(JSON.stringify({ id: "meeting-1" }));
          },
        }),
      );
    }, SECRET.ref);
  const brokered = (app: LaunchedApp["app"], id: string, broker: string) =>
    app.evaluate(
      async (_electron, { id, broker }) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.broker(
          { id, reason: "Plan the week", broker, input: { calendar: "primary" } },
          "",
        ),
      { id, broker },
    );
  const useState = (app: LaunchedApp["app"], request: string) =>
    app.evaluate(async (_electron, request) => {
      const view = await (
        globalThis as SecretsJourneyGlobal
      ).secretsJourney.core.services.secrets.view();
      return view.uses.find((one) => one.request === request)?.state;
    }, request);
  // A decision saved here, Always allow on adding a meeting, which never crosses.
  await addingBroker(pro.app);
  const savedHere = await brokered(pro.app, "add-before-move", "calendar-add");
  expect(savedHere.state).toBe("waiting");
  const addTitle = SECRET_APPROVAL_CARD_WORDS.title(
    secretsNamed([secretName([SECRET], SECRET.ref)]),
    null,
  );
  const adding = shownCard(pro.page, addTitle);
  await expect(adding).toBeVisible();
  await runFromSearch(pro.app, pro.page, "focus.card-actions");
  await pressKey(adding.getByRole("button", { name: SECRETS_WORDS.always, exact: true }), "Enter");
  await expect.poll(() => useState(pro.app, savedHere.request)).toBe("completed");
  // The use runs before its Always allow is saved, so its completion does not mean the rule is kept yet.
  await expect
    .poll(() =>
      pro.app.evaluate(
        async () =>
          (await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.view())
            .rules.length,
      ),
    )
    .toBe(1);

  // A phone approves Secrets uses here, enrolled through the code card.
  await pro.app.evaluate(async (_electron, { device, label, key }) => {
    const settings = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets;
    await settings.enroll({ device, label, key });
  }, phone);
  const enrollment = shownCard(pro.page, SECRET_DEVICE_WORDS.enrollTitle(phone.label));
  await expect(enrollment).toBeVisible();
  await runFromSearch(pro.app, pro.page, "focus.card-actions");
  await pressKey(
    enrollment.getByRole("button", { name: SECRET_DEVICE_WORDS.confirm, exact: true }),
    "Enter",
  );
  await expect(enrollment).toHaveCount(0);

  const miniRoot = scratchDir("infinitary-home-move-secrets-mini-");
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
  const lock = disposableCustody();
  let miniConfirmations = 0;
  const authentication: FreshAuthentication = {
    available: async () => true,
    confirm: async () => {
      miniConfirmations += 1;
      return true;
    },
  };
  let mini: Promise<LaunchedApp> | null = null;
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    // The app the harness starts reports its own version, which the work mode must share.
    appVersion: await pro.app.evaluate(({ app }) => app.getVersion()),
    homeAddresses: () => [`127.0.0.1:${miniPort}`],
    homeFolder: join(miniRoot, "home"),
    standbyLock: { custody: lock, authentication },
    // The first mate starts there with Secrets custody of its own and the lock Mac mini made.
    startHome: async () => {
      if (!lock.slots.has("root")) return false;
      mini = launchSecrets({
        userDataDir: dirname(dataDir),
        standbyLock: lock.slots,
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

  const deviceId = joined.grant.deviceId;
  const ready = pro.page.locator(`[data-home-move="${deviceId}"]`);
  const now = ready.getByRole("button", { name: m.settingsDevicesMoveNow() });
  const confirmations = () =>
    pro.app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations);
  await test.step("the Ready list says the Secrets go along once the captain confirms here", async () => {
    await openDevices(pro.page);
    const row = await selectDevice(pro.page, deviceId);
    await pressKey(await rowAction(pro.page, deviceId, "home-move"), "Enter");
    await expect(ready.locator('[data-gap="secrets"]')).toHaveText(
      HOME_MOVE_WORDS.secretsMove("Mac mini", false, "here"),
      { timeout: 30_000 },
    );
    await expect(now).toBeEnabled();
    await pro.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await regionShot(ready, test.info().outputPath("home-move-secrets-ready.png"));
    if (test.info().repeatEachIndex === 0 && process.env.INFINITARY_TASK_EVIDENCE_DIR)
      await heroShot(pro.app, pro.page, {
        region: ready,
        anchors: [row],
        name: "secrets-cross-in-a-move",
      });
  });

  await test.step("a refusal here starts no move, and Mac mini keeps no lock for it", async () => {
    await pro.app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = false;
    });
    const before = await confirmations();
    await pressKey(now, "Enter");
    await expect(ready.locator('[role="alert"]')).toHaveText(HOME_MOVE_WORDS.secretsRefused, {
      timeout: 30_000,
    });
    expect(await confirmations()).toBe(before + 1);
    await regionShot(ready, test.info().outputPath("home-move-secrets-refused.png"));
    expect(lock.slots.size).toBe(0);
    // Nothing crossed: Mac mini holds no record.
    expect(existsSync(join(miniRoot, "firstmate.db"))).toBe(false);
    await expect(now).toBeEnabled();
  });

  const exited = new Promise<void>((resolve) => pro.app.process().once("exit", () => resolve()));
  await test.step("Move now with one yes here: the values cross sealed to Mac mini's lock alone, and nobody there is asked", async () => {
    await pro.app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = true;
    });
    const before = await confirmations();
    await pressKey(now, "Enter");
    await expect(ready.locator('[role="status"]')).toBeVisible();
    await expect.poll(confirmations).toBe(before + 1);
    await exited;
    expect(readHomeNumber(join(miniRoot, "devices"))).toBe(2);
    expect(miniConfirmations).toBe(0);
    expect(lock.slots.has("root")).toBe(true);
    expect(readSealedSecrets(miniRoot)?.keys.map((each) => each.device)).toEqual([deviceId]);
    // The move's lock is never one a copy is sealed to.
    expect(readStandbyLocks(miniRoot).locks).toEqual([]);
  });

  await test.step("the new home runs an approved use with the value, with no restore by hand", async () => {
    if (!mini) throw new Error("The work mode never started the first mate.");
    const { app, page } = await mini;
    await app.evaluate(async (_electron, ref) => {
      const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
      fixture.readProbe = { deliveries: 0, credentialMatched: true };
      fixture.core.services.secrets.registerBroker(
        fixture.httpBroker({
          id: "calendar-after-move",
          label: "Planning calendar",
          resolve: () => ({
            url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
            method: "GET",
            credentials: {
              access: {
                ref,
                delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
              },
            },
            operation: "Read planning meetings",
            read: true,
            result: "Calendar response to the trusted owner only",
          }),
          send: async (_url, options) => {
            const probe = fixture.readProbe;
            if (!probe) throw new Error("No calendar proof was prepared.");
            probe.deliveries += 1;
            probe.credentialMatched &&=
              new Headers(options?.headers).get("authorization") ===
              "Bearer ya29.invented-moved-calendar";
            return new Response(JSON.stringify({ items: [] }));
          },
        }),
      );
    }, SECRET.ref);
    await expect
      .poll(
        () =>
          app.evaluate(async () => {
            const view = await (
              globalThis as SecretsJourneyGlobal
            ).secretsJourney.core.services.secrets.view();
            return view.entries.map((entry) => entry.ref).sort();
          }),
        { timeout: 60_000 },
      )
      // The sign-in's key crossed with the rest, under the reference the integration's record names.
      .toEqual([SECRET.ref, signIn].sort());
    const receipt = await app.evaluate(async () =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.broker(
        {
          id: "after-move",
          reason: "Read the next planning meeting",
          broker: "calendar-after-move",
          input: { calendar: "primary" },
        },
        "",
      ),
    );
    expect(receipt.state).toBe("waiting");
    const section = settingsSection(page, "secrets");
    await runFromSearch(app, page, "settings.secrets");
    await pressKey(
      section.getByRole("button", { name: SECRETS_WORDS.waiting, exact: true }),
      "Enter",
    );
    const title = SECRET_APPROVAL_CARD_WORDS.title(
      secretsNamed([secretName([SECRET], SECRET.ref)]),
      null,
    );
    const card = shownCard(page, title);
    await expect(cardBody(page, title).locator("body")).toBeVisible();
    await runFromSearch(app, page, "focus.card-actions");
    await pressKey(card.getByRole("button", { name: SECRETS_WORDS.once, exact: true }), "Enter");
    await expect
      .poll(() =>
        app.evaluate(async (_electron, request) => {
          const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
          const view = await fixture.core.services.secrets.view();
          return view.uses.find((use) => use.request === request)?.state;
        }, receipt.request),
      )
      .toBe("completed");
    expect(
      await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.readProbe),
    ).toEqual({ deliveries: 1, credentialMatched: true });
  });

  await test.step("the phone and the old computer approve there, and a key never enrolled does not", async () => {
    if (!mini) throw new Error("The work mode never started the first mate.");
    const { app, page } = await mini;
    expect(
      await app.evaluate(async () =>
        (
          await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.view()
        ).devices.map(({ device, label, generation }) => ({ device, label, generation })),
      ),
    ).toEqual([
      { device: phone.device, label: phone.label, generation: 1 },
      { device: own.device, label: MACBOOK.INFINITARY_DEVICE_NAME, generation: 1 },
    ]);
    await runFromSearch(app, page, "settings.secrets");
    await secretsArea(page, "phone");
    const approving = settingsSection(page, "secrets").locator(
      'details[data-secrets-area="phone"]',
    );
    await expect(approving).toContainText(phone.label);
    await expect(approving).toContainText(MACBOOK.INFINITARY_DEVICE_NAME);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await regionShot(approving, test.info().outputPath("home-move-approving-devices.png"));
    if (test.info().repeatEachIndex === 0 && process.env.INFINITARY_TASK_EVIDENCE_DIR)
      await heroShot(app, page, { region: approving, name: "approvals-carry-in-a-move" });
    /** A device's signed Allow on one waiting use, as a phone sends it. */
    const allow = async (request: string, device: string, privateKey: KeyObject) => {
      const approvals = await app.evaluate(
        async (_electron, device) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.approvals(
            device,
          ),
        phone.device,
      );
      const waiting = approvals.waiting.find((one) => one.request === request);
      if (!waiting?.nonce || !approvals.home) throw new Error("No challenge for the phone.");
      const fields = { ...waiting, nonce: waiting.nonce, home: approvals.home, device };
      const signature = sign("sha256", Buffer.from(decisionMessage({ ...fields, generation: 1 })), {
        key: privateKey,
        dsaEncoding: "der",
      }).toString("base64");
      const decision = { kind: "allow" as const, request, device, generation: 1 };
      return app.evaluate(
        async (_electron, input) =>
          (
            await (
              globalThis as SecretsJourneyGlobal
            ).secretsJourney.core.services.secrets.decideRemotely(input)
          ).state,
        { ...decision, nonce: fields.nonce, signature },
      );
    };
    const completed = (request: string) =>
      expect.poll(() => useState(app, request)).toBe("completed");
    // The decision saved on the old home stayed there: the same use waits here.
    await addingBroker(app);
    const added = await brokered(app, "phone-after-move", "calendar-add");
    expect(added.state).toBe("waiting");
    const byPhone = added.request;
    expect(await allow(byPhone, phone.device, approvalKey().privateKey)).toBe("waiting");
    expect(await allow(byPhone, randomUUID(), phone.privateKey)).toBe("waiting");
    expect(["executing", "completed"]).toContain(
      await allow(byPhone, phone.device, phone.privateKey),
    );
    await completed(byPhone);
    const byOldMac = (await brokered(app, "old-mac-after-move", "calendar-after-move")).request;
    expect(["executing", "completed"]).toContain(await allow(byOldMac, own.device, own.privateKey));
    await completed(byOldMac);
    expect(
      await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.readProbe),
    ).toEqual({ deliveries: 3, credentialMatched: true });
  });
});
