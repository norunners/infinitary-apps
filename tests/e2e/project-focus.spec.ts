import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claimLink } from "@core/devices/dial";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { armWatch } from "../../src/core/orchestrator/checkWatch";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { FEEDBACK_WORD } from "../../src/shared/feedback";
import * as m from "../../src/shared/i18n/messages.generated";
import { elsewhereWords } from "../../src/shared/projectFocus";
import { connectClient } from "../helpers/connectionClient";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { emberCrew, waitForFirstmateIdle } from "./crew";
import { askFirstmate, conversation, conversationView, yourBubble } from "./lastTurn";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./mockModels";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { latestServedTurn, servedContext } from "./providerRequest";
import {
  activityFrame,
  dockFrameElement,
  dockSummary,
  dockSummaryParts,
  expandDock,
  nowFrame,
} from "./rails";
import { readSavedData } from "./savedData";
import {
  backgroundPosture,
  WORK_POSTURE_MARKER,
  WORK_POSTURE_QUIET_MARKER,
} from "./scenarios/backgroundPosture";
import { cardLeave, cardReply, pager, showCard, shownCard, stageAtRest } from "./stack";
import { pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

/**
 * Focusing the window on one project from the top bar (INF-1091, the
 * captain's approved plan and answers, docs/project-focus.md), driven by
 * keys as a person with a keyboard drives it: Focus on a project opens the
 * pill's row to the right with focus on the checked pill, the arrows move
 * through it and light the project they rest on, Enter picks and folds the
 * row, Esc folds it back, the Tasks panel lists only the focused project's
 * tasks while the pill's tail says what waits elsewhere, other projects'
 * crew dim on the stage, the focus survives a restart, and Show all
 * projects lets it go. Under focus the card stack holds other projects'
 * cards back and Activity hides their lines (INF-1098, the captain's
 * answers to INF-1091's questions 2 and 3), and the Conversation card's
 * Everything and Cards views and the strip above the message box keep to it
 * too, while All projects brings every round back. A still click on the pill, and
 * the pointer lighting a project, are the browser test's
 * (tests/browser/project-focus-still-click.test.tsx). Every message to the
 * first mate names the filter (INF-6860): from the main box with a project or
 * All projects picked, under a card, kept by a Crewmate tab /feedback line,
 * and from a paired phone as the phone's own focus, or every project at All
 * projects (INF-2820 piece 2, the captain's answer "messages: focus").
 */

const PROJECTS = [
  { repoId: "repo-inf", name: "infinitary", key: "INF" },
  { repoId: "repo-web", name: "website", key: "WEB" },
  { repoId: "repo-lab", name: "quota-lab", key: "LAB" },
] as const;

/** Four finished crewmates across three projects, each kept on the stage. */
const WORK = [
  { id: "inf-1", title: "Fix the Linux window buttons", repoId: "repo-inf" },
  { id: "inf-2", title: "Add the retry probe", repoId: "repo-inf" },
  { id: "web-1", title: "Refresh the pricing page", repoId: "repo-web" },
  { id: "lab-1", title: "Read the quota ledger again", repoId: "repo-lab" },
] as const;

/** The tasks that wait on the captain: one in infinitary, one in quota-lab. */
const WAITS_ON = ["inf-1", "lab-1"] as const;

/**
 * Send words, from the main message box unless `send` says otherwise, and read
 * the project filter line the first mate's input carried (INF-6860, the captain's "are you aware of the
 * project filter i set at the top of the desktop app?").
 */
async function filterLineFor(
  launched: Awaited<ReturnType<typeof launchApp>>,
  words: string,
  send: () => Promise<unknown> = async () => {
    const input = promptInput(launched.page);
    await input.fill(words);
    await pressKey(input, "Enter");
  },
): Promise<unknown> {
  const { page, mockProvider } = launched;
  if (!mockProvider) throw new Error("The journey launches with the mock provider");
  await waitForFirstmateIdle(page);
  const before = mockProvider.requestBodies().length;
  await send();
  // The input that carries these words, not a wake served beside it.
  const asked = () => {
    const body = mockProvider
      .requestBodies()
      .slice(before)
      .find((one) =>
        latestServedTurn(one)?.segments.some(
          (segment) => segment.kind === "user" && segment.body.includes(words),
        ),
      );
    return body ? servedContext(body) : undefined;
  };
  await expect.poll(asked).toBeDefined();
  return asked()?.project_filter;
}

function repo(dir: string): string {
  const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" });
  git("init", "--initial-branch=main", dir);
  git("-C", dir, "config", "user.name", "Test");
  git("-C", dir, "config", "user.email", "test@localhost");
  git("-C", dir, "commit", "--allow-empty", "-m", "init");
  return dir;
}

function seed(
  userDataDir: string,
  projects: readonly (typeof PROJECTS)[number][] = PROJECTS,
): void {
  const db = openDatabase(userDataDir);
  const now = Date.now();
  for (const project of projects)
    seedProject(db, {
      id: project.repoId,
      path: repo(join(userDataDir, project.name)),
      name: project.name,
      setupKind: "clone",
      origin: `https://github.com/o/${project.name}.git`,
      runsOn: null,
      delivery: "direct-pr",
      addedAt: now,
      key: project.key,
    });
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const repoIds = new Set<string>(projects.map((project) => project.repoId));
  for (const work of WORK.filter((w) => repoIds.has(w.repoId))) {
    const worktreeDir = join(userDataDir, "worktrees", work.id);
    mkdirSync(worktreeDir, { recursive: true });
    // A crewmate that finished and went idle: on the stage, with its model's name.
    seedTask(tasks, {
      ...work,
      status: "completed",
      worktreeDir,
      model: { provider: MOCK_PROVIDER_ID, id: MOCK_MODEL_ID },
    });
  }
  // A step only the captain can take, set aside: its row waits on the captain.
  for (const source of WAITS_ON.filter((id) =>
    WORK.some((w) => w.id === id && repoIds.has(w.repoId)),
  )) {
    tasks.delivery.declareRequiredActions(
      source,
      {
        cardId: `card-${source}`,
        offerId: `offer-${source}`,
        actions: [
          {
            id: "install",
            target: "the Mac mini",
            title: "Install the new version on the Mac mini",
            consequence: "Until then the Mac mini keeps the old version.",
            instructions: ["Open Infinitary on the Mac mini."],
            criterion: "The Mac mini reports the new version.",
            prerequisites: [],
            completion: { kind: "manual", label: "I installed it" },
          },
        ],
      },
      true,
    );
  }
  for (const row of tasks.listOpen().filter((r) => r.delivery?.captainAction)) {
    tasks.delivery.presentCaptainAction(row.id);
    tasks.delivery.deferCaptainAction(row.id);
  }
  db.close();
}

/** A decision on a task in each project, and one about no task, raised before the window opens. */
const CARDS = [
  { id: "card-inf", taskId: "inf-2", title: "Which test owns the flaky retry?" },
  { id: "card-web", taskId: "web-1", title: "Merge the new pricing page?" },
  { id: "card-lab", taskId: "lab-1", title: "Which ledger row is right?" },
  { id: "card-mate", title: "Read the release notes before the alpha?" },
] as const;

function seedCards(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  const cards = new CardStore(db);
  const now = Date.now();
  CARDS.forEach((card, order) => {
    cards.upsert({
      ...card,
      author: "taskId" in card ? "crewmate" : "firstmate",
      priority: 50,
      meta: "taskId" in card ? "crewmate" : "Firstmate",
      body: `<p>${card.title}</p>`,
      actions: [
        { id: "yes", label: "Yes", default: true },
        { id: "no", label: "Not yet" },
      ],
      status: "ready",
      createdAt: now + order,
    });
  });
  db.close();
}

/** The projects whose task keys Activity's lines name, each once, by key prefix. */
function feedProjects(page: Page): Promise<(string | undefined)[]> {
  return activityFrame(page)
    .locator("[data-feed-row] [data-feed-key]")
    .evaluateAll((keys) =>
      [...new Set(keys.map((key) => key.getAttribute("data-feed-key")?.split("-")[0]))].sort(),
    );
}

function listedKeys(page: Page): Promise<(string | null)[]> {
  return nowFrame(page)
    .locator("[data-now-row]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-now-key")).sort());
}

