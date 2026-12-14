import type { FmEvent } from "@shared/events";
import type { WorkPosture } from "@shared/workPosture";
import { describe, expect, it, vi } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { BOARD_PUSH_COALESCE_MS, TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";
import { PRESENTATION_WAIT_MS, WorkPresentation } from "./workPresentation";

/**
 * INF-1073: the captain still saw keystrokes lag in the message box while
 * crewmates were started and messaged, and asked for a guard that cannot
 * fail on a busy Mac. These tests count work, never time: how many
 * presentation passes one change runs and how many postures they read.
 */

function setup() {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, now: () => 10_000 });
  // Three crewmates waiting on their next request and two planned tasks,
  // the shape of a fleet the captain types beside.
  for (const id of ["crew-1", "crew-2", "crew-3"])
    seedTask(tasks, {
      id,
      title: `Inspect the input preparation ${id}`,
      status: "idle",
      outcome: "Inspection recorded; waiting for the next request.",
    });
  for (const id of ["planned-1", "planned-2"])
    seedTask(tasks, { id, title: `Review ${id}`, status: "queued", startPolicy: "on-request" });
  const postures = new Map<string, WorkPosture>();
  const reads: string[] = [];
  const events: FmEvent[] = [];
  let passes = 0;
  const protocol = new TaskProtocol({
    tasks,
    workPosture: (record) => {
      reads.push(record.id);
      return postures.get(record.id) ?? { state: "idle", reason: "inactive" };
    },
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    // The board push reads postures too; these tests count the pass alone.
    coalesceMs: 60_000,
    broadcastEvent: (event) => broadcast(event),
    emit: () => {},
  });
  const refresh = protocol.refreshPresentation.bind(protocol);
  protocol.refreshPresentation = (read) => {
    passes += 1;
    return refresh(read);
  };
  let onCounts: (() => void) | undefined;
  // The event seam as services wires it: every event reaches the pass.
  const broadcast = (event: FmEvent) => {
    events.push(event);
    presentation.heard(event);
    if (event.type === "crew_counts") onCounts?.();
  };
  const durations: number[] = [];
  const presentation = new WorkPresentation({
    tasks,
    protocol,
    broadcastEvent: broadcast,
    measured: (durationMs) => durations.push(durationMs),
  });
  const settled = () => presentation.settled();
  return {
    tasks,
    postures,
    reads,
    events,
    presentation,
    durations,
    passes: () => passes,
    settled,
    onCounts: (fn: () => void) => {
      onCounts = fn;
    },
    reset: () => {
      reads.length = 0;
      events.length = 0;
      passes = 0;
    },
    close: () => {
      presentation.dispose();
      protocol.dispose();
      db.close();
    },
  };
}

const changedEvents = (events: FmEvent[]) => events.filter((e) => e.type === "task_changed");

