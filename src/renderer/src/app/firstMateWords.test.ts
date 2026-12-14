import type { FirstMatesView } from "@shared/firstMates";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepWordsByFirstMate } from "./firstMateWords";
import type { ShellState } from "./store";

// Intent (the several first mates plan, docs/view.md "Several first mates"):
// words in the message box stay with the first mate they were typed for, for
// the run, though showing another first mate starts the window over.

type Listener = (state: ShellState, previous: ShellState) => void;

/** The list as the shell sends it, showing `shown`. */
function list(shown: string): FirstMatesView {
  return {
    shown,
    rows: [
      {
        id: "own",
        name: "Mac mini",
        own: true,
        reach: "answers" as const,
        runsWork: false,
        listedAsWork: false,
      },
      {
        id: "home",
        name: "MacBook Pro",
        own: false,
        reach: "answers" as const,
        runsWork: false,
        listedAsWork: false,
      },
    ].map((row) => ({ ...row, reach: row.id === shown ? ("shown" as const) : row.reach })),
    joinsByAddress: true,
    keeps: true,
  };
}

/** A window's store as it starts: empty box, and no list until the shell answers. */
function windowStarts() {
  let state = { inputText: "", inputCaret: null, firstMates: null } as unknown as ShellState;
  let listener: Listener = () => {};
  const change = (next: Partial<ShellState>) => {
    const previous = state;
    state = { ...state, ...next };
    listener(state, previous);
  };
  keepWordsByFirstMate(
    () => state,
    (update) =>
      change(typeof update === "function" ? (update(state) as Partial<ShellState>) : update),
    (next) => {
      listener = next;
      return () => {};
    },
  );
  return { change, now: () => state };
}

/** One session storage for the run, which a window's start over keeps. */
function sessionStorageForTheRun() {
  const kept = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("words in the message box across a switch", () => {
  it("puts back each first mate's unsent words when it is shown again, and none of another's", () => {
    sessionStorageForTheRun();
    const onPro = windowStarts();
    onPro.change({ firstMates: list("home") });
    onPro.change({ inputText: "Ship the harbour chart" });

    // Showing its own first mate starts the window over: the box is empty there.
    const onOwn = windowStarts();
    onOwn.change({ firstMates: list("own") });
    expect(onOwn.now().inputText).toBe("");
    onOwn.change({ inputText: "Paint the boathouse" });

    // Back on MacBook Pro, its words are back with the caret at their end.
    const back = windowStarts();
    back.change({ firstMates: list("home") });
    expect(back.now()).toMatchObject({ inputText: "Ship the harbour chart", inputCaret: 22 });

    // Sent there, the box empties, and nothing comes back for it.
    back.change({ inputText: "" });
    const again = windowStarts();
    again.change({ firstMates: list("home") });
    expect(again.now().inputText).toBe("");
  });
});
