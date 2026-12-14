import { join } from "node:path";
import { takesWork } from "@shared/contractFeatures";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { LOAD_ORDER, type LoadSnapshot } from "@shared/load";
import {
  RESOURCE_MAX_AGE_MS,
  RESOURCE_READ_TIMEOUT_MS,
  type ResourceObservation,
} from "@shared/resources";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { WorkDeviceContact, WorkDeviceVersion } from "../connection/connection";
import { openDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { ComputerLoads, placedPriorities } from "./computerLoads";
import { LoadLine, workLoadLine } from "./loadLine";
import { processesFromPs } from "./processResources";

// INF-1621 piece 2: the home's reader must not invent completion when contact is lost.
// This is the declaration exercised by the real native-command integration, not measured use.
const snapshot: LoadSnapshot = {
  runs: [
    {
      id: "ca5b9ada-aff3-452b-a4ce-a7cd92324237",
      taskId: "first",
      demand: { cpu: 4, memoryBytes: 4096 * 1024 ** 2 },
      state: "running",
      ahead: 0,
    },
  ],
};
// The name an older major advertised before INF-1109 absorbed it into the work major.
const change = "heavy-run-line";
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.useRealTimers();
});

function fixture() {
  let now = 0;
  let reachable = true;
  let version: WorkDeviceVersion = {
    contract: PROTOCOL_VERSION,
    takesWork: true,
    changes: [],
  };
  let contact: (event: WorkDeviceContact) => void = () => {};
  let moving = ["moving-away"];
  const ask = vi.fn(
    async (_device: string, _channel: string, _args: unknown): Promise<unknown> => snapshot,
  );
  const localReads = vi.fn(() => snapshot);
  const taskIds = vi.fn(() => snapshot.runs.map((run) => run.taskId));
  const changed = vi.fn();
  const reader = new ComputerLoads({
    local: { snapshot: localReads, taskIds, reconsider: () => {} },
    changed,
    overrides: () => ["captain-approved"],
    moving: () => moving,
    work: {
      ask,
      inReach: () => reachable,
      takesCurrentWork: () => takesWork(version.contract),
      onWorkDevice: (listener) => {
        contact = listener;
        return () => {};
      },
    },
    now: () => now,
  });
  cleanups.push(() => reader.dispose());
  return {
    reader,
    ask,
    changed,
    localReads,
    taskIds,
    age: (age: number) => {
      now = age;
    },
    // A computer on the previous major takes no work, so it has no line to read.
    older: () => {
      version = {
        contract: `${Number(PROTOCOL_VERSION.split(".")[0]) - 1}.0.0`,
        takesWork: false,
      };
    },
    version: (next: WorkDeviceVersion) => {
      version = next;
    },
    moving: (next: string[]) => {
      moving = next;
    },
    contact: (state: "in-reach" | "gone") => {
      reachable = state === "in-reach";
      contact({ deviceId: "mini", contact: state });
    },
  };
}

