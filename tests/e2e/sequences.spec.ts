import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { buildRowShape } from "../../src/core/orchestrator/buildRows";
import { renderBasisSection } from "../../src/core/orchestrator/intentBrief";
import { droppedLine, settlingText } from "../../src/core/orchestrator/settleWords";
import { openDatabase } from "../../src/core/storage/db";
import { DISCARDED_LINE } from "../../src/core/tasks/taskFeed";
import { TaskService } from "../../src/core/tasks/taskService";
import { planSkippedText } from "../../src/shared/routingPolicy";
import type { TaskDetail, TaskView } from "../../src/shared/tasks";
import { MERGE_WORDS } from "../../src/shared/vocabulary";
import { builtinOfferRow, CLICKED_ROW_PROVENANCE } from "../helpers/readerOffers";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { promptInput } from "./prompt";
import {
  expandDock,
  expectRecordBar,
  expectRecordBody,
  feedLine,
  hideRecord,
  nowFrame,
  nowRowGroup,
  openGroup,
  pressRow,
  recordBarButton,
  recordCard,
  rowAtRest,
  startedLine,
  statusLine,
} from "./rails";
import {
  SEQ_BUG_NO,
  SEQ_BUG_NO_ASK,
  SEQ_BUG_SHOWN,
  SEQ_BUG_SHOWN_ASK,
  SEQ_BUG_YES,
  SEQ_BUG_YES_ASK,
  SEQ_CHECKED,
  SEQ_CHECKED_ASK,
  SEQ_FEATURE,
  SEQ_FEATURE_ASK,
  SEQ_IMPLEMENT_AMENDED_GOAL,
  SEQ_IMPLEMENT_CARD_TITLE,
  SEQ_IMPLEMENT_GOAL,
  SEQ_IMPLEMENT_LINE,
  SEQ_NOT_REPRODUCED_TITLE,
  SEQ_NOT_REPRODUCED_WAYS,
  SEQ_PLAN_CARD_BODY,
  SEQ_PLAN_CARD_TITLE,
  SEQ_PLAN_CHOICE,
  SEQ_PLAN_FINAL_SPEC,
  SEQ_PLAN_LINE,
  SEQ_PLAN_MANY_LABEL,
  SEQ_PROTOTYPE,
  SEQ_PROTOTYPE_ASK,
  SEQ_PROTOTYPE_BUILD_GOAL,
  SEQ_PROTOTYPE_CARD_BODY,
  SEQ_PROTOTYPE_CARD_TITLE,
  SEQ_PROTOTYPE_CHOICE,
  SEQ_PROTOTYPE_PLAN_GOAL,
  SEQ_PROTOTYPE_SPEC,
  SEQ_REPRODUCED_YES,
  SEQ_ROW_FIX_GOAL,
  SEQ_ROW_ISSUE,
  SEQ_ROW_NO,
  SEQ_ROW_NOT_REPRODUCED_TITLE,
  SEQ_ROW_NOT_REPRODUCED_WAYS,
  SEQ_ROW_REPRODUCED_YES,
  SEQ_ROW_YES,
  SEQ_SAVED,
  SEQ_SAVED_ASK,
  SEQ_SAVED_BOTTOM_LABEL,
  SEQ_SAVED_BUILD_GOAL,
  SEQ_SAVED_CARD_BODY,
  SEQ_SAVED_CARD_TITLE,
  SEQ_SAVED_CHOICE,
  SEQ_SAVED_SPEC,
  SEQ_SHOWN_FIX_LABEL,
  SEQ_SHOWN_REPRO_TITLE,
  SEQ_SMALL,
  SEQ_SMALL_ASK,
  SEQ_SMALL_PLAN_SKIP,
  SEQ_START_SHOWN_FIX,
  SEQ_THREAD_ANSWER,
  SEQ_THREAD_REPLY,
  seqGoal,
  sequences,
} from "./scenarios/sequences";
import { cardReply, showCard, shownCard, shownCardFrame, shownEntry } from "./stack";

const SEQ_ROW_YES_ID = "rowyes01";
const SEQ_ROW_NO_ID = "rowno001";

/**
 * The basis section's sentences that name work to start from, each up to
 * the ref it names (`renderBasisSection`): a live branch, a kept ref, or
 * starting work copied in. A brief grounded in an answer names none.
 */
