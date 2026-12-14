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
import { TASK_TIME_LANES } from "../../src/shared/taskTime";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { expandDock, openRecord, recordBar, recordTab } from "./rails";
import { showCard } from "./stack";
import { pressKey, runFromSearch } from "./windowKeys";

const MINUTE = 60_000;
// Two hours ago, on a whole minute: the window lists recent work beside the stage.
const T0 = Math.floor((Date.now() - 120 * MINUTE) / MINUTE) * MINUTE;
const at = (minutes: number) => T0 + minutes * MINUTE;

const CARD_TITLE = "Where this week's tasks spent their time";

const reading = (state: "pending" | "success"): CheckSnapshot => ({
  headSha: "4f1c9a7e2b0d3c5a6e8f9b1d2c3e4f5a6b7c8d9e",
  prNumber: 412,
  items: [{ name: "unit", state }],
  complete: true,
  absenceDeclared: false,
});

/**
 * One query, as a crewmate's card asks it: every lane's minutes summed
 * across the tasks closed in the last seven days, and how many tasks.
 */
const WEEK_QUERY =
  "SELECT lane, SUM(minutes) AS minutes, COUNT(DISTINCT task_id) AS tasks FROM v_task_time_v1 WHERE closed_at >= ? GROUP BY lane";

/** A card whose own script draws one bar per lane from `WEEK_QUERY`. */
function weekCardBody(): string {
  const rows = TASK_TIME_LANES.map(
    (lane) =>
      `<div class="inf-row" data-lane="${lane}"><span>${lane}</span><span data-bar style="display:inline-block;height:10px;background:var(--accent);width:0"></span><span class="inf-mono" data-minutes>0</span></div>`,
  ).join("");
  return (
    "<p>Tasks with kept time this week: <b data-tasks>0</b></p>" +
    "<p class='inf-muted'>Answers: <span data-answers>0</span><span data-mount></span><span data-refused></span></p>" +
    `<figure aria-label="Minutes by lane">${rows}` +
    "<script>(function () {" +
    "var since = Date.now() - 7 * 24 * 60 * 60 * 1000, answers = 0;" +
    // Which mount of the frame drew it, so a redraw reads apart from a fresh mount.
    "document.querySelector('[data-mount]').dataset.mount = String(Math.random());" +
    `inf.subscribe("sql", { sql: ${JSON.stringify(WEEK_QUERY)}, params: [since] }, function (value) {` +
    // A refused read arrives as a value, `{ refused, message }`, never as an error.
    "if (value.refused) { document.querySelector('[data-refused]').textContent = value.refused; return; }" +
    "var most = 1, tasks = 0; answers += 1;" +
    "document.querySelector('[data-answers]').textContent = String(answers);" +
    "value.rows.forEach(function (row) { most = Math.max(most, row.minutes); tasks = Math.max(tasks, row.tasks); });" +
    "document.querySelector('[data-tasks]').textContent = String(tasks);" +
    "value.rows.forEach(function (row) {" +
    "var line = document.querySelector('[data-lane=\"' + row.lane + '\"]'); if (!line) return;" +
    "line.querySelector('[data-minutes]').textContent = String(Math.round(row.minutes));" +
    "line.querySelector('[data-bar]').style.width = Math.round((200 * row.minutes) / most) + 'px';" +
    "}); }, function (error) { document.querySelector('[data-refused]').textContent = error.code; });" +
    "})();</script></figure>"
  );
}

/**
 * An earlier task closed by a writer that keeps no totals, the way an
 * older app closed it; a started task with records in several lanes, left
 * open for the window to close; and a card that charts the week.
 */