describe("the presentation pass (INF-1073)", () => {
  // INF-1348: yielding between housekeeping registrations must not multiply
  // the expensive derived refresh; publish once after the whole sweep.
  it("shares one measured refresh across a sweep's turns and releases queued work only once", async () => {
    const f = setup();
    const release = f.presentation.hold();
    for (const id of ["crew-1", "crew-2", "crew-3"]) {
      f.postures.set(id, { state: "active", reason: "turn" });
      f.tasks.turns.setActivity(id, "running");
      await f.settled();
      expect(f.passes()).toBe(0);
    }
    release();
    release();
    await f.settled();
    expect(f.passes()).toBe(1);
    expect(f.durations).toHaveLength(1);
    expect(f.durations[0]).toBeGreaterThanOrEqual(0);
    expect(f.events.filter((event) => event.type === "crew_counts")).toEqual([
      { type: "crew_counts", working: 3, idle: 0, queued: 2 },
    ]);
    // Releasing before an already queued pass runs also shares it.
    f.presentation.schedule();
    const quick = f.presentation.hold();
    quick();
    await f.settled();
    expect(f.passes()).toBe(2);
    const stopped = f.presentation.hold();
    f.presentation.schedule();
    f.close();
    stopped();
    await f.settled();
    expect(f.passes()).toBe(2);
  });
  it("reads each live row's posture once for one task write, and counts the crew from those readings", async () => {
    const f = setup();
    f.presentation.schedule();
    await f.settled();
    f.reset();
    const changedId = "crew-1";
    f.postures.set(changedId, { state: "active", reason: "turn" });
    f.tasks.turns.setActivity(changedId, "running");
    await f.settled();
    expect(f.passes()).toBe(1);
    // INF-2186: one read for the write, then each live row exactly once.
    // Republish reuses that reading; requiring another would restore the freeze.
    expect([...f.reads].sort()).toEqual(
      [changedId, ...f.tasks.listLive().map((record) => record.id)].sort(),
    );
    expect(changedEvents(f.events).length).toBe(2);
    expect(f.events.filter((e) => e.type === "crew_counts")).toEqual([
      { type: "crew_counts", working: 1, idle: 2, queued: 2 },
    ]);
    f.close();
  });

  it("runs one pass for a burst of writes made in one go", async () => {
    const f = setup();
    f.presentation.schedule();
    await f.settled();
    f.reset();
    for (const id of ["crew-1", "crew-2", "crew-3"]) {
      f.postures.set(id, { state: "active", reason: "turn" });
      f.tasks.turns.setActivity(id, "running");
    }
    await f.settled();
    expect(f.passes()).toBe(1);
    expect(f.events.filter((e) => e.type === "crew_counts")).toEqual([
      { type: "crew_counts", working: 3, idle: 0, queued: 2 },
    ]);
    f.close();
  });

  // A freeze record showed the check watch's readings, answered together,
  // each running a whole pass back to back in one stall: Node drains
  // microtasks after every I/O callback, so a pass queued as a microtask
  // ran once per reading. Separate callbacks of one event-loop turn stand
  // in for those readings here.
  it("runs one pass for writes landing in separate callbacks of one event-loop turn", async () => {
    const f = setup();
    f.presentation.schedule();
    await f.settled();
    f.reset();
    await new Promise<void>((resolve) => {
      const ids = ["crew-1", "crew-2", "crew-3"];
      for (const id of ids)
        setImmediate(() => {
          f.postures.set(id, { state: "active", reason: "turn" });
          f.tasks.turns.setActivity(id, "running");
          if (id === ids.at(-1)) resolve();
        });
    });
    await f.settled();
    expect(f.passes()).toBe(1);
    expect(f.events.filter((e) => e.type === "crew_counts")).toEqual([
      { type: "crew_counts", working: 3, idle: 0, queued: 2 },
    ]);
    f.close();
  });

  it("still runs the next pass for a change made while the pass announces, and for another owner's counts", async () => {
    const f = setup();
    f.presentation.schedule();
    await f.settled();
    f.reset();
    let reacted = false;
    f.onCounts(() => {
      if (reacted) return;
      reacted = true;
      f.postures.set("crew-2", { state: "active", reason: "job" });
      f.tasks.turns.setActivity("crew-2", "running");
    });
    f.postures.set("crew-1", { state: "active", reason: "turn" });
    f.tasks.turns.setActivity("crew-1", "running");
    await f.settled();
    expect(f.passes()).toBe(2);
    expect(f.events.filter((e) => e.type === "crew_counts").at(-1)).toEqual({
      type: "crew_counts",
      working: 2,
      idle: 1,
      queued: 2,
    });
    // The supervisor's own counts (a turn ended without a write) ask too.
    f.reset();
    f.onCounts(() => {});
    f.postures.set("crew-1", { state: "idle", reason: "inactive" });
    f.presentation.heard({ type: "crew_counts", working: 1, idle: 2, queued: 2 });
    await f.settled();
    expect(f.passes()).toBe(1);
    f.close();
  });

  // INF-11133: the stalls recorded in 0.8.17-alpha.148. A pass that ran at the end of the turn
  // whose write asked for it added its time to that turn's, and ran inside 81% of the main
  // thread's stalls. The freeze recorder's 10 ms heartbeat stands for the work already waiting.
  it("runs in a turn of its own after work already waiting, and asks over its wait share it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setImmediate", "clearImmediate"] });
    try {
      const f = setup();
      f.presentation.schedule();
      await vi.advanceTimersByTimeAsync(PRESENTATION_WAIT_MS);
      f.reset();
      const heartbeats: number[] = [];
      setTimeout(() => heartbeats.push(f.passes()), 10);
      const write = (id: string) => {
        f.postures.set(id, { state: "active", reason: "turn" });
        f.tasks.turns.setActivity(id, "running");
      };
      write("crew-1");
      await vi.advanceTimersByTimeAsync(10);
      expect(heartbeats).toEqual([0]);
      // Writes in later turns within the wait share the pass and do not put it off.
      await vi.advanceTimersByTimeAsync(90);
      write("crew-2");
      await vi.advanceTimersByTimeAsync(100);
      write("crew-3");
      await vi.advanceTimersByTimeAsync(PRESENTATION_WAIT_MS - 201);
      expect(f.passes()).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.passes()).toBe(1);
      expect(f.events.filter((e) => e.type === "crew_counts")).toEqual([
        { type: "crew_counts", working: 3, idle: 0, queued: 2 },
      ]);
      f.close();
    } finally {
      vi.useRealTimers();
    }
  });

  // INF-11967: on 0.8.18-alpha.161 the board went out 48 times a minute against 33 on alpha.152
  // at the same crew load. The pass, now PRESENTATION_WAIT_MS after the write that asked for it,
  // published again the row that write's own push had already carried, and sent a second push.
  it("sends one board push for a write that moves its own row, and still counts the crew", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setImmediate", "clearImmediate"] });
    try {
      const db = openInMemoryDatabase();
      const tasks = new TaskService({ db, now: () => 10_000 });
      for (const id of ["crew-1", "crew-2", "crew-3"])
        seedTask(tasks, { id, title: `Inspect the input preparation ${id}`, status: "idle" });
      for (const id of ["planned-1", "planned-2"])
        seedTask(tasks, { id, title: `Review ${id}`, status: "queued", startPolicy: "on-request" });
      const postures = new Map<string, WorkPosture>();
      const events: FmEvent[] = [];
      const pushes: string[] = [];
      const protocol = new TaskProtocol({
        tasks,
        workPosture: (record) => postures.get(record.id) ?? { state: "idle", reason: "inactive" },
        repos: { get: () => undefined },
        cards: { listOpen: () => [], snapshot: () => [] },
        broadcastEvent: (event) => broadcast(event),
        emit: (channel) => pushes.push(channel),
      });
      const broadcast = (event: FmEvent) => {
        events.push(event);
        presentation.heard(event);
      };
      const presentation = new WorkPresentation({ tasks, protocol, broadcastEvent: broadcast });
      // The board and the pass a running app has already sent.
      protocol.board();
      presentation.schedule();
      await vi.advanceTimersByTimeAsync(PRESENTATION_WAIT_MS + BOARD_PUSH_COALESCE_MS);
      pushes.length = 0;
      events.length = 0;

      postures.set("crew-1", { state: "active", reason: "turn" });
      tasks.turns.setActivity("crew-1", "running");
      await vi.advanceTimersByTimeAsync(BOARD_PUSH_COALESCE_MS);
      expect(pushes).toEqual(["inf:tasks:delta"]);
      await vi.advanceTimersByTimeAsync(PRESENTATION_WAIT_MS + BOARD_PUSH_COALESCE_MS);
      expect(pushes).toEqual(["inf:tasks:delta"]);
      expect(
        changedEvents(events).map((event) =>
          event.type === "task_changed" ? [event.taskId, event.workPosture] : [],
        ),
      ).toEqual([["crew-1", { state: "active", reason: "turn" }]]);
      expect(events.filter((e) => e.type === "crew_counts")).toEqual([
        { type: "crew_counts", working: 1, idle: 2, queued: 2 },
      ]);
      presentation.dispose();
      protocol.dispose();
      db.close();
    } finally {
      vi.useRealTimers();
    }
  });

  // INF-11133's rule for the pass that waits: no pass runs while a hold is kept or after the pass
  // stops, each pass answers an ask not yet answered, and each ask is answered by the end of the
  // first PRESENTATION_WAIT_MS, from the ask on, in which no hold is kept, unless the pass stopped.
  // A bounded check: every sequence of up to six events, each an ask, a hold, the release of the
  // oldest hold kept, a 100 ms wait, a whole wait or the stop. A timer due at a moment runs before
  // the events at that moment, so each bound is worked out from the events strictly before it.
  it("answers every ask within the wait once no hold is kept, across every sequence of six events", () => {
    const W = PRESENTATION_WAIT_MS;
    type Kind = "ask" | "hold" | "release" | "wait-100" | "wait-whole" | "stop";
    const kinds: readonly Kind[] = ["ask", "hold", "release", "wait-100", "wait-whole", "stop"];
    const sequences: Kind[][] = [[]];
    for (let length = 1; length <= 6; length++)
      for (const prefix of sequences.filter((sequence) => sequence.length === length - 1))
        for (const kind of kinds) sequences.push([...prefix, kind]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      let checked = 0;
      for (const sequence of sequences) {
        if (sequence.length === 0) continue;
        const start = Date.now();
        const passes: number[] = [];
        const presentation = new WorkPresentation({
          tasks: { onChange: () => () => {}, count: () => 0 },
          protocol: { refreshPresentation: () => false },
          broadcastEvent: () => {},
          step: (_name, run) => {
            passes.push(Date.now() - start);
            return run();
          },
        });
        const kept: (() => void)[] = [];
        // Each event at its moment, with the holds kept once it has happened.
        const events: { at: number; kind: Kind; holds: number }[] = [];
        let stopped: number | undefined;
        for (const kind of sequence) {
          if (kind === "wait-100") vi.advanceTimersByTime(100);
          else if (kind === "wait-whole") vi.advanceTimersByTime(W);
          else if (kind === "ask") presentation.schedule("ask");
          else if (kind === "hold") kept.push(presentation.hold());
          else if (kind === "release") kept.shift()?.();
          else if (kind === "stop") {
            presentation.dispose();
            stopped ??= Date.now() - start;
          }
          events.push({ at: Date.now() - start, kind, holds: kept.length });
        }
        vi.advanceTimersByTime(10 * W);
        const holdsBefore = (at: number) =>
          events.filter((event) => event.at < at).at(-1)?.holds ?? 0;
        const where = `${sequence.join(", ")}: passes at ${passes.join(", ")}`;
        for (const pass of passes) {
          expect(holdsBefore(pass), `a pass ran while a hold was kept (${where})`).toBe(0);
          if (stopped !== undefined)
            expect(pass, `a pass ran after the stop (${where})`).toBeLessThanOrEqual(stopped);
        }
        const asks = events.filter((event) => event.kind === "ask");
        passes.forEach((pass, index) => {
          const after = passes[index - 1] ?? -1;
          expect(
            asks.some((ask) => ask.at < pass && ask.at >= after),
            `a pass answered no ask (${where})`,
          ).toBe(true);
        });
        for (const ask of asks) {
          if (stopped !== undefined && ask.at >= stopped) continue;
          // The first moment from the ask on that begins a whole wait with no hold kept.
          const quiet = [ask.at, ...events.filter((e) => e.at > ask.at).map((e) => e.at)].find(
            (from) =>
              events.filter((e) => e.at <= from).at(-1)?.holds === 0 &&
              events.every((e) => e.at <= from || e.at >= from + W || e.holds === 0),
          );
          const answer = passes.find((pass) => pass > ask.at);
          if (quiet === undefined || (stopped !== undefined && stopped < quiet + W)) continue;
          expect(answer, `an ask at ${ask.at} ms went unanswered (${where})`).toBeDefined();
          expect(answer, `an ask at ${ask.at} ms waited too long (${where})`).toBeLessThanOrEqual(
            quiet + W,
          );
        }
        presentation.dispose();
        vi.clearAllTimers();
        checked += 1;
      }
      expect(checked).toBe(6 + 36 + 216 + 1296 + 7776 + 46656);
    } finally {
      vi.useRealTimers();
    }
  });

  // The turn-end stalls recorded in 0.8.16-alpha.135: a crew change asks the pass for its counts
  // instead of reading them where it happens. A planned task claimed to start reads the same
  // posture as before, as an open row and an active row with nothing running do, yet it moves a
  // count from planned to idle.
  it("announces a crew change's counts when the change moved no row's posture", async () => {
    const f = setup();
    f.presentation.schedule();
    await f.settled();
    f.reset();
    expect(f.tasks.starts.claimForDispatch("planned-1")).toBe(true);
    f.presentation.crewChanged();
    await f.settled();
    expect(f.passes()).toBe(1);
    expect(f.events.filter((e) => e.type === "crew_counts")).toEqual([
      { type: "crew_counts", working: 0, idle: 4, queued: 1 },
    ]);
    f.close();
  });

  // INF-9428's captain pick: name what triggered each presentation-refresh and board-push run,
  // including the enclosing step when one is active.
  it("names what triggered each presentation-refresh and board-push run", async () => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, now: () => 10_000 });
    seedTask(tasks, { id: "crew-1", title: "Run check", status: "idle" });
    const recorded: { name: string; triggers?: readonly string[] }[] = [];
    let current: string | null = null;
    const protocol = new TaskProtocol({
      tasks,
      repos: { get: () => undefined },
      cards: { listOpen: () => [], snapshot: () => [] },
      coalesceMs: 1,
      broadcastEvent: () => {},
      emit: () => {},
      step: (name, run, options) => {
        recorded.push({ name, triggers: options?.triggers });
        return run();
      },
      currentStep: () => current,
    });
    const presentation = new WorkPresentation({
      tasks,
      protocol,
      broadcastEvent: () => {},
      step: (name, run, options) => {
        recorded.push({ name, triggers: options?.triggers });
        return run();
      },
      currentStep: () => current,
    });
    // Seed initial posture and drain initial board push so the write below is isolated.
    presentation.schedule();
    await presentation.settled();
    await new Promise((resolve) => setTimeout(resolve, 20));
    recorded.length = 0;

    current = "turn-end";
    tasks.turns.setActivity("crew-1", "running");
    presentation.schedule("inbox");
    current = null;

    await presentation.settled();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(recorded.find((entry) => entry.name === "presentation-refresh")?.triggers).toEqual([
      "task:write@turn-end",
      "inbox@turn-end",
    ]);
    expect(recorded.find((entry) => entry.name === "board-push")?.triggers).toEqual([
      "task:write@turn-end",
    ]);

    presentation.dispose();
    protocol.dispose();
    db.close();
  });
});
