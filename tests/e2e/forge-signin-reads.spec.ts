import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { parseApiRequest } from "../../src/core/forge";
import { FOLLOWUP_PROVENANCE_OPENING } from "../../src/core/orchestrator/intentBrief";
import { UNSAFE_DATA_READER_ANSWERS } from "../../src/core/orchestrator/workShape";
import {
  cardReaderUnsafeData,
  cardReaderWritesTitle,
  feedUnsafeDataReaderReported,
} from "../../src/shared/i18n/messages.generated";
import { ASK_ROW_WORDS, INTEGRATION_APPROVAL_WORDS } from "../../src/shared/integrations";
import { NEVER_SENT_AGAIN } from "../../src/shared/writeAsk";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import {
  PAGED_REPOSITORY,
  READS_ANYWHERE_MARKER,
  savedWriteAsks,
  UNSAFE_DATA_READER_ASK,
  UNSAFE_DATA_READER_CARD,
  UNSAFE_DATA_READER_CARD_WORDS,
  UNSAFE_DATA_READER_CHANGE_MARKER,
  UNSAFE_DATA_READER_FILE,
  UNSAFE_DATA_READER_FOLLOWUP,
  UNSAFE_DATA_READER_MARKER,
  UNSAFE_DATA_READER_WRITES,
  UNSAFE_DATA_READER_WRITTEN,
  WRITE_ASK_ANSWER_MARKER,
  WRITE_ASK_CARD_TITLE,
  WRITE_ASK_MARKER,
  writeAskCall,
} from "./apiWriteCases";
import {
  type ArrangeOptions,
  arrangeSignin,
  askFirstmate as askFirstmateOn,
  git,
  send,
  sendWriteWords,
} from "./forgeSigninFixtures";
import { cardBody } from "./frames";
import {
  type GitHubStub,
  STUB_JOB_FAILURE_LINE,
  STUB_NOTIFICATION_TITLE,
  STUB_SECOND_PAGE_TITLE,
} from "./githubStub";
import type { LaunchedApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot } from "./pictures";
import {
  approveBuildRowLater,
  copiesOf,
  crewmateTurnTools,
  expectBuildRowFiled,
  expectBuildRowNotice,
  expectBuildRowShown,
  firstmateTurnWith,
  READER_RUNTIMES,
  readerMarked,
} from "./readerJourney";
import { readSavedData } from "./savedData";
import { continueChange } from "./scenarios/continueChange";
import {
  forgeSignin,
  WORKFLOW_DISPATCH_MARKER,
  WORKFLOW_EVIDENCE_MARKER,
} from "./scenarios/forgeSignin";
import { forgeSigninReads } from "./scenarios/forgeSigninReads";
import { githubChange } from "./scenarios/githubChange";
import { mergeWriteGuard } from "./scenarios/mergeWriteGuard";
import { unsafeDataReader } from "./scenarios/unsafeDataReader";
import { shownCard } from "./stack";
import { pressKey, typeInto } from "./windowKeys";

/**
 * The GitHub sign-in's reads and writes by a crewmate and the first mate
 * (`forge-signin.spec.ts` holds the sign-in itself; docs/forge.md): each test
 * arranges its own app, projects and GitHub stand-in.
 */

const scenarios = [
  githubChange,
  continueChange,
  forgeSignin,
  unsafeDataReader,
  forgeSigninReads,
  mergeWriteGuard,
];

let launched: LaunchedApp;
let github: GitHubStub;
let userDataDir: string;
let bare: string;
/** Stops what this test started, however it ended. */
let stop: (() => Promise<void>) | undefined;

async function arrange(options: ArrangeOptions): Promise<void> {
  ({ launched, github, userDataDir, bare } = await arrangeSignin(options, scenarios));
  // `launched` is read when the test ends, so a relaunch is the one stopped.
  stop = async () => {
    await launched.close();
    await github.close();
  };
}

test.afterEach(async () => {
  await stop?.();
  stop = undefined;
});

