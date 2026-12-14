/**
 * INF-7974's reproduction, re-typed to the captain's pick for every update
 * (wait 2 minutes, then cut what still runs): an update's save waits for a
 * task whose running call - a check watch on a conflicted branch - never
 * ends. At 2 minutes the save cuts that turn, keeps the lane row that
 * carries it on after the restart, and the update goes on.
 */

import { UPDATE_SAVE_LIMIT_MS } from "@shared/workUpdate";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import type { BrowserViewer } from "../browser/browserViews";
import { createUpdateHold, crewWorkHeldThere } from "../update/updateHold";
import { type CrewWorkForUpdate, createUpdateSaving } from "../update/updateWork";
import { QUIT_SETTLE_MS } from "./crewRuntime";

fakeCrewTimersEachTest();

const WATCHER = "Watch the pull request's checks";
const MINUTE = 60_000;

/**
 * A crewmate whose running call never finishes, stopping safely as Pi's and
 * Claude's sessions do; a cut (`abort`) ends its turn, as a quit does, unless
 * its call outlives the abort (`outlivesAbort`), as a tool that takes none does.
 */
function watchingCrewmate(outlivesAbort = false) {
  const crewmate = fakeCrewmate();
  let cut = () => {};
  crewmate.stopSafely = (stop) =>
    new Promise((resolve) => {
      if (!crewmate.isStreaming()) {
        resolve("stopped");
        return;
      }
      stop?.waiting?.([{ callId: "toolu_watch", toolName: "Bash" }]);
      stop?.signal?.addEventListener("abort", () => resolve("withdrawn"), { once: true });
      cut = () => {
        resolve("stopped");
        crewmate.finishPrompt();
      };
    });
  const abort = crewmate.abort;
  crewmate.abort = async (failure?: string) => {
    await abort(failure);
    if (!outlivesAbort) cut();
  };
  return crewmate;
}

async function watcherAndIdleTask(outlivesAbort = false) {
  const watcher = watchingCrewmate(outlivesAbort);
  const notes = fakeCrewmate();
  const h = setup(watcher, { crewmates: [notes] });
  const watching = await h.supervisor.intake.commission({
    title: WATCHER,
    intent: intentOf("watch the checks"),
  });
  await tick();
  const idle = await h.supervisor.intake.commission({
    title: "Release notes",
    intent: intentOf("write the notes"),
  });
  await tick();
  // The release notes' turn ends: that task is idle when the update starts.
  notes.finishPrompt();
  await tick();
  expect(notes.promptCalls).toHaveLength(1);
  // The crew's work for an update, wired as services.ts wires it.
  const work: CrewWorkForUpdate = {
    save: (options) => h.supervisor.updates.saveForUpdate(options),
    release: () => h.supervisor.updates.releaseUpdate(),
    resuming: () => h.supervisor.updates.resumingAfterUpdate(),
  };
  // The app's own save, as the Mac updater asks it.
  const saving = createUpdateSaving(work);
  const resumedRows = () =>
    h.inbox
      .allFor(watching.taskId)
      .filter((row) => row.facts?.kind === "turn-resumed")
      .map((row) => row.facts);
  return { h, watcher, notes, idle, work, saving, resumedRows };
}

describe("an update whose save waits on a call that never ends", () => {
  it("cuts the turn still running at 2 minutes, keeps its row, and the update goes on", async () => {
    const { h, watcher, notes, idle, saving, resumedRows } = await watcherAndIdleTask();
    let settled: boolean | undefined;
    void saving.save().then((saved) => {
      settled = saved;
    });
    await tick();
    expect(saving.status()?.tasks).toEqual([WATCHER]);
    // The captain writes to the idle task while the update saves: it waits.
    expect(await h.supervisor.steer.steerCrewmate(idle.taskId, "Add the new keys", "captain")).toBe(
      "recorded-held",
    );

    await vi.advanceTimersByTimeAsync(MINUTE + 59_000);
    await tick();
    expect(settled).toBeUndefined();
    expect(watcher.aborts).toEqual([]);

    await vi.advanceTimersByTimeAsync(1_000);
    await tick();
    expect(watcher.aborts).toHaveLength(1);
    expect(settled).toBe(true);
    expect(resumedRows()).toEqual([{ kind: "turn-resumed", stopped: "update" }]);
    expect(h.supervisor.updates.resumingAfterUpdate()).toEqual([WATCHER]);
    // The copy is being replaced: the held words wait for the restart.
    expect(notes.promptCalls).toHaveLength(1);
    await h.supervisor.disposeAll();
  });

  // Review INF-8024's rule, kept for the limit's cut: a cut call that
  // outlives its abort holds the update only as a quit would (`QUIT_SETTLE_MS`).
  it("goes on within the quit's settle time past the limit when the cut call outlives its abort", async () => {
    const { h, watcher, saving, resumedRows } = await watcherAndIdleTask(true);
    let settled: boolean | undefined;
    void saving.save().then((saved) => {
      settled = saved;
    });
    await tick();
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    await tick();
    expect(watcher.aborts).toHaveLength(1);
    expect(settled).toBeUndefined();
    expect(saving.status()?.state).toBe("saving");
    await vi.advanceTimersByTimeAsync(QUIT_SETTLE_MS);
    await tick();
    expect(settled).toBe(true);
    expect(resumedRows()).toEqual([{ kind: "turn-resumed", stopped: "update" }]);
    await h.supervisor.disposeAll();
  });

  // On a Mac whose first mate a command started, the window that installs
  // the update asks the first mate's hold, as app.ts and dispatcher.ts wire
  // them: the first mate counts the limit, and its cut answers the window.
  it("cuts the turn at the limit through the first mate's hold, and the window's update goes on", async () => {
    const { h, watcher, work, resumedRows } = await watcherAndIdleTask();
    const hold = createUpdateHold(work, vi.fn());
    const viewer: BrowserViewer = { show: () => {}, onGone: () => {} };
    const windowSaving = createUpdateSaving(
      // The window reads its first mate's status on a real interval: these tests fake only timeouts.
      crewWorkHeldThere((step) => hold(viewer, step), 5),
    );
    let settled: boolean | undefined;
    void windowSaving.save().then((saved) => {
      settled = saved;
    });
    await tick();
    await vi.waitFor(() => expect(windowSaving.status()?.tasks).toEqual([WATCHER]));
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    await tick();
    await vi.waitFor(() => expect(settled).toBe(true));
    expect(watcher.aborts).toHaveLength(1);
    expect(resumedRows()).toEqual([{ kind: "turn-resumed", stopped: "update" }]);
    expect(h.supervisor.updates.resumingAfterUpdate()).toEqual([WATCHER]);
    await h.supervisor.disposeAll();
  });

  it("counts the limit the update panel names from the save's start", async () => {
    const { h, saving } = await watcherAndIdleTask();
    const started = Date.now();
    void saving.save();
    await tick();
    expect(saving.status()?.until).toBe(started + UPDATE_SAVE_LIMIT_MS);
    saving.later();
    await tick();
    await h.supervisor.disposeAll();
  });
});
