import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { REVIEW_BRIEF_OPENING } from "../../src/core/orchestrator/intentBrief";
import { carefulUnreviewedText } from "../../src/core/orchestrator/reportWakes";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { openDatabase } from "../../src/core/storage/db";
import { DecisionStore } from "../../src/core/storage/decisionStore";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { type GitHubStub, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER, STEER_PROMPT_MARKER } from "./mockProvider";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { latestServedTurn } from "./providerRequest";
import { reportLine, startedLine } from "./rails";
import { readSavedData } from "./savedData";
import {
  ASK_STEP,
  BRIEF_REPORT,
  CAREFUL_CHECK_BACK_TITLE,
  CHECK_BACK_STEP,
  CLOSING_STEP,
  carefulCheckBack,
  READY_STEP,
} from "./scenarios/carefulCheckBack";

/**
 * A Careful builder's report while its work still runs starts no review
 * (INF-11936), end to end through the real app: the builder's own task
 * branch in a real git repository, the report tool's check_back and
 * needs_firstmate, the whose-turn sort and the wake the first mate's model
 * is served. The journey commits on the builder's branch before each steer,
 * so each report reads a newer version. A report naming a check-back, one
 * naming a check-back beside an ask, and a turn's closing words while a
 * background job runs each start no review; the next plain report wakes the
 * first mate to start it at the newest commit, and the review it starts
 * reads that version.
 *
 * Stand-ins: the models (the mock provider scripts the builder, the first
 * mate and the reviewer, `scenarios/carefulCheckBack.ts`) and GitHub, which
 * the builder never reaches since it pushes nothing.
 */

/** The sort's rule that wakes the first mate to start a Careful review (report sort row 0e). */
const CAREFUL_RULE = "rule:careful-unreviewed";
/** The wake's line asking the first mate to start the review of `head` now. */
const startNow = (head: string) => carefulUnreviewedText({ head });
/** The wake's line telling it to start none while the builder is not done with `head`. */
const holdBack = (head: string) => carefulUnreviewedText({ head, held: true });

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
}

let launched: LaunchedApp;
let github: GitHubStub;
let repoDir: string;
let userDataDir: string;

/**
 * One more save point on the builder's branch, as its own commit would be:
 * the same files, so its working copy stays clean.
 */
function commitOnBranch(branch: string, subject: string): string {
  const tip = git(repoDir, "rev-parse", `refs/heads/${branch}`);
  const next = git(repoDir, "commit-tree", `${tip}^{tree}`, "-p", tip, "-m", subject);
  git(repoDir, "update-ref", `refs/heads/${branch}`, next, tip);
  return next;
}

async function send(words: string): Promise<void> {
  const input = promptInput(launched.page);
  await input.click();
  await input.fill(words);
  await input.press("Enter");
}

async function boardRow(match: (task: TaskView) => boolean): Promise<TaskView> {
  const find = async () =>
    (await launched.page.evaluate(() => window.infinitary.tasks.board())).tasks.find(match) ?? null;
  await expect.poll(find, { timeout: 30_000 }).not.toBeNull();
  return (await find()) as TaskView;
}

/** The task's reviews on the board, started or not. */
async function reviewsOf(taskId: string): Promise<TaskView[]> {
  return (await launched.page.evaluate(() => window.infinitary.tasks.board())).tasks.filter(
    (task) => task.reviewOf === taskId,
  );
}

/** The sort the app recorded for each of the task's reports, newest first, with its wake. */
function sortsOf(taskId: string) {
  return readSavedData(userDataDir, (db) =>
    new DecisionStore(db).recent(200).filter((row) => row.taskId === taskId),
  );
}

/** The sorts of one report, once the turn that made it has ended and named `head`. */
async function sortedReport(taskId: string, words: string, head?: string) {
  const rows = () => sortsOf(taskId).filter((row) => row.wake.includes(words));
  await expect
    .poll(() => rows().some((row) => !head || row.wake.includes(head.slice(0, 7))), {
      timeout: 30_000,
    })
    .toBe(true);
  return rows();
}

/** Every segment of every turn the first mate's model was served. */
function servedToFirstmate(): string[] {
  return (launched.mockProvider?.requestBodies() ?? [])
    .filter((body) => body.includes(FIRSTMATE_PERSONA))
    .flatMap((body) => latestServedTurn(body)?.segments ?? [])
    .map((segment) => segment.body);
}

test.beforeAll(async () => {
  userDataDir = scratchDir("infinitary-careful-check-back-");
  const repo = seedRepo(userDataDir);
  repoDir = repo.repoDir;
  github = await startGitHubStub();
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repo.repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "queue-pr",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [carefulCheckBack],
    userDataDir,
    env: github.env,
  });
});

test.afterAll(async () => {
  await launched.close();
  await github.close();
});

