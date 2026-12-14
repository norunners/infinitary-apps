import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { CardService } from "../../src/core/orchestrator/cardService";
import { appPathsFor, crewmateSessionsDir } from "../../src/core/paths";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import type { CheckSnapshot } from "../../src/shared/checkSnapshot";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { expandDock, nowFrame, openRecord, pressRow, recordCard, recordTab } from "./rails";
import { commandSearch, focusOn, pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

const MINUTE = 60_000;
// Two hours ago, on a whole minute: the window lists recent work beside the stage.
const T0 = Math.floor((Date.now() - 120 * MINUTE) / MINUTE) * MINUTE;
const MIN = MINUTE;
const at = (minutes: number) => T0 + minutes * MIN;

const reading = (state: "pending" | "success"): CheckSnapshot => ({
  headSha: "4f1c9a7e2b0d3c5a6e8f9b1d2c3e4f5a6b7c8d9e",
  prNumber: 412,
  items: [
    { name: "unit", state },
    { name: "lint", state: "success" },
  ],
  complete: true,
  absenceDeclared: false,
});

/**
 * A finished task, written through the app's own writers, whose records give
 * every lane: waiting to start 0-5 minutes, a turn 5-30, a plan's limit
 * 12-22 inside it, nothing 30-40, checks 40-55, a review 55-70, a card with
 * choices 70-85, and a merge approval 85 to the merge at 95.
 */
function seedHarbour(userDataDir: string): { id: string; key: string } {
  const db = openDatabase(userDataDir);
  let clock = T0;
  const now = () => clock;
  const setClock = (minutes: number) => {
    clock = at(minutes);
  };
  const tasks = new TaskService({ db, strict: true, now });
  const cardStore = new CardStore(db);
  const cards = new CardService({
    now,
    tasks,
    cardStore,
    syncCaptainGate: () => {},
    closeAnsweredTask: () => false,
    settleFacts: () => undefined,
    followupNotice: () => undefined,
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
    broadcastCards: () => {},
    broadcastThread: () => {},
  });
  const task = seedTask(tasks, {
    id: "harbour",
    title: "Chart the harbour",
    intent: { goal: "Chart the harbour's soundings.", userWords: "Chart the harbour for me." },
    status: "queued",
  });
  setClock(5);
  tasks.starts.dispatch(task.id, {
    workspace: { repoDir: "", worktreeDir: "", branch: "chart-harbour" },
    accountId: null,
    assignee: "crewmate 7",
  });
  const sessions = crewmateSessionsDir(appPathsFor(userDataDir), task.id);
  mkdirSync(sessions, { recursive: true });
  const iso = (minutes: number) => new Date(at(minutes)).toISOString();
  writeFileSync(
    join(sessions, `${iso(5).replace(/[:.]/g, "-")}_pi-harbour.jsonl`),
    `${[
      { type: "session", version: 3, id: "pi-harbour", cwd: "/work/harbour" },
      {
        type: "message",
        timestamp: iso(5),
        message: { role: "user", content: [{ type: "text", text: "Chart the harbour." }] },
      },
      {
        type: "message",
        timestamp: iso(30),
        message: { role: "assistant", content: [{ type: "text", text: "Charted." }] },
      },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n")}\n`,
  );
  setClock(12);
  tasks.turns.recordTurnFailure(task.id, "You've hit your limit", {
    cutOff: { class: "no_headroom", resetsAt: at(22) },
  });
  setClock(40);
  tasks.delivery.recordChangeEvidence(
    task.id,
    { ci: "pending", ciAt: at(40), checks: reading("pending") },
    { kind: "ci", text: "CI pending", data: { checks: reading("pending") }, feed: false },
  );
  setClock(55);
  tasks.delivery.recordChangeEvidence(
    task.id,
    { ci: "green", ciAt: at(55), checks: reading("success") },
    { kind: "ci", text: "CI green", data: { checks: reading("success") }, feed: false },
  );
  seedTask(tasks, {
    id: "harbour-review",
    title: "Review: Chart the harbour",
    intent: { goal: "Review the harbour chart.", userWords: "Chart the harbour for me." },
    parentId: task.id,
    shape: { kind: "review" },
    status: "idle",
  });
  setClock(70);
  tasks.close("harbour-review", { status: "done", reason: "answered", actor: "crewmate" });
  const cardId = cards.emitCrewmateCard(
    task.id,
    {
      id: "which-datum",
      title: "Which datum should the chart use?",
      body: "<p>Two datums fit the soundings.</p>",
      actions: [
        { id: "lowest", label: "Lowest astronomical tide", default: true },
        { id: "mean", label: "Mean lower low water" },
      ],
    },
    "Chart",
  );
  setClock(85);
  const card = cards.get(cardId);
  if (!card) throw new Error("the card was not kept");
  cards.resolve(card, "lowest", "lowest");
  tasks.note(task.id, "Merge approved", {
    news: true,
    data: { mergeAuthorization: "auth-1", generation: 1 },
  });
  setClock(95);
  tasks.close(task.id, { status: "done", reason: "merged", actor: "host" });
  db.close();
  return { id: task.id, key: task.key };
}

const timeline = (page: Page) => recordCard(page).locator("[data-task-timeline]");
const lane = (page: Page, name: string) => timeline(page).locator(`[data-time-lane="${name}"]`);

/**
 * The plan for outside request #457, part time-on-record, and the captain's
 * words on approval: "rather than putting it in the info tab, i think we
 * should create a \"timeline\" tab next to info instead". The Timeline tab
 * sits next to Info and draws every lane on one clock from created to
 * closed, each lane's total in mono; the lanes are one Tab stop the arrows
 * walk; a Show Timeline command reaches it.
 */
test("a task's Timeline tab, next to Info, draws where its time went in every lane, from the keyboard", async () => {
  const userDataDir = scratchDir("infinitary-task-timeline-");
  const task = seedHarbour(userDataDir);
  const launched = await launchApp({ userDataDir });
  try {
    const { app, page } = launched;
    // Wide enough that the window shows its side panels beside the stage.
    await resizeWindow(app, page, { width: 1280, height: 860 });
    await expandDock(page, "now");
    await nowFrame(page)
      .locator('[data-now-group-header="landed"]')
      .evaluate((el) => (el as HTMLElement).click());
    await openRecord(page, task.key, task.id);

    await test.step("the strip reads Info, then Timeline, and the arrows and Enter show it", async () => {
      const kinds = await recordCard(page)
        .locator("[data-task-tab]")
        .evaluateAll((all) => all.map((tab) => tab.getAttribute("data-task-tab")));
      expect(kinds.slice(0, 2)).toEqual(["info", "timeline"]);
      await expect(recordTab(page, "timeline")).toHaveText(m.taskTabTimeline());
      await focusOn(recordTab(page, "info"));
      await pressKey(recordTab(page, "info"), "ArrowRight");
      await pressKey(recordTab(page, "timeline"), "Enter");
      await expect(recordTab(page, "timeline")).toHaveAttribute("aria-selected", "true");
      await expect(timeline(page)).toBeVisible();
      // Info's own parts are gone: the Timeline tab is a place of its own.
      await expect(recordCard(page).locator("[data-record-goal]")).toHaveCount(0);
    });

    await test.step("every lane in order, each total in mono, from created to closed", async () => {
      await expect(timeline(page).locator("[data-time-whole]")).toHaveText(
        m.taskTimeWholeClosed({ duration: "1h 35m" }),
      );
      const lanes = await timeline(page)
        .locator("[data-time-lane]")
        .evaluateAll((all) =>
          all.map((row) => [
            row.getAttribute("data-time-lane"),
            row.querySelector("[data-time-total]")?.textContent,
          ]),
        );
      expect(lanes).toEqual([
        ["working", "25m"],
        ["checks", "15m"],
        ["review", "15m"],
        ["waiting-on-you", "15m"],
        ["waiting-in-line", "15m"],
        ["merging", "10m"],
        ["nothing-recorded", "10m"],
      ]);
      await expect(lane(page, "working").locator("[data-time-total]")).toHaveCSS(
        "font-family",
        /mono/i,
      );
      // Waiting to start and the plan's limit: two stretches, one overlapping Working.
      await expect(lane(page, "waiting-in-line").locator("[data-bar]")).toHaveCount(2);
      await expect(lane(page, "nothing-recorded").locator("[data-bar]")).toHaveCount(1);
    });

    await test.step("the lanes are one Tab stop the arrows walk, each reading its name and total", async () => {
      const working = lane(page, "working");
      await focusOn(working);
      await expect(working).toHaveAccessibleName(
        m.taskTimeLaneRead({ lane: m.taskTimeLaneWorking(), duration: "25m" }),
      );
      await expect(timeline(page).locator('[data-time-lane][tabindex="0"]')).toHaveCount(1);
      await page.keyboard.press("ArrowDown");
      await expect(lane(page, "checks")).toBeFocused();
      await page.keyboard.press("End");
      const nothing = lane(page, "nothing-recorded");
      await expect(nothing).toBeFocused();
      await expect(nothing).toHaveAccessibleName(
        m.taskTimeLaneRead({ lane: m.taskTimeLaneNothingRecorded(), duration: "10m" }),
      );
      // The focused lane lists its stretches under the clock.
      await expect(timeline(page).locator("[data-time-stretches]")).toContainText("10m");
      await page.keyboard.press("Home");
      await expect(working).toBeFocused();
    });

    await test.step("Show Timeline reaches the tab, and is refused while it is shown", async () => {
      await recordTab(page, "info").click();
      await expect(recordTab(page, "info")).toHaveAttribute("aria-selected", "true");
      await runFromSearch(app, page, "cards.show-timeline");
      await expect(recordTab(page, "timeline")).toHaveAttribute("aria-selected", "true");
      await expect(timeline(page)).toBeVisible();
      const search = commandSearch(page);
      await pressWindowKey(app, "k", ["meta"]);
      await expect(search.row("cards.show-timeline").locator("[data-command-refusal]")).toHaveText(
        m.refuseThatTabIsAlreadyShown(),
      );
      await page.keyboard.press("Escape");
      await expect(search.dialog).toHaveCount(0);
    });
  } finally {
    await launched.close();
  }
});

/** An open task started two hours ago that nothing has recorded since. */
function seedSoundings(userDataDir: string): { id: string; key: string } {
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true, now: () => T0 });
  const task = seedTask(tasks, {
    id: "soundings",
    title: "Take the soundings",
    intent: { goal: "Take the soundings.", userWords: "Take the soundings for me." },
    status: "idle",
  });
  db.close();
  return { id: task.id, key: task.key };
}