/** How lit a crewmate's model name is on the stage: its anchor's opacity. */
function crewLight(page: Page, taskId: string): Promise<number> {
  return page
    .locator(`[data-crew-model-anchor="${taskId}"]`)
    .evaluate((anchor) => Number((anchor as HTMLElement).style.opacity || "1"));
}

const pill = (page: Page): Locator => page.locator("[data-project-focus-pill]");
const row = (page: Page): Locator => page.locator("[data-project-focus-row]");
const option = (page: Page, key: string): Locator =>
  page.locator(`[data-project-focus-option="${key}"]`);

test("the top bar's pill focuses the window on one project by keys, keeps it across a restart, and lets it go", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-project-focus-");
  seed(userDataDir);
  let launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    let { app, page } = launched;
    const board = () => page.evaluate(() => window.infinitary.tasks.board());
    await expect.poll(async () => (await board()).tasks.length).toBe(WORK.length + WAITS_ON.length);
    const projectOf = new Map((await board()).projects.map((project) => [project.id, project.key]));
    const keysOf = async (key: string | null) =>
      (await board()).tasks
        .filter((task) => key === null || projectOf.get(task.projectId) === key)
        .map((task) => task.key)
        .sort();
    const everyKey = await keysOf(null);
    const infKeys = await keysOf("INF");
    await expandDock(page, "now");
    await expect.poll(() => listedKeys(page)).toEqual(everyKey);
    await expect(pill(page)).toContainText("All projects");
    await expect(pill(page)).toHaveAttribute("aria-expanded", "false");
    for (const work of WORK) await expect.poll(() => crewLight(page, work.id)).toBeGreaterThan(0.6);

    await test.step("Focus on a project opens the row on the checked pill, and the arrows light the project they rest on", async () => {
      await pressWindowKey(app, "p", ["meta", "shift"]);
      await expect(row(page)).toBeVisible();
      await expect(option(page, "all")).toBeFocused();
      await expect(option(page, "all")).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("ArrowRight");
      await expect(option(page, "INF")).toBeFocused();
      await expect.poll(() => crewLight(page, "lab-1")).toBeLessThan(0.4);
      await expect.poll(() => crewLight(page, "inf-2")).toBeGreaterThan(0.6);
      await expect.poll(() => listedKeys(page)).toEqual(everyKey);
    });

    await test.step("Esc folds the row back to the pill, and nothing is picked", async () => {
      await page.keyboard.press("Escape");
      await expect(row(page)).toHaveCount(0);
      await expect(pill(page)).toBeFocused();
      await expect(pill(page)).toContainText("All projects");
      await expect.poll(() => crewLight(page, "lab-1")).toBeGreaterThan(0.6);
    });

    await test.step("Enter on a project picks it: the row folds, Tasks lists only its tasks and the others' crew dim", async () => {
      await pressKey(pill(page), "Enter");
      await expect(row(page)).toBeVisible();
      await expect(option(page, "all")).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(option(page, "INF")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(row(page)).toHaveCount(0);
      await expect(pill(page)).toContainText("infinitary");
      await expect(pill(page)).toHaveAttribute("data-pf-focused", "");
      await expect.poll(() => listedKeys(page)).toEqual(infKeys);
      await expect(page.locator("[data-project-focus-elsewhere]")).toHaveText(elsewhereWords(1));
      await expect.poll(() => crewLight(page, "lab-1")).toBeLessThan(0.4);
      await expect.poll(() => crewLight(page, "web-1")).toBeLessThan(0.4);
      await expect.poll(() => crewLight(page, "inf-1")).toBeGreaterThan(0.6);
    });

    await test.step("the focus survives a restart", async () => {
      await launched.close();
      launched = await launchApp({ userDataDir, withMockProvider: true });
      ({ app, page } = launched);
      await expect(pill(page)).toContainText("infinitary");
      await expandDock(page, "now");
      await expect.poll(() => listedKeys(page)).toEqual(infKeys);
    });

    await test.step("a message from the main box names the focused project as the filter", async () => {
      expect(await filterLineFor(launched, "Fix the login bug")).toEqual(
        expect.stringMatching(
          /^INF "infinitary" - the project filter at the top of the captain's window\./,
        ),
      );
    });

    await test.step("Show all projects lets the focus go", async () => {
      await runFromSearch(app, page, "project-focus.clear");
      await expect(pill(page)).toContainText("All projects");
      await expect(pill(page)).not.toHaveAttribute("data-pf-focused", "");
      await expect.poll(() => listedKeys(page)).toEqual(everyKey);
      await expect.poll(() => crewLight(page, "lab-1")).toBeGreaterThan(0.6);
    });

    await test.step("a message with All projects picked says All projects", async () => {
      expect(await filterLineFor(launched, "What is waiting on me?")).toEqual(
        expect.stringMatching(/^All projects - the project filter at the top/),
      );
    });
  } finally {
    await launched.close();
  }
});