describe("a computer's declared runs at the home", () => {
  // INF-2186: crewStatus's job check rebuilt the local declared-run queue per row.
  it("shares declared-run facts across one roster read without carrying freshness across reads", async () => {
    const f = fixture();
    for (let row = 0; row < 40; row += 1) expect(f.reader.hasTask("first", null)).toBe(true);
    const baseline = f.taskIds.mock.calls.length;
    f.taskIds.mockClear();
    await f.reader.refresh("mini");
    let projected = 0;
    f.reader.readProjection(() => {
      for (let row = 0; row < 40; row += 1) {
        expect(f.reader.hasTask("first", null)).toBe(true);
        expect(f.reader.hasTask("missing", null)).toBe(false);
      }
      projected = f.taskIds.mock.calls.length;
      expect(f.taskIds).toHaveBeenCalledTimes(1);
      expect(f.localReads).not.toHaveBeenCalled();
      expect(f.reader.hasTask("first", "mini")).toBe(true);
      f.contact("gone");
      expect(f.reader.hasTask("first", "mini")).toBe(false);
      expect(f.reader.read("mini")).toEqual({ status: "unknown", ...snapshot });
    });
    expect(baseline).toBe(40);
    f.reader.hasTask("first", null);
    expect(f.taskIds).toHaveBeenCalledTimes(2);
    expect(f.localReads).not.toHaveBeenCalled();
    console.info(
      JSON.stringify({
        intent: "INF-2186 running-job checks",
        baseline,
        projected,
        capacitySnapshots: f.localReads.mock.calls.length,
      }),
    );
  });
  it("asks only a computer on this major and carries the recorded overrides and moving tasks", async () => {
    const f = fixture();
    expect(f.reader.read("mini")).toBeUndefined();
    await f.reader.refresh("mini");
    expect(f.ask).toHaveBeenCalledExactlyOnceWith("mini", LOAD_ORDER, [
      { overrides: ["captain-approved"], moving: ["moving-away"] },
    ]);
    expect(f.reader.read("mini")).toEqual({ status: "fresh", ...snapshot });
    expect(f.reader.hasTask("first", "mini")).toBe(true);
    expect(f.reader.hasTask("someone-else", "mini")).toBe(false);
    f.older();
    await f.reader.refresh("mini");
    expect(f.ask).toHaveBeenCalledTimes(1);
  });

  // The captain's approved plan for long heavy-run line waits, part 3: a move asked or
  // cancelled reaches that computer's line before its wrappers' next claims, even while
  // a round carrying the old list is still on its way.
  it("sends a changed moving list at once beside the round on its way, resolving only on its own reply", async () => {
    const f = fixture();
    const old = deferred<unknown>();
    const changed = deferred<unknown>();
    f.ask.mockImplementationOnce(() => old.promise).mockImplementationOnce(() => changed.promise);
    const before = f.reader.refresh("mini");
    f.moving([]);
    let answered: boolean | undefined;
    const resent = f.reader.resend("mini").then((kept) => {
      answered = kept;
    });
    await Promise.resolve();
    expect(f.ask.mock.calls.map((call) => call[2])).toEqual([
      [{ overrides: ["captain-approved"], moving: ["moving-away"] }],
      [{ overrides: ["captain-approved"], moving: [] }],
    ]);
    const after: LoadSnapshot = { runs: [] };
    changed.resolve(after);
    await resent;
    expect(answered).toBe(true);
    // The old round's reply comes last and is older than the one kept.
    old.resolve(snapshot);
    await before;
    expect(f.reader.hasTask("first", "mini")).toBe(false);
  });

  it("keeps a running run a newer reply reported when an older round fails afterwards", async () => {
    const f = fixture();
    const old = deferred<unknown>();
    f.ask.mockImplementationOnce(() => old.promise);
    const before = f.reader.refresh("mini");
    expect(await f.reader.resend("mini")).toBe(true);
    expect(f.reader.hasTask("first", "mini")).toBe(true);
    old.reject(new Error("Load reading unavailable"));
    await before;
    expect(f.reader.read("mini")).toMatchObject({ status: "fresh" });
    expect(f.reader.hasTask("first", "mini")).toBe(true);
  });

  // The captain's choice on the review of the move's part 3: a move counts once the
  // line it leaves answered the order naming it, never a round sent before it.
  it("confirms a changed moving list only on a reply to an order sent with it or later", async () => {
    const f = fixture();
    const old = deferred<unknown>();
    f.ask
      .mockImplementationOnce(() => old.promise)
      .mockImplementationOnce(async () => {
        throw new Error("Load reading unavailable");
      });
    const before = f.reader.refresh("mini");
    f.moving([]);
    const told = f.reader.confirm("mini");
    let applied = false;
    void told.applied.then(() => {
      applied = true;
    });
    expect(await told.confirmed).toBe(false);
    old.resolve(snapshot);
    await before;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(applied).toBe(false);
    // The feed's next round carries the changed list, and its reply confirms it.
    expect(await f.reader.refresh("mini")).toBe(true);
    await told.applied;
    expect(f.ask.mock.calls.at(-1)?.[2]).toEqual([{ overrides: ["captain-approved"], moving: [] }]);
  });

  it("keeps the resend pending until the changed order's own reply", async () => {
    const f = fixture();
    const old = deferred<unknown>();
    const changed = deferred<unknown>();
    f.ask.mockImplementationOnce(() => old.promise).mockImplementationOnce(() => changed.promise);
    void f.reader.refresh("mini");
    let answered = false;
    const resent = f.reader.resend("mini").then(() => {
      answered = true;
    });
    old.resolve(snapshot);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answered).toBe(false);
    changed.resolve(snapshot);
    await resent;
    expect(answered).toBe(true);
  });

  it("does not grant a load command to an older-major computer even when it lists the retired name (INF-1109)", async () => {
    const f = fixture();
    f.version({
      contract: `${Number(PROTOCOL_VERSION.split(".")[0]) - 1}.0.0`,
      takesWork: false,
      changes: [change],
    });
    expect(f.reader.supports("mini")).toBe(false);
    await f.reader.refresh("mini");
    expect(f.ask).not.toHaveBeenCalled();
    expect(f.reader.read("mini")).toBeUndefined();
  });

  it("keeps last-known runs explicitly unavailable on stale readings and disconnects", async () => {
    const f = fixture();
    await f.reader.refresh("mini");
    f.age(RESOURCE_MAX_AGE_MS + 1);
    expect(f.reader.read("mini")).toEqual({ status: "unknown", ...snapshot });
    expect(f.reader.hasTask("first", "mini")).toBe(false);
    await f.reader.refresh("mini");
    expect(f.reader.hasTask("first", "mini")).toBe(true);
    f.contact("gone");
    expect(f.reader.read("mini")).toEqual({ status: "unknown", ...snapshot });
    expect(f.reader.hasTask("first", "mini")).toBe(false);
    await f.reader.refresh("mini");
    expect(f.ask).toHaveBeenCalledTimes(2);
  });

  it("keeps a timed-out request single-flight and discards answers from before reconnect", async () => {
    vi.useFakeTimers();
    const f = fixture();
    let answer: (value: unknown) => void = () => {};
    f.ask.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const first = f.reader.refresh("mini");
    await vi.advanceTimersByTimeAsync(RESOURCE_READ_TIMEOUT_MS);
    await first;
    await f.reader.refresh("mini");
    expect(f.ask).toHaveBeenCalledTimes(1);
    f.contact("gone");
    f.contact("in-reach");
    f.ask.mockResolvedValueOnce({ runs: [] });
    await f.reader.refresh("mini");
    answer(snapshot);
    await Promise.resolve();
    expect(f.reader.read("mini")).toEqual({ status: "fresh", runs: [] });
  });

  // INF-10149, the captain's pick: a run waiting for room on a work computer
  // re-read every live task every two seconds, because the room its line had
  // free moved on each reading. Only runs that move change the task list.
  it("changes the task list when a computer's runs move, not when only a waiting run's free room or age does", async () => {
    const f = fixture();
    const front: LoadSnapshot["runs"][number] = {
      id: "5d0c8f3a-1b7e-4c62-9a4d-3e8f71b2c605",
      taskId: "b5197707",
      demand: { cpu: 8, memoryBytes: 16 * 1024 ** 3 },
      state: "waiting",
      ahead: 0,
      reason: "capacity",
      free: { cpu: 3.4, memoryBytes: 6_174_015_488 },
      ageMs: 412_000,
    };
    f.ask.mockResolvedValueOnce({ runs: [front] });
    await f.reader.refresh("mini");
    expect(f.changed).toHaveBeenCalledTimes(1);

    f.ask.mockResolvedValueOnce({
      runs: [{ ...front, free: { cpu: 2.9, memoryBytes: 5_905_580_032 }, ageMs: 414_000 }],
    });
    await f.reader.refresh("mini");
    expect(f.changed).toHaveBeenCalledTimes(1);
    expect(f.reader.read("mini")).toMatchObject({
      status: "fresh",
      runs: [{ free: { cpu: 2.9, memoryBytes: 5_905_580_032 } }],
    });

    f.ask.mockResolvedValueOnce({
      runs: [
        { ...front, free: { cpu: 2.7, memoryBytes: 5_771_362_304 }, ageMs: 416_000 },
        {
          id: "e41a9c27-60d3-4b85-8f1e-7a2c95d03b18",
          taskId: "c4e7a019",
          demand: { cpu: 2, memoryBytes: 4 * 1024 ** 3 },
          state: "waiting",
          ahead: 1,
          reason: "line",
          ageMs: 0,
        },
      ],
    });
    await f.reader.refresh("mini");
    expect(f.changed).toHaveBeenCalledTimes(2);
  });

  it("does not replace a known living run with an empty answer on malformed data", async () => {
    const f = fixture();
    await f.reader.refresh("mini");
    f.ask.mockResolvedValueOnce({ error: "unavailable" });
    await f.reader.refresh("mini");
    expect(f.reader.read("mini")).toEqual({ status: "unknown", ...snapshot });
  });
});

