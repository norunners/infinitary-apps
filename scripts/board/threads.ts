import type { ElectronApplication, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { crewComposer, crewmateView } from "../../tests/e2e/crewmateTab";
import { waitForFirstmateIdle } from "../../tests/e2e/crew";
import { type LaunchedApp, launchApp } from "../../tests/e2e/launch";
import { type Scenario, type ScenarioAnswer, startMockProvider } from "../../tests/e2e/mockProvider";
import type { ScriptedCall } from "../../tests/helpers/scriptedCalls";
import { promptInput } from "../../tests/e2e/prompt";
import { pressRow, recordCard, taskKeys } from "../../tests/e2e/rails";
import { SHOWN_ENTRY } from "../../tests/e2e/stack";
import { showTabByKeys, taskTabs } from "../../tests/e2e/taskBrowser";
import { seedCrewTranscript } from "../../tests/e2e/transcriptFixtures";
import { focusOn, pressKey } from "../../tests/e2e/windowKeys";
import { type ProcessRow, processTable, roleOf, snapshot, treeOf } from "./processes";
import { seedRepoProject } from "./project";

/**
 * The scoreboard's thread readings (docs/testing.md, "The local
 * scoreboard"): a task is a thread, and its conversation is its Crewmate
 * tab. How long a long one takes to open at its newest line, how long a
 * typed letter takes to show in its message box while five crewmates
 * stream, and what each more idle task costs in memory.
 */

/** The long task's transcript, in the tab's own lines. */
export const LONG_ITEMS = 2_000;
/** Opens of the long task; the printed number is their median. */
const OPENS = 5;
/** Crewmates streaming while the letters are typed. */
const STREAMS = 5;
/** Letters typed, one every TYPE_EVERY_MS, as a person types. */
const LETTERS = 60;
const TYPE_EVERY_MS = 120;
/** Idle tasks added between the two memory readings. */
const MORE_IDLE = 15;
/** How long the app is left alone before a memory reading. */
const SETTLE_MS = 20_000;
/** A streamed piece every this many ms, for longer than the typing takes. */
const PIECE_MS = 40;
const STREAM_PIECES = 3_000;

export const PROJECT = {
  id: "repo-threads",
  name: "tidewatch",
  files: {
    "README.md": "# tidewatch\n\nReads a tide gauge and says when the harbour is deep enough.\n",
    "src/gauge.ts": "export const SAFE_DEPTH_M = 2.4;\n",
  },
} as const;

const LONG_TASK = "board-long-thread";
export const LONG_TITLE = "Tune the tide gauge's sampling";
const LONG_WORKTREE = "/work/tidewatch";
export const LONG_SESSION = "5b0d4a7e-1c2f-4e8a-9a51-7f3c2d8e6a10";
/** The words of the long transcript's newest line, which an open must show. */
export const LONG_LAST_WORDS = `Line ${LONG_ITEMS} of ${LONG_ITEMS}: the sampling holds at one reading a minute.`;

const STREAM_ASK = "Start the five watch crewmates on tidewatch.";
const IDLE_ASK = "Start the fifteen check crewmates on tidewatch.";
const streamTitle = (n: number) => `Watch the gauge, shift ${n}`;
const idleTitle = (n: number) => `Check the gauge, round ${n}`;
const streamMark = (n: number) => `[watch-shift-${n}]`;
const idleMark = (n: number) => `[check-round-${n}]`;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
};
const percentile = (values: readonly number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? null;
};

/**
 * A long crewmate session as the Claude client keeps one, which the tab
 * reads as exactly `LONG_ITEMS` lines: the brief, then rounds of the
 * crewmate's words, a read, a command and an edit, ending in its words.
 */
