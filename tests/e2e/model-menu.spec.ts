/**
 * The record's model menu (docs/task-record.md, "The model menu"). The
 * task's goal: the Model value opens a menu for started work, and so does
 * `task.switch-model`; it lists Premium, Hard, Normal and Simple, each
 * opening Auto, naming the app's pick, then each model placed there, the
 * running one tagged Running and one that cannot take the task dimmed with
 * why; the arrows walk it and Esc goes back to the trigger. A pick asks the
 * switch as the captain: while it waits the Model value and the Difficulty
 * badge read running → pick, with the footer's waiting line, and Auto asks
 * for its level. Review findings: a pick of the checked item changes
 * nothing; a choice that lands on the running model is kept with no switch;
 * the submenu stays inside the smallest window.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { switchAskedLine } from "../../src/core/orchestrator/taskMoves";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import * as m from "../../src/shared/i18n/messages.generated";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { nextFrame, waitForFirstmateIdle } from "./crew";
import { type LaunchedApp, launchApp } from "./launch";
import { minimumWindowSize, resizeWindow, settled } from "./layout";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { windowShot } from "./pictures";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { atRest, expandDock, nowRow, recordCard, recordFrame, recordTab } from "./rails";
import { HELD_MOVE_TURN_MARKER, heldMoveTurn } from "./scenarios/heldMoveTurn";
import { starterFor } from "./starters";
import { pressKey, pressWindowKey, runFromSearch, typeInto } from "./windowKeys";

const GROK = starterFor("xai", "medium");
// Two more models the stand-in catalog below offers beside the starter.
const HEAVY = `${GROK}-heavy`;
const MINI = `${GROK}-mini`;
const RUNNING = "Mock Grok";
const PICK = "Mock Grok Heavy";
const SPENT = "Mock Grok Mini";

let app: LaunchedApp | undefined;
test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

function project(): string {
  const root = scratchDir("infinitary-e2e-model-menu-");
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

/** One xAI key and three of its models, the Mini's allowance read as used up. */
async function launch(): Promise<LaunchedApp> {
  process.env.PI_OFFLINE = "1";
  const dir = scratchDir("infinitary-e2e-model-menu-home-");
  seedAccountStore(dir, "xai", "acct_crew");
  seedAccountAuth(dir, "xai", "acct_crew", { xai: { type: "api_key", key: "disposable-key" } });
  seedAccountRegistry(dir, [
    {
      id: "acct_crew",
      providerId: "xai",
      kind: "api_key",
      label: "Crew",
      enabled: true,
      createdAt: 1,
    },
  ]);
  const quota = join(dir, "quota");
  const generatedAt = new Date().toISOString();
  seedQuotaFixture(
    quota,
    { generatedAt, providers: [] },
    {
      generatedAt,
      models: [
        { provider: "grok", id: GROK, label: RUNNING, effectivePercentRemaining: 80 },
        { provider: "grok", id: HEAVY, label: PICK, effectivePercentRemaining: 80 },
        { provider: "grok", id: MINI, label: SPENT, effectivePercentRemaining: 0 },
      ],
    },
  );
  return launchApp({
    userDataDir: dir,
    withMockProvider: true,
    scenarios: [heldMoveTurn],
    modelsJson: (port) => {
      const config = JSON.parse(mockModelsJson(port));
      config.providers.xai = {
        ...config.providers[MOCK_PROVIDER_ID],
        models: [
          { id: GROK, name: RUNNING, input: ["text", "image"] },
          { id: HEAVY, name: PICK, input: ["text", "image"] },
          { id: MINI, name: SPENT, input: ["text", "image"] },
        ],
      };
      return JSON.stringify(config);
    },
    env: { INFINITARY_QUOTA_FIXTURE_DIR: quota },
  });
}

/** The captain's words to the first mate, whose turn makes `calls`. */
async function ask(launched: LaunchedApp, words: string, calls: ScriptedCall[]): Promise<void> {
  const mock = launched.mockProvider;
  if (!mock) throw new Error("The stand-in provider did not start.");
  await waitForFirstmateIdle(launched.page);
  const answer = mock.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    calls,
  );
  const input = promptInput(launched.page);
  await pressWindowKey(launched.app, "l", ["meta"]);
  await input.press("ControlOrMeta+A");
  await typeInto(input, words);
  await input.press("Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
}

const view = (page: Page, id: string): Promise<TaskView | undefined> =>
  page.evaluate(
    (taskId) =>
      window.infinitary.tasks
        .board()
        .then((board) => board.tasks.find((task) => task.id === taskId)),
    id,
  );

const menus = (page: Page) => page.getByRole("menu");
const item = (page: Page, id: string) => page.locator(`[data-menu-item="${id}"]`);

