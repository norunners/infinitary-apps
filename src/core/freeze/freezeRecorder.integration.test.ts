import { strict as assert } from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { pbkdf2Sync } from "node:crypto";
import { once } from "node:events";
import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext, runInThisContext } from "node:vm";
import { Worker } from "node:worker_threads";
import { build } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFreezes } from "../../../tests/helpers/freezeRecord";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import {
  FREEZE_THRESHOLD_MS,
  type FreezeIncident,
  type FreezeLine,
  FreezeRecorder,
  RECORD_MAX_LINES,
  type WindowState,
} from "./freezeRecorder";
import { FreezeTally, type VersionSummary } from "./freezeTally";
import { MEMORY_READING_MS, readMemoryRecord } from "./memoryRecorder";
import { PassSteps, type PassTiming } from "./passSteps";
import { armWatchdog } from "./watchdog";

// INF-2066, INF-2061's approved plan: "A test holds the main thread in a
// named function and finds that function in the record." It reads the
// record's lines and their order, never a wall-clock budget. It reads the
// record through `readFreezes`, as every reader does: beside the line a case
// looks for, the record can hold the start of a later stall still underway,
// such as one a busy runner causes while the case reads it (INF-2205).

// Each case holds the main thread 800 ms on the real clock; its fastest
// measured run is 1.1 s, and 1.4 s for the case that first loads 30 MB of
// source (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 10_000 });

let recorder: FreezeRecorder | undefined;
afterEach(() => {
  recorder?.stop();
  recorder = undefined;
  vi.restoreAllMocks();
});

/**
 * Starts a recorder on a scratch record, on a watchdog armed first, as the
 * app's entry arms it (src/main/index.ts): arming returns once the watchdog
 * has started and connected to the main thread, so the recorder names a
 * stall from its first heartbeat (INF-2515).
 * `arm: false` leaves the arming to the test, for one that arms before it
 * loads code. `hold` then holds the main thread at once, and the answer is the
 * line recorded for it: the first completed one. The recorder beats as it
 * starts and the watchdog records nothing before that beat, so with no turn
 * of the event loop between the beat and the hold, the first stall it records
 * is the one the hold makes, however late a busy runner runs the test. Given
 * a turn there, a busy runner could leave the last beat well before the hold,
 * or stall the main thread itself, and a case could wait for the line of a
 * stall that never came.
 */
async function recordStall(
  recordPath: string,
  hold: () => void,
  {
    arm = true,
    windowState,
    steps,
    taskWrites,
  }: {
    arm?: boolean;
    windowState?: () => WindowState;
    steps?: { source: PassSteps; recordPath: string };
    taskWrites?: () => number;
  } = {},
): Promise<FreezeLine> {
  const lines: FreezeLine[] = [];
  const waiters: (() => void)[] = [];
  if (arm) armWatchdog();
  recorder = new FreezeRecorder({
    recordPath,
    build: {
      computer: "disposable recorder process",
      version: "test",
      commit: null,
      mutable: true,
    },
    ...(windowState ? { windowState } : {}),
    ...(steps ? { steps } : {}),
    ...(taskWrites ? { taskWrites } : {}),
    onFreeze: (line) => {
      if ("wallMs" in line) lines.push(line);
      for (const wake of waiters.splice(0)) wake();
    },
  });
  recorder.start();
  hold();
  for (;;) {
    const [line] = lines;
    if (line) return line;
    await new Promise<void>((done) => waiters.push(done));
  }
}

// INF-7493: time spent collecting readings before posting is not part of the
// difference between the stamps the watchdog receives.
function watchHeartbeatStamps(): unknown[] {
  const stamps: unknown[] = [];
  const post = Worker.prototype.postMessage;
  vi.spyOn(Worker.prototype, "postMessage").mockImplementation(function (
    this: Worker,
    value: unknown,
    transferList?: Parameters<Worker["postMessage"]>[1],
  ) {
    if (value && typeof value === "object" && "cpu" in value) {
      stamps.push("at" in value ? value.at : undefined);
    }
    post.call(this, value, transferList);
  });
  return stamps;
}

function firstHeartbeatGapMs([start, end]: unknown[]): number {
  assert(
    typeof start === "bigint" && typeof end === "bigint",
    "Expected two bigint heartbeat stamps",
  );
  return Number(end - start) / 1_000_000;
}

/**
 * Fills a record with 500 lines near the size of an alpha user's, 1.5 MB in
 * all, about 3 KB and 34 frames a line; `started` of the newest are unfinished,
 * which the next recorder start marks interrupted one rewrite at a time.
 */
