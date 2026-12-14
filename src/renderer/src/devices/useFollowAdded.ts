import { useEffect, useState } from "react";

/** How often the welcome asks once the answer promises what happens when this computer is added. */
export const FOLLOW_EVERY_MS = 5_000;
/**
 * While the answer promises nothing (`afterAdd` "unknown": no answer yet, or
 * a join not offered with no first mate started outside named), the shell's
 * next reading usually settles it, as a command this window started settles
 * once it has welcomed the window: asked this often, the join chips follow
 * within a second instead of standing unavailable until the five-second ask.
 */
const FOLLOW_UNSETTLED_MS = 1_000;

type FollowAnswer = Awaited<ReturnType<Window["infinitary"]["devices"]["followAdded"]>>;

export type FollowAddedStatus = {
  afterAdd: "waits" | "keeps" | "stays" | "unknown";
  joins: boolean | null;
  pastes: boolean | null;
  outside: boolean;
};

/** Ask the shell while the welcome is up, even before a route is chosen (docs/view.md). */
export function useFollowAdded(can: boolean, untouched: boolean): FollowAddedStatus {
  const [answer, setAnswer] = useState<FollowAnswer | null>(null);
  useEffect(() => {
    if (!can) {
      setAnswer(null);
      return;
    }
    let live = true;
    let next: ReturnType<typeof setTimeout> | undefined;
    let latest: FollowAnswer | null = null;
    const answerTo = newestAnswers<FollowAnswer | null>((said) => {
      if (!live) return;
      latest = said;
      setAnswer(said);
    });
    // A command ending or being replaced can also change which joins the shell allows.
    const ask = () => {
      const take = answerTo();
      // An unreadable answer leaves joining unknown, never allowed.
      void window.infinitary.devices.followAdded().then(take, () => take(null));
      // Timed from the ask, not its answer, so an ask that never answers stops none after it.
      next = setTimeout(ask, promisesNothing(latest) ? FOLLOW_UNSETTLED_MS : FOLLOW_EVERY_MS);
    };
    ask();
    return () => {
      live = false;
      clearTimeout(next);
    };
  }, [can]);
  // Only a command started outside the window gets the "stays" line.
  const afterAdd = promisesNothing(answer)
    ? "unknown"
    : answer?.outside
      ? "stays"
      : untouched && answer?.follows
        ? "waits"
        : "keeps";
  return {
    afterAdd,
    joins: answer?.joins ?? null,
    pastes: answer?.pastes ?? null,
    outside: answer?.outside === true,
  };
}

/**
 * Asks overlap when one is slow to answer, so each ask gets its own taker,
 * and an answer reaches `show` only when no later ask's answer already has:
 * the chips follow the shell's newest answer (docs/view.md, "Following along").
 */
export function newestAnswers<T>(show: (said: T) => void): () => (said: T) => void {
  let asked = 0;
  let shown = 0;
  return () => {
    const number = ++asked;
    return (said) => {
      if (number < shown) return;
      shown = number;
      show(said);
    };
  };
}

/**
 * Until both join routes are available, a starting or absent owned command
 * carries no promise; a command started outside the window does.
 */
function promisesNothing(answer: FollowAnswer | null): boolean {
  return !answer || (!answer.outside && (!answer.pastes || !answer.joins));
}