// INF-10591's plan part 2: the order names each of the computer's tasks not at normal, a
// computer that runs work starts its waiting runs by them, and an order without them, as an
// older home sends, keeps arrival order.
describe("a computer's line ranked by the home's priorities", () => {
  const gib = 1024 ** 3;
  // A recorded Mac reading: 14 cores at 9.5 idle give 7.6 processors.
  const busy: ResourceObservation = {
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
  // Recorded Mac rows: a crewmate's wrapper (parent 4210) leading each run's group.
  const leader = (pid: number) =>
    processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
  ${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];

  function computer() {
    const rows = [...leader(4302), ...leader(4403), ...leader(4503), ...leader(4603)];
    const stateFile = join(scratchDir("ranked-line-"), "holds.json");
    const start = () => {
      const started = workLoadLine({
        stateFile,
        now: () => 0,
        processes: async () => rows,
        groupExists: () => true,
      });
      cleanups.push(() => started.line.dispose());
      started.line.observe(busy, rows);
      return started;
    };
    let work = start();
    // The home's record: each task's priority, every task placed on the computer "mini".
    const priorities = new Map<string, number>();
    const ask = vi.fn(async (_device: string, _channel: string, args: unknown) =>
      work.answer(args),
    );
    const reconsider = vi.fn();
    const home = new ComputerLoads({
      local: { snapshot: () => ({ runs: [] }), taskIds: () => ["here"], reconsider },
      overrides: () => [],
      moving: () => [],
      priority: (taskId) => priorities.get(taskId),
      priorities: () => Object.fromEntries([...priorities].filter(([, level]) => level !== 2)),
      work: {
        ask,
        inReach: () => true,
        takesCurrentWork: () => true,
        onWorkDevice: () => () => {},
      },
      now: () => 0,
    });
    cleanups.push(() => home.dispose());
    const claim = (taskId: string, pid: number, cpu: number) =>
      work.line.forTask(taskId).claim({ pid, demand: { cpu, memoryBytes: gib } });
    const order = () =>
      work.line.snapshot().runs.map((run) => [run.taskId, run.state, run.ahead, run.priority]);
    const restart = () => {
      work.line.dispose();
      work = start();
    };
    return {
      home,
      ask,
      priorities,
      reconsider,
      claim,
      order,
      restart,
      answer: (args: unknown) => work.answer(args),
      // The run's wrapper and program end: its rows leave the table the line reads.
      end: (pid: number) => {
        for (let at = rows.length - 1; at >= 0; at--) {
          const row = rows[at];
          if (row && (row.group === pid || row.pid === pid - 1)) rows.splice(at, 1);
        }
        work.line.observe(busy, rows);
      },
    };
  }

  it("sends the priorities of the tasks placed there that are not normal, again when one changes, and the line starts runs by them", async () => {
    const f = computer();
    f.priorities.set("B", 2);
    f.priorities.set("C", 0);
    await f.home.refresh("mini");
    expect(f.ask.mock.calls.map(([, , args]) => args)).toEqual([
      [{ overrides: [], moving: [], priorities: { C: 0 } }],
    ]);
    // A takes 4 of 7.6 processors; B and C need 6 each. C joined last but is urgent, so it leads.
    expect((await f.claim("A", 4302, 4)).state).toBe("running");
    await f.claim("B", 4403, 6);
    await f.claim("C", 4503, 6);
    expect(f.order()).toEqual([
      ["A", "running", 0, undefined],
      ["B", "waiting", 1, undefined],
      ["C", "waiting", 0, 0],
    ]);

    // The record raises B to urgent too: the order goes again, and B, which joined first, leads.
    f.priorities.set("B", 0);
    f.home.prioritiesChanged(["B"]);
    await vi.waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
    expect(f.ask.mock.calls[1]?.[2]).toEqual([
      { overrides: [], moving: [], priorities: { B: 0, C: 0 } },
    ]);
    await vi.waitFor(() =>
      expect(f.order()).toEqual([
        ["A", "running", 0, undefined],
        ["B", "waiting", 0, 0],
        ["C", "waiting", 1, 0],
      ]),
    );
    // A change that leaves every placed task's priority as sent sends nothing.
    f.home.prioritiesChanged(["elsewhere"]);
    expect(f.ask).toHaveBeenCalledTimes(2);

    // An older home's order names no priorities: the line goes back to the order runs joined.
    f.answer([{ overrides: [], moving: [] }]);
    expect(f.order()).toEqual([
      ["A", "running", 0, undefined],
      ["B", "waiting", 0, undefined],
      ["C", "waiting", 1, undefined],
    ]);
  });

  it("ranks a low task's first run there when it asks, so it never passes a normal first in line", async () => {
    const f = computer();
    f.priorities.set("L", 3);
    await f.home.refresh("mini");
    // A takes 6 of 7.6 processors; B waits first for 6; L's 1.5 fits but is low.
    expect((await f.claim("A", 4302, 6)).state).toBe("running");
    await f.claim("B", 4403, 6);
    expect(await f.claim("L", 4503, 1.5)).toMatchObject({
      state: "waiting",
      ahead: 1,
      priority: 3,
    });
    expect(f.order()).toEqual([
      ["A", "running", 0, undefined],
      ["B", "waiting", 0, undefined],
      ["L", "waiting", 1, 3],
    ]);
  });

  it("gives an urgent run that was first in line before a restart no new window once the home's order arrives", async () => {
    const f = computer();
    f.priorities.set("U", 0);
    f.priorities.set("V", 0);
    await f.home.refresh("mini");
    // A takes 6 of 7.6 processors; N (normal) joins first, then U (urgent), which leads.
    expect((await f.claim("A", 4302, 6)).state).toBe("running");
    await f.claim("N", 4403, 6);
    await f.claim("U", 4503, 6);
    expect(f.order()).toEqual([
      ["A", "running", 0, undefined],
      ["N", "waiting", 1, undefined],
      ["U", "waiting", 0, 0],
    ]);

    // The computer restarts; until the home's next order every run there reads as normal.
    f.restart();
    await f.home.refresh("mini");
    // V, urgent too, would fit beside A, but U's window ended with the restart: V waits behind it.
    expect(await f.claim("V", 4603, 1.5)).toMatchObject({
      state: "waiting",
      ahead: 1,
      priority: 0,
    });
    expect(f.order()).toEqual([
      ["A", "running", 0, undefined],
      ["N", "waiting", 2, undefined],
      ["U", "waiting", 0, 0],
      ["V", "waiting", 1, 0],
    ]);
  });

  it("reconsiders this computer's own line when a task in it changes priority, and only then", async () => {
    const f = computer();
    f.home.prioritiesChanged(["elsewhere"]);
    expect(f.reconsider).not.toHaveBeenCalled();
    f.home.prioritiesChanged(["here"]);
    expect(f.reconsider).not.toHaveBeenCalled();
    f.priorities.set("here", 1);
    f.home.prioritiesChanged(["here"]);
    expect(f.reconsider).toHaveBeenCalledTimes(1);
    f.home.prioritiesChanged(["here"]);
    expect(f.reconsider).toHaveBeenCalledTimes(1);
  });

  it("keeps the window of a run that became first only after a restart when the home's first order arrives", async () => {
    const f = computer();
    // A takes 6 of 7.6 processors; N1 and N2, both normal, wait for 6 each.
    expect((await f.claim("A", 4302, 6)).state).toBe("running");
    await f.claim("N1", 4403, 6);
    await f.claim("N2", 4503, 6);

    // The computer restarts. A ends before the home's order arrives, so N1, first before
    // the restart, starts, and N2 becomes first in line with a window of its own.
    f.restart();
    f.end(4302);
    expect(f.order()).toEqual([
      ["N1", "running", 0, undefined],
      ["N2", "waiting", 0, undefined],
    ]);
    // An older home's order, with no priorities, leaves N2's window open:
    // P's 1.5 fits beside N1 and passes N2 inside it.
    await f.home.refresh("mini");
    expect((await f.claim("P", 4603, 1.5)).state).toBe("running");
  });

  it("reads from the task record the priorities of the open tasks placed on a computer that are not normal", () => {
    const db = openDatabase(scratchDir("placed-priorities-"));
    cleanups.push(() => db.close());
    const tasks = new TaskService({ db, strict: true });
    const seeded = (id: string, deviceId: string, priority: number) => {
      seedTask(tasks, {
        id,
        title: id,
        intent: { goal: `${id}.`, userWords: `${id}.` },
        status: "running",
        branch: id,
        deviceId,
      });
      tasks.updateFields(id, { priority }, "host");
    };
    seeded("urgent-here", "mini", 0);
    seeded("low-here", "mini", 3);
    seeded("normal-here", "mini", 2);
    seeded("urgent-closed-here", "mini", 0);
    tasks.close("urgent-closed-here", { status: "dropped", reason: "cancelled", actor: "host" });
    seeded("urgent-elsewhere", "studio", 0);
    expect(placedPriorities(tasks.listLive(), "mini")).toEqual({ "urgent-here": 0, "low-here": 3 });
  });

  it("follows a priority written to the task record: waiting runs reorder, a running run keeps running", async () => {
    const db = openDatabase(scratchDir("ranked-record-"));
    cleanups.push(() => db.close());
    const tasks = new TaskService({ db, strict: true });
    const seeded = (id: string, title: string) =>
      seedTask(tasks, {
        id,
        title,
        intent: { goal: `${title}.`, userWords: `${title}.` },
        status: "running",
        branch: id,
      }).id;
    const [first, second, third] = [
      seeded("build-app", "Build the app"),
      seeded("run-suite", "Run the suite"),
      seeded("repair-batch", "Repair the held batch"),
    ];
    const rows = [...leader(4302), ...leader(4403), ...leader(4503)];
    const line = new LoadLine({
      stateFile: join(scratchDir("ranked-record-line-"), "holds.json"),
      now: () => 0,
      processes: async () => rows,
      groupExists: () => true,
      priority: (taskId) => tasks.get(taskId)?.priority,
    });
    cleanups.push(() => line.dispose());
    line.observe(busy, rows);
    const home = new ComputerLoads({
      local: line,
      overrides: () => [],
      moving: () => [],
      priority: (taskId) => tasks.get(taskId)?.priority,
      work: {
        ask: vi.fn(),
        inReach: () => false,
        takesCurrentWork: () => false,
        onWorkDevice: () => () => {},
      },
      now: () => 0,
    });
    cleanups.push(() => home.dispose());
    cleanups.push(home.follow(tasks));
    const claim = (taskId: string, pid: number, cpu: number) =>
      line.forTask(taskId).claim({ pid, demand: { cpu, memoryBytes: gib } });
    const order = () =>
      line.snapshot().runs.map((run) => [run.taskId, run.state, run.ahead, run.priority]);
    // The repair starts low. The app's run takes 6 of 7.6 processors; the suite needs 6 and
    // waits first; the repair needs 1.5, which fits, but a low run may not pass a normal one.
    tasks.updateFields(third, { priority: 3 }, "host");
    expect((await claim(first, 4302, 6)).state).toBe("running");
    await claim(second, 4403, 6);
    await claim(third, 4503, 1.5);
    expect(order()).toEqual([
      [first, "running", 0, undefined],
      [second, "waiting", 0, undefined],
      [third, "waiting", 1, 3],
    ]);

    // The record makes the repair urgent and the app's run low, with no new reading:
    // the repair starts at once, and the app's run, already going, keeps running.
    tasks.updateFields(third, { priority: 0 }, "host");
    tasks.updateFields(first, { priority: 3 }, "host");
    // Well inside the line's own two-second pass: only the record's change can start it.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(order()).toEqual([
      [first, "running", 0, 3],
      [second, "waiting", 0, undefined],
      [third, "running", 0, 0],
    ]);
  });
});