const START_FROM_WORDS = (["branch", "keptRef", "startingRef"] as const).map((field) => {
  const ref = "ref-this-check-names";
  const line =
    renderBasisSection({ key: "K", title: "T", [field]: ref })
      .split("\n")
      .find((text) => text.includes(ref)) ?? "";
  const words = line.slice(0, Math.max(0, line.indexOf(ref)));
  if (!words) throw new Error(`The basis section names no ${field}`);
  return words;
});

/** What a discard or a drop says on the feed (`taskFeed`, `settleWords`), in any case. */
const DISCARD_WORDS = [DISCARDED_LINE, settlingText("discard", undefined, false), droppedLine("")];

/**
 * Sequences (docs/sequences.md, contracts v4.6 and v4.19): an ask of more
 * than one step becomes an ordinary parent task with child steps (a
 * one-step ask is one task with no parent), and every hand-off between the
 * steps runs through primitives the host already has - a planned child
 * naming its basis, `update_task start_policy: when-ready` on the wake the Firstmate
 * already gets, the basis section in the next step's brief, and a parent no
 * crewmate holds closing with its last child.
 *
 * The mock Firstmate follows the served instructions by script (the point
 * is the host's record, the hand-off, the brief and the parent's close,
 * not the model's judgment); everything else is the real app: the real
 * Firstmate turn and tools, real crewmate sessions, the real card chrome
 * and click, the real settle, the real now panel.
 */

let launched: LaunchedApp;
let userDataDir: string;

test.beforeAll(async () => {
  userDataDir = scratchDir("infinitary-sequences-");
  // Two bugs a reader's offer rows filed for later, as the captain's Keep for
  // later files them: a reproduce step on the open issue, waiting until
  // someone starts it.
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db });
  for (const [id, row] of [
    [SEQ_ROW_YES_ID, SEQ_ROW_YES],
    [SEQ_ROW_NO_ID, SEQ_ROW_NO],
  ] as const) {
    const offer = builtinOfferRow("reproduce", row);
    tasks.create({
      id,
      kind: "work",
      title: row.reproduce,
      goal: row.goal,
      prompt: offer.brief,
      shape: buildRowShape(offer),
      repoId: null,
      startPolicy: "on-request",
      actor: "captain",
    });
  }
  db.close();
  launched = await launchApp({ withMockProvider: true, scenarios: [sequences], userDataDir });
});

test.afterAll(async () => {
  await launched.close();
});

async function ask(page: Page, words: string): Promise<void> {
  const input = promptInput(page);
  await input.click();
  await input.fill(words);
  await input.press("Enter");
}

async function board(page: Page): Promise<TaskView[]> {
  return (await page.evaluate(() => window.infinitary.tasks.board())).tasks;
}

async function rowTitled(page: Page, title: string): Promise<TaskView> {
  let found: TaskView | undefined;
  await expect
    .poll(
      async () => {
        found = (await board(page)).find((task) => task.title === title);
        return found?.id ?? null;
      },
      { timeout: 30_000 },
    )
    .not.toBeNull();
  return found as TaskView;
}

function detailOf(page: Page, id: string): () => Promise<TaskDetail> {
  return () => page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id);
}

async function servedBrief(needle: string): Promise<string> {
  const find = () =>
    (launched.mockProvider?.requestBodies() ?? []).find(
      (body) => body.includes("You are a crewmate") && body.includes(needle),
    );
  await expect.poll(() => find() ?? null, { timeout: 30_000 }).not.toBeNull();
  return JSON.stringify(JSON.parse(find() as string));
}

/**
 * The card a served brief hands over as a file (FI3-700), read the way the
 * crewmate opens it. The brief is the served request's JSON text, so its
 * line breaks are escaped.
 */
