import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import batchesManifest from "../../resources/runbooks/batches/panel/manifest.json" with {
  type: "json",
};
import { JoinedHome } from "../../src/core/devices/joinedHome";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import { ACTIONS } from "../../src/shared/actions";
import { englishOf, said } from "../../src/shared/i18n/said";
import { DEFAULT_USAGE_UNIT } from "../../src/shared/usage";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { panelBody } from "./frames";
import { seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { APP_CATALOG_PROMPT_MARKER } from "./mockProvider";
import { seedPersonalWorkspace } from "./personalFixtures";
import { windowShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { readSavedData } from "./savedData";
import { clickInBody } from "./stack";

/**
 * The captain's pick on the Settings parity review (add-window-target): the
 * first mate changes a window's own setting at the Mac the captain names. A
 * second app controls the first mate's app here (docs/view.md, "What the
 * first mate asks of a window"); asked for that Mac by name, the first mate
 * changes that window's usage unit and key reminder, and leaves its own
 * computer's alone; asked with no computer named, it changes its own window's
 * key reminder and leaves the other's alone. Each change leaves one Activity
 * line naming the computer.
 */

const operations = async (page: Page) =>
  (await page.evaluate(() => window.infinitary.tasks.board())).tasks
    .filter((task) => task.kind === "operation")
    .map((task) => task.title);
const usageUnit = async (page: Page) =>
  (await page.evaluate(() => window.infinitary.settings.getAppearance())).usageUnit ??
  DEFAULT_USAGE_UNIT;
const reminders = async (page: Page) =>
  (await page.evaluate(() => window.infinitary.keyboard.reminders())).on;
/** The first mate's computer's saved usage unit, read-only while its core runs. */
const savedHomeUnit = (userDataDir: string) =>
  readSavedData(userDataDir, (db) => {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'appearance'").get() as
      | { value: string }
      | undefined;
    return (row ? JSON.parse(row.value).usageUnit : undefined) ?? DEFAULT_USAGE_UNIT;
  });
/** A Mac's own look while it controls the first mate's, as it saved it. */
const savedViewUnit = (userDataDir: string) =>
  new JoinedHome(join(userDataDir, "joined"), () => {}).look()?.appearance.usageUnit ??
  DEFAULT_USAGE_UNIT;
/** A window's saved key reminder; a file never written means on. */
const savedReminders = (userDataDir: string) => {
  const file = join(userDataDir, "key-reminders.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).on !== false : true;
};

test("the first mate changes the named Mac's own usage unit and key reminder at its window, and its own at its own", async () => {
  test.setTimeout(180_000);
  const opened: LaunchedApp[] = [];
  try {
    const home = await launchApp({
      withMockProvider: true,
      env: { INFINITARY_DEVICE_NAME: "MacBook Pro" },
    });
    opened.push(home);
    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    const studio = await launchApp({ env: { INFINITARY_DEVICE_NAME: "Studio" } });
    opened.push(studio);
    // Joining starts the window over, so its answer may never return to this page.
    await studio.page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    await expect(studio.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    const ask = (change: Record<string, unknown>) =>
      askFirstmate(home.page, APP_CATALOG_PROMPT_MARKER + JSON.stringify(change));

    await test.step("the usage unit changes on Studio alone, with one line naming it", async () => {
      expect(await usageUnit(studio.page)).not.toBe("tokens");
      const homeUnit = await usageUnit(home.page);
      const before = await operations(home.page);
      await ask({ action: "usage-unit", value: { unit: "tokens" }, computer: "Studio" });
      await expect.poll(() => usageUnit(studio.page)).toBe("tokens");
      await expect.poll(() => savedViewUnit(studio.userDataDir)).toBe("tokens");
      expect(await usageUnit(home.page)).toBe(homeUnit);
      expect(savedHomeUnit(home.userDataDir)).toBe(homeUnit);
      const line = `${ACTIONS["usage-unit"].done({ unit: "tokens" })} on Studio`;
      await expect
        .poll(async () => (await operations(home.page)).filter((title) => !before.includes(title)))
        .toEqual([line]);
      await windowShot(studio.page, test.info().outputPath("evidence", "studio-usage-unit.png"));
    });

    await test.step("the key reminder turns off on Studio alone, then on this computer alone", async () => {
      const witness = async (studioOn: boolean, homeOn: boolean) => {
        await expect.poll(() => reminders(studio.page)).toBe(studioOn);
        await expect.poll(() => savedReminders(studio.userDataDir)).toBe(studioOn);
        await expect.poll(() => reminders(home.page)).toBe(homeOn);
        await expect.poll(() => savedReminders(home.userDataDir)).toBe(homeOn);
      };
      await witness(true, true);
      const before = await operations(home.page);
      await ask({ action: "key-reminders", value: { on: false }, computer: "Studio" });
      await witness(false, true);
      // Studio on again, so a request for this computer alone that also reached Studio shows.
      await ask({ action: "key-reminders", value: { on: true }, computer: "Studio" });
      await witness(true, true);
      await ask({ action: "key-reminders", value: { on: false } });
      await witness(true, false);
      const off = ACTIONS["key-reminders"].done({ on: false });
      const on = ACTIONS["key-reminders"].done({ on: true });
      await expect
        .poll(async () =>
          (await operations(home.page)).filter((title) => !before.includes(title)).sort(),
        )
        .toEqual([`${off} on Studio`, `${off} on this computer`, `${on} on Studio`].sort());
      await windowShot(home.page, test.info().outputPath("evidence", "home-activity.png"));
    });
  } finally {
    for (const app of opened.reverse()) await app.close();
  }
});

const BATCHES = "batches-panel";
const REPO = "repo-meterlab";
const LOOK = "look";
const LOOK_FIXTURE = join(process.cwd(), "tests", "fixtures", "panel-settings", LOOK);

/**
 * A first mate's computer with a batched project whose change waits in line
 * for its next batch, a 3-hour gap after the last one keeping it there, and
 * the look fixture as one of the captain's own panels; launched against a
 * disposable GitHub. The waiting change is a real commit on its own branch
 * with the captain's kept approval, as a batch's line carries it.
 */
async function launchBatchedHome(): Promise<{
  home: LaunchedApp;
  github: Awaited<ReturnType<typeof startGitHubStub>>;
}> {
  const userDataDir = scratchDir("infinitary-paired-panel-home-");
  const { repoDir, branchHead } = seedRepo(userDataDir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" });
  const title = "fix(parser): read dates with a time zone";
  git("checkout", "--quiet", "-b", "inf/parser", "main");
  writeFileSync(join(repoDir, "parser.txt"), `${title}\n`);
  git("add", "parser.txt");
  git("commit", "--quiet", "-m", title);
  git("checkout", "--quiet", "main");
  const head = branchHead("inf/parser");
  const github = await startGitHubStub();
  github.headOf((branch) => branchHead(branch));
  seedGitHubSignIn(userDataDir);
  seedPersonalWorkspace(userDataDir, LOOK_FIXTURE, LOOK);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: REPO,
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  db.prepare("UPDATE repos SET batch_gap_minutes = 180 WHERE id = ?").run(REPO);
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const now = Date.now();
  seedTask(tasks, {
    id: "t-parser",
    title,
    repoId: REPO,
    repoDir,
    branch: "inf/parser",
    status: "idle",
    startPolicy: "on-request",
  });
  seedDelivery(tasks, "t-parser", {
    mergeAuthorization: {
      version: 1,
      id: "approval-parser",
      generation: 1,
      issuer: "captain",
      at: now - 60 * 60_000,
      card: { id: "card-parser", offerId: "offer-parser", actionId: "merge" },
      target: {
        repoId: REPO,
        host: "github.com",
        owner: "o",
        name: "meterlab",
        branch: "inf/parser",
        delivery: "direct-pr",
        method: "squash",
      },
      approvedHead: head,
      lineage: [],
      proceedWithOpen: false,
      status: "standing",
    },
  });
  new RepoRegistry(db, userDataDir).recordBatch(REPO, {
    line: [
      {
        taskId: "t-parser",
        branch: "inf/parser",
        head,
        title,
        body: "",
        at: now - 60 * 60_000,
      },
    ],
    formed: now - 41 * 60_000,
    receipts: [],
    leftOut: [],
  });
  db.close();
  const home = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { ...github.env, INFINITARY_DEVICE_NAME: "MacBook Pro" },
  });
  return { home, github };
}

/** Since when the home's own record says new batches of the project are paused, or null. */
const homePaused = async (page: Page) =>
  (await page.evaluate(() => window.infinitary.repos.list())).find((repo) => repo.id === REPO)
    ?.batch?.paused?.at ?? null;

// The captain asked why the Batches panel on another device shows no Start or Pause buttons, and
// approved the plan's part 1 (panel setting changes from another computer's window): Pause and
// Resume in the Batches panel of a Mac that controls the first mate's change the first mate's
// batch record and Activity names the panel; and, as the captain answered for a window's own
// setting ("That computer's own look changes"), the look fixture's Light press changes that Mac's
// own theme, leaves the first mate's computer's alone, and Activity names the panel and Studio.
test("a Mac that controls the first mate's changes the settings its panels were granted", async () => {
  test.setTimeout(240_000);
  const opened: LaunchedApp[] = [];
  const { home, github } = await launchBatchedHome();
  opened.push(home);
  try {
    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    const studio = await launchApp({ env: { INFINITARY_DEVICE_NAME: "Studio" } });
    opened.push(studio);
    // Joining starts the window over, so its answer may never return to this page.
    await studio.page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    await expect(studio.page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    await resizeWindow(studio.app, studio.page, { width: 1400, height: 900 });

    await test.step("Pause and Resume in Studio's Batches panel change the first mate's batches, and Activity names the panel", async () => {
      const panel = studio.page.locator(`[data-side-panel="${BATCHES}"]`);
      await expect(panel).toBeAttached({ timeout: 30_000 });
      if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
        await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
      const body = panelBody(studio.page, BATCHES);
      const at = (stop: string) => body.locator(`[data-batches-stop="${stop}:${REPO}"]`);
      await expect(body.getByText("1 change waiting")).toBeVisible({ timeout: 30_000 });
      await expect(at("start-now")).toBeVisible();
      await expect(at("pause")).toBeVisible();
      await windowShot(studio.page, test.info().outputPath("evidence", "studio-batches.png"));
      expect(await homePaused(home.page)).toBeNull();
      const pressedAt = Date.now();
      // Chromium can drop native pointer input in a window behind another (docs/testing.md,
      // "The lint"), and here two windows are open; the captain's focus is in the frame either way.
      await clickInBody(at("pause"));
      await expect.poll(() => homePaused(home.page)).not.toBeNull();
      await expect(body.locator("[data-batches-paused]")).toBeVisible();
      await windowShot(
        studio.page,
        test.info().outputPath("evidence", "studio-batches-paused.png"),
      );
      const named = englishOf(
        said("feedCaptainSetInPanel", { text: "", panel: batchesManifest.title }),
      );
      await expect
        .poll(async () =>
          (await home.page.evaluate(() => window.infinitary.feed.recent()))
            .filter((line) => line.at >= pressedAt)
            .some((line) => line.text.startsWith(named)),
        )
        .toBe(true);
      await clickInBody(at("resume"));
      await expect.poll(() => homePaused(home.page)).toBeNull();
      await expect(body.locator("[data-batches-paused]")).toHaveCount(0);
    });

    await test.step("Light in Studio's look panel changes Studio's own theme, leaves the first mate's, and Activity names Studio", async () => {
      const appearance = (page: Page) =>
        page.evaluate(() => window.infinitary.settings.getAppearance());
      const homeTheme = (await appearance(home.page)).theme;
      expect((await appearance(studio.page)).theme).not.toBe("light");
      const look = panelBody(studio.page, LOOK).locator("[data-fixture-look]");
      const pressedAt = Date.now();
      await clickInBody(look.locator("[data-look-light]"));
      await expect(look.locator('[data-look-said="light"]')).toHaveText("changed");
      await expect.poll(async () => (await appearance(studio.page)).theme).toBe("light");
      expect((await appearance(home.page)).theme).toBe(homeTheme);
      // As the first mate's change of a window's own setting does, the line names that computer.
      const named = englishOf(said("feedCaptainSetInPanel", { text: "", panel: "Look" }));
      await expect
        .poll(async () =>
          (await home.page.evaluate(() => window.infinitary.feed.recent()))
            .filter((line) => line.at >= pressedAt)
            .some((line) => line.text.startsWith(named) && line.text.includes("Studio")),
        )
        .toBe(true);
      await windowShot(studio.page, test.info().outputPath("evidence", "studio-look-light.png"));
    });
  } finally {
    for (const app of opened.reverse()) await app.close();
    await github.close();
  }
});