test("a Careful builder's reports while its work runs start no review; its next plain report starts it at the newest commit", async () => {
  const { page } = launched;
  await resizeWindow(launched.app, page, { width: 1280, height: 900 });
  let builderId: string | undefined;
  try {
    // 1. The builder, at Careful care, reports on its brief with nothing committed.
    await send(`${SPAWN_PROMPT_MARKER} ${CAREFUL_CHECK_BACK_TITLE}`);
    const builder = await boardRow((task) => task.title === CAREFUL_CHECK_BACK_TITLE);
    builderId = builder.id;
    await expect(startedLine(page, builder.key)).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(() => page.evaluate((id) => window.infinitary.tasks.detail(id), builder.id))
      .toMatchObject({ rigor: "reviewed" });
    await sortedReport(builder.id, BRIEF_REPORT);
    const branch = (await page.evaluate((id) => window.infinitary.tasks.detail(id), builder.id))
      .repo?.branch;
    if (!branch) throw new Error("The started builder has no branch.");
    const steer = (message: string) =>
      send(`${STEER_PROMPT_MARKER}${CAREFUL_CHECK_BACK_TITLE}: ${message}`);

    // 2. A commit, then a report naming a check-back: the sort holds the
    //    owed review back, and its wake says so rather than asking for it.
    const first = commitOnBranch(branch, "fix: await the flush before the read");
    await steer(CHECK_BACK_STEP.steer);
    for (const row of await sortedReport(builder.id, CHECK_BACK_STEP.report, first)) {
      expect(row.model).not.toBe(CAREFUL_RULE);
      expect(row.wake).toContain(holdBack(first));
      expect(row.wake).not.toContain(startNow(first));
    }
    expect(await reviewsOf(builder.id)).toEqual([]);

    // 3. Another commit, then a check-back beside a needs_firstmate ask: the
    //    ask wakes the first mate, whose wake tells it to start no review.
    const second = commitOnBranch(branch, "fix: keep the empty-state copy");
    await steer(ASK_STEP.steer);
    const asks = await sortedReport(builder.id, ASK_STEP.ask, second);
    for (const row of asks) {
      expect(row.model).not.toBe(CAREFUL_RULE);
      for (const head of [first, second]) expect(row.wake).not.toContain(startNow(head));
    }
    expect(asks.some((row) => row.wake.includes(holdBack(second)))).toBe(true);
    await expect
      .poll(() =>
        servedToFirstmate().some(
          (segment) => segment.includes(ASK_STEP.ask) && segment.includes(holdBack(second)),
        ),
      )
      .toBe(true);
    expect(await reviewsOf(builder.id)).toEqual([]);

    // 4. Another commit, then closing words while the builder's background
    //    job still runs: no report call, so nothing reads the new commit, and
    //    the version its last report read stays held.
    const third = commitOnBranch(branch, "test: run the long meter suite");
    await steer(CLOSING_STEP.steer);
    for (const row of await sortedReport(builder.id, CLOSING_STEP.report)) {
      expect(row.model).not.toBe(CAREFUL_RULE);
      expect(row.wake).toContain(holdBack(second));
      expect(row.wake).not.toContain(startNow(second));
    }
    expect(await reviewsOf(builder.id)).toEqual([]);

    // 5. One more commit and a plain report: the first mate is woken to
    //    start the review at the newest commit, and starts it there.
    const last = commitOnBranch(branch, "fix: read the meter once the suite passes");
    await steer(READY_STEP.steer);
    const ready = await sortedReport(builder.id, READY_STEP.report, last);
    expect(ready.map((row) => row.model)).toEqual([CAREFUL_RULE]);
    expect(ready[0]?.wake).toContain(startNow(last));
    const review = await boardRow((task) => task.reviewOf === builder.id);
    await expect(startedLine(page, review.key)).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(() =>
        (launched.mockProvider?.requestBodies() ?? []).some(
          (body) => body.includes(REVIEW_BRIEF_OPENING) && body.includes(`head ${last}`),
        ),
      )
      .toBe(true);

    // The first mate was asked to start the review at the newest commit and
    // never at the three before it, and one review stands.
    const served = servedToFirstmate();
    expect(served.some((segment) => segment.includes(startNow(last)))).toBe(true);
    for (const earlier of [first, second, third])
      expect(served.filter((segment) => segment.includes(startNow(earlier)))).toEqual([]);
    expect(await reviewsOf(builder.id)).toHaveLength(1);
    await expect(reportLine(page, builder.key).first()).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("evidence/careful-check-back.png") });
  } finally {
    // What each report sorted to and what the first mate was served, kept with the run.
    const evidence = test.info().outputPath("evidence");
    mkdirSync(evidence, { recursive: true });
    writeFileSync(
      join(evidence, "careful-check-back-record.json"),
      JSON.stringify(
        {
          sorts: builderId ? sortsOf(builderId) : [],
          firstmateServed: servedToFirstmate().filter((segment) =>
            segment.includes(CAREFUL_CHECK_BACK_TITLE),
          ),
        },
        null,
        2,
      ),
    );
  }
});