function handedCard(brief: string): { file: string; body: string } {
  const file = /open it to read the card:\\n- ([^"\\]+)/.exec(brief)?.[1];
  if (!file) throw new Error("the served brief names no card file");
  return { file, body: readFileSync(file, "utf8") };
}

async function cardShown(page: Page, title: string): Promise<void> {
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.infinitary.cards.list())).some(
          (card) => card.title === title,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  // A lone card has no pager; page only when the stack holds more than one.
  if ((await page.evaluate(() => window.infinitary.cards.list())).length > 1) {
    await showCard(page, title);
  }
  await expect(shownCard(page, title)).toBeVisible({ timeout: 30_000 });
}

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("a feature ask: plan, the captain's choice, the grounded implement step, and the parent's close", async ({}, testInfo) => {
  const { page } = launched;
  await ask(page, SEQ_FEATURE_ASK);

  const parent = await rowTitled(page, SEQ_FEATURE.parent);
  const plan = await rowTitled(page, SEQ_FEATURE.plan);
  const implement = await rowTitled(page, SEQ_FEATURE.implement);
  const parentDetail = detailOf(page, parent.id);
  const planDetail = detailOf(page, plan.id);
  const implementDetail = detailOf(page, implement.id);
  await expect.poll(parentDetail, { timeout: 30_000 }).toMatchObject({
    status: "open",
    startPolicy: "on-request",
    assignee: null,
  });
  await expect.poll(planDetail, { timeout: 30_000 }).toMatchObject({
    status: "active",
    parentId: parent.id,
    deliverable: "answer",
  });
  expect(await implementDetail()).toMatchObject({
    status: "open",
    parentId: parent.id,
    startPolicy: "on-request",
  });

  // The planner's proposal card; the captain says a word under it, then
  // chooses. The choice is what tells the Firstmate the next step's turn
  // has come.
  await cardShown(page, SEQ_PLAN_CARD_TITLE);
  const reply = cardReply(page).field;
  await reply.click();
  await reply.fill(SEQ_THREAD_REPLY);
  await cardReply(page).send.click();
  await expect(shownEntry(page).getByText(SEQ_THREAD_ANSWER)).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => (await planDetail()).outcome, { timeout: 30_000 })
    .toBe(SEQ_PLAN_FINAL_SPEC);
  // Settings edited immediately before approval reach the closed answer's builder.
  const frame = cardBody(page, SEQ_PLAN_CARD_TITLE);
  await frame.locator("#sample-count").fill("4");
  const offeredCardId = (await page.evaluate(() => window.infinitary.cards.list())).find(
    (card) => card.title === SEQ_PLAN_CARD_TITLE,
  )?.id;
  if (!offeredCardId) throw new Error("plan offer disappeared");
  const answers = shownCardFrame(page).getByLabel(SEQ_PLAN_MANY_LABEL);
  await answers.evaluate((element) => (element as HTMLInputElement).click());
  const evidenceDir = testInfo.outputPath("approval-handoff");
  mkdirSync(evidenceDir, { recursive: true });
  await page.screenshot({ path: `${evidenceDir}/accepted-plan.png` });
  await page.screenshot({ path: testInfo.outputPath("saved-choices.png") });
  await page.getByRole("button", { name: SEQ_PLAN_CHOICE }).click();
  await expect.poll(planDetail, { timeout: 30_000 }).toMatchObject({
    status: "done",
    closedReason: "answered",
  });

  // The Firstmate started the implement step on that wake, grounded: its
  // basis answered, so the served brief carries what the plan established.
  await expect.poll(implementDetail, { timeout: 30_000 }).toMatchObject({ status: "active" });
  const brief = await servedBrief(SEQ_IMPLEMENT_GOAL);
  expect(brief).toContain("q2_count:");
  expect(brief).toContain("many");
  // A repeated delivered click has no remaining card; no extra implementation starts.
  const closedCardId = offeredCardId;
  await page.evaluate((id) => window.infinitary.cards.act(id, "group", "chrome"), closedCardId);
  expect((await board(page)).filter((task) => task.title === SEQ_FEATURE.implement)).toHaveLength(
    1,
  );
  writeFileSync(`${evidenceDir}/served-brief.json`, brief);
  writeFileSync(`${evidenceDir}/task-state.json`, JSON.stringify(await implementDetail(), null, 2));

  expect(brief).toContain(`Goal: ${SEQ_IMPLEMENT_AMENDED_GOAL}`);
  expect(brief).toContain(`grounded in ${plan.key}`);
  // The plan's card reaches the builder whole, as a file it opens; the
  // brief names the file and pastes none of the card's markup.
  const handed = handedCard(brief);
  expect(handed.body).toBe(SEQ_PLAN_CARD_BODY);
  expect(brief).not.toContain("<legend>How many records?</legend>");
  writeFileSync(`${evidenceDir}/handed-card.json`, JSON.stringify(handed, null, 2));
  // The receipt is pinned independently of later planner/builder reports.
  const pinned = (await implementDetail()).events.find((event) => event.kind === "briefed");
  expect(pinned?.text).toContain(SEQ_IMPLEMENT_AMENDED_GOAL);
  expect(pinned?.text).toContain(SEQ_PLAN_FINAL_SPEC);
  writeFileSync(
    testInfo.outputPath("spec-receipt.json"),
    JSON.stringify(
      {
        servedRequest: JSON.parse(brief),
        pinned: pinned?.text,
        amendedGoal: (await implementDetail()).goal,
      },
      null,
      2,
    ),
  );
  // The plan step recorded the final agreed spec - the captain's tweak
  // included - and that record, with his choice, is what the implementer
  // starts from.
  expect(brief).toContain(SEQ_PLAN_FINAL_SPEC);
  expect(brief).toContain(`The captain closed it by choosing \\"${SEQ_PLAN_CHOICE}\\".`);
  expect(brief).toContain(`- captain: ${SEQ_THREAD_REPLY}`);
  expect(brief).toContain(JSON.stringify('sample-count: "4", changed').slice(1, -1));
  // The document's implement line reached the crewmate word for word, as a
  // constraint under the captain's words, which outrank it.
  const words = brief.indexOf(
    `outrank every elaboration below, including your own:\\n${SEQ_FEATURE_ASK}`,
  );
  const relayed = brief.indexOf(`Constraints:\\n- ${SEQ_IMPLEMENT_LINE}`);
  expect(words).toBeGreaterThan(-1);
  expect(relayed).toBeGreaterThan(words);
  // The plan step was an answer: its scratch copy is gone and nothing was
  // saved from it, so the brief names no working copy to start from.
  for (const words of START_FROM_WORDS) expect(brief).not.toContain(words);

  await cardShown(page, SEQ_IMPLEMENT_CARD_TITLE);
  await expect(
    cardBody(page, SEQ_IMPLEMENT_CARD_TITLE).getByRole("heading", { name: "After", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: `${evidenceDir}/implementation-started.png` });

  await page.getByRole("button", { name: MERGE_WORDS.land, exact: true }).click();
  await expect.poll(implementDetail, { timeout: 30_000 }).toMatchObject({
    status: "done",
    closedReason: "landed",
  });

  // The parent had nothing of its own to settle: it closes with its last
  // child, and says so once.
  await expect.poll(parentDetail, { timeout: 30_000 }).toMatchObject({
    status: "done",
    closedReason: "finished",
  });
  await expect(statusLine(page, parent.key)).toBeVisible({ timeout: 30_000 });
  await expandDock(page, "now");
  const landed = nowFrame(page).locator('[data-now-group-header="landed"]');
  await landed.evaluate((el) => (el as HTMLElement).click());
  await expect(
    nowFrame(page).locator('[data-now-group="landed"]').locator(`[data-now-key="${parent.key}"]`),
  ).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: test.info().outputPath("sequences-feature-landed.png") });
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("a plan saved for later: Save and defer files its build on request, and Start builds it from the plan", async ({}, testInfo) => {
  const { page } = launched;
  await ask(page, SEQ_SAVED_ASK);

  const plan = await rowTitled(page, SEQ_SAVED.plan);
  const planDetail = detailOf(page, plan.id);
  await expect.poll(planDetail, { timeout: 30_000 }).toMatchObject({
    status: "active",
    parentId: null,
    deliverable: "answer",
  });

  await cardShown(page, SEQ_SAVED_CARD_TITLE);
  await shownCardFrame(page)
    .getByLabel(SEQ_SAVED_BOTTOM_LABEL)
    .evaluate((element) => (element as HTMLInputElement).click());
  await page.screenshot({ path: testInfo.outputPath("saved-plan-card.png") });
  await page.getByRole("button", { name: SEQ_SAVED_CHOICE, exact: true }).click();
  await expect.poll(planDetail, { timeout: 30_000 }).toMatchObject({
    status: "done",
    closedReason: "answered",
  });

  const build = await rowTitled(page, SEQ_SAVED.build);
  const buildDetail = detailOf(page, build.id);
  await expect(feedLine(page, new RegExp(SEQ_SAVED.build))).toBeVisible({ timeout: 30_000 });
  expect(await buildDetail()).toMatchObject({
    status: "open",
    startPolicy: "on-request",
    assignee: null,
    parentId: null,
  });
  expect((await board(page)).filter((task) => task.title === SEQ_SAVED.build)).toHaveLength(1);
  await expandDock(page, "now");
  await openGroup(page, "backlog");
  await expect.poll(() => nowRowGroup(page, build.key), { timeout: 30_000 }).toBe("backlog");
  await rowAtRest(page, build.key);
  await page.screenshot({ path: testInfo.outputPath("saved-build-planned.png") });

  await pressRow(page, build.key);
  await expect(recordCard(page)).toHaveAttribute("data-task-record", build.id);
  await expectRecordBody(page);
  expect(await expectRecordBar(page)).toMatchObject({ next: "start" });
  await page.screenshot({ path: testInfo.outputPath("saved-build-record.png") });
  await recordBarButton(page, "next").click();
  await expect.poll(buildDetail, { timeout: 30_000 }).toMatchObject({ status: "active" });

  // The builder starts from the saved plan: its recorded spec, the card
  // whole, the answer picked and the choice, under the captain's words.
  const brief = await servedBrief(SEQ_SAVED_BUILD_GOAL);
  writeFileSync(testInfo.outputPath("saved-build-brief.json"), brief);
  expect(brief).toContain(`grounded in ${plan.key}`);
  expect(brief).toContain(SEQ_SAVED_SPEC);
  expect(brief).toContain(`The captain closed it by choosing \\"${SEQ_SAVED_CHOICE}\\".`);
  expect(brief).toContain(
    JSON.stringify(`version_line: "${SEQ_SAVED_BOTTOM_LABEL}" (bottom)`).slice(1, -1),
  );
  expect(handedCard(brief).body).toBe(SEQ_SAVED_CARD_BODY);
  const words = brief.indexOf(
    `outrank every elaboration below, including your own:\\n${SEQ_SAVED_ASK}`,
  );
  expect(words).toBeGreaterThan(-1);
  expect(brief.indexOf(`Constraints:\\n- ${SEQ_IMPLEMENT_LINE}`)).toBeGreaterThan(words);
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("an ask for a prototype is a plan whose card is a playable preview, and Approve and build hands its setting to the builder", async ({}, testInfo) => {
  const { page } = launched;
  await ask(page, SEQ_PROTOTYPE_ASK);

  // The plan line of the sequences guide the Firstmate read sends the ask to one read-only
  // plan step, no parent, and reaches its crewmate word for word.
  const plan = await rowTitled(page, SEQ_PROTOTYPE.plan);
  const planDetail = detailOf(page, plan.id);
  await expect.poll(planDetail, { timeout: 30_000 }).toMatchObject({
    status: "active",
    parentId: null,
    deliverable: "answer",
  });
  expect((await planDetail()).intent?.constraints).toEqual([
    { kind: "read-only" },
    { kind: "free", text: SEQ_PLAN_LINE },
  ]);
  const planBrief = await servedBrief(SEQ_PROTOTYPE_PLAN_GOAL);
  expect(planBrief).toContain(SEQ_PLAN_LINE);
  writeFileSync(testInfo.outputPath("prototype-plan-brief.json"), planBrief);

  await cardShown(page, SEQ_PROTOTYPE_CARD_TITLE);

  const frame = cardBody(page, SEQ_PROTOTYPE_CARD_TITLE);
  await frame.locator("#tilt").evaluate((input: HTMLInputElement) => {
    input.value = "42";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(frame.locator("#reading")).toHaveText("42°");
  await page.screenshot({ path: testInfo.outputPath("prototype-plan-card.png") });
  await page.getByRole("button", { name: SEQ_PROTOTYPE_CHOICE, exact: true }).click();

  // The click closes the answer; the control never reached its author.
  await expect.poll(planDetail, { timeout: 30_000 }).toMatchObject({
    status: "done",
    closedReason: "answered",
  });
  expect((await planDetail()).events.filter((event) => event.kind === "steered")).toHaveLength(0);

  // The Firstmate starts one builder grounded on the plan; its brief carries
  // the card whole as a file, the choice and the staged setting.
  const build = await rowTitled(page, SEQ_PROTOTYPE.build);
  await expect.poll(detailOf(page, build.id), { timeout: 30_000 }).toMatchObject({
    status: "active",
    parentId: null,
  });
  expect((await board(page)).filter((task) => task.title === SEQ_PROTOTYPE.build)).toHaveLength(1);
  const brief = await servedBrief(SEQ_PROTOTYPE_BUILD_GOAL);
  writeFileSync(testInfo.outputPath("prototype-build-brief.json"), brief);
  expect(brief).toContain(`grounded in ${plan.key}`);
  expect(brief).toContain(SEQ_PROTOTYPE_SPEC);
  expect(brief).toContain(`The captain closed it by choosing \\"${SEQ_PROTOTYPE_CHOICE}\\".`);
  expect(brief).toContain(JSON.stringify('look: {"tiltDeg":42} (JSON), changed').slice(1, -1));
  expect(handedCard(brief).body).toBe(SEQ_PROTOTYPE_CARD_BODY);
  const words = brief.indexOf(
    `outrank every elaboration below, including your own:\\n${SEQ_PROTOTYPE_ASK}`,
  );
  expect(words).toBeGreaterThan(-1);
  expect(brief.indexOf(`Constraints:\\n- ${SEQ_IMPLEMENT_LINE}`)).toBeGreaterThan(words);
  await page.screenshot({ path: testInfo.outputPath("prototype-build-started.png") });
});

test("a single-place change declares its plan skip: one running task, no parent", async () => {
  const { page } = launched;
  const before = (await board(page)).map((task) => task.id);
  await ask(page, SEQ_SMALL_ASK);
  const implement = await rowTitled(page, SEQ_SMALL.implement);
  await expect.poll(detailOf(page, implement.id), { timeout: 30_000 }).toMatchObject({
    status: "active",
    parentId: null,
    skippedPlanBecause: SEQ_SMALL_PLAN_SKIP,
  });
  await expect(feedLine(page, planSkippedText(SEQ_SMALL_PLAN_SKIP))).toBeVisible();
  const added = (await board(page)).filter((task) => !before.includes(task.id));
  expect(added.map((task) => task.title)).toEqual([SEQ_SMALL.implement]);
  await pressRow(page, implement.key);
  await expect(recordCard(page)).toHaveAttribute("data-task-record", implement.id);
  await expectRecordBody(page);
  const record = recordCard(page);
  await record
    .locator('[data-record-section="words"] > summary')
    .evaluate((el) => (el as HTMLElement).click());
  await expect(record.locator("[data-record-plan-skip]")).toHaveText(SEQ_SMALL_PLAN_SKIP);
  await page.screenshot({ path: test.info().outputPath("sequences-direct-build.png") });
  await hideRecord(page).click();
});

test("a bug that reproduces: the fix starts on the reproduction, and the reproduce step closes answered", async () => {
  const { page } = launched;
  await ask(page, SEQ_BUG_YES_ASK);
  const parent = await rowTitled(page, SEQ_BUG_YES.parent);
  const reproduce = await rowTitled(page, SEQ_BUG_YES.reproduce);
  const fix = await rowTitled(page, SEQ_BUG_YES.fix);
  const fixDetail = detailOf(page, fix.id);
  const reproduceDetail = detailOf(page, reproduce.id);
  // The reproduce step is an answer: the Firstmate declares it read-only, as its guide says.
  await expect.poll(reproduceDetail, { timeout: 30_000 }).toMatchObject({
    deliverable: "answer",
  });

  // "reproduced: yes" is the Firstmate's cue: the fix starts grounded on
  // the reproduction...
  await expect.poll(fixDetail, { timeout: 30_000 }).toMatchObject({
    status: "active",
    parentId: parent.id,
  });
  const brief = await servedBrief(seqGoal(SEQ_BUG_YES.fix));
  expect(brief).toContain(`grounded in ${reproduce.key}`);
  expect(brief).toContain(SEQ_REPRODUCED_YES);
  // An answer's scratch copy holds nothing of its answer: no branch is named.
  for (const words of START_FROM_WORDS) expect(brief).not.toContain(words);

  // ...and the reproduce step, a step the Firstmate ran, closes as answered:
  // its answer was used, never thrown away.
  await expect.poll(reproduceDetail, { timeout: 30_000 }).toMatchObject({
    status: "done",
    closedReason: "answered",
  });
  // Its line names the task its answer carries on in.
  await expect(statusLine(page, reproduce.key)).toContainText(fix.key, { timeout: 30_000 });
  const feed = await page.evaluate(() => window.infinitary.feed.recent());
  for (const line of feed.filter((entry) => entry.text.includes(SEQ_BUG_YES.reproduce))) {
    for (const words of DISCARD_WORDS)
      expect(line.text.toLowerCase()).not.toContain(words.toLowerCase());
    expect(line.kind).not.toBe("warn");
  }
  // Closing state above proves the answer was retained; a pinned brief may
  // legitimately explain that the answer task's scratch copy is discarded.
  // A step the Firstmate runs was told its report is the answer handed on.
  expect(await servedBrief(seqGoal(SEQ_BUG_YES.reproduce))).toContain(
    "Your report is that answer and is handed to the next step verbatim",
  );
  // The ask itself lives on with its fix.
  expect(await detailOf(page, parent.id)()).toMatchObject({ status: "open" });
});

test("a check the build waits on closes answered into the build, and the build is no longer held", async () => {
  const { page } = launched;
  await ask(page, SEQ_CHECKED_ASK);
  const build = await rowTitled(page, SEQ_CHECKED.build);
  const check = await rowTitled(page, SEQ_CHECKED.check);
  const buildDetail = detailOf(page, build.id);
  const checkDetail = detailOf(page, check.id);
  // The build is under way, and the check is a step of the Firstmate's own
  // that the build waits on: while it is live it holds the build's merge.
  await expect.poll(checkDetail, { timeout: 30_000 }).toMatchObject({
    deliverable: "answer",
    blocks: [build.key],
  });

  // The check passes, and the Firstmate closes it as answered: nothing names
  // it as a basis, but the build that waited on it is where its answer went.
  await expect.poll(checkDetail, { timeout: 30_000 }).toMatchObject({
    status: "done",
    closedReason: "answered",
  });
  await expect(statusLine(page, check.key)).toContainText(build.key, { timeout: 30_000 });
  const feed = await page.evaluate(() => window.infinitary.feed.recent());
  for (const line of feed.filter((entry) => entry.text.includes(SEQ_CHECKED.check))) {
    for (const words of DISCARD_WORDS)
      expect(line.text.toLowerCase()).not.toContain(words.toLowerCase());
    expect(line.kind).not.toBe("warn");
  }
  expect(await buildDetail()).toMatchObject({
    status: "active",
    blockedBy: [],
    flags: { blocked: false },
  });
});

test("a repro the captain asked to see is his: the Firstmate leaves it, and his click closes it", async () => {
  const { page } = launched;
  await ask(page, SEQ_BUG_SHOWN_ASK);
  const reproduce = await rowTitled(page, SEQ_BUG_SHOWN.reproduce);
  const fix = await rowTitled(page, SEQ_BUG_SHOWN.fix);
  const reproduceDetail = detailOf(page, reproduce.id);
  // His own ask lands as a card, the way his questions always have.
  expect(await servedBrief(seqGoal(SEQ_BUG_SHOWN.reproduce))).toContain("it lands as one card");
  await cardShown(page, SEQ_SHOWN_REPRO_TITLE);

  // He says to start the fix before choosing: the fix starts, and the
  // Firstmate leaves the repro alone - it is his, not a step of its own.
  await ask(page, SEQ_START_SHOWN_FIX);
  await expect.poll(detailOf(page, fix.id), { timeout: 30_000 }).toMatchObject({
    status: "active",
  });
  await expect(startedLine(page, fix.key)).toBeVisible({ timeout: 30_000 });
  expect(await reproduceDetail()).toMatchObject({ status: "active" });
  await expect(shownCard(page, SEQ_SHOWN_REPRO_TITLE)).toBeVisible();

  await page.getByRole("button", { name: SEQ_SHOWN_FIX_LABEL, exact: true }).click();
  await expect.poll(reproduceDetail, { timeout: 30_000 }).toMatchObject({
    status: "done",
    closedReason: "answered",
  });
  const close = (await reproduceDetail()).events.find(
    (event) => (event.data as { reason?: string } | null)?.reason === "answered",
  );
  expect(close).toMatchObject({ actor: "captain", text: `chose "${SEQ_SHOWN_FIX_LABEL}"` });
});

test("a bug that does not reproduce: the owner shows the decision and no fix starts", async () => {
  const { page } = launched;
  await ask(page, SEQ_BUG_NO_ASK);
  const reproduce = await rowTitled(page, SEQ_BUG_NO.reproduce);
  const fix = await rowTitled(page, SEQ_BUG_NO.fix);
  await cardShown(page, SEQ_NOT_REPRODUCED_TITLE);
  for (const way of SEQ_NOT_REPRODUCED_WAYS) {
    await expect(page.getByRole("button", { name: way, exact: true })).toBeVisible();
  }
  const cards = await page.evaluate(() => window.infinitary.cards.list());
  expect(cards.filter((card) => card.title === SEQ_NOT_REPRODUCED_TITLE)).toHaveLength(1);
  expect(cards.find((card) => card.title === SEQ_NOT_REPRODUCED_TITLE)).toMatchObject({
    taskId: reproduce.id,
    author: "crewmate",
  });
  expect(cards.some((card) => card.taskId === reproduce.id && card.author === "firstmate")).toBe(
    false,
  );
  expect(await detailOf(page, fix.id)()).toMatchObject({ status: "open" });
});

/** The captain's Start on a task waiting in the backlog, from its record. */
async function startFromRecord(page: Page, key: string): Promise<void> {
  await expandDock(page, "now");
  await openGroup(page, "backlog");
  await expect.poll(() => nowRowGroup(page, key), { timeout: 30_000 }).toBe("backlog");
  await rowAtRest(page, key);
  await pressRow(page, key);
  await expectRecordBody(page);
  expect(await expectRecordBar(page)).toMatchObject({ next: "start" });
  await recordBarButton(page, "next").click();
}

test("a Build row's bug that reproduces: the fix starts built on the reproduction", async () => {
  const { page } = launched;
  const reproduce = await rowTitled(page, SEQ_ROW_YES.reproduce);
  const reproduceDetail = detailOf(page, reproduce.id);
  expect(await reproduceDetail()).toMatchObject({
    status: "open",
    startPolicy: "on-request",
    deliverable: "answer",
  });
  await startFromRecord(page, reproduce.key);
  // Its crewmate starts from the row's goal and why and where they came
  // from, never the issue's number or link.
  const started = await servedBrief(CLICKED_ROW_PROVENANCE);
  expect(started).toContain(SEQ_ROW_YES.goal);
  expect(started).not.toContain(`#${SEQ_ROW_ISSUE.number}`);
  expect(started).not.toContain(SEQ_ROW_ISSUE.url);

  // "reproduced: yes" starts the fix built on the reproduction.
  const fix = await rowTitled(page, SEQ_ROW_YES.fix);
  await expect.poll(detailOf(page, fix.id), { timeout: 30_000 }).toMatchObject({
    status: "active",
  });
  const brief = await servedBrief(SEQ_ROW_FIX_GOAL);
  expect(brief).toContain(`grounded in ${reproduce.key}`);
  expect(brief).toContain(SEQ_ROW_REPRODUCED_YES);
  await expect.poll(reproduceDetail, { timeout: 30_000 }).toMatchObject({
    status: "done",
    closedReason: "answered",
  });
});

test("a Build row's bug that does not reproduce: its crewmate's card offers asking the reporter, keeping it or closing it", async () => {
  const { page } = launched;
  const reproduce = await rowTitled(page, SEQ_ROW_NO.reproduce);
  await startFromRecord(page, reproduce.key);
  await cardShown(page, SEQ_ROW_NOT_REPRODUCED_TITLE);
  for (const way of SEQ_ROW_NOT_REPRODUCED_WAYS)
    await expect(page.getByRole("button", { name: way, exact: true })).toBeVisible();
  const cards = await page.evaluate(() => window.infinitary.cards.list());
  expect(cards.find((card) => card.title === SEQ_ROW_NOT_REPRODUCED_TITLE)).toMatchObject({
    taskId: reproduce.id,
    author: "crewmate",
  });
  await expect
    .poll(async () => (await detailOf(page, reproduce.id)()).outcome ?? "", { timeout: 30_000 })
    .toContain("reproduced: no");
});