const askFirstmate = (words: string, calls: ScriptedCall[]) =>
  askFirstmateOn(launched, words, calls);

/** The gateway's own refusal of a GraphQL read, as its request parser words it. */
function graphqlRefusal(): string {
  try {
    parseApiRequest("GET", "/graphql", null);
  } catch (caught) {
    return (caught as Error).message;
  }
  throw new Error("The gateway's request parser took a GraphQL read");
}

test("a crewmate on a project kept on this computer reads past the old list through the github.com sign-in, page by page, and never GraphQL", async () => {
  await arrange({ signedIn: true, keptHere: true });
  const title = `notebook ${READS_ANYWHERE_MARKER}`;
  await send(launched.page, `${SPAWN_PROMPT_MARKER} ${title}`);
  let id = "";
  await expect
    .poll(
      async () => {
        const task = (
          await launched.page.evaluate(() => window.infinitary.tasks.board())
        ).tasks.find((row) => row.title === title);
        id = task?.id ?? "";
        return task?.activity;
      },
      { timeout: 45_000 },
    )
    .toBe("idle");
  const outcome =
    (await launched.page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id))
      ?.outcome ?? "";
  // The person's notifications, which the old list kept closed, come back as GitHub answered.
  expect(outcome).toContain(STUB_NOTIFICATION_TITLE);
  // A repository listing's next page by repository id is a path the crewmate reads.
  const next = `/repositories/${PAGED_REPOSITORY.id}/pulls?per_page=1&page=2`;
  expect(outcome).toContain(`"nextPath": "${next}"`);
  expect(outcome).toContain(STUB_SECOND_PAGE_TITLE);
  expect(outcome).toContain(graphqlRefusal());
  // Every read went to GitHub with the app's sign-in; GraphQL never left the app.
  expect(github.requests()).toEqual(
    expect.arrayContaining([
      "GET /notifications",
      `GET /repos/${PAGED_REPOSITORY.fullName}/pulls`,
      `GET /repositories/${PAGED_REPOSITORY.id}/pulls`,
    ]),
  );
  expect(github.requests()).not.toContain("GET /graphql");
  const transcript = `${outcome}\n\nRequests:\n${github.requests().join("\n")}`;
  await test.info().attach("reads-anywhere", { body: transcript, contentType: "text/plain" });
  if (process.env.INFINITARY_TASK_EVIDENCE_DIR)
    writeFileSync(join(process.env.INFINITARY_TASK_EVIDENCE_DIR, "reads-anywhere.txt"), transcript);
});

/**
 * A crewmate's write that waits on its card (FI3-1571 piece 4): the card
 * shows the exact call the app kept, nothing reaches GitHub before the
 * captain's key, then the call goes once; the crewmate hears GitHub's
 * answer once, and the same ask on a revised card sends nothing again.
 */