test("the record's model menu lists each level's models, walks by keys, and a pick waits for the turn's end", async () => {
  test.setTimeout(240_000);
  const launched = await launch();
  app = launched;
  const { page } = launched;
  const mock = launched.mockProvider;
  if (!mock) throw new Error("The stand-in provider did not start.");
  // Settings places Grok at Normal, Heavy at Hard and Premium, and the Mini at Hard.
  await page.evaluate(
    async ([grok, heavy, mini]) => {
      await window.infinitary.models.setSlotMembership(grok, "medium", true);
      await window.infinitary.models.setSlotMembership(heavy, "high", true);
      await window.infinitary.models.setSlotMembership(heavy, "premium", true);
      await window.infinitary.models.setSlotMembership(mini, "high", true);
    },
    [`xai/${GROK}`, `xai/${HEAVY}`, `xai/${MINI}`] as const,
  );
  const { repo } = await page.evaluate(async (path) => {
    const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "website" });
    await window.infinitary.devices.runsOn(result.repo.id, null);
    return result;
  }, project());
  // The crewmate's first step is held open, so its turn is mid-way.
  const words = `Fix the header in website ${HELD_MOVE_TURN_MARKER}.`;
  await ask(launched, words, [
    {
      name: "spawn_crewmate",
      args: {
        title: "Fix the header",
        goal: `The header is fixed ${HELD_MOVE_TURN_MARKER}.`,
        user_words: words,
        repo_id: repo.id,
        shape: { skipped_plan_because: "A one-line fix", intelligence: "medium" },
      },
    },
  ]);
  await expect.poll(() => mock.heldRequests(), { timeout: 60_000 }).toBe(1);
  const { tasks } = await page.evaluate(() => window.infinitary.tasks.board());
  const task = tasks.find((each) => each.title === "Fix the header");
  if (!task) throw new Error('No task "Fix the header" was started');
  expect(task).toMatchObject({ model: `xai/${GROK}`, modelSwitchable: true });

  await expandDock(page, "now");
  await pressKey(nowRow(page, task.key), "Enter");
  await expect(recordCard(page)).toBeVisible();
  const trigger = recordCard(page).locator("[data-record-model-menu]");
  await expect(trigger).toHaveAccessibleName(m.recordModelMenuTrigger({ model: RUNNING }));

  await test.step("by keys: the arrows walk the levels, open one and go back, and Esc returns to the trigger", async () => {
    await pressKey(trigger, "ArrowDown");
    await expect(menus(page)).toHaveCount(1);
    await expect(menus(page).first().getByRole("menuitem")).toHaveText([
      /Premium/,
      /Hard/,
      /Normal/,
      /Simple/,
    ]);
    // Focus lands on the level the task runs at.
    await expect(item(page, "level:medium")).toBeFocused();
    await expect(item(page, "level:medium")).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("ArrowUp");
    await expect(item(page, "level:high")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(menus(page)).toHaveCount(2);
    await expect(item(page, "level:high")).toHaveAttribute("aria-expanded", "true");
    await expect(item(page, "auto:high")).toBeFocused();
    await expect(item(page, "auto:high")).toContainText(m.recordModelMenuAutoPick({ model: PICK }));
    // The Mini's allowance is used up: listed, dim, with why.
    const spent = item(page, `model:high:xai/${MINI}`);
    await expect(spent).toHaveAttribute("aria-disabled", "true");
    await expect(spent).toContainText(m.recordModelMenuMissSpent());
    await page.keyboard.press("ArrowLeft");
    await expect(menus(page)).toHaveCount(1);
    await expect(item(page, "level:high")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowRight");
    const running = item(page, `model:medium:xai/${GROK}`);
    await expect(running).toContainText(m.recordModelMenuRunning());
    await expect(item(page, "auto:medium")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(menus(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(recordCard(page)).toBeVisible();
  });

  await test.step("from command search, a pick of a model at another level waits for the turn's end", async () => {
    await runFromSearch(launched.app, page, "task.switch-model");
    await expect(menus(page)).toHaveCount(1);
    await expect(item(page, "level:medium")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowRight");
    await expect(item(page, "auto:high")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(item(page, `model:high:xai/${HEAVY}`)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menus(page)).toHaveCount(0);
    const value = recordCard(page).locator('[data-record-model-switch="waiting"]');
    await expect(value).toHaveText(`${RUNNING}→${PICK}`);
    await expect(trigger).toHaveAccessibleName(
      m.recordModelMenuTriggerWaiting({ running: RUNNING, to: PICK }),
    );
    // A named model runs at the strongest level it is placed at, as routing
    // records it (R0): Heavy is placed at Premium too.
    await expect(recordCard(page).locator("[data-record-tier-switch]")).toHaveAccessibleName(
      m.recordModelMenuTierWaiting({ running: "Normal", to: "Premium" }),
    );
    await expect(recordCard(page).locator("[data-record-switch]")).toHaveAttribute(
      "data-record-switch",
      "waiting",
    );
    expect((await view(page, task.id))?.modelSwitch).toMatchObject({
      to: PICK,
      running: RUNNING,
      state: "waiting",
      level: "premium",
    });
    // Never cut short: the held turn still runs on the model it started on.
    expect(mock.heldRequests()).toBe(1);
    expect((await view(page, task.id))?.model).toBe(`xai/${GROK}`);
  });

  await test.step("Auto under Premium asks for Premium, and the menu then checks it", async () => {
    await pressKey(trigger, "ArrowDown");
    // The waiting pick is checked at Premium, Heavy's strongest level.
    await expect(item(page, "level:premium")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(item(page, "auto:premium")).toBeFocused();
    await expect(item(page, `model:premium:xai/${HEAVY}`)).toHaveAttribute("aria-checked", "true");
    await expect(item(page, "auto:premium")).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await view(page, task.id))?.modelSwitch?.level).toBe("premium");
    await pressKey(trigger, "ArrowDown");
    await expect(item(page, "level:premium")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(item(page, "auto:premium")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
  });

  await test.step("Auto at Normal, whose pick is the running model, ends the waiting switch", async () => {
    await pressKey(trigger, "ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(item(page, "level:medium")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(item(page, "auto:medium")).toContainText(
      m.recordModelMenuAutoPick({ model: RUNNING }),
    );
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await view(page, task.id))?.modelSwitch).toBeUndefined();
    await expect(recordCard(page).locator('[data-record-model-switch="waiting"]')).toHaveCount(0);
    await pressKey(trigger, "ArrowDown");
    await expect(item(page, "level:medium")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(item(page, "auto:medium")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
  });

  await test.step("pinning the Running model keeps it as the choice with no switch", async () => {
    await pressKey(trigger, "ArrowDown");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    const running = item(page, `model:medium:xai/${GROK}`);
    await expect(running).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menus(page)).toHaveCount(0);
    await pressKey(trigger, "ArrowDown");
    await page.keyboard.press("ArrowRight");
    await expect(running).toHaveAttribute("aria-checked", "true");
    await expect(item(page, "auto:medium")).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");
    expect((await view(page, task.id))?.modelSwitch).toBeUndefined();
    expect((await view(page, task.id))?.model).toBe(`xai/${GROK}`);
    expect(mock.heldRequests()).toBe(1);
  });

  // With no switch waiting, a pick that reached the host here was refused in
  // red: the task already runs on that model.
  await test.step("a pick of the checked model only closes the menu", async () => {
    const before = await view(page, task.id);
    await pressKey(trigger, "ArrowDown");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    const running = item(page, `model:medium:xai/${GROK}`);
    await expect(running).toBeFocused();
    await expect(running).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Enter");
    await expect(menus(page)).toHaveCount(0);
    // The same ask sent after the pick answers after any the menu sent: the
    // host refuses it, so the menu's own would have drawn that refusal by now.
    const asked = await page.evaluate(
      ([id, model]) => window.infinitary.task.switchModel(id, { model }),
      [task.id, `xai/${GROK}`] as const,
    );
    expect(asked.ok).toBe(false);
    await nextFrame(page);
    await expect(recordCard(page).locator("[data-record-model-menu-error]")).toHaveCount(0);
    expect((await view(page, task.id))?.modelSwitch).toEqual(before?.modelSwitch);
  });

  await test.step("at the smallest window the submenu sits beside its panel, inside the window", async () => {
    const original = await resizeWindow(launched.app, page, await minimumWindowSize(launched.app));
    // The record settles into the smaller window after it lays out.
    await atRest(page, trigger);
    await pressKey(trigger, "ArrowDown");
    await page.keyboard.press("ArrowRight");
    await expect(menus(page)).toHaveCount(2);
    const [first, second] = await settled(page, () =>
      Promise.all([menus(page).nth(0).boundingBox(), menus(page).nth(1).boundingBox()]),
    );
    const width = await page.evaluate(() => window.innerWidth);
    const height = await page.evaluate(() => window.innerHeight);
    if (!first || !second) throw new Error("A menu panel is not on screen");
    // Beside its panel, never over it, on whichever side has room.
    expect(second.x >= first.x + first.width - 1 || second.x + second.width <= first.x + 1).toBe(
      true,
    );
    expect(second.x).toBeGreaterThanOrEqual(0);
    expect(second.x + second.width).toBeLessThanOrEqual(width);
    expect(second.y + second.height).toBeLessThanOrEqual(height);
    await windowShot(page, test.info().outputPath("model-menu-smallest-window.png"));
    await page.keyboard.press("Escape");
    await resizeWindow(launched.app, page, original);
  });

  await test.step("the Activity tab names the captain's asks and the choice that kept the model", async () => {
    await pressKey(recordTab(page, "activity"), "Enter");
    const activity = recordFrame(page).locator('[data-record][data-view="activity"]');
    await expect(activity).toContainText(switchAskedLine("captain", PICK).text);
    await expect(activity).toContainText(
      m.crewmateModelChoiceKeptEndedCaptain({
        choice: m.uiSlotMedium(),
        running: RUNNING,
        to: PICK,
      }),
    );
    await expect(activity).toContainText(
      m.crewmateModelChoiceKeptCaptain({ choice: RUNNING, running: RUNNING }),
    );
  });
});