test("under focus the stack holds other projects' cards back and Activity hides their lines, and letting focus go brings both back", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-project-focus-hold-");
  seed(userDataDir);
  seedCards(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    const openCards = () =>
      page.evaluate(async () => (await window.infinitary.cards.list()).map((card) => card.id));
    await expect
      .poll(async () => (await page.evaluate(() => window.infinitary.tasks.board())).tasks.length)
      .toBe(WORK.length + WAITS_ON.length);
    await expect(pager(page, CARDS.length)).toBeVisible();
    await expandDock(page, "activity");
    await expect.poll(() => feedProjects(page)).toEqual(["INF", "LAB", "WEB"]);

    await test.step("focusing on infinitary holds the other projects' cards back and hides their lines", async () => {
      await pressWindowKey(app, "p", ["meta", "shift"]);
      await expect(option(page, "all")).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(option(page, "INF")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(row(page)).toHaveCount(0);
      // infinitary's card and the first mate's own stay; nothing was closed.
      await expect(pager(page, 2)).toBeVisible();
      await showCard(page, CARDS[0].title);
      await showCard(page, CARDS[3].title);
      expect((await openCards()).sort()).toEqual(CARDS.map((card) => card.id).sort());
      await expect.poll(() => feedProjects(page)).toEqual(["INF"]);
    });

    await test.step("a reply under the first mate's card carries the focused project as the filter", async () => {
      await showCard(page, CARDS[3].title);
      const words = "Only the infinitary ones";
      expect(
        await filterLineFor(launched, words, async () => {
          await cardReply(page).field.fill(words);
          await cardReply(page).send.click();
        }),
      ).toEqual(
        expect.stringMatching(
          /^INF "infinitary" - the project filter at the top of the captain's window\./,
        ),
      );
    });

    await test.step("a Crewmate tab /feedback line, which states no filter, keeps the reply's", async () => {
      const words = `${FEEDBACK_WORD} The retry probe stalls`;
      expect(
        await filterLineFor(launched, words, () =>
          page.evaluate((text) => window.infinitary.task.steer("inf-2", text), words),
        ),
      ).toEqual(
        expect.stringMatching(
          /^INF "infinitary" - the project filter at the top of the captain's window\./,
        ),
      );
    });

    await test.step("a message from a paired phone says the phone's own focus, whatever the window picked", async () => {
      // INF-2820 piece 2, the captain's answer "messages: focus": a phone focused on a project names it; at All
      // projects it covers every project (INF-6860: "Every project: say it came from the phone, which shows them all").
      const { link } = await page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
      const phone = await connectClient(
        await claimLink(link, { kind: "mac", name: "A phone", system: "ios" }),
      );
      try {
        const infId = (await page.evaluate(() => window.infinitary.tasks.board())).projects.find(
          (project) => project.key === "INF",
        )?.id;
        if (!infId) throw new Error("The board lists the infinitary project");
        const focused = "What waits on me today? focused";
        expect(
          await filterLineFor(launched, focused, () =>
            phone.invoke("inf:converse", [{ text: focused, focusedProjectId: infId }]),
          ),
        ).toEqual(
          expect.stringMatching(
            /^INF "infinitary" - the project filter on the captain's phone, which they wrote from\./,
          ),
        );
        const all = "What waits on me today? all";
        expect(
          await filterLineFor(launched, all, () => phone.invoke("inf:converse", [{ text: all }])),
        ).toEqual(
          expect.stringMatching(
            /^every project - the captain's latest message came from their phone, whose project filter is at All projects/,
          ),
        );
      } finally {
        await phone.close();
      }
    });

    await test.step("Show all projects brings the held cards and the hidden lines back", async () => {
      await runFromSearch(app, page, "project-focus.clear");
      await expect(pill(page)).toContainText("All projects");
      await expect(pager(page, CARDS.length)).toBeVisible();
      await showCard(page, CARDS[1].title);
      await showCard(page, CARDS[2].title);
      await expect.poll(() => feedProjects(page)).toEqual(["INF", "LAB", "WEB"]);
    });
  } finally {
    await launched.close();
  }
});