async function writeAskJourney(title: string, evidenceName: string): Promise<string> {
  const { page } = launched;
  const call = writeAskCall(title);
  const request = `${call.method} ${call.path}`;
  const sent = () => github.requests().filter((entry) => entry === request);
  await send(page, `${SPAWN_PROMPT_MARKER} ${title}`);
  const card = shownCard(page, WRITE_ASK_CARD_TITLE);
  await expect(card).toBeVisible({ timeout: 45_000 });
  const strip = cardBody(page, WRITE_ASK_CARD_TITLE).locator('[data-inf-call="write"]');
  await expect(strip.locator("[data-inf-call-line]")).toHaveText(request);
  await expect(strip.locator("[data-inf-call-body]")).toHaveText(
    JSON.stringify(JSON.parse(call.body ?? "{}"), null, 2),
  );
  expect(sent()).toEqual([]);
  const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
  if (evidence) {
    await resizeWindow(launched.app, page, { width: 1100, height: 860 });
    await page.screenshot({ path: join(evidence, `${evidenceName}.png`) });
    if (evidenceName === "write-ask-other-repository") {
      await heroShot(launched.app, page, {
        region: card,
        anchors: [page.getByRole("button", { name: sendWriteWords("GitHub"), exact: true })],
        name: "write-asks",
      });
    }
  }
  await pressKey(
    page.getByRole("button", { name: sendWriteWords("GitHub"), exact: true }),
    "Enter",
  );
  await expect.poll(sent, { timeout: 20_000 }).toEqual([request]);
  let id = "";
  await expect
    .poll(
      async () => {
        const task = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
          (row) => row.title === title,
        );
        id = task?.id ?? "";
        const detail = id
          ? await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id)
          : undefined;
        return detail?.outcome ?? "";
      },
      { timeout: 45_000 },
    )
    .toMatch(
      new RegExp(
        `Asking again: Card refused[^\\n]*${NEVER_SENT_AGAIN}[\\s\\S]*The answer I heard: 201`,
      ),
    );
  expect(sent()).toEqual([request]);
  const detail = await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id);
  expect(savedWriteAsks(userDataDir, id)).toEqual([
    expect.objectContaining({
      method: call.method,
      path: call.path,
      body: call.body,
      sentAt: expect.any(Number),
      outcome: expect.objectContaining({ kind: "answered", status: 201 }),
    }),
  ]);
  const transcript = `${detail?.outcome ?? ""}\n\nRequests:\n${github.requests().join("\n")}`;
  await test.info().attach(evidenceName, { body: transcript, contentType: "text/plain" });
  if (evidence) writeFileSync(join(evidence, `${evidenceName}.txt`), transcript);
  return id;
}

test("a crewmate's write to another repository waits on its card and goes once on the captain's key", async () => {
  await arrange({ signedIn: true });
  await writeAskJourney(`meterlab ${WRITE_ASK_MARKER} website issue`, "write-ask-other-repository");
});

test("a project kept on this computer asks to create its repository through the github.com sign-in", async () => {
  await arrange({ signedIn: true, keptHere: true });
  await writeAskJourney(`notebook ${WRITE_ASK_MARKER} publish notebook`, "write-ask-publish");
});

test("a task that only answers asks before writing even to its own project, and stays open after the send", async () => {
  await arrange({ signedIn: true });
  const id = await writeAskJourney(`meterlab ${WRITE_ASK_ANSWER_MARKER}`, "write-ask-answer-task");
  const detail = await launched.page.evaluate(
    (taskId) => window.infinitary.tasks.detail(taskId),
    id,
  );
  expect(detail?.status).toBe("active");
});

/**
 * An unsafe data reader (docs/agents-reach.md, "An unsafe data reader"), on a Pi
 * crewmate and on Claude's own client: its session holds only reads, a file
 * outside its working copy is refused, GitHub answers come fenced, a read of
 * another project is refused, and both its writes to its own project, an
 * issue and a run start, wait on the app's one approval card. The captain
 * unticks the run start, so only the issue is sent, once, and picks Keep for
 * later on its offer row, so the row's task is filed and waits.
 */
