import type { ShellGet, ShellSet, ShellState } from "./store";

/**
 * Words in the message box stay with the first mate they were typed for, for
 * the run (docs/view.md, "Several first mates"): showing another first mate
 * starts the window over, and the window's own session storage, which a start
 * over keeps and a new run clears, holds each one's unsent words by its id.
 */

const PREFIX = "infinitary.firstMateWords.";

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** Puts back the shown first mate's words once the window knows which it shows, and keeps each change after. */
export function keepWordsByFirstMate(
  get: ShellGet,
  set: ShellSet,
  subscribe: (listener: (state: ShellState, previous: ShellState) => void) => () => void,
): () => void {
  let shown: string | null = null;
  const settle = (state: ShellState) => {
    const now = state.firstMates?.shown ?? null;
    if (now === null || now === shown) return;
    shown = now;
    let kept: string | null = null;
    try {
      kept = storage()?.getItem(PREFIX + now) ?? null;
    } catch {
      return;
    }
    // Words typed since the window started are newer than the kept ones.
    if (kept && get().inputText === "") set({ inputText: kept, inputCaret: kept.length });
  };
  settle(get());
  return subscribe((state, previous) => {
    settle(state);
    if (shown === null || state.inputText === previous.inputText) return;
    try {
      if (state.inputText === "") storage()?.removeItem(PREFIX + shown);
      else storage()?.setItem(PREFIX + shown, state.inputText);
    } catch {
      // Where the window keeps no storage, the words live in the box alone, as before.
    }
  });
}