/** The card tiles in the shown conversation, oldest first, or in one of its Cards sections. */
function conversationCards(
  page: Page,
  section?: "waiting" | "answered",
): Promise<(string | null)[]> {
  const scope = section ? `[data-conversation-section="${section}"] ` : "";
  return conversation(page)
    .locator(`${scope}[data-conversation-card]`)
    .evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute("data-conversation-card")));
}

/**
 * The cards the strip above the message box names, oldest first. While the
 * stack holds a card the strip draws only the newest round.
 */
function stripCards(page: Page): Promise<(string | null)[]> {
  return page
    .locator("[data-last-turn] [data-last-turn-pair]:not([data-leaving]) [data-last-turn-card]")
    .evaluateAll((names) => names.map((name) => name.getAttribute("data-last-turn-card")));
}

test("under focus the Conversation card and the strip keep to the focused project, and All projects brings every round back", async () => {
  // The captain's words: "Project selection should consistently scope the
  // entire workspace to the selected project, including conversation
  // history, pending decisions, answered cards ... Selecting All projects
  // should restore the global view."
  test.setTimeout(240_000);
  const userDataDir = scratchDir("infinitary-project-focus-conversation-");
  seed(userDataDir);
  seedCards(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await expect
      .poll(async () => (await page.evaluate(() => window.infinitary.tasks.board())).tasks.length)
      .toBe(WORK.length + WAITS_ON.length);
    await expect(pager(page, CARDS.length)).toBeVisible();
    const [infCard, webCard, labCard, mateCard] = CARDS;
    const message = "How far along is the pricing page?";
    const openConversation = async () => {
      await runFromSearch(app, page, "firstmate.reply");
      await expect(conversation(page)).toBeVisible();
      await conversationView(page, m.shellConversationEverything()).click();
      await expect(conversation(page)).toHaveAttribute("data-conversation", "everything");
    };
    const closeConversation = async () => {
      await page.keyboard.press("Escape");
      await expect(conversation(page)).toHaveCount(0);
      await stageAtRest(page);
    };

    await test.step("with All projects the captain sends a message, replies under the website card and presses Not yet on the quota-lab card", async () => {
      await askFirstmate(page, message, 60_000);
      await showCard(page, webCard.title);
      await waitForFirstmateIdle(page);
      await cardReply(page).field.fill("Use the blue banner on the pricing page");
      await cardReply(page).send.click();
      await expect
        .poll(() =>
          readSavedData(
            userDataDir,
            (db) =>
              db.prepare("SELECT card_id FROM card_messages WHERE who = 'captain'").all() as {
                card_id: string;
              }[],
          ),
        )
        .toEqual([{ card_id: webCard.id }]);
      await showCard(page, labCard.title);
      await page
        .locator("[data-card-layer]")
        .getByRole("button", { name: "Not yet", exact: true })
        .click();
      await expect(shownCard(page, labCard.title)).toHaveCount(0);
      await waitForFirstmateIdle(page);
      await expect.poll(() => stripCards(page)).toEqual([labCard.id]);
    });

    await test.step("focused on infinitary, the conversation and its Cards view hold only infinitary's cards and those about no task", async () => {
      await pressWindowKey(app, "p", ["meta", "shift"]);
      await expect(option(page, "all")).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(option(page, "INF")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(pill(page)).toContainText("infinitary");
      // Each check stands alone, so one run says every surface that still shows another project.
      const soft = expect.configure({ soft: true });
      await openConversation();
      // The message the first mate filed as a question in Scratch is about no project, so it stays.
      await soft(conversation(page).locator("[data-conversation-you]")).toHaveText([message]);
      soft(await conversationCards(page)).toEqual([]);
      await conversationView(page, m.shellConversationCards()).click();
      await soft.poll(() => conversationCards(page, "waiting")).toEqual([mateCard.id, infCard.id]);
      soft(await conversationCards(page, "answered")).toEqual([]);
      await closeConversation();
      // The quota-lab press was the newest round; under focus the message is.
      await soft.poll(() => stripCards(page)).toEqual([]);
      await soft(yourBubble(page)).toHaveText(message);
    });

    await test.step("All projects brings every round and card back in its place, with nothing closed", async () => {
      await runFromSearch(app, page, "project-focus.clear");
      await expect(pill(page)).toContainText("All projects");
      await expect.poll(() => stripCards(page)).toEqual([labCard.id]);
      await openConversation();
      await expect.poll(() => conversationCards(page)).toEqual([webCard.id, labCard.id]);
      await conversationView(page, m.shellConversationCards()).click();
      await expect
        .poll(() => conversationCards(page, "waiting"))
        .toEqual([mateCard.id, webCard.id, infCard.id]);
      expect(await conversationCards(page, "answered")).toEqual([labCard.id]);
      await closeConversation();
    });
  } finally {
    await launched.close();
  }
});

test("with one project and an idle workspace the top bar shows no pill, and a workspace task gives the workspace one", async () => {
  // INF-1292: one project of yours plus the app's own workspace showed the
  // pill; the captain chose "while it has a task the Tasks panel lists, as
  // Scratch does".
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-project-focus-one-");
  seed(userDataDir, [PROJECTS[0]]);
  let launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    let { app, page } = launched;
    const board = () => page.evaluate(() => window.infinitary.tasks.board());
    await expect.poll(async () => (await board()).tasks.length).toBe(3);
    // The app registered its own workspace, and the board says which it is.
    const workspace = (await board()).projects.find((p) => p.repo?.kind === "personal");
    expect(workspace?.repo?.name).toBe("personal");
    await expect(page.locator("[data-crew-model-anchor]")).toHaveCount(2);
    await expect(pill(page)).toHaveCount(0);

    await test.step("a task in the workspace's backlog gives it a pill beside the project's", async () => {
      await launched.close();
      const db = openDatabase(userDataDir);
      const { repo_id: repoId } = db
        .prepare("SELECT repo_id FROM projects WHERE id = ?")
        .get(workspace?.id) as { repo_id: string };
      seedTask(new TaskService({ db, strict: true }), {
        id: "per-1",
        title: "Make the stage quieter at night",
        repoId,
        status: "queued",
        startPolicy: "on-request",
      });
      db.close();
      launched = await launchApp({ userDataDir, withMockProvider: true });
      ({ app, page } = launched);
      await expect(pill(page)).toContainText("All projects");
      await pressWindowKey(app, "p", ["meta", "shift"]);
      await expect(row(page)).toBeVisible();
      await expect(option(page, workspace?.key ?? "")).toBeVisible();
      await expect(option(page, "INF")).toBeVisible();
      await expect(page.locator("[data-project-focus-option]")).toHaveCount(3);
    });
  } finally {
    await launched.close();
  }
});