for (const runtime of READER_RUNTIMES) {
  test(`an unsafe data reader on ${runtime.name} reads only its own project and its writes wait on one approval card`, async () => {
    await arrange({ signedIn: true, claude: runtime.claude });
    const { page } = launched;
    if (!runtime.claude) {
      // An unsafe data reader that would change its project never starts.
      const refused = `meterlab ${UNSAFE_DATA_READER_CHANGE_MARKER}`;
      await send(page, `${SPAWN_PROMPT_MARKER} ${refused}`);
      await expect
        .poll(
          () =>
            (launched.mockProvider?.requestBodies() ?? []).some((raw) =>
              raw.includes(UNSAFE_DATA_READER_ANSWERS),
            ),
          { timeout: 45_000 },
        )
        .toBe(true);
      const board = await page.evaluate(() => window.infinitary.tasks.board());
      expect(board.tasks.some((row) => row.title === refused)).toBe(false);
    }
    const title = `meterlab ${UNSAFE_DATA_READER_MARKER}${runtime.suffix}`;
    const [issue, dispatch] = UNSAFE_DATA_READER_WRITES.map(
      (call) => `${call.method} ${call.path}`,
    );
    await send(page, `${SPAWN_PROMPT_MARKER} ${title}`);
    const cardTitle = cardReaderWritesTitle({ place: "GitHub" });
    const card = shownCard(page, cardTitle);
    await expect(card).toBeVisible({ timeout: 45_000 });
    const rows = cardBody(page, cardTitle).locator("[data-inf-ask-row]");
    await expect(rows).toHaveCount(2, { timeout: 45_000 });
    await expect(rows.nth(0)).toContainText(issue as string);
    await expect(rows.nth(1)).toContainText(dispatch as string);
    await expect(rows.nth(1)).toContainText(ASK_ROW_WORDS.joined);
    for (const row of [0, 1]) await expect(rows.nth(row).getByRole("checkbox")).toBeChecked();
    await expectBuildRowShown(page, cardBody(page, cardTitle));
    const shown = (await page.evaluate(() => window.infinitary.cards.list())).filter(
      (one) => one.meta === "Integration approval",
    );
    expect(shown.map((one) => one.author)).toEqual(["host"]);
    expect(shown[0]?.actions.map((action) => action.label)).toEqual([
      INTEGRATION_APPROVAL_WORDS.deny,
      INTEGRATION_APPROVAL_WORDS.once,
    ]);
    // The record by the card's task: a long title is cut short on the board.
    const id = shown[0]?.taskId ?? "";
    await expect
      .poll(
        async () =>
          (await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id))?.outcome ??
          "",
        { timeout: 45_000 },
      )
      .toContain("Kept as ask");
    const firstReport =
      (await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id))?.outcome ?? "";
    // A file outside its working copy is refused; its own project's answer
    // arrives fenced; another project is never read.
    expect(firstReport).toContain(`${UNSAFE_DATA_READER_FILE} is outside this task's working copy`);
    // The file's own words never reached the crewmate.
    expect(firstReport).not.toMatch(/localhost/);
    expect(firstReport).toContain("github-data");
    expect(firstReport).toContain("Nothing was read");
    expect(firstReport).toContain("Not filed: kept as row");
    // Its report is kept between reader-data marks, and reaches the first
    // mate's own turn that way, its ask of the first mate marked too.
    expect(firstReport).toMatch(/\[\[reader-data fence=[0-9a-f]{16} /);
    const firstmateRead = (words: string) =>
      (launched.mockProvider?.requestBodies() ?? []).some(
        (raw) => raw.includes("spawn_crewmate") && readerMarked(words).test(raw),
      );
    await expect.poll(() => firstmateRead(UNSAFE_DATA_READER_ASK), { timeout: 45_000 }).toBe(true);
    expect(
      (launched.mockProvider?.requestBodies() ?? []).some(
        (raw) =>
          raw.includes("spawn_crewmate") &&
          /\[\[reader-data fence=[0-9a-f]{16} [^\]]*\]\][\s\S]*Nothing was read/.test(raw),
      ),
    ).toBe(true);
    // Its headline is the host's own line, never its words or the reminder.
    expect(
      (await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id))?.outcomeSummary,
    ).toBe(feedUnsafeDataReaderReported());
    // The follow-up it filed reaches the first mate's turn with its title marked.
    await expect
      .poll(() => firstmateRead(UNSAFE_DATA_READER_FOLLOWUP.title), { timeout: 45_000 })
      .toBe(true);
    expect(github.requests()).toContain("GET /repos/octo/meterlab/pulls");
    expect(github.requests()).not.toContain("GET /repos/octo/website/pulls");
    expect(github.requests()).not.toContain(issue);
    expect(github.dispatches()).toEqual([]);
    // Its session held only reads: no shell, no file changes and no browser; web_read is its one way onto the web.
    const tools = crewmateTurnTools(
      (launched.mockProvider?.requestBodies() ?? []).filter((raw) =>
        JSON.stringify(JSON.parse(raw).messages).includes(UNSAFE_DATA_READER_MARKER),
      ),
    );
    expect(tools.length).toBeGreaterThan(0);
    for (const names of tools) {
      for (const name of runtime.reads) expect(names).toContain(name);
      for (const name of ["github_read", "github_write", "web_read"])
        expect(names.some((served: string) => served.endsWith(name))).toBe(true);
      for (const name of runtime.gone) expect(names).not.toContain(name);
      expect(names.some((served: string) => /browser|bash/i.test(served))).toBe(false);
    }
    const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
    const shot = `unsafe-data-reader-${runtime.name.toLowerCase()}`;
    if (evidence) {
      await resizeWindow(launched.app, page, { width: 1100, height: 860 });
      await page.screenshot({ path: join(evidence, `${shot}-card.png`) });
      if (!runtime.claude)
        await heroShot(launched.app, page, {
          region: card,
          anchors: [
            card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.once, exact: true }),
          ],
          name: "unsafe-data-reader",
        });
    }
    await pressKey(rows.nth(1).getByRole("checkbox"), " ");
    await expect(rows.nth(1).getByRole("checkbox")).not.toBeChecked();
    await approveBuildRowLater(card, cardBody(page, cardTitle));
    await expect
      .poll(() => github.requests().filter((entry) => entry === issue), { timeout: 20_000 })
      .toEqual([issue]);
    await expect
      .poll(
        async () =>
          (await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id))?.outcome ??
          "",
        { timeout: 45_000 },
      )
      .toContain(
        "Answered: GitHub answered 201 | sent nothing: The captain did not allow this one.",
      );
    expect(github.dispatches()).toEqual([]);
    expect(github.requests().filter((entry) => entry === issue)).toEqual([issue]);
    const oldestFirst = savedWriteAsks(userDataDir, id).sort((a, b) => a.at - b.at);
    expect(oldestFirst).toEqual([
      expect.objectContaining({
        kind: "build",
        outcome: expect.objectContaining({ kind: "filed", started: false }),
      }),
      expect.objectContaining({
        path: UNSAFE_DATA_READER_WRITES[0]?.path,
        sentAt: expect.any(Number),
        outcome: expect.objectContaining({ kind: "answered", status: 201 }),
      }),
      expect.objectContaining({
        path: UNSAFE_DATA_READER_WRITES[1]?.path,
        outcome: expect.objectContaining({ kind: "refused" }),
      }),
    ]);
    await expectBuildRowFiled(page, github.requests());
    const notice = await expectBuildRowNotice(page, id, launched.mockProvider);
    const detail = await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id);
    const transcript = `First report:\n${firstReport}\n\nAfter the click:\n${detail?.outcome ?? ""}\n\nThe first mate's notice:\n${notice}\n\nSaved asks:\n${JSON.stringify(oldestFirst, null, 2)}\n\nSession tools:\n${JSON.stringify(tools[0])}\n\nRequests:\n${github.requests().join("\n")}`;
    await test.info().attach(shot, { body: transcript, contentType: "text/plain" });
    await expect(card).toBeHidden();
    if (evidence) {
      await page.screenshot({ path: join(evidence, `${shot}-after-click.png`) });
      writeFileSync(join(evidence, `${shot}.txt`), transcript);
    }
    // Its own card, put up once the click answered, says it may carry a
    // stranger's words, and its title reaches the first mate's next turn marked.
    const readerCard = shownCard(page, UNSAFE_DATA_READER_CARD.title);
    await expect(readerCard).toContainText(cardReaderUnsafeData(), { timeout: 45_000 });
    // Its own reply waits under the card; the captain ticks its option and
    // writes their own words under Something else, then sends.
    await expect(page.getByText(UNSAFE_DATA_READER_CARD_WORDS.reply)).toBeVisible({
      timeout: 45_000,
    });
    if (evidence) await readerCard.screenshot({ path: join(evidence, `${shot}-reader-card.png`) });
    const readerBody = cardBody(page, UNSAFE_DATA_READER_CARD.title);
    await pressKey(
      readerBody.getByRole("checkbox", { name: UNSAFE_DATA_READER_CARD_WORDS.option }),
      " ",
    );
    await pressKey(readerBody.getByRole("checkbox", { name: "Something else" }), " ");
    await typeInto(
      readerBody.getByRole("textbox", { name: /^Your own answer to: What should the reply say/ }),
      UNSAFE_DATA_READER_WRITTEN,
    );
    const sent = (launched.mockProvider?.requestBodies() ?? []).length;
    // With a thread open, the card's buttons sit under it, beside the card.
    await pressKey(
      page.getByRole("button", {
        name: UNSAFE_DATA_READER_CARD.actions[0]?.label,
        exact: true,
      }),
      "Enter",
    );
    await expect(readerCard).toBeHidden();
    const followup = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
      (row) => row.title === UNSAFE_DATA_READER_FOLLOWUP.title,
    );
    if (!followup) throw new Error("The reader filed no follow-up");
    const readerKey =
      (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
        (row) => row.id === id,
      )?.key ?? "";
    await askFirstmate(runtime.claude ? "How is the crew doing?" : `Start ${followup.key}.`, [
      { name: "tasks", args: { key: readerKey } },
      ...(runtime.claude
        ? []
        : [{ name: "update_task" as const, args: { task: followup.key, start_now: true } }]),
    ]);
    expect(firstmateRead(UNSAFE_DATA_READER_CARD.title)).toBe(true);
    // In the first mate's turn after the answer, the reader's card title,
    // chosen button and option are marked and the captain's own words are not;
    // its read of the reader's record marks the card's body the same way.
    const turns = (launched.mockProvider?.requestBodies() ?? []).slice(sent);
    const answered = firstmateTurnWith(turns, UNSAFE_DATA_READER_WRITTEN);
    if (!answered) throw new Error("The first mate's turn did not carry the captain's answer");
    // Its read comes back whole in the request after it, where the scripted
    // turn's own outcome holds only its opening.
    const readerRead = firstmateTurnWith(turns, "matching task") ?? "";
    if (evidence) {
      writeFileSync(join(evidence, `${shot}-answered-request.json`), answered);
      writeFileSync(join(evidence, `${shot}-reader-read-request.json`), readerRead);
    }
    // Every copy of the reader's words in that turn sits between marks: its
    // context's card line, the answer-closed wake and the resolution alike.
    for (const words of [
      UNSAFE_DATA_READER_CARD.title,
      UNSAFE_DATA_READER_CARD.actions[0]?.label ?? "",
      UNSAFE_DATA_READER_CARD_WORDS.option,
    ]) {
      const copies = copiesOf(answered, words);
      expect(copies.total, words).toBeGreaterThan(0);
      expect(copies.unmarked, words).toBe(0);
    }
    expect(answered).not.toMatch(readerMarked(UNSAFE_DATA_READER_WRITTEN));
    // Every time the read serves the card's body, as its card and in its
    // decisions, it is marked; on Pi, so is the follow-up's title the start
    // answers with.
    expect(copiesOf(readerRead, UNSAFE_DATA_READER_CARD_WORDS.body).total).toBeGreaterThan(0);
    expect(copiesOf(readerRead, UNSAFE_DATA_READER_CARD_WORDS.body).unmarked).toBe(0);
    if (!runtime.claude)
      expect(copiesOf(readerRead, UNSAFE_DATA_READER_FOLLOWUP.title).total).toBeGreaterThan(0);
    expect(copiesOf(readerRead, UNSAFE_DATA_READER_FOLLOWUP.title).unmarked).toBe(0);
    expect(readerRead).toContain(UNSAFE_DATA_READER_WRITTEN);
    expect(readerRead).not.toMatch(readerMarked(UNSAFE_DATA_READER_WRITTEN));
    if (runtime.claude) return;
    // The follow-up it filed, once started, carries its words marked in its
    // own crewmate's brief: the one offered the report tool, past the app's
    // tool-less ask that sorts the work's kind.
    const brief = async () =>
      (launched.mockProvider?.requestBodies() ?? []).find(
        (raw) => raw.includes(FOLLOWUP_PROVENANCE_OPENING) && crewmateTurnTools([raw]).length > 0,
      ) ?? "";
    await expect.poll(brief, { timeout: 60_000 }).not.toBe("");
    const started = await brief();
    if (evidence) writeFileSync(join(evidence, `${shot}-followup-request.json`), started);
    // Its card's body is saved whole in a file the brief names, marked there.
    const cardFile = started.match(/- (\/[^"\\]+\/source-cards\/[^"\\]+\.html)/)?.[1];
    if (!cardFile) throw new Error("The started follow-up's brief names no card file");
    const savedCard = readFileSync(cardFile, "utf8");
    if (evidence) writeFileSync(join(evidence, `${shot}-followup-card.html`), savedCard);
    expect(savedCard).toMatch(readerMarked(UNSAFE_DATA_READER_CARD_WORDS.body));
    for (const words of [
      UNSAFE_DATA_READER_FOLLOWUP.goal,
      UNSAFE_DATA_READER_FOLLOWUP.why,
      UNSAFE_DATA_READER_CARD_WORDS.reply,
      UNSAFE_DATA_READER_CARD_WORDS.option,
      UNSAFE_DATA_READER_CARD.actions[0]?.label ?? "",
    ])
      expect(started).toMatch(readerMarked(words));
    expect(started).toContain(UNSAFE_DATA_READER_WRITTEN);
    expect(started).not.toMatch(readerMarked(UNSAFE_DATA_READER_WRITTEN));
  });
}

