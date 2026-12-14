import { HOME_ARRIVE_STEPS_ORDER, type HomeArriveStep, homeMoveOrders } from "@shared/homeMove";

/** How often the old home asks the destination how far its arrive went while it waits for the arrive's answer. */
export const ARRIVE_STEPS_ASK_MS = 3_000;

/**
 * Asks the destination every `every` milliseconds how far its arrive went,
 * passing each answer to `heard`, until the returned stop is called.
 */
export function askArriveSteps(
  ask: (channel: string, args: unknown) => Promise<unknown>,
  move: string,
  every: number,
  heard: (answer: HomeArriveStep) => void,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const once = async () => {
    try {
      const answer = homeMoveOrders[HOME_ARRIVE_STEPS_ORDER].response.parse(
        await ask(HOME_ARRIVE_STEPS_ORDER, [{ move }]),
      );
      if (answer && !stopped) heard(answer);
    } catch {
      // The ask only reads: one unanswered, refused or out of reach leaves
      // the start row as the last answer said, and the move decides nothing on it.
    }
    if (!stopped) timer = setTimeout(once, every);
  };
  timer = setTimeout(once, every);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
