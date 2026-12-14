import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { NOTHING_SPAWNED } from "../../src/core/pi/crewTools";
import { catalogRefreshesSettled } from "../../src/core/pi/modelRuntime";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { type Card, SETTLE_FACTS_OPEN } from "../../src/shared/cards";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { seedDelivery } from "../helpers/taskDelivery";
import { waitForFirstmateIdle } from "./crew";
import { cardBody } from "./frames";
import { seedRepo } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./mockModels";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { expandDock, nowFrame, nowRow, openRecordMore, recordCard, recordFact } from "./rails";
import { factsStrip, showCard } from "./stack";
import { pressKey, pressWindowKey, typeInto } from "./windowKeys";

/**
 * A task's own branch (docs/forge.md, "A task's own branch"): the first
 * mate's create_task, spawn_crewmate and update_task keep `into` naming a
 * branch where the project lives, refuse a missing one, one under
 * infinitary-batch/ and the task's own branch with nothing filed or changed,
 * and the task's details name the branch while it is not the project's own.
 * The project lives in a bare repository on this disk holding main, staging,
 * hotfix and a batch branch; its working branch is staging. Requires desktop
 * Electron, local git and the mock provider; no sign-in or shared project.
 */

const apps: LaunchedApp[] = [];
test.afterEach(async () => {
  await catalogRefreshesSettled();
  for (const app of apps.splice(0)) await app.close();
});

function projectWithBranches(): string {
  const root = scratchDir("infinitary-e2e-task-own-branch-");
  const origin = join(root, "origin.git");
  const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const meter = join(root, "meter");
  git(root, ["clone", "--quiet", origin, meter]);
  writeFileSync(join(meter, "README.md"), "# meter\n");
  git(meter, ["add", "-A"]);
  git(meter, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  for (const branch of ["main", "staging", "hotfix", "infinitary-batch/x"])
    git(meter, ["push", "--quiet", "origin", `HEAD:refs/heads/${branch}`]);
  return meter;
}

async function ask(app: LaunchedApp, words: string, calls: ScriptedCall[]): Promise<string[]> {
  if (!app.mockProvider) throw new Error("Asking the first mate needs the mock provider");
  await waitForFirstmateIdle(app.page);
  const answer = app.mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    calls,
  );
  const input = promptInput(app.page);
  await pressWindowKey(app.app, "l", ["meta"]);
  await expect(input).toBeFocused();
  await input.press("ControlOrMeta+A");
  await typeInto(input, words);
  await input.press("Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
  return answer.outcome().results;
}

const filing = (title: string, repoId: string, into?: string): ScriptedCall => ({
  name: "create_task",
  args: {
    title,
    goal: `${title}, done.`,
    user_words: `file ${title}`,
    repo_id: repoId,
    ...(into ? { into } : {}),
  },
});

function planned(result: string | undefined): { key: string; id: string } {
  const [, key, id] = /Planned (\S+) .*\(task_id ([^)]+)\)/.exec(result ?? "") ?? [];
  if (!key || !id) throw new Error(`No task was filed: ${result}`);
  return { key, id };
}

async function openDetails(page: Page, key: string, id: string): Promise<void> {
  await expandDock(page, "now");
  const backlog = nowFrame(page).locator('[data-now-group-header="backlog"]');
  if ((await nowRow(page, key).count()) === 0)
    await backlog.evaluate((el) => (el as HTMLElement).click());
  await pressKey(nowRow(page, key), "Enter");
  await expect(recordCard(page)).toHaveAttribute("data-task-record", id);
  await openRecordMore(page);
}

