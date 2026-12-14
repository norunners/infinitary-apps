import { afterEach, describe, expect, it, vi } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";

/**
 * INF-10149, the captain's pick: alpha.131's 26,790 board pushes set off by a
 * presentation invalidation named no source, so the one every two seconds was
 * traced by elimination. Each invalidation names who raised it, and the board
 * push the freeze recorder times carries that name.
 */

afterEach(() => {
  vi.useRealTimers();
});

describe("the board push's triggers", () => {
  it("name who invalidated the presentation, beside the step that was running", async () => {
    vi.useFakeTimers();
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, now: () => 10_000 });
    seedTask(tasks, { id: "b5197707", title: "Diagnose main-thread stalls", status: "running" });
    const pushes: (readonly string[] | undefined)[] = [];
    let current: string | null = null;
    const protocol = new TaskProtocol({
      tasks,
      repos: { get: () => undefined },
      cards: { listOpen: () => [], snapshot: () => [] },
      coalesceMs: 1,
      broadcastEvent: () => {},
      emit: () => {},
      step: (name, run, options) => {
        if (name === "board-push") pushes.push(options?.triggers);
        return run();
      },
      currentStep: () => current,
    });
    protocol.board();
    await vi.runAllTimersAsync();
    pushes.length = 0;

    current = "load-reading";
    tasks.invalidatePresentation("computer-loads");
    current = null;
    await vi.runAllTimersAsync();
    tasks.invalidatePresentation("cards");
    await vi.runAllTimersAsync();

    expect(pushes).toEqual([
      ["presentation-invalidate:computer-loads@load-reading"],
      ["presentation-invalidate:cards"],
    ]);
    protocol.dispose();
    db.close();
  });
});