for (const signedIn of [true, false]) {
  test(`a crewmate runs project workflow operations with GitHub signed ${signedIn ? "in" : "out"}`, async () => {
    await arrange({ signedIn });
    const title = `meterlab ${WORKFLOW_DISPATCH_MARKER}`;
    await send(launched.page, `${SPAWN_PROMPT_MARKER} ${title}`);
    let id = "";
    await expect
      .poll(
        async () => {
          const task = (
            await launched.page.evaluate(() => window.infinitary.tasks.board())
          ).tasks.find((row) => row.title === title);
          id = task?.id ?? "";
          return task?.activity;
        },
        { timeout: 45_000 },
      )
      .toBe("idle");
    const detail = await launched.page.evaluate(
      (taskId) => window.infinitary.tasks.detail(taskId),
      id,
    );
    const outcome = detail?.outcome ?? "";
    // The account-level write is kept for the captain's click, never sent.
    const asks = savedWriteAsks(userDataDir, id);
    expect(asks).toEqual([expect.objectContaining({ method: "POST", path: "/user/keys" })]);
    expect(asks[0]?.sentAt).toBeUndefined();
    expect(outcome).not.toMatch(/gho_/);
    if (signedIn) {
      const headSha = git("-C", bare, "rev-parse", "refs/heads/main");
      expect(github.dispatches()).toEqual([
        { workflow: "verify.yml", ref: "main", headSha, inputs: { profile: "alpha", perf: true } },
      ]);
      expect(outcome).toContain('"status": 204');
      expect(outcome).toContain(headSha);
      expect(outcome).toContain('"status": "queued"');
      expect(outcome).toContain('"status": 202');
      expect(outcome).toContain('"conclusion": "cancelled"');
      expect(detail?.delivery?.ci).not.toBe("green");
    } else {
      expect(outcome).toContain("(sign-in)");
      expect(github.requests().some((request) => request.includes("/actions/"))).toBe(false);
    }
    expect(github.requests()).not.toContain("POST /user/keys");
    const transcript = `${outcome}\n\nAccepted requests:\n${JSON.stringify(github.dispatches(), null, 2)}\n\nRequests:\n${github.requests().join("\n")}`;
    await test
      .info()
      .attach("verification-dispatch", { body: transcript, contentType: "text/plain" });
    const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
    if (evidence)
      writeFileSync(
        join(evidence, `workflow-operations-signed-${signedIn ? "in" : "out"}.txt`),
        transcript,
      );
  });
}

