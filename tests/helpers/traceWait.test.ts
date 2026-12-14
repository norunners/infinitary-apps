import { afterEach, expect, it, vi } from "vitest";
import { LOAD_CLOCK_TICK_MS, type LoadClock, tickedLoadClock } from "./loadClock";
import { untilHolds } from "./traceWait";

// INF-10234: other pages' seeded homes booting in the browser command process
// blocked it for 1.2 s inside placedWorld's 1 s in-reach wait, polled every
// 50 ms, and the Ubuntu update test failed "Timed out waiting for none in
// reach" though the computer came in reach within tens of milliseconds.
const BLOCK_MS = 1_200;
const BUDGET_MS = 1_000;
const EVERY_MS = 50;
const WHAT = "none in reach";

// Where the command process keeps its load clock (`startCommandLoadClock`), which `budgetTimer` reads.
const COMMAND_CLOCK = Symbol.for("infinitary.loadClock");
const scope = globalThis as { [COMMAND_CLOCK]?: LoadClock };

afterEach(() => {
  delete scope[COMMAND_CLOCK];
  vi.useRealTimers();
});

/** The command process on its load clock, which it ticks only while it runs. */
function commandProcess() {
  // The clock captures the timers it schedules on as it starts, so fake them first.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let wall = 0;
  // A quiet computer: every processor free, so load time is the time the process runs.
  const clock = tickedLoadClock(
    () => wall,
    () => 1,
  );
  scope[COMMAND_CLOCK] = clock;
  return {
    /** Held by other work: the wall clock moves and its timers come due, with no tick. */
    async blocked(ms: number) {
      wall += ms;
      await vi.advanceTimersByTimeAsync(ms);
    },
    async runs(ms: number) {
      for (let ran = 0; ran < ms; ran += LOAD_CLOCK_TICK_MS) {
        wall += LOAD_CLOCK_TICK_MS;
        clock.tick();
        await vi.advanceTimersByTimeAsync(LOAD_CLOCK_TICK_MS);
      }
    },
  };
}

function outcome(wait: Promise<void>): () => string | undefined {
  let settled: string | undefined;
  wait.then(
    () => {
      settled = "held";
    },
    (error: Error) => {
      settled = error.message;
    },
  );
  return () => settled;
}

it("keeps a trace's wait through a block of its command process longer than its budget, and ends it once its work holds", async () => {
  const command = commandProcess();
  let inReach = false;
  const settled = outcome(untilHolds(() => inReach, WHAT, BUDGET_MS, EVERY_MS));

  await command.blocked(BLOCK_MS);
  await command.runs(EVERY_MS);
  expect(settled()).toBeUndefined();

  inReach = true;
  await command.runs(EVERY_MS);
  expect(settled()).toBe("held");
});

it("still fails a trace's wait whose work never holds, once its command process has run its budget", async () => {
  const command = commandProcess();
  const settled = outcome(untilHolds(() => false, WHAT, BUDGET_MS, EVERY_MS));

  await command.runs(BUDGET_MS - EVERY_MS);
  expect(settled()).toBeUndefined();

  await command.runs(2 * EVERY_MS);
  expect(settled()).toBe(`Timed out waiting for ${WHAT}`);
});
