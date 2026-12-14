import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { joinHome } from "../../src/core/helper/join";
import { workLoadLine } from "../../src/core/placed/loadLine";
import { processesFromPs } from "../../src/core/placed/processResources";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import type { ResourceObservation } from "../../src/shared/resources";
import { scratchDir } from "../helpers/scratchDirs";
import { BUILDER } from "./deviceFixtures";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { expandDock, pressRow, recordCard, recordTab, taskKey } from "./rails";
import { readSavedData } from "./savedData";
import { LOAD_RUN_DEMAND, LOAD_RUN_MARKER, LOAD_RUN_RELEASE, loadRun } from "./scenarios/loadRun";

/**
 * The plan for outside request #457, part heavy-runs-kept: when a declared
 * heavy run ends, the computer whose line held it sends its typed facts to the
 * first mate's computer, which keeps them on the task once, as timeline
 * evidence and never a row of Activity, with no command kept; the Timeline
 * tab reads its run as Checks and its wait as Waiting in line
 * (docs/heavy-runs.md, "A run that ended").
 * Fixture: the real channel, wrapper and a disposable Node program on the
 * first mate's own computer, whose memory reading fails until the test gives
 * the real one back; a real joined computer that runs work, whose real load
 * line ended a run before its app started. Signal: the saved task record, the
 * computer's saved outbox and the Timeline tab's lanes.
 */

type KeptRow = { ref: string; text: string; data: string };

const keptRuns = (app: LaunchedApp, taskId: string): KeptRow[] =>
  readSavedData(
    app.userDataDir,
    (db) =>
      db
        .prepare(
          "SELECT ref, text, data_json AS data FROM task_events WHERE task_id = ? AND kind = 'note' AND ref LIKE 'heavy-run:%'",
        )
        .all(taskId) as KeptRow[],
  );

const lane = (page: Page, name: string) =>
  recordCard(page).locator(`[data-task-timeline] [data-time-lane="${name}"]`);

type Kept = { joined: number; admitted: number; ended: number };

/** Whether the task's time read covers the kept run's wait and its run in their lanes. */
async function readsKeptRun(page: Page, taskId: string, run: Kept) {
  const detail = await page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
  const covers = (name: string, from: number, to: number) =>
    detail.time?.lanes
      .find((each) => each.lane === name)
      ?.spans.some((span) => span.from <= from && span.to >= to) ?? false;
  return {
    checks: covers("checks", run.admitted, run.ended),
    waiting: covers("waiting-in-line", run.joined, run.admitted),
  };
}

async function openTimeline(page: Page, key: string) {
  await expandDock(page, "now");
  await pressRow(page, key);
  await recordTab(page, "timeline").click();
  await expect(recordCard(page).locator("[data-task-timeline]")).toBeVisible();
}

test("a run on the first mate's computer is kept on its task once, read as Checks and Waiting in line, and stays after a restart", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-e2e-heavy-run-kept-");
  let app = await launchApp({ userDataDir, scenarios: [loadRun], withMockProvider: true });
  let work: string | undefined;
  try {
    const { page } = app;
    await app.app.evaluate(() => {
      (
        globalThis as typeof globalThis & { keptMemory?: typeof process.getSystemMemoryInfo }
      ).keptMemory = process.getSystemMemoryInfo;
      process.getSystemMemoryInfo = () => {
        throw new Error("Isolated unavailable load reading");
      };
    });
    await promptInput(page).fill(`${SPAWN_PROMPT_MARKER} ${LOAD_RUN_MARKER}`);
    await promptInput(page).press("Enter");
    const key = await taskKey(page, LOAD_RUN_MARKER);
    const task = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
      (each) => each.key === key,
    );
    if (!task) throw new Error("Missing declared-run task");
    const runs = async () =>
      (
        await page.evaluate(() => window.infinitary.plugins.read("computers.resources", {}))
      ).computers
        .find((computer) => computer.computerId === null)
        ?.load?.runs.filter((run) => run.taskId === task.id) ?? [];
    await expect.poll(async () => (await runs())[0]?.state).toBe("waiting");
    work = readSavedData(
      app.userDataDir,
      (db) =>
        (
          db.prepare("SELECT worktree_dir AS dir FROM tasks WHERE id = ?").get(task.id) as {
            dir: string;
          }
        ).dir,
    );
    // Two seconds in line, then the real reading comes back and the run starts.
    await page.waitForTimeout(2_000);
    await app.app.evaluate(() => {
      const kept = (
        globalThis as typeof globalThis & { keptMemory?: typeof process.getSystemMemoryInfo }
      ).keptMemory;
      if (!kept) throw new Error("Missing native memory reader");
      process.getSystemMemoryInfo = kept;
    });
    await expect.poll(async () => (await runs())[0]?.state).toBe("running");
    await page.waitForTimeout(2_000);
    writeFileSync(join(work as string, LOAD_RUN_RELEASE), "done");
    work = undefined;
    await expect.poll(async () => (await runs()).length).toBe(0);

    let run: Kept | undefined;
    await test.step("its facts are kept once, with no command, and never as Activity", async () => {
      await expect.poll(() => keptRuns(app, task.id).length).toBe(1);
      const [row] = keptRuns(app, task.id);
      const kept: Kept = JSON.parse(row?.data ?? "{}").heavyRun;
      run = kept;
      expect(kept).toMatchObject({
        computer: null,
        how: "released",
        demand: LOAD_RUN_DEMAND,
      });
      expect(kept.joined).toBeLessThan(kept.admitted);
      expect(kept.admitted).toBeLessThan(kept.ended);
      expect(row?.data).not.toContain("node");
      expect(row?.data).not.toContain(LOAD_RUN_RELEASE);
      const detail = await page.evaluate((id) => window.infinitary.tasks.detail(id), task.id);
      expect(JSON.stringify(detail.activityLog)).not.toContain(row?.text ?? "");
    });

    await test.step("the Timeline tab reads its run as Checks and its wait as Waiting in line", async () => {
      if (!run) throw new Error("No run was kept");
      // The task's own wait to start also fills Waiting in line, so each lane
      // is read for the kept run's own stretch, not for any bar.
      expect(await readsKeptRun(page, task.id, run)).toEqual({ checks: true, waiting: true });
      await openTimeline(page, key);
      await expect(lane(page, "checks").locator("[data-bar]")).not.toHaveCount(0);
    });

    await test.step("after the app restarts, the run is still kept once and still read", async () => {
      await app.close();
      app = await launchApp({ userDataDir, scenarios: [loadRun], withMockProvider: true });
      await openTimeline(app.page, key);
      await expect(lane(app.page, "checks").locator("[data-bar]")).not.toHaveCount(0);
      expect(await readsKeptRun(app.page, task.id, run as Kept)).toEqual({
        checks: true,
        waiting: true,
      });
      expect(keptRuns(app, task.id)).toHaveLength(1);
    });
  } finally {
    if (work && existsSync(work)) writeFileSync(join(work, LOAD_RUN_RELEASE), "done");
    await app.close();
  }
});