function fillRecord(recordPath: string, started = 0): void {
  const lines = Array.from({ length: RECORD_MAX_LINES }, (_, index) => {
    const at = new Date(Date.UTC(2026, 10, 28, 12, 0, index)).toISOString();
    const incidentId = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    if (index >= RECORD_MAX_LINES - started) return { incidentId, status: "started", at };
    const frames = Array.from({ length: 34 }, (_, frame) => ({
      name: `renderPart${index}_${frame}Something`,
      file: "index.js",
      line: 1_000 + frame * 37,
      column: 17 + frame,
    }));
    return {
      incidentId,
      status: "completed",
      at,
      completedAt: at,
      wallMs: 78,
      cpuMs: 57,
      frames,
      step: { ran: [{ name: "turn-end", runs: 1, ms: 30.1, cpuMs: 29.9 }] },
      paging: { majorFaults: 0, minorFaults: 12, rssBeforeBytes: 1e9, rssAfterBytes: 1e9 },
      speed: { beforeNs: 6_000, afterNs: 6_000, fastestNs: 5_000 },
    };
  });
  writeFileSync(recordPath, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
}

/** Busy work on the main thread, the way a long synchronous database walk is. */
function walkEveryRow(ms: number): number {
  // Use PassSteps' clock so whole wall-clock milliseconds cannot shorten the hold it measures.
  const until = performance.now() + ms;
  let sum = 0;
  while (performance.now() < until) sum += Math.sqrt(sum + 1);
  return sum;
}

function renderOpenMessages(ms: number): number {
  return walkEveryRow(ms);
}

/** How deep `renderNested` nests, far past the stack limit a case sets for its own errors. */
const NESTED_DEPTH = 40;

/** Nested renders, as a deep component tree or a recursive walk nests its calls. */
function renderNested(depth: number, ms: number): number {
  return depth === 0 ? renderOpenMessages(ms) : renderNested(depth - 1, ms) + 1;
}

/** The code `loadAppSizedCode` loaded, kept loaded as the app's modules stay. */
let appCode: unknown[] = [];
afterEach(() => {
  appCode = [];
});

/**
 * Loads as much source as the app's main process holds - 30 MB in 2,000
 * scripts, beside its 33 MB in 2,880 (INF-2071) - each a script of its own
 * named functions.
 */
function loadAppSizedCode(): void {
  for (let script = 0; script < 2_000; script += 1) {
    let source = "";
    for (let each = 0; source.length < 15_000; each += 1) {
      source += `function part${script}_${each}(a, b) { let sum = 0; for (let k = 0; k < a; k += 1) sum += (k * ${each}) % (b + 1); return sum; }\n`;
    }
    appCode.push(runInThisContext(`(() => { ${source} return part${script}_0; })()`));
  }
}

describe("the freeze recorder", () => {
  // INF-3896's piece 4, the captain's pick: "Record whether the window was
  // hidden and how fast the main thread ran, at each pause."
  it("notes whether the window was shown and how fast the main thread ran at a pause", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-context-"), "freezes.jsonl");
    const seen = await recordStall(recordPath, () => walkEveryRow(FREEZE_THRESHOLD_MS * 4), {
      windowState: () => "hidden",
    });

    expect(seen.window).toBe("hidden");
    const speed = seen.speed;
    expect(speed?.beforeNs).toBeGreaterThan(0);
    expect(speed?.afterNs).toBeGreaterThan(0);
    expect(speed?.fastestNs).toBeGreaterThan(0);
    expect(speed?.fastestNs).toBeLessThanOrEqual(speed?.beforeNs ?? 0);
    expect(speed?.fastestNs).toBeLessThanOrEqual(speed?.afterNs ?? 0);
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written).toMatchObject({ window: "hidden", speed });
  });

  // The captain's pick on INF-4224: "Stall record: note sleep, wake and
  // memory paged back in, so a stall like the 3-second one can be explained."
  // The hold brings 128 MB into the process, as paging memory back in does; a
  // computer that stayed awake through it notes no sleep.
  it("notes the memory brought in during a stall and no sleep when the computer stayed awake", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-paging-"), "freezes.jsonl");
    const bytes = 128 * 1024 * 1024;
    let held: Buffer | undefined;
    const seen = await recordStall(recordPath, () => {
      held = Buffer.allocUnsafe(bytes).fill(1);
      walkEveryRow(FREEZE_THRESHOLD_MS * 4);
    });

    const paging = seen.paging;
    expect(held?.length).toBe(bytes);
    expect((paging?.majorFaults ?? 0) + (paging?.minorFaults ?? 0)).toBeGreaterThan(0);
    expect((paging?.rssAfterBytes ?? 0) - (paging?.rssBeforeBytes ?? 0)).toBeGreaterThanOrEqual(
      bytes / 2,
    );
    expect(seen.sleep).toBeUndefined();
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written).toMatchObject({ paging });
  });

  // INF-12444's approved plan, part freeze-disk-reads: "record disk reads
  // beside each stall, for the unknown waiting", so a stall mostly off the
  // processor tells a wait on the disk from other waits. The hold reads a
  // file, then waits in the kernel for a pipe a child writes once its sleep
  // ends: macOS counts a voluntary switch only for such a kernel wait, the
  // kind a read from the disk makes, and never for a lock or Atomics.wait.
  // The child opens the pipe first, which waits for this reader, and sleeps
  // only then, so a slow start cannot have the byte waiting before the read.
  it("notes the process's file system reads and the times it waited off the processor during a stall", async () => {
    const dir = scratchDir("infinitary-freeze-waits-");
    const recordPath = join(dir, "freezes.jsonl");
    const rowsPath = join(dir, "rows.bin");
    const pipePath = join(dir, "rows.pipe");
    writeFileSync(rowsPath, Buffer.alloc(1024 * 1024, 7));
    execFileSync("mkfifo", [pipePath]);
    let read = 0;
    let piped = "";
    const seen = await recordStall(recordPath, () => {
      read = readFileSync(rowsPath).length;
      const sleepS = (FREEZE_THRESHOLD_MS * 4) / 1000;
      spawn("/bin/sh", ["-c", `exec 3> "$0"; sleep ${sleepS}; printf x >&3`, pipePath], {
        env: hostEnv(),
      });
      piped = readFileSync(pipePath, "utf8");
    });

    expect({ read, piped }).toEqual({ read: 1024 * 1024, piped: "x" });
    const waits = seen.waits;
    expect(waits?.voluntarySwitches).toBeGreaterThan(0);
    expect(Number.isInteger(waits?.fileReads)).toBe(true);
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written).toMatchObject({ waits });
  });

  // INF-4506's diagnosis: the record named where a 500 to 735 ms stall began
  // but could not say whether the main thread spent it collecting garbage,
  // so each completed stall notes the collections the main thread ran in it.
  it("notes the garbage collections the main thread ran during a stall", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-gc-"), "freezes.jsonl");
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    let live: { at: number }[] = [];
    const seen = await recordStall(recordPath, () => {
      live = Array.from({ length: 200_000 }, (_, at) => ({ at }));
      collect();
      collect();
      walkEveryRow(FREEZE_THRESHOLD_MS * 4);
    });

    expect(live).toHaveLength(200_000);
    const gc = seen.gc;
    expect(gc?.count).toBeGreaterThanOrEqual(2);
    expect(gc?.fullMs).toBeGreaterThan(0);
    expect(gc?.ms).toBeGreaterThanOrEqual(gc?.fullMs ?? Number.POSITIVE_INFINITY);
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written).toMatchObject({ gc });
  });

  // The captain's pick on INF-4076: "Start timing each minute-pass step",
  // tagging each stall with the step that was running.
  it("tags a stall with the minute pass's step running and the work still unsettled, and keeps each pass's timing", async () => {
    const dir = scratchDir("infinitary-freeze-steps-");
    const recordPath = join(dir, "freezes.jsonl");
    const passPath = join(dir, "minute-passes.jsonl");
    const steps = new PassSteps();
    let finishReads: () => void = () => {};
    const seen = await recordStall(
      recordPath,
      () => {
        steps.passStarted();
        void steps.run(
          "check-watch",
          () =>
            new Promise<void>((done) => {
              finishReads = done;
            }),
        );
        steps.run("gate-sweep", () => walkEveryRow(FREEZE_THRESHOLD_MS * 8));
      },
      { steps: { source: steps, recordPath: passPath } },
    );

    expect({ running: seen.step?.running, unsettled: seen.step?.unsettled }).toEqual({
      running: "gate-sweep",
      unsettled: ["check-watch"],
    });
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written?.step).toEqual(seen.step);

    finishReads();
    await new Promise((resolve) => setImmediate(resolve));
    steps.passStarted();
    const passes = await vi.waitFor(() => {
      const lines = readFileSync(passPath, "utf8").split("\n").filter(Boolean);
      expect(lines).toHaveLength(1);
      return lines.map((line) => JSON.parse(line) as PassTiming & { build?: unknown });
    });
    const [pass] = passes;
    expect(pass?.build).toMatchObject({ computer: "disposable recorder process" });
    expect(pass?.steps.map((step) => step.name)).toEqual(["check-watch", "gate-sweep"]);
    const [reads, sweep] = pass?.steps ?? [];
    expect(reads?.workMs).toBeGreaterThanOrEqual(sweep?.syncMs ?? Number.POSITIVE_INFINITY);
    expect(sweep?.syncMs).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS);
    expect(sweep?.cpuMs).toBeGreaterThan(0);
  });

  // INF-7202's diagnosis plan, which the captain started: two thirds of the
  // stall time fell outside every step, and stalls looked like several short
  // pieces run back to back, so each stall says which steps ran in it and
  // their own time, a nested step counted once.
  it("lists the steps that ran in a stall with their own time, a nested step counted once", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-ran-"), "freezes.jsonl");
    const steps = new PassSteps();
    const seen = await recordStall(
      recordPath,
      () => {
        for (let each = 0; each < 3; each += 1)
          steps.run("message:listTasks", () => walkEveryRow(5), { tally: true });
        steps.run("turn-end", () => {
          walkEveryRow(FREEZE_THRESHOLD_MS * 2);
          steps.run("board-push", () => walkEveryRow(FREEZE_THRESHOLD_MS * 8));
        });
      },
      {
        steps: {
          source: steps,
          recordPath: join(scratchDir("infinitary-freeze-ran-passes-"), "minute-passes.jsonl"),
        },
      },
    );

    const ran = seen.step?.ran ?? [];
    expect(ran.map((each) => each.name)).toEqual(["board-push", "turn-end", "message:listTasks"]);
    const [push, turn, messages] = ran;
    expect(push?.ms).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS * 8);
    // Counted with the board push inside it, the turn's end would hold at least ten times the line.
    expect(turn?.ms).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS);
    expect(turn?.ms).toBeLessThan(FREEZE_THRESHOLD_MS * 8);
    expect(messages?.runs).toBe(3);
    const [written] = readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId);
    expect(written?.step?.ran).toEqual(ran);
  });

  // INF-7494 & INF-9428's captain pick: minute-passes.jsonl retains tallied steps
  // (message:*, handler:*) and step triggers, while freezes.jsonl records step triggers,
  // taskWrites per stall, and scheduling facts (loadAvg, priority, nice, QoS, cpuShare).
  it("persists tallied steps and triggers in minute-passes.jsonl, and triggers, taskWrites and scheduling beside each stall", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-measure-"), "freezes.jsonl");
    const passPath = join(scratchDir("infinitary-freeze-measure-passes-"), "minute-passes.jsonl");
    const steps = new PassSteps();
    let writes = 10;
    const seen = await recordStall(
      recordPath,
      () => {
        steps.passStarted();
        steps.run("message:inf:tasks:list", () => walkEveryRow(5), { tally: true });
        steps.run("handler:inf:tasks:list", () => walkEveryRow(4), { tally: true });
        writes += 7;
        steps.run("presentation-refresh", () => walkEveryRow(FREEZE_THRESHOLD_MS * 6), {
          triggers: ["task:progress@turn-end", "inbox"],
        });
      },
      {
        steps: { source: steps, recordPath: passPath },
        taskWrites: () => writes,
      },
    );

    expect(seen.taskWrites).toBe(7);
    expect(seen.step?.ran?.find((each) => each.name === "presentation-refresh")?.triggers).toEqual([
      "task:progress@turn-end",
      "inbox",
    ]);
    expect(seen.scheduling?.cpuShare).toBeGreaterThan(0);
    expect(seen.scheduling?.cpuShare).toBeLessThanOrEqual(1);
    if (process.platform === "darwin" || process.platform === "linux") {
      expect(seen.scheduling?.loadAvg).toHaveLength(3);
      expect(typeof seen.scheduling?.priority).toBe("number");
      expect(typeof seen.scheduling?.nice).toBe("number");
    }
    if (process.platform === "darwin") {
      expect(seen.scheduling?.qos).toMatch(
        /^(user-interactive|user-initiated|default|utility|background|maintenance)$/,
      );
    }

    steps.passStarted();
    const passes = await vi.waitFor(() => {
      const lines = readFileSync(passPath, "utf8").split("\n").filter(Boolean);
      expect(lines).toHaveLength(1);
      return lines.map((line) => JSON.parse(line) as PassTiming & { build?: unknown });
    });
    const [pass] = passes;
    expect(pass?.tallied?.map((entry) => entry.name)).toEqual([
      "message:inf:tasks:list",
      "handler:inf:tasks:list",
    ]);
    expect(pass?.tallied?.[0]?.runs).toBe(1);
    expect(pass?.steps.find((entry) => entry.name === "presentation-refresh")?.triggers).toEqual([
      "task:progress@turn-end",
      "inbox",
    ]);
  });

  // INF-7202's diagnosis plan: macOS cut the core's resident memory to a
  // quarter of its footprint for 38 minutes and stalls rose elevenfold, and
  // nothing in the record said what the system's memory was doing then. A
  // stall's line carries the system's own reading, read on the watchdog's
  // thread; the swap total is checked against the system's answer here.
  it.runIf(process.platform === "darwin" || process.platform === "linux")(
    "notes the system's memory pressure and swap with a stall",
    async () => {
      const recordPath = join(scratchDir("infinitary-freeze-system-"), "freezes.jsonl");
      const seen = await recordStall(recordPath, () => walkEveryRow(FREEZE_THRESHOLD_MS * 4));

      const system = seen.system;
      expect(system?.swapTotalBytes).toBe(systemSwapTotal());
      expect(system?.swapUsedBytes).toBeLessThanOrEqual(system?.swapTotalBytes ?? -1);
      expect(system?.availablePercent).toBeLessThanOrEqual(100);
      if (process.platform === "darwin") {
        expect(["normal", "warn", "critical"]).toContain(system?.pressure);
        expect(system?.compressedBytes).toBeGreaterThanOrEqual(0);
      }
      const [written] = readFreezes(recordPath).filter(
        (line) => line.incidentId === seen.incidentId,
      );
      expect(written?.system).toEqual(system);
    },
  );

  it("records a main thread stall with the function that held it, innermost first", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-busy-"), "freezes.jsonl");
    const seen = await recordStall(recordPath, () => renderOpenMessages(FREEZE_THRESHOLD_MS * 8));

    const names = seen.frames.map((frame) => frame.name);
    expect(names).toContain("walkEveryRow");
    expect(names.indexOf("walkEveryRow")).toBeLessThan(names.indexOf("renderOpenMessages"));
    expect(seen.frames[names.indexOf("walkEveryRow")]?.file).toBe(
      "freezeRecorder.integration.test.ts",
    );
    expect(seen.wallMs).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS);
    // Busy work is the main thread's own processor time. How much of the
    // wall time it fills depends on the computer's load: a shared runner
    // that preempts the busy loop can leave it under half, marked waited.
    expect(seen.cpuMs).toBeGreaterThan(0);
    expect(seen.status).toBe("completed");
    expect(seen.incidentId).toBeTruthy();
    expect(seen.completedAt).toBeTruthy();
    expect(Date.parse(seen.captureRequestedAt ?? "")).toBeGreaterThanOrEqual(Date.parse(seen.at));
    expect(Date.parse(seen.capturedAt ?? "")).toBeGreaterThanOrEqual(
      Date.parse(seen.captureRequestedAt ?? ""),
    );
    expect(readFreezes(recordPath)).toContainEqual(seen);
  });

  // INF-4535: the watchdog reads the call path from the stack where the main
  // thread runs. The debugger pause it used read every frame's scopes there,
  // and that time joined the stall it named. The read takes the whole path,
  // whatever stack limit and format the app set for its own errors, leaves
  // its own frames out, and leaves both settings as they were.
  it("names a deep call path whole and leaves the app's own stack settings as they were", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-deep-"), "freezes.jsonl");
    const appFormat = (error: Error) => `app format: ${error.message}`;
    const limit = Error.stackTraceLimit;
    const format = Error.prepareStackTrace;
    let after: { limit: number; format: unknown; stack: unknown } | undefined;
    const seen = await recordStall(recordPath, () => {
      Error.stackTraceLimit = 3;
      Error.prepareStackTrace = appFormat;
      try {
        renderNested(NESTED_DEPTH, FREEZE_THRESHOLD_MS * 8);
        after = {
          limit: Error.stackTraceLimit,
          format: Error.prepareStackTrace,
          stack: new Error("after the stall").stack,
        };
      } finally {
        Error.stackTraceLimit = limit;
        Error.prepareStackTrace = format;
      }
    });

    const names = seen.frames.map((frame) => frame.name);
    expect(names.filter((name) => name === "renderNested")).toHaveLength(NESTED_DEPTH + 1);
    expect(names.indexOf("walkEveryRow")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("walkEveryRow")).toBeLessThan(names.indexOf("renderOpenMessages"));
    expect(names.indexOf("renderOpenMessages")).toBeLessThan(names.indexOf("renderNested"));
    expect(names.indexOf("recordStall")).toBeGreaterThan(names.lastIndexOf("renderNested"));
    expect(seen.frames.every((frame) => frame.line > 0 && frame.column > 0)).toBe(true);
    expect(names).not.toContain("readCallPath");
    expect(seen.frames.map((frame) => frame.file)).not.toContain("infinitary-freeze-capture");
    expect(after?.limit).toBe(3);
    expect(after?.format).toBe(appFormat);
    expect(after?.stack).toBe("app format: after the stall");
    expect(readFreezes(recordPath)).toContainEqual(seen);
  });

  // A stall can run inside the app's own error formatting, where V8 formats
  // any stack read there as plain text, whatever formatter is set. The read
  // asks for the frames alone, so it names that stall as it names any other.
  it("names a stall held inside the app's own error formatting", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-formatting-"), "freezes.jsonl");
    const format = Error.prepareStackTrace;
    let formatted: unknown;
    const seen = await recordStall(recordPath, () => {
      Error.prepareStackTrace = function formatSlowly(error: Error) {
        renderOpenMessages(FREEZE_THRESHOLD_MS * 8);
        return `formatted slowly: ${error.message}`;
      };
      try {
        formatted = new Error("held").stack;
      } finally {
        Error.prepareStackTrace = format;
      }
    });

    const names = seen.frames.map((frame) => frame.name);
    expect(names.indexOf("walkEveryRow")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("walkEveryRow")).toBeLessThan(names.indexOf("renderOpenMessages"));
    expect(names.indexOf("renderOpenMessages")).toBeLessThan(names.indexOf("formatSlowly"));
    expect(names).not.toContain("readCallPath");
    expect(formatted).toBe("formatted slowly: held");
    expect(readFreezes(recordPath)).toContainEqual(seen);
  });

  it("names a stall as the recorder starts, armed before the app's own code loaded", async () => {
    // INF-2071: the app's entry arms the watchdog before the app's code
    // loads, and the core starts the recorder on it later, so a stall from
    // the recorder's first heartbeat is named however much code loaded in
    // between.
    armWatchdog();
    loadAppSizedCode();
    const recordPath = join(scratchDir("infinitary-freeze-armed-"), "freezes.jsonl");
    const seen = await recordStall(recordPath, () => renderOpenMessages(FREEZE_THRESHOLD_MS * 8), {
      arm: false,
    });

    const names = seen.frames.map((frame) => frame.name);
    expect(names).toContain("walkEveryRow");
    expect(names.indexOf("walkEveryRow")).toBeLessThan(names.indexOf("renderOpenMessages"));
    expect(readFreezes(recordPath)).toContainEqual(seen);
  });

  // INF-2262: native CPU work can defer the inspector to subsequent short JS.
  // The observed location is retained without claiming where V8 must pause.
  it("retains capture timing through high-CPU native work followed by short JavaScript", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-native-"), "freezes.jsonl");
    let result = 0;
    const seen = await recordStall(recordPath, () => {
      const derived = pbkdf2Sync("disposable input", "disposable salt", 2_000_000, 32, "sha256");
      result = derived.readUInt8(0);
    });
    expect(result).toBeGreaterThanOrEqual(0);
    expect(seen.cpuMs).toBeGreaterThan(0);
    expect(Date.parse(seen.captureRequestedAt ?? "")).toBeGreaterThanOrEqual(Date.parse(seen.at));
    expect(Date.parse(seen.capturedAt ?? "")).toBeGreaterThanOrEqual(
      Date.parse(seen.captureRequestedAt ?? ""),
    );
    expect(seen.build).toEqual({
      computer: "disposable recorder process",
      version: "test",
      commit: null,
      mutable: true,
    });
    expect(readFreezes(recordPath)).toContainEqual(seen);
    console.log("Native work capture (location, not cause):", JSON.stringify(seen));
  });

  // INF-9755: with an alpha user's record of 1.5 MB, the watchdog rewrote it
  // twice before asking for the call path, and a third of the paths it read
  // came after their stall had ended, naming the work that ran next. Here the
  // stall start's rewrite cannot finish until the stall is over: its file is a
  // pipe nobody reads until then. The path read must still be the stall's own.
  it.runIf(process.platform !== "win32")(
    "asks for the call path before the record's rewrite, so a rewrite outlasting the stall still names it",
    async () => {
      const dir = scratchDir("infinitary-freeze-slow-rewrite-");
      const recordPath = join(dir, "freezes.jsonl");
      execFileSync("mkfifo", [`${recordPath}.next`]);
      const seen = await recordStall(recordPath, () => {
        setTimeout(() => {
          createReadStream(`${recordPath}.next`).resume();
        }, FREEZE_THRESHOLD_MS);
        renderOpenMessages(FREEZE_THRESHOLD_MS * 4);
      });

      const names = seen.frames.map((frame) => frame.name);
      expect(names).toContain("walkEveryRow");
      expect(names.indexOf("walkEveryRow")).toBeLessThan(names.indexOf("renderOpenMessages"));
      expect(seen.uncertain).not.toBe("late");
      expect(readFreezes(recordPath)).toContainEqual(seen);
    },
  );

  it("marks a wait's names as uncertain by its low processor time", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-wait-"), "freezes.jsonl");
    // A synchronous wait outside JavaScript, as on another program.
    const seen = await recordStall(recordPath, () => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, FREEZE_THRESHOLD_MS * 8);
    });

    expect(seen.uncertain).toBe("waited");
    expect(seen.cpuMs * 2).toBeLessThan(seen.wallMs);
    expect(readFreezes(recordPath)).toContainEqual(seen);
  });

  it("completes the same incident whose start was visible before recovery (INF-2205)", async () => {
    const dir = scratchDir("infinitary-freeze-start-");
    const recordPath = join(dir, "freezes.jsonl");
    const release = new Int32Array(new SharedArrayBuffer(4));
    const observer = new Worker(
      `
      const { parentPort, workerData } = require("node:worker_threads");
      const fs = require("node:fs");
      // It reads the record every millisecond, not on file events: on a Mac a
      // directory's watch delivers events only once it is live, which can be
      // after the watchdog wrote the start, and the start was never seen.
      const reading = setInterval(() => {
        if (!fs.existsSync(workerData.path)) return;
        const start = fs.readFileSync(workerData.path, "utf8").split("\\n").filter(Boolean)
          .map(JSON.parse).find(line => line.status === "started");
        if (!start) return;
        clearInterval(reading);
        parentPort.postMessage(start);
        Atomics.store(workerData.release, 0, 1);
        Atomics.notify(workerData.release, 0);
      });
      parentPort.postMessage("ready");
    `,
      { eval: true, workerData: { path: recordPath, release } },
    );
    try {
      // The observer reads before the recorder starts, so the hold follows
      // the recorder's first heartbeat with nothing between them.
      await once(observer, "message");
      const observed = once(observer, "message");
      const completed = await recordStall(recordPath, () => Atomics.wait(release, 0, 0, 3000));
      const [start] = await observed;
      expect(start).toEqual({
        incidentId: completed.incidentId,
        at: completed.at,
        status: "started",
        build: completed.build,
        ...(start.captureRequestedAt ? { captureRequestedAt: completed.captureRequestedAt } : {}),
        ...(start.capturedAt ? { capturedAt: completed.capturedAt } : {}),
        // The start has the speed before the stall; only the completion has the after.
        speed: { beforeNs: completed.speed?.beforeNs, fastestNs: start.speed?.fastestNs },
        // The start carries the system's newest memory reading, where the host gives one.
        ...(start.system
          ? { system: expect.objectContaining({ readAt: expect.any(String) }) }
          : {}),
        // The start carries load average and process scheduling facts, where the host gives them.
        ...(start.scheduling
          ? { scheduling: expect.objectContaining({ loadAvg: expect.any(Array) }) }
          : {}),
      });
      expect(readFreezes(recordPath)).toContainEqual(completed);
      console.info("Start observed before recovery:", JSON.stringify(start));
      console.info("Same incident completed:", JSON.stringify(completed));
    } finally {
      await observer.terminate();
    }
  });

  it("retains start before a native wait replies, then interruption after process death (INF-2205)", async () => {
    // Real recorder in a disposable Node process: no personal app or data.
    // Reuses the synchronous-wait fixture above, but never releases the wait.
    // The process enters the wait as soon as its recorder starts, so the
    // watchdog gets one heartbeat and records one stall, which never ends.
    // Given time to beat first, the process could stall before the wait, as
    // a busy runner makes it, and that stall could be the started line the
    // case reads, end before the kill and leave nothing to interrupt
    // (INF-2974).
    const dir = scratchDir("infinitary-freeze-interrupted-");
    const ENDED = "0.0.1-alpha.1";
    const recordPath = join(dir, "freezes.jsonl");
    const root = resolve(__dirname, "../../..");
    await build({
      configFile: false,
      logLevel: "silent",
      root,
      resolve: { alias: { "@shared": resolve(root, "src/shared") } },
      ssr: { noExternal: true, target: "node" },
      build: {
        ssr: resolve(__dirname, "freezeRecorder.ts"),
        outDir: dir,
        emptyOutDir: false,
        minify: false,
        target: "node24",
        rollupOptions: { output: { format: "es", entryFileNames: "recorder.mjs" } },
      },
    });
    const entry = join(dir, "wait.mjs");
    writeFileSync(
      entry,
      `import { FreezeRecorder } from "./recorder.mjs";
      const recorder = new FreezeRecorder({
        recordPath: process.argv[2],
        build: { computer: "disposable recorder process", version: "${ENDED}", commit: null, mutable: true },
        onFreeze() {},
      });
      recorder.start();
      console.log("waiting");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);`,
    );
    const child = spawn(process.execPath, [entry, recordPath], {
      env: hostEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const ended = once(child, "exit");
    try {
      await once(child.stdout, "data");
      // It reads the record every millisecond, not on file events: on a Mac a
      // directory's watch delivers events only once it is live, which can be
      // after the watchdog wrote the start, and the start was never seen.
      const started = await new Promise<FreezeIncident>((done) => {
        const reading = setInterval(() => {
          if (!existsSync(recordPath)) return;
          const found = readFreezes(recordPath).find((line) => line.status === "started");
          if (found) {
            clearInterval(reading);
            done(found);
          }
        }, 1);
      });
      expect(started).not.toHaveProperty("wallMs");
      expect(started).not.toHaveProperty("cpuMs");
      expect(started).not.toHaveProperty("frames");
      console.info("Before native wait replies:", JSON.stringify(started));
      child.kill("SIGKILL");
      await ended;
      // The watchdog rewrites a start as its capture facts arrive, each time
      // with the system's newest memory reading (docs/freeze-recorder.md,
      // "The record"), so the start read above can be an earlier snapshot
      // than the one the process died with, which recovery keeps (INF-7713).
      const last = readFreezes(recordPath).find((line) => line.incidentId === started.incidentId);
      const { system: _readingThen, ...observed } = started;
      expect(last).toMatchObject(observed);
      console.info("At process death:", JSON.stringify(last));
      // The next version's first start recovers the stall, then summarizes
      // the version that had it, counting it (INF-3044).
      let interrupted: FreezeIncident | undefined;
      const summaries = await new Promise<VersionSummary[]>((done) => {
        recorder = new FreezeRecorder({
          recordPath,
          onFreeze: (line) => {
            interrupted ??= line;
          },
          tally: new FreezeTally(join(dir, "freeze-tally.json"), `${ENDED}-next`),
          onVersionsEnded: done,
        });
        recorder.start();
      });
      if (!interrupted) throw new Error("no stall was recovered before the summary");
      expect(summaries).toMatchObject([
        { version: ENDED, interrupted: 1, stalls: 0, example: { incidentId: started.incidentId } },
      ]);
      expect(interrupted).toMatchObject({ ...last, status: "interrupted" });
      expect(interrupted).toHaveProperty("interruptedAt");
      expect(interrupted).not.toHaveProperty("completedAt");
      expect(interrupted).not.toHaveProperty("wallMs");
      expect(interrupted).not.toHaveProperty("cpuMs");
      const kept = readFileSync(recordPath, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(kept).toContainEqual(interrupted);
      expect(kept.filter((line) => line.incidentId === started.incidentId)).toEqual([interrupted]);
      console.info("After isolated process restart:", JSON.stringify(interrupted));
    } finally {
      child.kill("SIGKILL");
      await ended;
    }
  });

  // INF-7493: with a record an alpha user's size, stalls just past the line
  // were recorded 8 to 16 ms longer than the main thread's real gap, the
  // watchdog's own record writes counted in, and many, whatever the record's
  // size, were never recorded.
  it("records every gap just past the line at its real length, with a full record", async () => {
    const stamps = watchHeartbeatStamps();
    for (const ms of [FREEZE_THRESHOLD_MS + 3, FREEZE_THRESHOLD_MS + 6, FREEZE_THRESHOLD_MS + 9]) {
      recorder?.stop();
      stamps.length = 0;
      const recordPath = join(scratchDir("infinitary-freeze-length-"), "freezes.jsonl");
      fillRecord(recordPath);
      const seen = await recordStall(recordPath, () => walkEveryRow(ms));

      // The recorder beats as it starts and next once the hold is over.
      const gap = firstHeartbeatGapMs(stamps);
      expect(gap).toBeGreaterThanOrEqual(FREEZE_THRESHOLD_MS);
      expect(Math.abs(seen.wallMs - gap)).toBeLessThanOrEqual(2);
      expect(readFreezes(recordPath)).toContainEqual(seen);
    }
  });

  // INF-7493: a gap that falls while the watchdog cannot look, here because it
  // is marking a previous run's 250 unfinished stalls interrupted, one record
  // rewrite each, is recorded once its ending heartbeat arrives, at its real
  // length and with no names. The marking takes about 260 ms on a Mac mini,
  // five times the hold.
  it("records a gap the watchdog was too busy to see while it lasted", async () => {
    const stamps = watchHeartbeatStamps();
    const recordPath = join(scratchDir("infinitary-freeze-unseen-"), "freezes.jsonl");
    fillRecord(recordPath, RECORD_MAX_LINES / 2);
    const seen = await recordStall(recordPath, () => walkEveryRow(FREEZE_THRESHOLD_MS + 5));

    const gap = firstHeartbeatGapMs(stamps);
    expect(Math.abs(seen.wallMs - gap)).toBeLessThanOrEqual(2);
    expect(seen.frames).toEqual([]);
    expect(seen).not.toHaveProperty("captureRequestedAt");
    expect(readFreezes(recordPath).filter((line) => line.incidentId === seen.incidentId)).toEqual([
      seen,
    ]);
  });

  it("keeps the newest lines and drops the oldest once the record is full", async () => {
    const recordPath = join(scratchDir("infinitary-freeze-full-"), "freezes.jsonl");
    const old: FreezeLine[] = Array.from({ length: RECORD_MAX_LINES }, (_, index) => ({
      at: new Date(Date.UTC(2026, 9, 31, 0, 0, index)).toISOString(),
      wallMs: 1_020,
      cpuMs: 990,
      frames: [{ name: "taskIdsWithRef", file: "index.js", line: 4021, column: 17 }],
    }));
    writeFileSync(recordPath, `${old.map((each) => JSON.stringify(each)).join("\n")}\n`);
    const seen = await recordStall(recordPath, () => renderOpenMessages(FREEZE_THRESHOLD_MS * 8));

    const record = readFreezes(recordPath);
    expect(record).toHaveLength(RECORD_MAX_LINES);
    expect(record).toContainEqual(seen);
    expect(record).not.toContainEqual(old[0]);
    expect(record).toContainEqual(old.at(-1));
  });
});

// INF-2392's plan, step 1: the alpha recorder also reads the main process's
// memory, split between native and JavaScript, from the moment it starts.
describe("the recorder's memory reading", () => {
  it("starts with the recorder and takes a reading at once", async () => {
    const recordPath = join(scratchDir("infinitary-memory-start-"), "memory.jsonl");
    const footprint = vi.fn(async () => 1024 * 1024 * 1024);
    recorder = new FreezeRecorder({
      recordPath: join(scratchDir("infinitary-memory-freeze-"), "freezes.jsonl"),
      onFreeze: () => {},
      memory: { recordPath, footprint },
    });
    recorder.start();
    await expect.poll(() => readMemoryRecord(recordPath)).toHaveLength(1);
    expect(readMemoryRecord(recordPath)[0]).toMatchObject({
      pid: process.pid,
      footprintBytes: 1024 * 1024 * 1024,
    });
    expect(footprint).toHaveBeenCalledOnce();
  });

  // INF-7202's diagnosis plan: each memory reading also carries the system's
  // memory pressure and swap, the watchdog's newest reading.
  it.runIf(process.platform === "darwin" || process.platform === "linux")(
    "carries the system's newest memory reading in each later reading",
    async () => {
      const recordPath = join(scratchDir("infinitary-memory-system-"), "memory.jsonl");
      vi.useFakeTimers({ toFake: ["setInterval"] });
      try {
        armWatchdog();
        recorder = new FreezeRecorder({
          recordPath: join(scratchDir("infinitary-memory-system-freeze-"), "freezes.jsonl"),
          onFreeze: () => {},
          memory: { recordPath },
        });
        recorder.start();
        await expect.poll(() => readMemoryRecord(recordPath)).toHaveLength(1);
        // The watchdog reads on its own thread, which the fake clock does not reach.
        await vi.waitFor(async () => {
          vi.advanceTimersByTime(MEMORY_READING_MS);
          await expect.poll(() => readMemoryRecord(recordPath).at(-1)?.system).toBeDefined();
        });
      } finally {
        vi.useRealTimers();
      }
      expect(readMemoryRecord(recordPath).at(-1)?.system?.swapTotalBytes).toBe(systemSwapTotal());
    },
  );
});

/** The system's swap total in bytes, as the system itself answers here. */
function systemSwapTotal(): number {
  if (process.platform === "linux") {
    const found = /^SwapTotal:\s+(\d+) kB/m.exec(readFileSync("/proc/meminfo", "utf8"));
    return Number(found?.[1]) * 1024;
  }
  const swap = /total = ([\d.]+)M/.exec(
    execFileSync("/usr/sbin/sysctl", ["-n", "vm.swapusage"], { env: hostEnv() }).toString(),
  );
  return Math.round(Number(swap?.[1]) * 1024 * 1024);
}
