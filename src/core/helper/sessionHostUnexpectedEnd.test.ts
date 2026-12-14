/**
 * INF-9988 part 6, the crash breaker (docs/inbox.md, "A turn the app stops
 * under twice"): a computer that runs work tells its home when the turn its
 * last run left running ended without that run's stop, and says nothing
 * after a stop, as an older computer says nothing (`unexpected-end.md`).
 */
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { runtime, sessionHostHooks, TASK } from "../../../tests/helpers/sessionHostWorld";
import { PlacedTasks } from "./placedTasks";
import { SessionHost } from "./sessionHost";

sessionHostHooks();

/** The turn a run left running, as its saved state holds it, read by the next run's host. */
async function nextRun(lastRunEndedUnexpectedly: boolean) {
  const tasks = new PlacedTasks(scratchDir("infinitary-placed-unexpected-end-"));
  tasks.writeState(TASK, {
    turn: 2,
    seq: 1,
    kept: 1,
    closed: false,
    running: { turn: 2, orderId: "rows:25" },
  });
  const host = new SessionHost({
    tasks,
    ask: async () => undefined,
    factories: {},
    bind: async () => ({ backend: "pi", runtime }),
    log: () => {},
    ...(lastRunEndedUnexpectedly ? { lastRunEndedUnexpectedly: true as const } : {}),
  });
  // The start's turn_ended goes to the outbox's writer thread: read it once written.
  await tasks.outboxWritten(TASK);
  return { host, end: tasks.outbox(TASK, 1).map((record) => record.event) };
}

describe("a turn the last run of the work left running", () => {
  it("ends unexpected when that run ended without its stop", async () => {
    const { host, end } = await nextRun(true);
    try {
      expect(end).toEqual([
        {
          type: "turn_ended",
          turn: 2,
          outcome: "interrupted",
          unexpected: true,
          orderId: "rows:25",
          undelivered: [],
        },
      ]);
    } finally {
      await host.close();
    }
  });

  it("ends as a stop's cut when that run stopped", async () => {
    const { host, end } = await nextRun(false);
    try {
      expect(end).toEqual([
        {
          type: "turn_ended",
          turn: 2,
          outcome: "interrupted",
          orderId: "rows:25",
          undelivered: [],
        },
      ]);
    } finally {
      await host.close();
    }
  });
});
