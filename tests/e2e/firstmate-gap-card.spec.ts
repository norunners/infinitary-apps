import { expect, type Page, test } from "@playwright/test";
import { renderWake } from "../../src/core/orchestrator/wakes";
import { openDatabase } from "../../src/core/storage/db";
import { LIVE_VALIDATION_RESULT_WORDS } from "../../src/shared/liveValidationSummary";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { type GitHubStub, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import {
  BUILDER_GAP_ACCEPT,
  BUILDER_GAP_CARD,
  FM_GAP_ACCEPT,
  FM_GAP_CARD,
  FM_GAP_MARKER,
  firstmateGapCard,
  KEEP_GAP_MARKER,
  REWORD_GAP_MARKER,
  SWITCH_CHECKS,
} from "./scenarios/firstmateGapCard";
import { expectNoCard, showCard, shownCard } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

/**
 * INF-11899 part G, the captain's approved plan:
 *
 * 1. A first mate card bound to one task's recorded gap requests draws each
 *    gap's check, and the captain's click accepts the ticked gaps on that
 *    task, as the builder's own gap card does; the builder is told.
 * 2. A builder's commit while its gap card waits keeps the card when the
 *    commit leaves that check's words and gap unchanged, so the fix need not
 *    wait; a reworded check still makes the card ask again.
 *
 * Real: the repository and each task's working copy and commits, the
 * validation record and its one writer, the host-drawn checklist, the card
 * frame's answers and the captain's chrome click. Stand-ins: the models
 * (`firstmateGapCard`) and GitHub (`./githubStub.ts`), which the record
 * never reaches.
 */

const REPO_NAME = "switchlab";
let launched: LaunchedApp;
let github: GitHubStub;
/** The version every task branch starts from, which each first run names. */
let mainHead: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const userDataDir = scratchDir("infinitary-firstmate-gap-card-");
  const repo = seedRepo(userDataDir);
  mainHead = repo.branchHead("main");
  github = await startGitHubStub();
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-switchlab",
    path: repo.repoDir,
    name: REPO_NAME,
    setupKind: "clone",
    origin: "https://github.com/o/switchlab.git",
    runsOn: null,
    delivery: "direct-pr",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [firstmateGapCard],
    userDataDir,
    env: github.env,
  });
  await resizeWindow(launched.app, launched.page, { width: 1280, height: 900 });
});

test.afterAll(async () => {
  await launched.close();
  await github.close();
});

async function start(page: Page, marker: string): Promise<void> {
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${REPO_NAME} ${marker}`);
  await input.press("Enter");
}

async function taskOf(page: Page, marker: string): Promise<string> {
  let id: string | undefined;
  await expect
    .poll(async () => {
      id = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
        (item: TaskView) => item.title.includes(marker),
      )?.id;
      return id;
    })
    .toBeDefined();
  return String(id);
}

const validation = (page: Page, id: string) =>
  page.evaluate((task) => window.infinitary.tasks.detail(task), id).then((d) => d.liveValidation);

test("the first mate's card bound to a task's gaps accepts exactly the ticked ones there", async () => {
  const { page } = launched;
  await start(page, FM_GAP_MARKER);

  await expect(shownCard(page, FM_GAP_CARD)).toBeVisible({ timeout: 60_000 });
  await showCard(page, FM_GAP_CARD);
  const frame = cardBody(page, FM_GAP_CARD);
  await expect(frame.locator('input[name="inf-accepted-gaps"]')).toHaveCount(SWITCH_CHECKS.length);
  for (const [, action] of SWITCH_CHECKS) await expect(frame.getByLabel(action)).not.toBeChecked();

  const [ticked, held] = SWITCH_CHECKS;
  await pressKey(frame.getByLabel(ticked[1]), "Space");
  await expect(frame.getByLabel(ticked[1])).toBeChecked();
  const accept = page.getByRole("button", { name: FM_GAP_ACCEPT.label, exact: true });
  await expect(accept).not.toHaveAttribute("aria-disabled", "true");
  await focusOn(accept);
  await accept.press("Enter");
  await expectNoCard(page, FM_GAP_CARD);

  const id = await taskOf(page, FM_GAP_MARKER);
  await expect
    .poll(async () => (await validation(page, id))?.rows.map((row) => [row.id, row.result]))
    .toEqual([
      [ticked[0], LIVE_VALIDATION_RESULT_WORDS.exception],
      [held[0], LIVE_VALIDATION_RESULT_WORDS.notRun],
    ]);
  // The builder hears which gaps the captain accepted and which stay held,
  // on the first mate's card, whose id the wake names between these words.
  const [opening, rest] = renderWake({
    facts: {
      kind: "validation-gaps-decided",
      card: "\u0000",
      accepted: [`gap-${ticked[0]}`],
      held: [`gap-${held[0]}`],
    },
  }).split("\u0000");
  await expect
    .poll(() =>
      (launched.mockProvider?.requestBodies() ?? []).some(
        (body) => body.includes(String(opening)) && body.includes(String(rest)),
      ),
    )
    .toBe(true);
});

test("a builder's fix under its waiting gap card keeps the card while the check stands", async () => {
  const { page } = launched;
  await start(page, KEEP_GAP_MARKER);
  await expect(shownCard(page, BUILDER_GAP_CARD)).toBeVisible({ timeout: 60_000 });
  const id = await taskOf(page, KEEP_GAP_MARKER);
  // The fix's run, at the fix's version, still cannot reach the check.
  await expect
    .poll(async () => {
      const head = (await validation(page, id))?.head;
      return head !== undefined && head !== mainHead;
    })
    .toBe(true);

  await showCard(page, BUILDER_GAP_CARD);
  const accept = page.getByRole("button", { name: BUILDER_GAP_ACCEPT.label, exact: true });
  await focusOn(accept);
  await accept.press("Enter");
  await expectNoCard(page, BUILDER_GAP_CARD);
  await expect
    .poll(async () => (await validation(page, id))?.rows.map((row) => [row.id, row.result]))
    .toEqual([[SWITCH_CHECKS[0][0], LIVE_VALIDATION_RESULT_WORDS.exception]]);
});

test("a reworded check under the waiting gap card still asks again", async () => {
  const { page } = launched;
  await start(page, REWORD_GAP_MARKER);
  await expect(shownCard(page, BUILDER_GAP_CARD)).toBeVisible({ timeout: 60_000 });
  const id = await taskOf(page, REWORD_GAP_MARKER);
  // The reworded plan leaves no run at its revision, so the row has no reason.
  await expect.poll(async () => (await validation(page, id))?.rows[0]?.reason).toBe("");

  await showCard(page, BUILDER_GAP_CARD);
  const accept = page.getByRole("button", { name: BUILDER_GAP_ACCEPT.label, exact: true });
  await focusOn(accept);
  await accept.press("Enter");
  await expect(shownCard(page, "This validation question needs a new answer")).toBeVisible();
  await expect
    .poll(async () => (await validation(page, id))?.rows.map((row) => row.result))
    .toEqual([LIVE_VALIDATION_RESULT_WORDS.notRun]);
});
