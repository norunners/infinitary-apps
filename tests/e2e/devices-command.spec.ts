import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeInstalled } from "@core/helper/background";
import { joinHome } from "@core/helper/join";
import { catalogRefreshesSettled } from "@core/pi/modelRuntime";
import { expect, test } from "@playwright/test";
import { WORK_UPDATE_SINCE } from "@shared/contractFeatures";
import {
  type DeviceView,
  deviceJoinedLine,
  deviceLabel,
  deviceWords,
  PAIRING_LINK_PREFIX,
  parsePairingLink,
} from "@shared/devices";
import { deviceUpdateBody, deviceUpdateCardId, deviceUpdateTitle } from "@shared/deviceUpdateNudge";
import * as m from "@shared/i18n/messages.generated";
import { remoteLoginWords } from "@shared/remoteLogin";
import {
  DEVICE_ROW_WORDS,
  deviceState,
  deviceSummary,
  PANEL_WORDS,
  removeLines,
  SEEN_WORDS,
} from "../../src/renderer/src/settings/devicesWords";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import {
  ask,
  BUILDER,
  expectPanelRevealed,
  linkInTab,
  moveThisMac,
  openDevices,
  reachDot,
  rowAction,
  scrollToAdd,
  selectDevice,
  workRuns,
} from "./deviceFixtures";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { type LaunchedApp, launchApp } from "./launch";
import { addedProjects } from "./projects";
import { feedLine, feedLineOf } from "./rails";
import { pressKey } from "./windowKeys";

/**
 * Computers a command adds (docs/devices.md, "Adding a computer by a command"):
 * another user on this Mac joins with a command made from the first mate's
 * card, one comes back after this Mac's address changes, and one on another
 * version is updated by itself or gets a new command.
 */