/**
 * The same plan's whole "from created to closed, or to now": an open task's
 * clock ends at now, the view says it is still open, and the stretch no
 * record covers runs to the clock's end and no further.
 */
test("an open task's Timeline runs to now and says it is still open", async () => {
  const userDataDir = scratchDir("infinitary-task-timeline-open-");
  const task = seedSoundings(userDataDir);
  const launched = await launchApp({ userDataDir });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1280, height: 860 });
    await expandDock(page, "now");
    await pressRow(page, task.key);
    await runFromSearch(app, page, "cards.show-timeline");
    await expect(recordTab(page, "timeline")).toHaveAttribute("aria-selected", "true");
    await expect(timeline(page)).toHaveAttribute("data-open", "true");
    const [, stillOpen] = m.taskTimeWholeOpen({ duration: "\u0000" }).split("\u0000");
    await expect(timeline(page).locator("[data-time-whole]")).toContainText(stillOpen ?? "");
    await expect(timeline(page).locator("[data-time-clock-end]")).toHaveText(m.taskTimeNow());
    const bar = lane(page, "nothing-recorded").locator("[data-bar]");
    await expect(bar).toHaveCount(1);
    const reach = await bar.evaluate(
      (el) => Number.parseFloat(el.style.insetInlineStart) + Number.parseFloat(el.style.width),
    );
    expect(reach).toBeCloseTo(100, 1);
  } finally {
    await launched.close();
  }
});
