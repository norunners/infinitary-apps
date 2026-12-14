import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { LIVE_VALIDATION_RESULT_WORDS } from "../../src/shared/liveValidationSummary";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { type GitHubStub, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import {
  DEVICE,
  PLANNED_GAP_ACCEPT,
  PLANNED_GAP_MARKER,
  PLANNED_GAP_TITLE,
  plannedGap,
  RECEIPT_LEAD,
  SCREEN,
  SCREEN_EVIDENCE,
} from "./scenarios/plannedGap";
import { expectNoCard, showCard, shownCard } from "./stack";

/**
 * INF-11899 part F, the captain's approved plan: a scenario no check can
 * reach goes to the captain as a gap with the plan, before any run; a run
 * whose required scenario has neither live proof nor a gap request is held
 * from the proof read and its receipt says what passes; a later run carries
 * an unchanged scenario by reference.
 *
 * Real: the repository and the task's working copy, the validation record
 * and its one writer, the report tool's receipt, the host-drawn gap panel
 * and the captain's chrome click. Stand-ins: the models (`plannedGap`) and
 * GitHub (`./githubStub.ts`), which the record never reaches.
 */

const REPO_NAME = "meterlab";
let launched: LaunchedApp;
let github: GitHubStub;

test.beforeAll(async () => {
  const userDataDir = scratchDir("infinitary-validation-planned-gap-");
  const repo = seedRepo(userDataDir);
  github = await startGitHubStub();
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repo.repoDir,
    name: REPO_NAME,
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "direct-pr",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [plannedGap],
    userDataDir,
    env: github.env,
  });
});

test.afterAll(async () => {
  await launched.close();
  await github.close();
});

test("a gap no check reaches is asked with the plan, and an unobserved run waits for no proof read", async () => {
  const { page } = launched;
  await resizeWindow(launched.app, page, { width: 1280, height: 900 });
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${REPO_NAME} ${PLANNED_GAP_MARKER}`);
  await input.press("Enter");

  await expect(shownCard(page, PLANNED_GAP_TITLE)).toBeVisible({ timeout: 60_000 });
  const taskId = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
    (item: TaskView) => item.title.includes(PLANNED_GAP_MARKER),
  )?.id;
  expect(taskId).toBeDefined();
  const detail = () => page.evaluate((id) => window.infinitary.tasks.detail(id), String(taskId));

  // The first run's receipt names the unobserved screen check and what passes;
  // the device check's gap was already asked, so it holds nothing.
  await expect
    .poll(
      async () =>
        (await detail()).events.find(
          (event) => event.kind === "report" && event.text.startsWith(RECEIPT_LEAD),
        )?.text ?? "",
      { timeout: 60_000 },
    )
    .toMatch(
      new RegExp(
        `Run 1 is held from the proof read: required scenario ${SCREEN} has no live observation and no current gap request`,
      ),
    );

  await showCard(page, PLANNED_GAP_TITLE);
  await page.getByRole("button", { name: PLANNED_GAP_ACCEPT.label, exact: true }).click();
  await expectNoCard(page, PLANNED_GAP_TITLE);

  // The third run carried the screen check from the second, which kept its
  // evidence; the accepted planned gap covers the untested device check.
  await expect
    .poll(async () =>
      (await detail()).liveValidation?.rows.map((row) => [
        row.id,
        row.result,
        row.evidence.map((item) => item.description),
      ]),
    )
    .toEqual([
      [SCREEN, LIVE_VALIDATION_RESULT_WORDS.passedLive, [SCREEN_EVIDENCE]],
      [DEVICE, LIVE_VALIDATION_RESULT_WORDS.exception, []],
    ]);
});
