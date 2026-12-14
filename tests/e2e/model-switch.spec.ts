/**
 * A started task's switch to another model asked while its crewmate's turn
 * runs (docs/task-record.md, "Switching a started task to another model"),
 * from the record's footer by keys. The task's goal (INF-11647, part
 * waiting-model-move): show the waiting switch as "Switching to <pick> when
 * this turn ends. <running> keeps working until then.", with Switch now and
 * Keep <running>, and lines on the Activity tab when asked and when switched.
 * Switch now carries the work on on the new model (the captain's choice on
 * this change's review).
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { CONTEXT_CONTINUE_TEXT } from "../../src/core/orchestrator/crewRenewals";
import {
  modelSwitchedLine,
  switchAskedLine,
  switchKeptLine,
} from "../../src/core/orchestrator/taskMoves";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import * as m from "../../src/shared/i18n/messages.generated";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { waitForFirstmateIdle } from "./crew";
import { type LaunchedApp, launchApp } from "./launch";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { expandDock, nowRow, recordCard, recordFrame, recordTab } from "./rails";
import { HELD_MOVE_TURN_MARKER, heldMoveTurn } from "./scenarios/heldMoveTurn";
import { starterFor } from "./starters";
import { pressKey, pressWindowKey, typeInto } from "./windowKeys";

const GROK = starterFor("xai", "medium");
// A second model the stand-in catalog below offers beside the starter.
const HEAVY = `${GROK}-heavy`;
const RUNNING = "Mock Grok";
const PICK = "Mock Grok Heavy";

let app: LaunchedApp | undefined;
test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

function project(): string {
  const root = scratchDir("infinitary-e2e-switch-");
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

/** One xAI key, and two of its models the quota reading offers. */
async function launch(): Promise<LaunchedApp> {
  process.env.PI_OFFLINE = "1";
  const dir = scratchDir("infinitary-e2e-switch-home-");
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

test("a model switch asked mid-turn waits on the record's footer, ends with Keep, and runs with Switch now, by keys", async () => {
  test.setTimeout(240_000);
  app = await launch();
  const { page } = app;
  const mock = app.mockProvider;
  if (!mock) throw new Error("The stand-in provider did not start.");
  const { repo } = await page.evaluate(async (path) => {
    const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "website" });
    await window.infinitary.devices.runsOn(result.repo.id, null);
    return result;
  }, project());
  // The crewmate's first step is held open, so its turn is mid-way.
  const words = `Fix the header in website ${HELD_MOVE_TURN_MARKER}.`;
  await ask(app, words, [
    {
      name: "spawn_crewmate",
      args: {
        title: "Fix the header",
        goal: `The header is fixed ${HELD_MOVE_TURN_MARKER}.`,
        user_words: words,
        repo_id: repo.id,
        shape: { skipped_plan_because: "A one-line fix" },
      },
    },
  ]);
  await expect.poll(() => mock.heldRequests(), { timeout: 60_000 }).toBe(1);
  const { tasks } = await page.evaluate(() => window.infinitary.tasks.board());
  const task = tasks.find((each) => each.title === "Fix the header");
  if (!task) throw new Error('No task "Fix the header" was started');
  await ask(app, "Switch the header fix to Grok Heavy.", [
    { name: "update_task", args: { task: task.key, override_model_id: `xai/${HEAVY}` } },
  ]);
  await expandDock(page, "now");
  await pressKey(nowRow(page, task.key), "Enter");
  await expect(recordCard(page)).toBeVisible();
  const line = recordCard(page).locator("[data-record-switch]");
  await expect(line).toHaveAttribute("data-record-switch", "waiting");
  await expect(line.locator("[data-record-switch-line]")).toHaveText(
    m.recordSwitchWaiting({ to: PICK, running: RUNNING }),
  );

  // Keep, from the keyboard: the switch ends and the turn goes on as it was.
  const keep = recordCard(page).locator("[data-record-switch-keep]");
  await expect(keep).toHaveAccessibleName(m.recordSwitchKeep({ running: RUNNING }));
  await pressKey(keep, "Enter");
  await expect(line).toHaveCount(0);
  expect((await view(page, task.id))?.modelSwitch).toBeUndefined();
  expect(mock.heldRequests()).toBe(1);
  expect((await view(page, task.id))?.model).toBe(`xai/${GROK}`);

  // Asked again, by the captain's own door this time, then Switch now: the
  // turn ends as the Crewmate tab's Stop ends it, the switch runs at that
  // turn's end, and the new model carries the work on.
  expect(
    await page.evaluate(
      ([taskId, model]) => window.infinitary.task.switchModel(taskId, { model }),
      [task.id, `xai/${HEAVY}`] as const,
    ),
  ).toMatchObject({ ok: true });
  await expect(line).toHaveAttribute("data-record-switch", "waiting");
  const now = recordCard(page).locator("[data-record-switch-now]");
  await expect(now).toHaveAccessibleName(m.recordSwitchNow());
  await pressKey(now, "Enter");
  await expect
    .poll(async () => (await view(page, task.id))?.model, { timeout: 60_000 })
    .toBe(`xai/${HEAVY}`);
  await expect(line).toHaveCount(0);
  await expect
    .poll(() => mock.requestBodies().some((body) => body.includes(CONTEXT_CONTINUE_TEXT)), {
      timeout: 60_000,
    })
    .toBe(true);

  // The Activity tab names each step: asked, kept, asked again, and switched.
  await pressKey(recordTab(page, "activity"), "Enter");
  const activity = recordFrame(page).locator('[data-record][data-view="activity"]');
  await expect(activity).toContainText(switchAskedLine("firstmate", PICK).text);
  await expect(activity).toContainText(switchKeptLine("captain", RUNNING, PICK).text);
  await expect(activity).toContainText(switchAskedLine("captain", PICK).text);
  await expect(activity).toContainText(modelSwitchedLine("captain", RUNNING, PICK, {}).text);
});
