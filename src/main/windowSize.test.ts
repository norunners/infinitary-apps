import {
  DEFAULT_SHELL_PREFERENCES,
  type ShellPreferences,
  UI_SIZES,
  type UiSize,
} from "@shared/preferences";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type SizeDoor, sizeCommands } from "./windowSize";

/** A door that saves each write a moment later, as the core does once its queue reaches it. */
function door(size?: ShellPreferences["appearance"]["size"]) {
  let preferences: ShellPreferences = {
    ...DEFAULT_SHELL_PREFERENCES,
    appearance: { theme: "light", washStrength: 37, ...(size ? { size } : {}) },
  };
  const writes: unknown[][] = [];
  const dispatch = vi.fn<SizeDoor["dispatch"]>(async (channel, args) => {
    writes.push([channel, ...args]);
    await new Promise((resolve) => setTimeout(resolve, 1));
    preferences = { ...preferences, appearance: args[0] as ShellPreferences["appearance"] };
    return args[0];
  });
  return {
    door: { preferences: { get: () => preferences }, dispatch } satisfies SizeDoor,
    writes,
    dispatch,
    size: () => preferences.appearance.size,
  };
}

/**
 * Each stand-in save is a fake timer and every step between saves is promise
 * work, so draining the timers runs every queued step whatever the machine's
 * load, and a step that writes nothing still runs before the drain returns.
 */
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const settled = () => vi.runAllTimersAsync();

describe("the size keys, View menu and command search", () => {
  it("write the window-size choice through the picker's door, keeping the rest of the look", async () => {
    const at = door();
    const size = sizeCommands(at.door);
    size["size.larger"]();
    await settled();
    expect(at.writes).toEqual([
      ["inf:settings:appearance:set", { theme: "light", washStrength: 37, size: 110 }],
    ]);
  });

  it("climb one choice per press while earlier presses are still being saved", async () => {
    const at = door();
    const size = sizeCommands(at.door);
    size["size.larger"]();
    size["size.larger"]();
    size["size.larger"]();
    size["size.larger"]();
    await settled();
    expect(at.writes.map((write) => (write[1] as { size: number }).size)).toEqual([110, 125, 150]);
    size["size.smaller"]();
    size["size.reset"]();
    await settled();
    expect(at.writes.map((write) => (write[1] as { size: number }).size)).toEqual([
      110, 125, 150, 125, 100,
    ]);
  });

  it("write nothing at either end, and a refused write leaves the next press working", async () => {
    const smallest = door(80);
    sizeCommands(smallest.door)["size.smaller"]();
    const largest = door(150);
    sizeCommands(largest.door)["size.larger"]();
    await settled();
    expect(smallest.dispatch).not.toHaveBeenCalled();
    expect(largest.dispatch).not.toHaveBeenCalled();
    const at = door(100);
    const size = sizeCommands(at.door);
    size["size.reset"]();
    await settled();
    expect(at.dispatch).not.toHaveBeenCalled();
    at.dispatch.mockRejectedValueOnce(new Error("Infinitary is still starting."));
    size["size.larger"]();
    size["size.larger"]();
    await settled();
    expect(at.size()).toBe(110);
    expect(at.dispatch).toHaveBeenCalledTimes(2);
  });

  // #430 asked for 90% and 80% below 100%; the approved plan's rule: each
  // step moves to the neighbouring size in one ordered list and holds at its
  // ends, and reset returns to 100. Typed by hand, never read from UI_SIZES.
  const STEPS: Record<UiSize, Record<"size.larger" | "size.smaller" | "size.reset", UiSize>> = {
    80: { "size.larger": 90, "size.smaller": 80, "size.reset": 100 },
    90: { "size.larger": 100, "size.smaller": 80, "size.reset": 100 },
    100: { "size.larger": 110, "size.smaller": 90, "size.reset": 100 },
    110: { "size.larger": 125, "size.smaller": 100, "size.reset": 100 },
    125: { "size.larger": 150, "size.smaller": 110, "size.reset": 100 },
    150: { "size.larger": 150, "size.smaller": 125, "size.reset": 100 },
  };

  it("step from every size to its neighbour, and hold at the ends (every size and command)", async () => {
    expect(Object.keys(STEPS).map(Number)).toEqual([...UI_SIZES]);
    for (const from of UI_SIZES) {
      for (const [command, to] of Object.entries(STEPS[from])) {
        const at = door(from);
        sizeCommands(at.door)[command as keyof (typeof STEPS)[UiSize]]();
        await settled();
        expect(at.size(), `${command} from ${from}`).toBe(to);
        expect(at.dispatch, `${command} from ${from}`).toHaveBeenCalledTimes(to === from ? 0 : 1);
      }
    }
  });
});