function longSession(): object[] {
  const base = Date.now() - 6 * 60 * 60_000;
  const entries: object[] = [];
  let n = 0;
  const at = () => new Date(base + n * 5_000).toISOString();
  const line = (type: string, extra: object) =>
    entries.push({
      type,
      sessionId: LONG_SESSION,
      isSidechain: false,
      uuid: `u${n++}`,
      timestamp: at(),
      ...extra,
    });
  const assistant = (block: object) =>
    line("assistant", { message: { id: `m${n}`, role: "assistant", content: [block] } });
  const call = (id: string, name: string, input: object, result: string) => {
    assistant({ type: "tool_use", id, name, input });
    line("user", {
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result }] },
    });
  };
  line("user", {
    message: {
      role: "user",
      content: "Goal: tune how often tidewatch samples its gauge, so a falling tide is seen early.",
    },
  });
  let items = 1;
  const said = (text: string) => {
    assistant({ type: "text", text });
    items += 1;
  };
  for (let round = 0; items < LONG_ITEMS - 1; round += 1) {
    const kinds = [
      () =>
        said(
          `Round ${round}: the gauge read ${(2 + (round % 7) * 0.1).toFixed(1)} m.${" I compared it with the last reading and the harbour log.".repeat(1 + (round % 3))}`,
        ),
      () =>
        call(
          `read-${round}`,
          "Read",
          { file_path: `${LONG_WORKTREE}/src/gauge.ts` },
          `export const SAFE_DEPTH_M = 2.4;\nexport const SAMPLE_EVERY_S = ${60 + round};\n`,
        ),
      () =>
        call(
          `bash-${round}`,
          "Bash",
          { command: "npm test -- gauge", description: "Run the gauge tests" },
          `Tests  ${12 + (round % 5)} passed\nTime  ${(1 + (round % 9) / 10).toFixed(1)}s`,
        ),
      () =>
        call(
          `edit-${round}`,
          "Edit",
          {
            file_path: `${LONG_WORKTREE}/src/gauge.ts`,
            old_string: `export const SAMPLE_EVERY_S = ${60 + round};`,
            new_string: `export const SAMPLE_EVERY_S = ${61 + round};`,
          },
          `The file ${LONG_WORKTREE}/src/gauge.ts has been updated.`,
        ),
    ];
    for (const kind of kinds) {
      if (items >= LONG_ITEMS - 1) break;
      const before = entries.length;
      kind();
      if (entries.length - before === 2) items += 1;
    }
  }
  said(LONG_LAST_WORDS);
  return entries;
}

/** The long task, idle, with its long session; answers the session file's path. */
export function seedLongTask(userDataDir: string): string {
  const db = openDatabase(userDataDir);
  try {
    seedTask(new TaskService({ db, strict: true }), {
      id: LONG_TASK,
      title: LONG_TITLE,
      intent: { goal: "Sample the gauge often enough.", userWords: "tune the gauge sampling" },
      status: "idle",
      worktreeDir: LONG_WORKTREE,
    });
  } finally {
    db.close();
  }
  return seedCrewTranscript(userDataDir, LONG_TASK, `${LONG_SESSION}.jsonl`, longSession());
}

/**
 * The stand-in's answers: the first mate starts the five streaming
 * crewmates or the fifteen short ones when asked; a streaming crewmate's
 * first step writes words a piece at a time for longer than the typing
 * takes, and a short one reports at once. Each then reports and ends.
 */
function threadScenario() {
  const pieces = new Map<number, number>();
  const ended = new Set<string>();
  const spawn = (title: string, mark: string): ScriptedCall => ({
    name: "spawn_crewmate",
    args: {
      title,
      goal: `${mark} Watch tidewatch's gauge and say what it reads, changing nothing.`,
      user_words: title,
      repo_id: PROJECT.id,
      constraints: [{ kind: "read-only" }],
    },
  });
  const words = Array.from({ length: STREAM_PIECES }, (_, i) =>
    i % 12 === 11 ? "The gauge reads steady.\n" : "steady ",
  );
  const scenario: Scenario =
    () =>
    ({ body, isFirstmate, wantsStream, latestUserTail, hasToolResults }): ScenarioAnswer | undefined => {
      if (!wantsStream) return undefined;
      if (isFirstmate) {
        if (hasToolResults) return undefined;
        if (latestUserTail.includes(STREAM_ASK))
          return {
            calls: Array.from({ length: STREAMS }, (_, i) => spawn(streamTitle(i + 1), streamMark(i + 1))),
          };
        if (latestUserTail.includes(IDLE_ASK))
          return {
            calls: Array.from({ length: MORE_IDLE }, (_, i) => spawn(idleTitle(i + 1), idleMark(i + 1))),
          };
        return undefined;
      }
      const stream = Array.from({ length: STREAMS }, (_, i) => i + 1).find((n) =>
        body.includes(streamMark(n)),
      );
      const idle = Array.from({ length: MORE_IDLE }, (_, i) => i + 1).find((n) =>
        body.includes(idleMark(n)),
      );
      const who = stream !== undefined ? streamMark(stream) : idle !== undefined ? idleMark(idle) : null;
      if (!who) return undefined;
      if (hasToolResults) {
        ended.add(who);
        return { text: "done" };
      }
      if (stream !== undefined && !pieces.has(stream)) {
        pieces.set(stream, 0);
        return {
          trickle: {
            pieces: words,
            everyMs: PIECE_MS,
            onPiece: () => pieces.set(stream, (pieces.get(stream) ?? 0) + 1),
          },
        };
      }
      return { calls: [{ name: "report", args: { text: "The gauge reads steady." } }] };
    };
  return {
    scenario,
    /** Pieces each streaming crewmate has written so far. */
    pieces: () => Array.from({ length: STREAMS }, (_, i) => pieces.get(i + 1) ?? 0),
    /** How many short crewmates have reported and ended. */
    idleEnded: () =>
      Array.from({ length: MORE_IDLE }, (_, i) => idleMark(i + 1)).filter((m) => ended.has(m)).length,
  };
}