test("a crewmate reads a failed job and downloads measurement evidence with the app's sign-in", async ({
  browserName: _browserName,
}, testInfo) => {
  await arrange({ signedIn: true });
  const headSha = git("-C", bare, "rev-parse", "main");
  github.serveWorkflowEvidence(headSha);
  const title = `meterlab ${WORKFLOW_EVIDENCE_MARKER}`;
  await send(launched.page, `${SPAWN_PROMPT_MARKER} ${title}`);
  let id = "";
  await expect
    .poll(
      async () => {
        const task = (
          await launched.page.evaluate(() => window.infinitary.tasks.board())
        ).tasks.find((row) => row.title === title);
        id = task?.id ?? "";
        return task?.activity;
      },
      { timeout: 45_000 },
    )
    .toBe("idle");
  const detail = await launched.page.evaluate(
    (taskId) => window.infinitary.tasks.detail(taskId),
    id,
  );
  expect(detail?.outcome).toContain(STUB_JOB_FAILURE_LINE);
  expect(detail?.outcome).toContain(headSha);
  expect(detail?.outcome).toContain('"controlSeconds":88.41,"candidateSeconds":86.41,"pairs":5');
  expect(detail?.outcome).not.toMatch(/gho_|signed=disposable/);
  const row = readSavedData(
    userDataDir,
    (db) =>
      db.prepare("SELECT worktree_dir AS cwd FROM tasks WHERE id = ?").get(id) as { cwd: string },
  );
  const archive = join(row.cwd, ".infinitary-artifacts/run-10/artifact-30.zip");
  expect(readFileSync(archive)).toEqual(readFileSync("tests/fixtures/forge/measurement.zip"));
  expect(statSync(archive).mode & 0o777).toBe(0o600);
  expect(github.requests()).toEqual(
    expect.arrayContaining([
      "GET /repos/octo/meterlab/actions/runs",
      "GET /repos/octo/meterlab/actions/runs/10/attempts/1/jobs",
      "GET /repos/octo/meterlab/actions/runs/10/artifacts",
      "GET /repos/octo/meterlab/actions/jobs/20/logs",
      "GET /repos/octo/meterlab/actions/artifacts/30/zip",
      "GET /workflow-storage/job.log",
      "GET /workflow-storage/measurement.zip",
    ]),
  );
  await testInfo.attach("workflow-evidence-transcript", {
    body: `${detail?.outcome}\n\nRequests:\n${github.requests().join("\n")}`,
    contentType: "text/plain",
  });
  expect(
    github
      .requests()
      .some((request) => request.startsWith("POST /repos/") || request.startsWith("PUT /repos/")),
  ).toBe(false);
});

test("workflow evidence without the app's GitHub sign-in reports a blocker without contacting GitHub", async ({
  browserName: _browserName,
}, testInfo) => {
  await arrange({ signedIn: false });
  const title = `meterlab ${WORKFLOW_EVIDENCE_MARKER}`;
  await send(launched.page, `${SPAWN_PROMPT_MARKER} ${title}`);
  let outcome = "";
  await expect
    .poll(
      async () => {
        const task = (
          await launched.page.evaluate(() => window.infinitary.tasks.board())
        ).tasks.find((row) => row.title === title);
        if (!task) return "";
        const detail = await launched.page.evaluate(
          (id) => window.infinitary.tasks.detail(id),
          task.id,
        );
        outcome = detail?.outcome ?? "";
        return outcome;
      },
      { timeout: 45_000 },
    )
    .toContain("Not signed in to GitHub");
  expect(github.requests().some((request) => request.includes("/actions/"))).toBe(false);
  await testInfo.attach("workflow-signin-refusal", { body: outcome, contentType: "text/plain" });
});