function seed(userDataDir: string) {
  const db = openDatabase(userDataDir);
  let clock = T0;
  const now = () => clock;
  const tasks = new TaskService({ db, strict: true, now });
  const cards = new CardService({
    now,
    tasks,
    cardStore: new CardStore(db),
    syncCaptainGate: () => {},
    closeAnsweredTask: () => false,
    settleFacts: () => undefined,
    followupNotice: () => undefined,
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
    broadcastCards: () => {},
    broadcastThread: () => {},
  });
  const earlier = seedTask(tasks, {
    id: "earlier",
    title: "Survey the reef",
    intent: { goal: "Survey the reef.", userWords: "Survey the reef for me." },
    status: "queued",
  });
  clock = at(20);
  tasks.close(earlier.id, { status: "done", reason: "finished", actor: "host" });

  const iso = (minutes: number) => new Date(at(minutes)).toISOString();
  /** A task dispatched at minute 5 whose one turn ran until `endedAt`, then went idle. */
  const started = (id: string, title: string, endedAt: number) => {
    clock = T0;
    const task = seedTask(tasks, {
      id,
      title,
      intent: { goal: `${title}.`, userWords: `${title} for me.` },
      status: "queued",
    });
    clock = at(5);
    tasks.starts.dispatch(task.id, {
      workspace: { repoDir: "", worktreeDir: "", branch: id },
      accountId: null,
      assignee: "crewmate 7",
    });
    const sessions = crewmateSessionsDir(appPathsFor(userDataDir), task.id);
    mkdirSync(sessions, { recursive: true });
    const sessionFile = join(sessions, `${iso(5).replace(/[:.]/g, "-")}_pi-${id}.jsonl`);
    writeFileSync(
      sessionFile,
      `${[
        { type: "session", version: 3, id: `pi-${id}`, cwd: `/work/${id}` },
        {
          type: "message",
          timestamp: iso(5),
          message: { role: "user", content: [{ type: "text", text: `${title}.` }] },
        },
        {
          type: "message",
          timestamp: iso(endedAt),
          message: { role: "assistant", content: [{ type: "text", text: "Done." }] },
        },
      ]
        .map((line) => JSON.stringify(line))
        .join("\n")}\n`,
    );
    // A started task with neither a conversation nor a working copy is a start
    // that never began, which launch returns to the queue.
    tasks.turns.setSessionFile(task.id, sessionFile);
    // The turn ended: idle, so the record offers Close as done. No idle clock
    // is set, so the idle ladder starts one at launch rather than nudging.
    clock = at(endedAt);
    tasks.turns.setActivity(task.id, "idle");
    return task;
  };
  const harbour = started("harbour", "Chart the harbour", 30);
  // Closed while the week card stays shown, so the card's read redraws.
  const buoys = started("buoys", "Count the buoys", 20);
  clock = at(40);
  tasks.delivery.recordChangeEvidence(
    harbour.id,
    { ci: "pending", ciAt: at(40), checks: reading("pending") },
    { kind: "ci", text: "CI pending", data: { checks: reading("pending") }, feed: false },
  );
  clock = at(55);
  tasks.delivery.recordChangeEvidence(
    harbour.id,
    { ci: "green", ciAt: at(55), checks: reading("success") },
    { kind: "ci", text: "CI green", data: { checks: reading("success") }, feed: false },
  );

  const weekly = seedTask(tasks, {
    id: "weekly",
    title: "Where this week went",
    intent: {
      goal: "Chart this week's tasks.",
      userWords: "Where did this week's tasks spend their time?",
    },
    status: "idle",
  });
  cards.emitCrewmateCard(
    weekly.id,
    {
      id: "week-time",
      title: CARD_TITLE,
      body: weekCardBody(),
      actions: [],
      sql: ["v_task_time_v1"],
    },
    "Chart",
  );
  // The card service orders its stack on the next turn of the loop; stop it before the database closes.
  cards.dispose();
  db.close();
  return { earlier, harbour, buoys };
}

type KeptRow = { lane: string; minutes: number; whole_minutes: number };

async function keptOf(page: Page, id: string): Promise<KeptRow[]> {
  const answer = await page.evaluate(
    (taskId) =>
      window.infinitary.plugins.read(
        "sql",
        {
          sql: "SELECT lane, minutes, whole_minutes FROM v_task_time_v1 WHERE task_id = ? ORDER BY lane",
          params: [taskId],
        },
        { sql: ["v_task_time_v1"] as never },
      ),
    id,
  );
  if ("refused" in answer) throw new Error(`the view's read was refused: ${answer.message}`);
  return answer.rows.map((row) => ({
    lane: String(row.lane),
    minutes: Number(row.minutes),
    whole_minutes: Number(row.whole_minutes),
  }));
}

/**
 * The plan for outside request #457, part time-across-tasks: "At each
 * close, the record keeps the task's whole time and each lane's minutes
 * once. A published view, v_task_time_v1, lets the first mate chart a week
 * of tasks on a card and lets a personal panel sum them." Tasks closed
 * before keep no row, and nothing is guessed for them.
 */
