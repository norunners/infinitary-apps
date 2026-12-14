import { budgetTimer } from "./budgets";

/**
 * Waits until `holds`, checking every `everyMs`, and fails with "Timed out
 * waiting for `what`" once `budgetMs` has passed on `budgetTimer`, with no
 * vitest wait: a browser test's trace builds its world in the command process,
 * where neither `expect.poll` nor `vi` reaches.
 *
 * The budget counts on that process's load clock (`browserCommandClock.ts`),
 * never the wall clock: other pages' seeded homes boot in the same process and
 * block it for over a second at a time, which ended these waits while the work
 * behind them needed tens of milliseconds (INF-10234).
 */
export async function untilHolds(
  holds: () => boolean,
  what: string,
  budgetMs: number,
  everyMs: number,
): Promise<void> {
  let late = false;
  const timer = budgetTimer(() => {
    late = true;
  }, budgetMs).unref();
  try {
    while (!holds()) {
      if (late) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, everyMs));
    }
  } finally {
    timer.cancel();
  }
}
