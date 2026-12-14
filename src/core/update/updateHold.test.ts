import { describe, expect, it, vi } from "vitest";
import type { BrowserViewer } from "../browser/browserViews";
import { createUpdateHold, crewWorkHeldThere, HOLD_NOT_SAVED } from "./updateHold";
import { type CrewWorkForUpdate, createUpdateSaving, type UpdateSaveEnd } from "./updateWork";

// INF-3660's plan, the captain's answer update=window-installs: "This window installs it for
// the run, while the run holds the crew's saved work" (docs/alpha.md, "Saving work before an
// update"). The hold ends if the window's connection drops.
describe("the crew's saved work, held for the window that installs an update", () => {
  function window() {
    const gone: (() => void)[] = [];
    const viewer: BrowserViewer = { show: () => {}, onGone: (listener) => gone.push(listener) };
    return {
      viewer,
      drop: () => {
        for (const listener of gone.splice(0)) listener();
      },
    };
  }

  function crew() {
    let finish: (outcome: UpdateSaveEnd) => void = () => {};
    const released = vi.fn();
    const work: CrewWorkForUpdate = {
      save: ({ signal, waiting }) =>
        new Promise((resolve) => {
          waiting(["Fix the flaky test"]);
          finish = resolve;
          signal.addEventListener("abort", () => resolve("withdrawn"), { once: true });
        }),
      release: released,
      resuming: () => [],
    };
    return { work, released, saved: () => finish("saved") };
  }

  it("saves the crew's work for the window, and ends the first mate once the copy is replaced", async () => {
    const { work, released, saved } = crew();
    const replaced = vi.fn();
    const hold = createUpdateHold(work, replaced);
    const asker = window();
    const saving = hold(asker.viewer, "save");
    expect(await hold(asker.viewer, "status")).toEqual({
      saved: false,
      work: { state: "saving", tasks: ["Fix the flaky test"], until: expect.any(Number) },
    });
    saved();
    expect(await saving).toEqual({ saved: true });
    expect(await hold(asker.viewer, "replaced")).toEqual({ saved: true });
    await vi.waitFor(() => expect(replaced).toHaveBeenCalledTimes(1));
    // The work stays saved for the new copy, whatever the window does next.
    asker.drop();
    expect(released).not.toHaveBeenCalled();
  });

  it("refuses to end the first mate when no work was saved", async () => {
    const { work } = crew();
    const replaced = vi.fn();
    const hold = createUpdateHold(work, replaced);
    await expect(hold(window().viewer, "replaced")).rejects.toThrow(HOLD_NOT_SAVED);
    expect(replaced).not.toHaveBeenCalled();
  });

  it("lets the save go on Update later, and the work carries on", async () => {
    const { work, released } = crew();
    const hold = createUpdateHold(work, vi.fn());
    const asker = window();
    const saving = hold(asker.viewer, "save");
    expect(await hold(asker.viewer, "later")).toEqual({ saved: false });
    expect(await saving).toEqual({ saved: false });
    expect(released).not.toHaveBeenCalled();
  });

  it("carries the work on when the window is killed while it saves", async () => {
    const { work, released, saved } = crew();
    const hold = createUpdateHold(work, vi.fn());
    const asker = window();
    const saving = hold(asker.viewer, "save");
    asker.drop();
    expect(await saving).toEqual({ saved: false });
    // A save that finished after the window left holds nothing either.
    const again = window();
    const second = hold(again.viewer, "save");
    saved();
    expect(await second).toEqual({ saved: true });
    again.drop();
    expect(released).toHaveBeenCalledTimes(1);
  });

  it("releases work the window saved and then did not replace", async () => {
    const { work, released, saved } = crew();
    const hold = createUpdateHold(work, vi.fn());
    const asker = window();
    const saving = hold(asker.viewer, "save");
    saved();
    await saving;
    expect(await hold(asker.viewer, "release")).toEqual({ saved: false });
    expect(released).toHaveBeenCalledTimes(1);
  });
});

describe("the same hold, as the window's own update checker asks for it", () => {
  it("saves through the first mate, reading which tasks it waits for", async () => {
    let answer: (hold: { saved: boolean }) => void = () => {};
    const steps: string[] = [];
    const work = crewWorkHeldThere(async (step) => {
      steps.push(step);
      if (step === "save") return new Promise((resolve) => (answer = resolve));
      return { saved: false, work: { state: "saving", tasks: ["Fix the flaky test"] } };
    }, 5);
    const waiting = vi.fn();
    const saving = work.save({ signal: new AbortController().signal, waiting });
    await vi.waitFor(() => expect(waiting).toHaveBeenCalledWith(["Fix the flaky test"]));
    answer({ saved: true });
    expect(await saving).toBe("saved");
    work.release();
    expect(steps.at(-1)).toBe("release");
    expect(work.resuming()).toEqual([]);
  });

  it("tells the first mate Update later, and releases a save that finished meanwhile", async () => {
    let answer: (hold: { saved: boolean }) => void = () => {};
    const steps: string[] = [];
    const work = crewWorkHeldThere(async (step) => {
      steps.push(step);
      if (step === "save") return new Promise((resolve) => (answer = resolve));
      return { saved: false };
    }, 60_000);
    const later = new AbortController();
    const saving = work.save({ signal: later.signal, waiting: () => {} });
    later.abort();
    expect(steps).toEqual(["save", "later"]);
    answer({ saved: true });
    expect(await saving).toBe("withdrawn");
    expect(steps).toEqual(["save", "later", "release"]);
  });

  // Review INF-8024: the window's panel names the deadline its first mate
  // keeps, and none while that first mate names none, as one from before does.
  it("names the deadline the first mate keeps for its save, and none before it names one", async () => {
    const until = Date.now() + 30 * 60_000;
    let named = false;
    let answer: (hold: { saved: boolean }) => void = () => {};
    const saving = createUpdateSaving(
      crewWorkHeldThere(async (step) => {
        if (step === "save") return new Promise((resolve) => (answer = resolve));
        return {
          saved: false,
          work: { state: "saving", tasks: ["Fix the flaky test"], ...(named ? { until } : {}) },
        };
      }, 5),
    );
    const saved = saving.save();
    await vi.waitFor(() => expect(saving.status()?.tasks).toEqual(["Fix the flaky test"]));
    expect(saving.status()).toEqual({ state: "saving", tasks: ["Fix the flaky test"] });
    named = true;
    await vi.waitFor(() => expect(saving.status()?.until).toBe(until));
    answer({ saved: true });
    expect(await saved).toBe(true);
  });
});