/** Sends one typed message to the first mate. */
async function say(page: Page, words: string): Promise<void> {
  const input = promptInput(page);
  await focusOn(input);
  await input.fill(words);
  await pressKey(input, "Enter");
}

/** Hides whatever card the stage shows, so the next open starts from the board. */
export async function closeCards(page: Page): Promise<void> {
  for (let n = 0; n < 4 && (await page.locator(SHOWN_ENTRY).count()) > 0; n += 1) {
    await page.keyboard.press("Escape");
    await wait(400);
  }
}

/**
 * Opens a task's Crewmate tab from its row, the way a person reaches it by
 * keys: its record opens on the row's press, and the tab's key is timed,
 * from its key going down to the first frame that shows the line holding
 * `lastWords` inside the transcript's visible box.
 */
async function timedCrewmateOpen(
  page: Page,
  task: { id: string; key: string },
  lastWords: string,
): Promise<number | null> {
  await closeCards(page);
  await pressRow(page, task.key);
  await expect(recordCard(page).or(crewmateView(page, task.id))).toBeVisible({ timeout: 30_000 });
  if ((await crewmateView(page, task.id).count()) > 0) {
    // The record came back on its Crewmate tab: go to Info first, so the tab opens anew.
    await showTabByKeys(page, "info");
    await expect(crewmateView(page, task.id)).toHaveCount(0);
  }
  await expect(taskTabs(page).strip).toBeVisible();
  await page.evaluate(
    ({ taskId, words }) => {
      const mark = window as unknown as { boardOpen?: { from?: number; at?: number } };
      mark.boardOpen = {};
      const state = mark.boardOpen;
      // The arrow keys that walk the strip to the tab come first; the Enter that opens it starts the clock.
      const opened = (event: KeyboardEvent) => {
        if (event.key !== "Enter") return;
        state.from = event.timeStamp;
        document.removeEventListener("keydown", opened, { capture: true });
      };
      document.addEventListener("keydown", opened, { capture: true });
      const look = (now: number) => {
        if (state.at !== undefined) return;
        const view = document.querySelector(`[data-task-crewmate="${CSS.escape(taskId)}"]`);
        const log = view?.querySelector<HTMLElement>("[data-crew-log]");
        if (log && state.from !== undefined) {
          const box = log.getBoundingClientRect();
          const lines = log.querySelectorAll<HTMLElement>('[data-crew-line="said"]');
          for (let i = lines.length - 1; i >= Math.max(0, lines.length - 8); i -= 1) {
            const line = lines[i];
            if (!line?.textContent?.includes(words)) continue;
            const rect = line.getBoundingClientRect();
            const inside = rect.bottom > box.top && rect.top < box.bottom && rect.height > 0;
            if (inside && line.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
              state.at = now;
              return;
            }
          }
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    },
    { taskId: task.id, words: lastWords },
  );
  await showTabByKeys(page, "crewmate");
  const deadline = performance.now() + 30_000;
  while (performance.now() < deadline) {
    const done = await page.evaluate(() => {
      const state = (window as unknown as { boardOpen?: { from?: number; at?: number } }).boardOpen;
      return state?.at !== undefined && state.from !== undefined ? state.at - state.from : null;
    });
    if (done !== null) return Math.round(done);
    await wait(100);
  }
  return null;
}

/** What the long task's tab holds once open: its lines, those drawn, and whether earlier ones were left out. */
function tabReading(page: Page, taskId: string) {
  return page.evaluate((id) => {
    const view = document.querySelector(`[data-task-crewmate="${CSS.escape(id)}"]`);
    return {
      drawnLines: view?.querySelectorAll("[data-crew-log] [data-crew-line]").length ?? 0,
      earlierLeftOut: (view?.querySelector(".fm-crew-earlier") ?? null) !== null,
    };
  }, taskId);
}

/**
 * Types `LETTERS` letters into the open Crewmate tab's message box as keys
 * from the keyboard, through the main process, one every TYPE_EVERY_MS;
 * each letter's time runs from its key leaving the main process to the
 * first frame after the box holds it.
 */
async function typingLags(app: ElectronApplication, page: Page, taskId: string) {
  const box = crewComposer(crewmateView(page, taskId));
  await focusOn(box);
  await box.fill("");
  await page.evaluate(() => {
    const mark = window as unknown as { boardKeys?: Record<number, number> };
    mark.boardKeys = {};
    const keys = mark.boardKeys;
    document.addEventListener(
      "input",
      (event) => {
        const field = event.target as HTMLTextAreaElement;
        if (!field.matches?.("[data-crew-composer] textarea")) return;
        const length = field.value.length;
        requestAnimationFrame(() => {
          keys[length] ??= performance.timeOrigin + performance.now();
        });
      },
      true,
    );
  });
  const sent: number[] = [];
  for (let n = 0; n < LETTERS; n += 1) {
    const keyCode = String.fromCharCode(97 + (n % 26));
    sent.push(
      await app.evaluate(({ BrowserWindow }, code) => {
        const contents = (
          BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().startsWith("file:")) ??
          BrowserWindow.getAllWindows()[0]
        )?.webContents;
        const at = Date.now();
        contents?.sendInputEvent({ type: "keyDown", keyCode: code });
        contents?.sendInputEvent({ type: "char", keyCode: code });
        contents?.sendInputEvent({ type: "keyUp", keyCode: code });
        return at;
      }, keyCode),
    );
    await wait(TYPE_EVERY_MS);
  }
  await wait(500);
  const shown = await page.evaluate(
    () => (window as unknown as { boardKeys?: Record<number, number> }).boardKeys ?? {},
  );
  await box.fill("");
  return sent.map((at, n) => {
    const seen = shown[n + 1];
    return seen === undefined ? null : Math.max(0, Math.round(seen - at));
  });
}

/**
 * The footprint of every process of the window and its run, in MB, in all
 * and by each process's part, so a process that came or went between two
 * readings shows as itself rather than as growth.
 */
function footprintMB(roots: readonly number[]): {
  totalMB: number;
  processes: number;
  byRole: Record<string, number>;
} {
  const rows: ProcessRow[] = treeOf(roots, processTable());
  const read = snapshot(rows.map((row) => row.pid));
  let bytes = 0;
  const byRole: Record<string, number> = {};
  for (const row of rows) {
    const footprint = read.rows.get(row.pid)?.footprintBytes;
    if (footprint === undefined) continue;
    bytes += footprint;
    const role = roleOf(row);
    byRole[role] = Math.round(((byRole[role] ?? 0) + footprint / 1024 ** 2) * 10) / 10;
  }
  return { totalMB: Math.round((bytes / 1024 ** 2) * 10) / 10, processes: read.rows.size, byRole };
}

/**
 * The footprint once the window's own garbage is collected, with the page's
 * script heap beside it: what the app holds, not what it has let go and the
 * collector has not reached yet, which moves a single reading by tens of MB.
 */
async function settledReading(page: Page, roots: readonly number[]) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("HeapProfiler.collectGarbage");
    await wait(2_000);
    const heap = (await session.send("Runtime.getHeapUsage")) as { usedSize: number };
    return { ...footprintMB(roots), pageHeapMB: Math.round((heap.usedSize / 1024 ** 2) * 10) / 10 };
  } finally {
    await session.detach();
  }
}

