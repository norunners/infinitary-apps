import { catalogRefreshesSettled } from "../../src/core/pi/modelRuntime";

/** What each placed case started, stopped in reverse order after it. */
export const stops: (() => Promise<void> | void)[] = [];

export async function stopPlacedWorld(): Promise<void> {
  const failures: unknown[] = [];
  for (const stop of stops.splice(0).reverse()) {
    try {
      await stop();
    } catch (error) {
      failures.push(error);
    }
  }
  // A catalog refresh can write Pi's sign-in or overlay files back, recreating
  // the computer's work folder. Drain it after stopping every refresh starter.
  await catalogRefreshesSettled();
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "The placed world failed to stop");
}