/**
 * In infinitary: a crewmate waiting on its checks, one with nothing
 * continuing, and one whose decision waits on the captain.
 */
function seedSplit(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  const now = Date.now();
  for (const project of PROJECTS.slice(0, 2))
    seedProject(db, {
      id: project.repoId,
      path: repo(join(userDataDir, project.name)),
      name: project.name,
      setupKind: "clone",
      origin: `https://github.com/o/${project.name}.git`,
      runsOn: null,
      delivery: "direct-pr",
      addedAt: now,
      key: project.key,
    });
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db, strict: true });
  for (const [id, title] of [
    ["checks", "Check the harbour map"],
    ["rested", "Draw the harbour map"],
    ["choice", "Choose the harbour map"],
  ] as const) {
    const worktreeDir = join(userDataDir, "worktrees", id);
    mkdirSync(worktreeDir, { recursive: true });
    seedTask(tasks, { id, title, repoId: "repo-inf", status: "idle", worktreeDir });
  }
  const head = repo(join(userDataDir, "worktrees", "checks"));
  const sha = execFileSync("git", ["-C", head, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  seedDelivery(tasks, "checks", {
    mode: "direct-pr",
    prNumber: 57,
    headSha: sha,
    ci: "pending",
    ciWatch: armWatch(undefined, sha, now),
  });
  new CardStore(db).upsert({
    id: "card-choice",
    taskId: "choice",
    author: "crewmate",
    title: "Which map should we use?",
    meta: "crewmate",
    body: "<p>Choose the map.</p>",
    priority: 50,
    actions: [
      { id: "harbour", label: "Harbour map", default: true },
      { id: "bay", label: "Bay map" },
    ],
    status: "ready",
    createdAt: now,
  });
  db.close();
}

const count = (page: Page, which: string): Locator =>
  pill(page).locator(`[data-pf-count="${which}"]`);

test("the pill and the collapsed Tasks summary count crew working now apart from idle Working, as the stage paints them", async () => {
  // INF-9261's plan, the captain's "Split by color: ember counts crew
  // working now, cyan the rest": the background job is the one ember
  // crewmate; the checks wait, banked cyan, and the crewmate with nothing
  // continuing count idle; the decision counts waiting on you.
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-project-focus-split-");
  seedSplit(userDataDir);
  const launched = await launchApp({
    userDataDir,
    scenarios: [backgroundPosture],
    withMockProvider: true,
  });
  const { app, page } = launched;
  const words = `website ${WORK_POSTURE_MARKER} ${WORK_POSTURE_QUIET_MARKER}`;
  let jobDir: string | undefined;
  try {
    await resizeWindow(app, page, { width: 1440, height: 900 });
    await expect(pill(page)).toContainText("All projects");
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} ${words}`);
    await pressKey(input, "Enter");
    const job = async () =>
      (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find((task) =>
        task.title.includes(WORK_POSTURE_MARKER),
      );
    await expect
      .poll(async () => (await job())?.workPosture, { timeout: 30_000 })
      .toEqual({ state: "active", reason: "job" });
    const jobId = (await job())?.id;
    jobDir = readSavedData(
      userDataDir,
      (db) =>
        (
          db.prepare("SELECT worktree_dir AS dir FROM tasks WHERE id = ?").get(jobId) as {
            dir: string;
          }
        ).dir,
    );
    await waitForFirstmateIdle(page);

    const pictures = process.env.FM_SPLIT_PICTURES;
    if (pictures) {
      mkdirSync(pictures, { recursive: true });
      await regionShot(pill(page), join(pictures, "pill-folded.png"));
      await regionShot(dockSummary(page, "now"), join(pictures, "tasks-summary.png"));
      await pressWindowKey(app, "p", ["meta", "shift"]);
      await expect(row(page)).toBeVisible();
      await regionShot(row(page), join(pictures, "pill-open.png"));
      await page.screenshot({ path: join(pictures, "window.png") });
      await page.keyboard.press("Escape");
      await expect(row(page)).toHaveCount(0);
    }

    await expect(count(page, "waiting")).toHaveText("1");
    await expect(count(page, "working")).toHaveText("1");
    await expect(count(page, "idle")).toHaveText("2");
    await expect(pill(page)).toHaveAttribute("aria-label", /1 waiting on you · 1 working · 2 idle/);
    await expect
      .poll(() => dockSummaryParts(page, "now"))
      .toEqual(["1 waiting", "1 working", "2 idle"]);
    // The stage paints the job's crewmate ember, and only it; its spoken
    // count keeps the checks wait among the working (INF-676). The stage
    // is hidden while a card is shown, so the decision is put away first;
    // it still waits on the captain.
    await cardLeave(page).click();
    await stageAtRest(page);
    await expect(count(page, "waiting")).toHaveText("1");
    await expect.poll(() => emberCrew(page)).toBe(1);
    await expect(page.locator('canvas[data-crew-layer="near"]')).toHaveAttribute(
      "aria-label",
      /2 working/,
    );
    // Each project's pill splits the same way.
    await pressWindowKey(app, "p", ["meta", "shift"]);
    await expect(row(page)).toBeVisible();
    const optionCount = (key: string, which: string) =>
      option(page, key).locator(`[data-pf-count="${which}"]`);
    await expect(optionCount("INF", "waiting")).toHaveText("1");
    await expect(optionCount("INF", "working")).toHaveCount(0);
    await expect(optionCount("INF", "idle")).toHaveText("2");
    await expect(optionCount("WEB", "working")).toHaveText("1");
    await expect(optionCount("WEB", "idle")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(row(page)).toHaveCount(0);
    if (process.env.FM_SPLIT_HERO)
      await heroShot(app, page, { region: pill(page), name: "project-pill-split-counts" });
  } finally {
    if (jobDir) writeFileSync(join(jobDir, ".posture-release"), "done");
    await launched.close();
  }
});

/**
 * INF-12223, the captain's ask: "can panels in infinitary be associated with
 * some projects, so when i use the project filter control at the top, only
 * related panels would show?" Settings → Panels sets Tasks to one project
 * with the projects picker, by keys; a focus on another project takes Tasks
 * off its rail with its page still there and its row saying why, a focus on
 * its project or All projects brings it back in place, and the choice
 * survives a restart.
 */
test("a panel set to one project leaves its rail under a focus on another, says so in Settings, and comes back in place", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-panel-projects-");
  seed(userDataDir);
  let launched = await launchApp({ userDataDir, withMockProvider: true });
  const tasksRow = (page: Page) => page.locator('[data-panels-settings] [data-panels-row="now"]');
  const tasksPanel = (page: Page) => page.locator('[data-side-panel="now"]');
  // The row opens on the checked option, so a project is picked by its key, not by a count of arrows.
  const pick = async (page: Page, key: string) => {
    await pressKey(pill(page), "Enter");
    await expect(row(page)).toBeVisible();
    await pressKey(option(page, key), "Enter");
    await expect(row(page)).toHaveCount(0);
  };
  try {
    let { app, page } = launched;
    const board = () => page.evaluate(() => window.infinitary.tasks.board());
    await expect.poll(async () => (await board()).tasks.length).toBe(WORK.length + WAITS_ON.length);
    const webId = (await board()).projects.find((project) => project.key === "WEB")?.id;
    await expect(tasksPanel(page)).toBeVisible();
    // A collapsed panel draws no page, so open Tasks to see its page stay while it is off.
    await expandDock(page, "now");

    await test.step("P on the Tasks row opens the picker under it, and Save sets Tasks to website", async () => {
      await runFromSearch(app, page, "settings.panels");
      await pressKey(tasksRow(page), "p");
      const picker = page.locator('[data-panels-picker="now"]');
      await expect(picker).toBeVisible();
      await expect(tasksRow(page).locator("[data-panels-projects]")).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      await expect(picker.locator("[data-projects-picker-all]")).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await picker.locator("[data-projects-picker-search]").fill("web");
      await expect(picker.locator("[data-projects-picker-project]")).toHaveCount(1);
      await picker.locator("[data-projects-picker-select-shown]").click();
      await picker.locator("[data-projects-picker-save]").click();
      await expect(picker).toHaveCount(0);
      await expect(tasksRow(page)).toBeFocused();
      await expect(tasksRow(page).locator("[data-projects-tag]")).toHaveText(
        m.projectsTagCount({ count: 1 }),
      );
      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.settings.getLayout())).panelProjects,
        )
        .toEqual({ now: [webId] });
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-panels-settings]")).toHaveCount(0);
    });

    await test.step("a focus on infinitary takes Tasks off its rail, still mounted, and its row says why", async () => {
      await pick(page, "INF");
      await expect(pill(page)).toContainText("infinitary");
      await expect(tasksPanel(page)).toHaveAttribute("data-side-panel-off-rail", "");
      await expect(tasksPanel(page)).toBeHidden();
      // A hidden page runs no animation frame, so it may never mark itself
      // drawn: the frame element staying is what this step can read.
      await expect(dockFrameElement(page, "now")).toHaveCount(1);
      await expect(page.locator('[data-side-panel="activity"]')).toBeVisible();
      await runFromSearch(app, page, "settings.panels");
      await expect(tasksRow(page)).toHaveAttribute("data-panels-state", "off-in-focus");
      await expect(tasksRow(page)).toContainText(m.settingsPanelsOffIn({ project: "infinitary" }));
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-panels-settings]")).toHaveCount(0);
    });

    await test.step("a focus on website brings Tasks back, and so does All projects", async () => {
      await pick(page, "WEB");
      await expect(pill(page)).toContainText("website");
      await expect(tasksPanel(page)).toBeVisible();
      await expect(tasksPanel(page)).not.toHaveAttribute("data-side-panel-off-rail", "");
      await expect(nowFrame(page).locator("body")).toHaveCount(1);
      await pick(page, "INF");
      await expect(tasksPanel(page)).toBeHidden();
      await runFromSearch(app, page, "project-focus.clear");
      await expect(tasksPanel(page)).toBeVisible();
    });

    await test.step("the choice survives a restart", async () => {
      await pick(page, "INF");
      await expect(tasksPanel(page)).toBeHidden();
      await launched.close();
      launched = await launchApp({ userDataDir, withMockProvider: true });
      ({ app, page } = launched);
      await expect(pill(page)).toContainText("infinitary");
      await expect(page.locator('[data-side-panel="activity"]')).toBeVisible();
      await expect(tasksPanel(page)).toHaveAttribute("data-side-panel-off-rail", "");
      await expect(tasksPanel(page)).toBeHidden();
    });
  } finally {
    await launched.close();
  }
});