function projectWithOrigin(): string {
  const root = scratchDir("infinitary-e2e-computer-project-");
  const origin = join(root, "origin.git");
  const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const website = join(root, "website");
  git(root, ["clone", "--quiet", origin, website]);
  writeFileSync(join(website, "README.md"), "# website\n");
  git(website, ["add", "-A"]);
  git(website, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  git(website, ["push", "--quiet", "origin", "HEAD:main"]);
  return website;
}

test("another user on this Mac joins with a command made from Firstmate's card, Devices lists what it runs, and Remove takes it off", async () => {
  process.env.PI_OFFLINE = "1";
  const app: LaunchedApp = await launchApp({ withMockProvider: true });
  const runs: HelperRun[] = [];
  try {
    const { page } = app;
    const dataDir = scratchDir("infinitary-e2e-builder-");
    const run = () => {
      const started = startHelper({ dataDir, say: () => {}, retryMs: [50], log: () => {} });
      if (!started.ok) throw new Error(started.reason);
      runs.push(started.run);
      return started.run;
    };

    await ask(page, "device-invite", { how: "another-user" });
    const make = page.getByRole("button", { name: "Make the command", exact: true });
    await expect(make).toBeVisible();
    await waitForFirstmateIdle(page);
    await make.click();
    const panel = page.locator('[data-panel-state="open"][data-panel-holds="command"]');
    await expect(panel).toContainText(PANEL_WORDS["user-command"].say[0]);
    const command = (await linkInTab(page).textContent()) ?? "";
    expect(command).toContain("'work' 'join' '");
    const link = command.slice(command.indexOf(PAIRING_LINK_PREFIX), command.lastIndexOf("'"));
    expect(parsePairingLink(link).kind).toBe("work");
    expect(JSON.stringify(await page.evaluate(() => window.infinitary.cards.list()))).not.toContain(
      PAIRING_LINK_PREFIX,
    );

    const joined = await joinHome({
      text: link,
      dataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: { name: "MacBook Pro", user: BUILDER },
      timeoutMs: 5_000,
    });
    if (!joined.ok) throw new Error(joined.reason);
    const deviceId = joined.grant.deviceId;
    const builder: DeviceView = {
      id: deviceId,
      kind: "work",
      name: "MacBook Pro",
      pairedAt: 0,
      user: "builder",
      onThisMac: true,
    };
    const set = deviceJoinedLine({
      name: "MacBook Pro",
      kind: "work",
      user: "builder",
      onThisMac: true,
    });
    await expect(page.locator('[data-panel-state="joined"]')).toContainText(set);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    const helper = run();
    await expect
      .poll(() => helper.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");

    const row = await selectDevice(page, deviceId);
    await expect(row).toContainText(deviceLabel(builder));
    await expect(reachDot(row)).toHaveAttribute("data-tone", "ok");
    await expect(row).toContainText(DEVICE_ROW_WORDS.runsNoProject);
    await expect(row).toContainText(deviceState({ ...builder, inReach: true }).text);
    const { repo } = await page.evaluate(
      (path) => window.infinitary.repos.setup({ kind: "adopt", path }),
      projectWithOrigin(),
    );
    await page.evaluate(([id, device]) => window.infinitary.devices.runsOn(id, device), [
      repo.id,
      deviceId,
    ] as const);
    const runsWebsite = deviceSummary({ ...builder, runs: [repo.name] }, undefined);
    await expect(row).toContainText(runsWebsite);

    await helper.stop();
    await expect(row.locator("[data-device-status]")).toContainText(SEEN_WORDS.since);
    await expect(row).toHaveAttribute("data-device-acts", /\bremove\b/);
    await (await rowAction(page, deviceId, "remove")).click();
    const question = page.locator(`[data-device-removing="${deviceId}"]`);
    await expect(question).toContainText(removeLines({ ...builder, inReach: false })[0]);
    await question.getByRole("button", { name: "Remove when it is back", exact: true }).click();
    const removal = row.locator('[data-notice="removal"]');
    await expect(removal).toContainText(m.settingsDevicesRemovedWhenBackLine());
    await expect(row).not.toHaveAttribute("data-device-acts", /\bremove\b/);
    await removal.getByRole("button", { name: "Keep it", exact: true }).click();
    await expect(removal).toHaveCount(0);
    await expect(row).toHaveAttribute("data-device-acts", /\bremove\b/);

    await scrollToAdd(page);
    await page.locator('[data-device-add="user"]').click();
    await expectPanelRevealed(
      page,
      page.getByRole("button", { name: PANEL_WORDS["user-command"].copy, exact: true }),
      false,
    );
    const next = (await linkInTab(page).textContent()) ?? "";
    const found = await joinHome({
      text: next.slice(next.indexOf(PAIRING_LINK_PREFIX), next.lastIndexOf("'")),
      dataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: { name: "MacBook Pro", user: BUILDER },
      timeoutMs: 5_000,
    });
    expect(found).toMatchObject({ ok: true, again: true, grant: { deviceId } });
    await expect(page.locator('[data-panel-state="joined"]')).toContainText(
      deviceJoinedLine({
        name: "MacBook Pro",
        kind: "work",
        user: "builder",
        onThisMac: true,
        again: true,
      }),
    );
    await page.getByRole("button", { name: "Done", exact: true }).click();
    expect(
      (await page.evaluate(() => window.infinitary.devices.list())).map(({ id }) => id),
    ).toEqual([deviceId]);
    await expect(row).toContainText(runsWebsite);

    const again = run();
    await expect
      .poll(() => again.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");
    await expect(reachDot(row)).toHaveAttribute("data-tone", "ok");
    await (await rowAction(page, deviceId, "remove")).click();
    await expect(question).toContainText(removeLines({ ...builder, inReach: true })[0]);
    await question.getByRole("button", { name: "Remove", exact: true }).click();
    expect(await again.ended).toBe("removed");
    await expect(row).toHaveCount(0);
    expect((await addedProjects(page))[0]?.runsOn).toBeNull();
    await page.keyboard.press("Escape");
    await expect(
      feedLine(
        page,
        deviceWords.removed({
          id: deviceId,
          kind: "work",
          name: "MacBook Pro",
          pairedAt: 0,
          user: "builder",
          onThisMac: true,
          runs: ["website"],
        }),
      ),
    ).toBeVisible();
  } finally {
    await Promise.all(runs.map((each) => each.stop()));
    await catalogRefreshesSettled();
    await app.close();
  }
});

test("this Mac's address changes: a computer added by a command says how it comes back, and a new command brings it back as the same computer", async () => {
  process.env.PI_OFFLINE = "1";
  let app: LaunchedApp = await launchApp({ withMockProvider: true });
  const runs: HelperRun[] = [];
  const dataDir = scratchDir("infinitary-e2e-builder-");
  const run = workRuns(runs, dataDir);
  const runCommand = async (command: string) =>
    joinHome({
      text: command.slice(command.indexOf(PAIRING_LINK_PREFIX), command.lastIndexOf("'")),
      dataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: { name: "MacBook Pro", user: BUILDER },
      timeoutMs: 5_000,
    });
  try {
    await openDevices(app.page);
    await app.page.locator('[data-device-add="user"]').click();
    const joined = await runCommand((await linkInTab(app.page).textContent()) ?? "");
    if (!joined.ok) throw new Error(joined.reason);
    const deviceId = joined.grant.deviceId;
    await app.page.getByRole("button", { name: "Done", exact: true }).click();
    const first = run();
    await expect
      .poll(() => first.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");
    const { repo } = await app.page.evaluate(
      (path) => window.infinitary.repos.setup({ kind: "adopt", path }),
      projectWithOrigin(),
    );
    await app.page.evaluate(([id, device]) => window.infinitary.devices.runsOn(id, device), [
      repo.id,
      deviceId,
    ] as const);
    await first.stop();

    app = await moveThisMac(app);
    const { page } = app;
    await openDevices(page);
    const row = await selectDevice(page, deviceId);
    await expect(row.locator("[data-device-stranded]")).toBeVisible();
    const make = row.getByRole("button", { name: "Make a command", exact: true });
    await pressKey(make, "Enter");
    const panel = page.locator('[data-panel-state="open"][data-panel-holds="command"]');
    await expect(panel).toContainText(PANEL_WORDS["user-command"].say[0]);

    const found = await runCommand((await linkInTab(page).textContent()) ?? "");
    expect(found).toMatchObject({ ok: true, again: true, grant: { deviceId } });
    await expect(page.locator('[data-panel-state="joined"]')).toContainText(
      deviceJoinedLine({
        name: "MacBook Pro",
        kind: "work",
        user: "builder",
        onThisMac: true,
        again: true,
      }),
    );
    await page.getByRole("button", { name: "Done", exact: true }).click();
    const back = run();
    await expect
      .poll(() => back.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");
    await expect(reachDot(row)).toHaveAttribute("data-tone", "ok");
    await expect(row.locator("[data-device-stranded]")).toHaveCount(0);
    expect(
      (await page.evaluate(() => window.infinitary.devices.list())).map(({ id }) => id),
    ).toEqual([deviceId]);
    expect((await addedProjects(page))[0]?.runsOn).toBe(deviceId);
  } finally {
    await Promise.all(runs.map((each) => each.stop()));
    await catalogRefreshesSettled();
    await app.close();
    await app.mockProvider?.close();
  }
});

test("a computer on another version of Firstmate: the app brings an older one to this Mac's version by itself, with no card, and Devices offers one too old the command", async () => {
  process.env.PI_OFFLINE = "1";
  const app: LaunchedApp = await launchApp({ withMockProvider: true });
  const runs: HelperRun[] = [];
  try {
    const { page } = app;
    const thisVersion = await app.app.evaluate(({ app: electron }) => electron.getVersion());
    const dataDir = scratchDir("infinitary-e2e-older-");
    const run = (versions: { appVersion: string; protocolVersion?: string }) => {
      const started = startHelper({
        dataDir,
        say: () => {},
        retryMs: [50],
        log: () => {},
        ...versions,
      });
      if (!started.ok) throw new Error(started.reason);
      runs.push(started.run);
      return started.run;
    };

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Devices", exact: true }).click();
    await page.locator('[data-device-add="user"]').click();
    const command = (await linkInTab(page).textContent()) ?? "";
    const joined = await joinHome({
      text: command.slice(command.indexOf(PAIRING_LINK_PREFIX), command.lastIndexOf("'")),
      dataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: { name: "MacBook Pro", user: BUILDER },
      timeoutMs: 5_000,
    });
    if (!joined.ok) throw new Error(joined.reason);
    const deviceId = joined.grant.deviceId;
    const builder = { name: "MacBook Pro", user: "builder", onThisMac: true };
    await page.getByRole("button", { name: "Done", exact: true }).click();
    // What its join set up: the background that starts its run, from this Mac's own app.
    writeInstalled(dataDir, {
      service: {
        label: "com.kunchenguid.firstmate3000.dev.work",
        file: join(dataDir, "agent.plist"),
      },
      app: null,
    });

    // Its run is on an older Firstmate: the app updates it by itself as it
    // connects, with no card to click. It starts again on this Mac's version,
    // as its background does, and its row follows the update as it goes.
    const oldApp = "0.0.1";
    const row = await selectDevice(page, deviceId);
    const nudgeId = deviceUpdateCardId(deviceId);
    const nudge = async () =>
      (await page.evaluate(() => window.infinitary.cards.list())).filter(
        (card) => card.id === nudgeId,
      );
    const older = run({ appVersion: oldApp });
    await expect(row).toContainText(remoteLoginWords.startingRow(deviceLabel(builder)));
    expect(await older.ended).toBe("updated");
    run({ appVersion: thisVersion });
    await expect(row).not.toHaveAttribute("data-other-version", /.+/);
    await expect(reachDot(row)).toHaveAttribute("data-tone", "ok");
    // Its Match button, named as the row names it (`settingsDevicesMatchNamed`),
    // is gone on the same version; it comes back below for one too old.
    const update = row.getByRole("button", {
      name: m.settingsDevicesMatchNamed({ device: deviceLabel(builder) }),
      exact: true,
    });
    await expect(update).toHaveCount(0);
    const devices = await page.evaluate(() => window.infinitary.devices.list());
    expect(devices.find((device) => device.id === deviceId)?.otherVersion).toBeUndefined();
    expect(await nudge()).toEqual([]);

    // Too old to take the update order: it takes no new work, and Update
    // makes the command that updates it there. Its contract is the minor
    // just before the update order's.
    await runs.at(-1)?.stop();
    const [updateMajor, updateMinor] = WORK_UPDATE_SINCE.split(".").map(Number);
    const tooOld = `${updateMajor}.${Number(updateMinor) - 1}.0`;
    run({ appVersion: oldApp, protocolVersion: tooOld });
    const other = { app: oldApp, than: "older", takesWork: false, updateBy: "command" } as const;
    await expect(row).toHaveAttribute("data-other-version", "no-work");
    await expect(row).toContainText(deviceWords.otherVersion(other));
    await expect(row).toContainText(DEVICE_ROW_WORDS.noNewWork);
    // Nothing here can update it alone, so the app raises one card for it,
    // naming both versions.
    await expect.poll(async () => (await nudge()).length).toBe(1);
    const facts = { ...builder, deviceId, other, homeApp: thisVersion };
    expect((await nudge())[0]?.title).toBe(deviceUpdateTitle(facts));
    expect((await nudge())[0]?.body).toBe(deviceUpdateBody(facts));
    await pressKey(update, "Enter");
    await expect(
      page.locator('[data-panel-state="open"][data-panel-holds="command"]'),
    ).toContainText(PANEL_WORDS["user-command"].say[0]);

    await page.keyboard.press("Escape");
    const said = (stage: "updating" | "done", text: string) =>
      feedLineOf(page, {
        type: "device_update",
        deviceId,
        name: deviceLabel(builder),
        stage,
        text,
        tone: "info",
      });
    await expect(said("updating", remoteLoginWords.updating(builder))).toBeVisible();
    await expect(said("done", remoteLoginWords.updated(builder, "running"))).toBeVisible();
  } finally {
    await Promise.all(runs.map((each) => each.stop()));
    await catalogRefreshesSettled();
    await app.close();
  }
});