/** Every task on the board with these titles, once the board holds them all. */
async function tasksTitled(page: Page, titles: readonly string[]) {
  const keys = await taskKeys(page, titles);
  return page.evaluate(async (wanted) => {
    const { tasks } = await window.infinitary.tasks.board();
    return wanted.map((key) => {
      const task = tasks.find((one) => one.key === key);
      if (!task) throw new Error(`No task ${key} on the board.`);
      return { id: task.id, key: task.key };
    });
  }, keys);
}

export async function threads(runPidOf: (launched: LaunchedApp) => number) {
  const scripted = threadScenario();
  const provider = await startMockProvider({ scenarios: [scripted.scenario] });
  try {
    const first = await launchApp({ reuseMockProvider: provider });
    const { userDataDir, homeDir } = first;
    await waitForFirstmateIdle(first.page, 60_000);
    await first.close();
    seedRepoProject(userDataDir, PROJECT);
    seedLongTask(userDataDir);
    const launched = await launchApp({ reuseMockProvider: provider, userDataDir, homeDir });
    const { app, page } = launched;
    try {
      await waitForFirstmateIdle(page, 60_000);
      const roots = [app.process().pid ?? 0, runPidOf(launched)];

      // A long thread: the tab opens at its newest line.
      const [long] = await tasksTitled(page, [LONG_TITLE]);
      if (!long) throw new Error("The long task is not on the board.");
      const opens: (number | null)[] = [];
      for (let n = 0; n < OPENS; n += 1) opens.push(await timedCrewmateOpen(page, long, LONG_LAST_WORDS));
      const longTab = await tabReading(page, long.id);
      await closeCards(page);

      // Typing while five crewmates stream.
      await say(page, STREAM_ASK);
      const streams = await tasksTitled(
        page,
        Array.from({ length: STREAMS }, (_, i) => streamTitle(i + 1)),
      );
      await expect
        .poll(() => Math.min(...scripted.pieces()), { timeout: 120_000 })
        .toBeGreaterThan(10);
      const typed = streams[0];
      if (!typed) throw new Error("No streaming task to type into.");
      await closeCards(page);
      await pressRow(page, typed.key);
      await expect(recordCard(page).or(crewmateView(page, typed.id))).toBeVisible();
      if ((await crewmateView(page, typed.id).count()) === 0) await showTabByKeys(page, "crewmate");
      await expect(crewmateView(page, typed.id)).toBeVisible();
      const piecesBefore = scripted.pieces();
      const lags = await typingLags(app, page, typed.id);
      const piecesAfter = scripted.pieces();
      const shown = lags.flatMap((lag) => (lag === null ? [] : [lag]));
      await closeCards(page);
      await expect
        .poll(() => Math.min(...scripted.pieces()), { timeout: 300_000 })
        .toBeGreaterThanOrEqual(STREAM_PIECES);

      // Each more idle task's memory: read at rest, add fifteen that run and go idle,
      // open each one's tab once, and read at rest again.
      await waitForFirstmateIdle(page, 120_000);
      await wait(SETTLE_MS);
      const before = await settledReading(page, roots);
      await say(page, IDLE_ASK);
      const idle = await tasksTitled(
        page,
        Array.from({ length: MORE_IDLE }, (_, i) => idleTitle(i + 1)),
      );
      await expect.poll(() => scripted.idleEnded(), { timeout: 300_000 }).toBe(MORE_IDLE);
      for (const task of idle) {
        await closeCards(page);
        await pressRow(page, task.key);
        await expect(recordCard(page).or(crewmateView(page, task.id))).toBeVisible();
        if ((await crewmateView(page, task.id).count()) === 0) await showTabByKeys(page, "crewmate");
        await expect(crewmateView(page, task.id).locator("[data-crew-line]").first()).toBeVisible();
      }
      await closeCards(page);
      await waitForFirstmateIdle(page, 120_000);
      await wait(SETTLE_MS);
      const after = await settledReading(page, roots);

      return {
        long: {
          items: LONG_ITEMS,
          openMs: median(opens.flatMap((ms) => (ms === null ? [] : [ms]))),
          opens,
          ...longTab,
        },
        typing: {
          streams: STREAMS,
          letters: LETTERS,
          shown: shown.length,
          p50Ms: median(shown),
          p95Ms: percentile(shown, 95),
          maxMs: shown.length ? Math.max(...shown) : null,
          piecesStreamedWhileTyping: piecesAfter.map((n, i) => n - (piecesBefore[i] ?? 0)),
          lags,
        },
        perTask: {
          added: MORE_IDLE,
          beforeMB: before.totalMB,
          afterMB: after.totalMB,
          processes: { before: before.processes, after: after.processes },
          byRole: { before: before.byRole, after: after.byRole },
          pageHeapMB: { before: before.pageHeapMB, after: after.pageHeapMB },
          eachMB: Math.round(((after.totalMB - before.totalMB) / MORE_IDLE) * 100) / 100,
        },
      };
    } finally {
      await launched.close();
    }
  } finally {
    await provider.close();
  }
}