test("a task closed in the window keeps its lanes' minutes, and a card charts the week from them", async () => {
  const userDataDir = scratchDir("infinitary-task-time-totals-");
  const { earlier, harbour, buoys } = seed(userDataDir);
  const launched = await launchApp({ userDataDir });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1280, height: 860 });

    await test.step("nothing is kept for a task closed before, nor for one still open", async () => {
      expect(await keptOf(page, earlier.id)).toEqual([]);
      expect(await keptOf(page, harbour.id)).toEqual([]);
      expect(await keptOf(page, buoys.id)).toEqual([]);
      await showCard(page, CARD_TITLE);
      const body = cardBody(page, CARD_TITLE);
      // The card's read is granted and answered before any task keeps time.
      await expect(body.locator("[data-answers]")).not.toHaveText("0");
      await expect(body.locator("[data-refused]")).toHaveText("");
      await expect(body.locator("[data-tasks]")).toHaveText("0");
    });

    await test.step("Close as done keeps every lane's minutes, the same the Timeline tab reads", async () => {
      await expandDock(page, "now");
      await openRecord(page, harbour.key, harbour.id);
      // Command search reads what the record offers when it opens.
      await expect(recordBar(page).locator("[data-record-close-done]")).toBeEnabled();
      await runFromSearch(app, page, "task.close-done");
      const yes = recordBar(page).locator("[data-record-close-done-confirm]");
      await expect(yes).toBeVisible();
      await pressKey(yes, "Enter");
      const detail = () => page.evaluate((id) => window.infinitary.tasks.detail(id), harbour.id);
      await expect.poll(async () => (await detail()).status, { timeout: 20_000 }).toBe("done");

      const time = (await detail()).time;
      if (!time) throw new Error("the closed task reads no time");
      const kept = await keptOf(page, harbour.id);
      expect(kept.map((row) => row.lane).sort()).toEqual([...TASK_TIME_LANES].sort());
      for (const lane of time.lanes)
        expect(kept.find((row) => row.lane === lane.lane)?.minutes, lane.lane).toBe(
          lane.totalMs / MINUTE,
        );
      for (const row of kept) expect(row.whole_minutes).toBe((time.to - time.from) / MINUTE);
      // The seeded records: waiting to start 0-5, the turn 5-30, checks 40-55.
      expect(kept.find((row) => row.lane === "working")?.minutes).toBe(25);
      expect(kept.find((row) => row.lane === "checks")?.minutes).toBe(15);
      expect(kept.find((row) => row.lane === "waiting-in-line")?.minutes).toBe(5);
      await runFromSearch(app, page, "cards.show-timeline");
      await expect(recordTab(page, "timeline")).toHaveAttribute("aria-selected", "true");
      expect(await keptOf(page, earlier.id)).toEqual([]);
    });

    await test.step("the card's one query sums the week by lane, and redraws when another task closes", async () => {
      await showCard(page, CARD_TITLE);
      const body = cardBody(page, CARD_TITLE);
      await expect(body.locator("[data-tasks]")).toHaveText("1");
      await expect(body.locator("[data-refused]")).toHaveText("");
      await expect(body.locator('[data-lane="working"] [data-minutes]')).toHaveText("25");
      await expect(body.locator('[data-lane="checks"] [data-minutes]')).toHaveText("15");

      // Paging to the record removed the card's frame, so it mounted fresh above;
      // this close happens with the card shown, so the same mount must redraw.
      const mount = await body.locator("[data-mount]").getAttribute("data-mount");
      const answers = Number(await body.locator("[data-answers]").textContent());
      await page.evaluate((id) => window.infinitary.task.closeDone(id), buoys.id);
      await expect(body.locator("[data-tasks]")).toHaveText("2");
      await expect(body.locator("[data-mount]")).toHaveAttribute("data-mount", mount ?? "");
      expect(Number(await body.locator("[data-answers]").textContent())).toBeGreaterThan(answers);
      const buoysWorking = (await keptOf(page, buoys.id)).find((row) => row.lane === "working");
      expect(buoysWorking?.minutes).toBe(15);
      await expect(body.locator('[data-lane="working"] [data-minutes]')).toHaveText("40");
    });
  } finally {
    await launched.close();
  }
});