test("the first mate keeps a task's own branch, refuses one it cannot use, and the details name it", async () => {
  test.setTimeout(180_000);
  process.env.PI_OFFLINE = "1";
  const app = await launchApp({ withMockProvider: true });
  apps.push(app);
  const { page } = app;
  const repo = await page.evaluate(async (path) => {
    const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "meter" });
    await window.infinitary.devices.runsOn(result.repo.id, null);
    return window.infinitary.repos.configure(result.repo.id, { workingBranch: "staging" });
  }, projectWithBranches());
  const titles = async () =>
    (await page.evaluate(() => window.infinitary.tasks.board())).tasks.map((task) => task.title);

  const refusals = await ask(app, "File the meter fixes on their branches.", [
    filing("Fix the meter on release", repo.id, "release"),
    filing("Fix the meter on the batch", repo.id, "infinitary-batch/x"),
    {
      name: "spawn_crewmate",
      args: {
        title: "Fix the meter on its own branch",
        goal: "The meter reads right.",
        user_words: "fix it on fm/own",
        repo_id: repo.id,
        branch: "hotfix",
        into: "hotfix",
      },
    },
  ]);
  expect(refusals[0]).toContain(
    'Nothing was filed. into "release" is not a branch where meter lives',
  );
  expect(refusals[1]).toContain("Nothing was filed.");
  expect(refusals[1]).toContain("keeps for its batches");
  expect(refusals[2]).toContain(NOTHING_SPAWNED);
  expect(refusals[2]).toContain("this task's own branch");
  const refused = [
    "Fix the meter on release",
    "Fix the meter on the batch",
    "Fix the meter on its own branch",
  ];
  expect((await titles()).filter((title) => refused.includes(title))).toEqual([]);

  const [hotfixFiled, followsFiled, sameFiled] = await ask(app, "File the two meter fixes.", [
    filing("Fix the meter on hotfix", repo.id, "hotfix"),
    filing("Tidy the meter", repo.id),
    filing("Fix the meter on staging", repo.id, "staging"),
  ]);
  const hotfix = planned(hotfixFiled);
  const follows = planned(followsFiled);
  const same = planned(sameFiled);
  expect(sameFiled).toContain("staging is already meter's branch");
  const detail = (id: string) => page.evaluate((task) => window.infinitary.tasks.detail(task), id);
  expect((await detail(hotfix.id)).repo?.into).toBe("hotfix");
  expect((await detail(follows.id)).repo?.into).toBeUndefined();
  expect((await detail(same.id)).repo?.into).toBeUndefined();

  const [unchanged] = await ask(app, "Move the hotfix fix to release.", [
    { name: "update_task", args: { task: hotfix.key, into: "release" } },
  ]);
  expect(unchanged).toContain("Nothing changed.");
  expect((await detail(hotfix.id)).repo?.into).toBe("hotfix");

  await openDetails(page, hotfix.key, hotfix.id);
  await expect(recordFact(page, "into")).toContainText("hotfix");
  await openDetails(page, follows.key, follows.id);
  await expect(recordFact(page, "into")).toHaveCount(0);
});

function mergeCard(taskId: string, title: string): Card {
  return {
    id: `card-${taskId}`,
    taskId,
    author: "crewmate",
    meta: "crewmate",
    priority: 30,
    title,
    // The host writes its fact strip where its marker stands.
    body: `<h2>Why</h2><p>The meter read the wrong unit.</p>${SETTLE_FACTS_OPEN}</div>`,
    status: "ready",
    createdAt: Date.now(),
    actions: [
      {
        id: "merge",
        label: "Merge the pull request",
        default: true,
        effect: { kind: "merge", after: "close" },
      },
    ],
  };
}

test("a merge card's fact strip names the branch its change goes into", async () => {
  const userDataDir = scratchDir("infinitary-e2e-task-own-branch-strip-");
  const { repoDir } = seedRepo(userDataDir);
  const db = openDatabase(userDataDir);
  const cards = [
    { id: "task-hotfix", title: "The hotfix fix is ready to merge", into: "hotfix", pr: 58 },
    { id: "task-follows", title: "The tidy is ready to merge", pr: 59 },
  ];
  try {
    seedProject(db, {
      id: "repo-meter",
      path: repoDir,
      name: "meter",
      origin: "https://github.com/octo/meter.git",
      runsOn: null,
      delivery: "direct-pr",
    });
    const tasks = new TaskService({ db });
    for (const card of cards) {
      const worktreeDir = join(userDataDir, "worktrees", card.id);
      mkdirSync(worktreeDir, { recursive: true });
      seedTask(tasks, {
        id: card.id,
        title: card.title,
        status: "completed",
        repoId: "repo-meter",
        repoDir,
        worktreeDir,
        model: { provider: MOCK_PROVIDER_ID, id: MOCK_MODEL_ID },
        ...(card.into ? { shape: { kind: "implement", into: card.into } } : {}),
      });
      seedDelivery(tasks, card.id, {
        mode: "direct-pr",
        prNumber: card.pr,
        prUrl: `https://github.com/octo/meter/pull/${card.pr}`,
      });
      new CardStore(db).upsert(mergeCard(card.id, card.title));
    }
  } finally {
    db.close();
  }
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  apps.push(launched);
  const { page } = launched;
  const [hotfix, follows] = cards.map((card) => card.title) as [string, string];
  await showCard(page, hotfix);
  const ownFacts = factsStrip(cardBody(page, hotfix));
  await expect(ownFacts.project).toHaveText("meter");
  await expect(ownFacts.into).toHaveText("into hotfix");
  await showCard(page, follows);
  const followsFacts = factsStrip(cardBody(page, follows));
  await expect(followsFacts.project).toHaveText("meter");
  await expect(followsFacts.cell("into")).toHaveCount(0);
});
