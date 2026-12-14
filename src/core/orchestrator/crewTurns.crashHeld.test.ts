/**
 * INF-9988 part 6, the crash breaker (docs/inbox.md, "A turn the app stops
 * under twice"), as the crew keeps a task's lane: a turn the app, or the
 * computer that runs work it ran on, stopped under twice in a row with no
 * turn ending between is held with its message kept, and the first mate is
 * told once with the ways on; a stop, or a turn that ends between, keeps
 * today's replay. Each case drives a real CrewSupervisor through the crew
 * harness (tests/helpers/crewHarness.ts).
 */
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
} from "../../../tests/helpers/crewHarness";
import { idleLadderHarness, settle } from "../../../tests/helpers/idleLadderHarness";
import { InboxStore } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewSupervisor } from "./crewSupervisor";
import { RESTART_REPLAY_NOTE, type TypedWake } from "./wakes";

fakeCrewTimersEachTest();

const QUIT = "The other computer quit before this turn finished, so its messages go again.";
const HELD_NOTE =
  "Held, not carried on, because the app stopped unexpectedly twice during its turn.";

describe("a crewmate turn the app stops under twice", () => {
  const { clock, hostClock, clockedSetup } = idleLadderHarness();
  const passGrace = () => {
    clock.now += 120_000;
  };
  /** The first mate's wakes, as the supervisor hands them over. */
  const told = (supervisor: CrewSupervisor) => {
    const wakes: TypedWake[] = [];
    supervisor.setFirstmateHooks({
      notifyOp: (wake) => void wakes.push(wake),
      retryConverse: vi.fn(),
    });
    return wakes;
  };
  const crashHeld = (wakes: TypedWake[]) =>
    wakes.filter((wake) => wake.facts.kind === "crash-held");

  /** A task whose crewmate's turn serves one message, as on a computer that runs work. */
  async function serving(crewmate: FakeCrewmate) {
    const setup = clockedSetup(crewmate);
    const wakes = told(setup.supervisor);
    const { taskId } = await setup.supervisor.intake.commission({
      title: "Suite",
      intent: intentOf("Start"),
    });
    await settle();
    crewmate.finishPrompt();
    await settle();
    await setup.supervisor.steer.steerCrewmate(taskId, "run the release checklist");
    await settle();
    return { ...setup, wakes, taskId };
  }

  /** That computer ended the turn: `unexpected` when it said its last run ended without its stop. */
  async function cutThere(crewmate: FakeCrewmate, taskId: string, unexpected: boolean) {
    crewmate.emit({
      type: "turn_failed",
      taskId,
      error: QUIT,
      cut: true,
      ...(unexpected ? { unexpected: true as const } : {}),
    });
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await settle();
  }

  it("holds the lane when the computer running its turn ended unexpectedly twice, and tells the first mate once", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, db, tasks, wakes, taskId } = await serving(crewmate);

    await cutThere(crewmate, taskId, true);
    expect(crashHeld(wakes)).toEqual([]);
    passGrace();
    await supervisor.watch.sweepInbox(clock.now);
    await settle();
    expect(crewmate.promptCalls.at(-1)).toBe(`${RESTART_REPLAY_NOTE}\n\nrun the release checklist`);

    await cutThere(crewmate, taskId, true);
    const prompts = crewmate.promptCalls.length;
    passGrace();
    await supervisor.watch.sweepInbox(clock.now);
    await settle();
    // Kept and never run again.
    expect(crewmate.promptCalls).toHaveLength(prompts);
    expect(new InboxStore(db).allFor(taskId)).toMatchObject([
      { text: "run the release checklist", deliveredAt: null, stuckCrashes: 2 },
    ]);
    expect(crashHeld(wakes)).toHaveLength(1);
    expect(crashHeld(wakes)[0]?.facts).toMatchObject({ kind: "crash-held", crashes: 2 });
    expect(supervisor.postures.workPosture(tasks.get(taskId) as TaskRecord)).toEqual({
      state: "idle",
      reason: "inactive",
      crashHeld: true,
    });
    // The captain's choice on this review (card-c5184a71-review-finding-crash-hold): no
    // Continue while held, the command line's `task continue` included.
    expect(supervisor.hostOps.runTaskOp(taskId, "continue-task")).toBe(m.taskMoveCrashHeld());
    await settle();
    expect(crewmate.promptCalls).toHaveLength(prompts);
    expect(new InboxStore(db).stuck(taskId)).toMatchObject({ crashes: 2 });
    await supervisor.disposeAll();
  });

  // The crash hold's rule (docs/inbox.md): a start from the backlog says the turn stays held, never that it carries on.
  it("answers a start from the backlog on a held turn that the turn stays held, and runs nothing", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, db, tasks, taskId } = await serving(crewmate);
    for (let end = 0; end < 2; end += 1) {
      await cutThere(crewmate, taskId, true);
      passGrace();
      await supervisor.watch.sweepInbox(clock.now);
      await settle();
    }
    expect(new InboxStore(db).stuck(taskId)).toMatchObject({ crashes: 2 });
    supervisor.hostOps.moveToBacklog(taskId, { actor: "firstmate", via: "tool", decision: null });
    await settle();
    const prompts = crewmate.promptCalls.length;
    const key = tasks.get(taskId)?.key || taskId;
    expect(await supervisor.starts.startQueuedNow(taskId)).toBe(
      `${key} "Suite" left the backlog. The app stopped unexpectedly twice during its turn, so the turn stays held until your first mate steers it, restarts it or moves it.`,
    );
    await settle();
    expect(tasks.get(taskId)?.backlogSince).toBeNull();
    expect(tasks.timeline(taskId).at(-1)).toMatchObject({
      text: "Your first mate started this task again from the backlog. The app stopped unexpectedly twice during its turn, so the turn stays held until your first mate steers it, restarts it or moves it.",
      data: { said: { m: "taskRecordLeftBacklogHeldFirstmate" } },
    });
    expect(crewmate.promptCalls).toHaveLength(prompts);
    expect(new InboxStore(db).stuck(taskId)).toMatchObject({ crashes: 2 });
    await supervisor.disposeAll();
  });

  // The same rule beside the first mate's start basis (docs/task-board.md): its line names the basis and still says the turn stays held.
  it("names the first mate's start basis on a held turn's line and says the turn stays held", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, db, tasks, taskId } = await serving(crewmate);
    for (let end = 0; end < 2; end += 1) {
      await cutThere(crewmate, taskId, true);
      passGrace();
      await supervisor.watch.sweepInbox(clock.now);
      await settle();
    }
    supervisor.hostOps.moveToBacklog(taskId, { actor: "firstmate", via: "tool", decision: null });
    await settle();
    const prompts = crewmate.promptCalls.length;
    await supervisor.starts.startQueuedNow(taskId, {
      basis: { reason: "the maintainer replied that the release checklist can run" },
    });
    await settle();
    expect(tasks.timeline(taskId).at(-1)).toMatchObject({
      text: "Your first mate started this task again from the backlog: the maintainer replied that the release checklist can run. The app stopped unexpectedly twice during its turn, so the turn stays held until your first mate steers it, restarts it or moves it.",
      data: {
        said: { m: "taskBacklogStartedOnReasonHeld" },
        basis: { reason: "the maintainer replied that the release checklist can run" },
      },
    });
    expect(crewmate.promptCalls).toHaveLength(prompts);
    expect(new InboxStore(db).stuck(taskId)).toMatchObject({ crashes: 2 });
    await supervisor.disposeAll();
  });

  it("replays as today when that computer stopped, or an older one said nothing", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, db, wakes, taskId } = await serving(crewmate);
    for (let end = 0; end < 3; end += 1) {
      await cutThere(crewmate, taskId, false);
      passGrace();
      await supervisor.watch.sweepInbox(clock.now);
      await settle();
      expect(crewmate.promptCalls.at(-1)).toBe(
        `${RESTART_REPLAY_NOTE}\n\nrun the release checklist`,
      );
    }
    expect(new InboxStore(db).stuck(taskId)).toBeUndefined();
    expect(crashHeld(wakes)).toEqual([]);
    await supervisor.disposeAll();
  });

  it("starts the count again after a turn on the lane ends with the app still up", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, db, wakes, taskId } = await serving(crewmate);
    await cutThere(crewmate, taskId, true);
    // While the cut message waits out its grace, a new message's turn runs and ends.
    await supervisor.steer.steerCrewmate(taskId, "now tag the release");
    await settle();
    expect(crewmate.promptCalls.at(-1)).toContain("now tag the release");
    expect(crewmate.promptCalls.at(-1)).not.toContain("run the release checklist");
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await settle();
    // The cut message replays, and that computer ends unexpectedly under it once more.
    passGrace();
    await supervisor.watch.sweepInbox(clock.now);
    await settle();
    expect(crewmate.promptCalls.at(-1)).toBe(`${RESTART_REPLAY_NOTE}\n\nrun the release checklist`);
    await cutThere(crewmate, taskId, true);
    expect(new InboxStore(db).stuck(taskId)).toBeUndefined();
    expect(crashHeld(wakes)).toEqual([]);
    await supervisor.disposeAll();
  });

  it("holds the lane after the app itself ended unexpectedly twice under its turn, and tells the first mate at boot", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, db, tasks, paths, workspace, cardStore } = clockedSetup(crewmate);
    const { taskId } = await supervisor.intake.commission({
      title: "Publish",
      intent: intentOf("Dispatch the release workflow"),
    });
    await settle();
    let running = supervisor;
    let wakes: TypedWake[] = [];
    let bootCrewmate = crewmate;
    for (let launch = 2; launch <= 3; launch += 1) {
      // The app ends under the turn: no turn end, no quit.
      running.disposeAll();
      bootCrewmate = fakeCrewmate();
      const inbox = new InboxStore(db, { now: hostClock });
      running = reboot(
        { paths, db, workspace },
        vi.fn(async () => bootCrewmate),
        {
          now: hostClock,
          cardStore,
          inbox,
        },
      );
      wakes = told(running);
      inbox.resetInFlight([], { unexpected: true });
      running.turns.tellCrashHolds();
      passGrace();
      await running.watch.sweepInbox(clock.now);
      await settle();
    }
    // The second launch replayed the brief; the third runs nothing.
    expect(bootCrewmate.promptCalls).toEqual([]);
    expect(crashHeld(wakes)).toHaveLength(1);
    expect(crashHeld(wakes)[0]?.facts).toMatchObject({ kind: "crash-held", crashes: 2 });
    expect(crashHeld(wakes)[0]?.facts).not.toHaveProperty("computer");
    expect(new InboxStore(db).allFor(taskId)).toHaveLength(1);
    // The record's Now line says it is held, once, however often the boot asks.
    running.turns.tellCrashHolds();
    await settle();
    const heldLines = tasks.timeline(taskId).filter((event) => event.text === HELD_NOTE);
    expect(heldLines).toHaveLength(1);
    expect(tasks.restartObservation(taskId)?.text).toBe(HELD_NOTE);

    // A job the crash cut ends on the held lane: it is kept with the hold, and nothing runs.
    running.watch.deliverJobResult(taskId, {
      facts: {
        kind: "job-exit",
        to: "crewmate",
        jobId: "j1",
        command: "pnpm test",
        exitCode: null,
        interrupted: "crash",
        durationMs: 1000,
      },
    });
    passGrace();
    await running.watch.sweepInbox(clock.now);
    await settle();
    expect(bootCrewmate.promptCalls).toEqual([]);
    expect(new InboxStore(db).allFor(taskId)).toHaveLength(2);
    expect(new InboxStore(db).stuck(taskId)).toMatchObject({ crashes: 2 });
    // Each boot's ask names the same hold, which the first mate's lane keeps once.
    const onces = crashHeld(wakes).map((wake) => wake.once);
    expect(onces[0]).toMatch(/^crash-held:\d+$/);
    expect(new Set(onces).size).toBe(1);
    running.disposeAll();
  });
});
