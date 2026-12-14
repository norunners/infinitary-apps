import { describe, expect, it } from "vitest";
import { PREPARED_REST_MS, watchRest } from "./atRest";
import { unpreparable } from "./entryView";

/**
 * The approved plan for fewer and lighter processes at rest: the stage keeps
 * at most one prepared card and lets it go after a minute at rest
 * (docs/renderer.md, "Held preparation").
 */

function fakeClock() {
  let now = 0;
  let next: { at: number; run: () => void } | undefined;
  let armed = 0;
  return {
    clock: {
      now: () => now,
      setTimeout: (run: () => void, ms: number) => {
        armed += 1;
        next = { at: now + ms, run };
        return next;
      },
      clearTimeout: (timer: unknown) => {
        if (timer === next) next = undefined;
      },
    },
    advance(ms: number) {
      const end = now + ms;
      while (next && next.at <= end) {
        const due = next;
        next = undefined;
        now = due.at;
        due.run();
      }
      now = end;
    },
    armed: () => armed,
    pending: () => next !== undefined,
  };
}

describe("a window at rest", () => {
  it("rests after a minute untouched and wakes on the next touch", () => {
    const time = fakeClock();
    const window = new EventTarget();
    const seen: boolean[] = [];
    watchRest(window, 60_000, (resting) => seen.push(resting), time.clock);
    time.advance(59_999);
    expect(seen).toEqual([]);
    time.advance(1);
    expect(seen).toEqual([true]);
    window.dispatchEvent(new Event("pointermove"));
    expect(seen).toEqual([true, false]);
    time.advance(60_000);
    expect(seen).toEqual([true, false, true]);
  });

  it("counts a minute from the last touch, with one timer however often the pointer moves", () => {
    const time = fakeClock();
    const window = new EventTarget();
    const seen: boolean[] = [];
    watchRest(window, 60_000, (resting) => seen.push(resting), time.clock);
    for (let step = 0; step < 50; step++) {
      time.advance(1_000);
      window.dispatchEvent(new Event("pointermove"));
    }
    expect(time.armed()).toBe(1);
    time.advance(59_999);
    expect(seen).toEqual([]);
    time.advance(1);
    expect(seen).toEqual([true]);
  });

  /**
   * The review of this change: a person reading a long card scrolls its body with the pointer over
   * its frame, and the page hears only the scroll of the card's own scroller.
   */
  it("counts a scroll of the card's scroller as a touch", () => {
    const time = fakeClock();
    const window = new EventTarget();
    const seen: boolean[] = [];
    watchRest(window, 60_000, (resting) => seen.push(resting), time.clock);
    time.advance(59_000);
    window.dispatchEvent(new Event("scroll"));
    time.advance(59_000);
    expect(seen).toEqual([]);
    time.advance(1_000);
    expect(seen).toEqual([true]);
    window.dispatchEvent(new Event("scroll"));
    expect(seen).toEqual([true, false]);
  });

  it("counts a press a card's frame reports as a touch", () => {
    const time = fakeClock();
    const window = new EventTarget();
    const seen: boolean[] = [];
    watchRest(window, 60_000, (resting) => seen.push(resting), time.clock);
    time.advance(60_000);
    window.dispatchEvent(new MessageEvent("message", { data: { type: "drawn" } }));
    expect(seen).toEqual([true]);
    window.dispatchEvent(new MessageEvent("message", { data: { type: "pressed" } }));
    expect(seen).toEqual([true, false]);
  });

  it("stops watching when let go", () => {
    const time = fakeClock();
    const window = new EventTarget();
    const seen: boolean[] = [];
    const stop = watchRest(window, 60_000, (resting) => seen.push(resting), time.clock);
    stop();
    expect(time.pending()).toBe(false);
    time.advance(120_000);
    expect(seen).toEqual([]);
  });

  it("waits a minute before letting the prepared card go", () => {
    expect(PREPARED_REST_MS).toBe(60_000);
  });
});

describe("what the stage prepares at rest", () => {
  const card = { id: "next", author: "firstmate", body: "<p>Next</p>" } as Parameters<
    typeof unpreparable
  >[0];

  it("prepares nothing in a window at rest, and prepares again once it wakes", () => {
    expect(unpreparable(card, true, true)).toBe("at-rest");
    expect(unpreparable(card, true, false)).toBeNull();
  });

  it("names a hidden window before a window at rest", () => {
    expect(unpreparable(card, false, true)).toBe("window-hidden");
  });
});
