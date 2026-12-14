import { type DeviceView, deviceLabel } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { UPDATE_SAVE_LIMIT_MS } from "@shared/workUpdate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOME_APP, stops, world } from "../../../tests/helpers/computerUpdateWorld";

/**
 * The limit on saving a computer's crew's work before its update
 * (docs/devices.md, "Saving work before an update"), end to end from the
 * home's side over the real pairing and connection, as `computerUpdate.test.ts`.
 */

// Integration budget (docs/test-cohorts.md): real TLS on loopback, as
// `computerUpdate.test.ts`; a poll waits for a computer that crosses the
// connection and starts again (tests/helpers/waitWindow.ts).
vi.setConfig({ testTimeout: 10_000 });

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/**
 * A schedule that holds the save's limit until the test passes it
 * (`limits`), running every other wait on a timer.
 */
function heldLimit() {
  const limits: (() => void)[] = [];
  const schedule = (ms: number, run: () => void) => {
    if (ms !== UPDATE_SAVE_LIMIT_MS) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    }
    limits.push(run);
    return () => {};
  };
  return { limits, schedule };
}

describe("a computer that runs work on another version of Firstmate", () => {
  // The captain's pick for every update: a computer's save is bounded at 2
  // minutes from here, and what still runs there is cut then.
  it("over the connection, cuts what still runs there once its save passes 2 minutes, and updates", async () => {
    const { limits, schedule } = heldLimit();
    const cuts: boolean[] = [];
    const at = await world({
      kept: true,
      schedule,
      pauseTasks: (_deviceId, { signal, waiting, cut }) =>
        new Promise((resolve) => {
          waiting(["Fix the footer"]);
          signal.addEventListener("abort", () => resolve("withdrawn"), { once: true });
          cut?.addEventListener(
            "abort",
            () => {
              cuts.push(true);
              resolve("saved");
            },
            { once: true },
          );
        }),
    });
    const before = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");

    const updating = at.computers.update(at.deviceId);
    await expect.poll(() => at.view()?.updateWork?.tasks).toEqual(["Fix the footer"]);
    expect(at.view()?.updateWork?.until).toBeTypeOf("number");
    expect(cuts).toEqual([]);
    expect(limits).toHaveLength(1);
    limits[0]?.();
    expect(await before.ended).toBe("updated");
    expect(cuts).toEqual([true]);
    expect(at.view()?.updateLetGo).toBeUndefined();
    at.start({ appVersion: HOME_APP });
    const updated = await updating;
    if ("asks" in updated) throw new Error("Update asked a question.");
    expect(updated.otherVersion).toBeUndefined();
  });
});

describe("a computer that connects on an older version than the home's", () => {
  // The captain's pick covers an update the app starts by itself too: at
  // its limit it cuts what still runs there, with no click, and updates.
  it("whose update by itself passes its save's limit cuts what still runs there and updates", async () => {
    const { limits, schedule } = heldLimit();
    const cuts: boolean[] = [];
    const at = await world({
      kept: true,
      nudge: true,
      schedule,
      pauseTasks: (_deviceId, { signal, waiting, cut }) =>
        new Promise((resolve) => {
          waiting(["Fix the footer"]);
          signal.addEventListener("abort", () => resolve("withdrawn"), { once: true });
          cut?.addEventListener(
            "abort",
            () => {
              cuts.push(true);
              resolve("saved");
            },
            { once: true },
          );
        }),
    });
    const before = at.start({ appVersion: "0.1.20" });
    await expect.poll(() => limits.length).toBe(1);
    expect(at.nudged.updates).toEqual([at.deviceId]);
    expect(cuts).toEqual([]);
    limits[0]?.();
    expect(await before.ended).toBe("updated");
    expect(cuts).toEqual([true]);
    expect(at.view()?.updateLetGo).toBeUndefined();
  });
});