const gib = 1024 ** 3;
// A 14-processor, 24 GiB Mac's reading and its recorded ps rows: a wrapper
// (parent 4210) leading the run's group.
const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 9.5 / 14 },
  memory: {
    totalBytes: 24 * gib,
    freeBytes: 16 * gib,
    availableBytes: 16 * gib,
    memoryPressure: "normal",
  },
};
const rows =
  processesFromPs(`  5009  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  5010  5009  5010 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];

test("a run that ended on a joined computer before its app started is kept on its task once it is in reach", async () => {
  test.setTimeout(120_000);
  const userDataDir = scratchDir("infinitary-e2e-heavy-run-kept-home-");
  const db = openDatabase(userDataDir);
  const task = seedTask(new TaskService({ db, strict: true }), {
    id: "chart-harbour",
    title: "Chart the harbour",
    intent: { goal: "Chart the harbour.", userWords: "Chart the harbour for me." },
    status: "idle",
  });
  db.close();
  const app = await launchApp({ userDataDir, withMockProvider: true });
  let helper: HelperRun | undefined;
  try {
    const invite = await app.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "work" }),
    );
    const dataDir = scratchDir("infinitary-e2e-heavy-run-kept-computer-");
    const joined = await joinHome({
      text: invite.link,
      dataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: { name: "Mac mini", user: BUILDER },
      timeoutMs: 5_000,
    });
    if (!joined.ok) throw new Error(joined.reason);

    // The computer's own load line, over the files its app reads, holds a run
    // that waited, ran and ended while the computer was out of reach.
    const outbox = join(dataDir, "load", "ended.json");
    let live = true;
    const { line } = workLoadLine({
      stateFile: join(dataDir, "load", "holds.json"),
      processes: async () => (live ? rows : []),
      groupExists: () => live,
    });
    line.observe(reading, rows);
    const claimed = await line
      .forTask(task.id)
      .claim({ pid: 5010, demand: { cpu: 1, memoryBytes: gib } });
    if (claimed.state !== "running" || !claimed.id) throw new Error("The run did not start");
    live = false;
    line.observe(reading, []);
    line.dispose();
    expect(JSON.parse(readFileSync(outbox, "utf8"))).toHaveLength(1);

    const started = startHelper({ dataDir, say: () => {}, retryMs: [50], log: () => {} });
    if (!started.ok) throw new Error(started.reason);
    helper = started.run;
    await expect
      .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");

    await expect.poll(() => keptRuns(app, task.id).length, { timeout: 30_000 }).toBe(1);
    const run = JSON.parse(keptRuns(app, task.id)[0]?.data ?? "{}").heavyRun;
    expect(run).toMatchObject({
      id: claimed.id,
      computer: joined.grant.deviceId,
      how: "released",
      demand: { cpu: 1, memoryBytes: gib },
    });
    // The home's next order says it kept the run, and the computer stops sending it.
    await expect
      .poll(() => JSON.parse(readFileSync(outbox, "utf8")), { timeout: 30_000 })
      .toEqual([]);
    expect(keptRuns(app, task.id)).toHaveLength(1);
  } finally {
    await helper?.stop();
    await app.close();
  }
});
