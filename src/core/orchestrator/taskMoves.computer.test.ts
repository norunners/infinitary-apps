import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HERE } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import { computerMoveLine } from "@shared/recordBar";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import {
  AIR,
  computerMoveHome,
  MINI,
  REAL_GIT_WAIT,
} from "../../../tests/helpers/computerMoveHome";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { deferred } from "../../../tests/helpers/deferred";
import type { TaskRecord } from "../storage/taskRecords";
import { git } from "../workspace/git";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// INF-1713, “Moving a started task” in docs/helper.md: Moves between reachable computers wait for a safe pause and carry the working copy.
// Keep the real-Git integration budget (docs/test-cohorts.md).
describe("a started task moves to another computer (INF-1713, real git)", {
  timeout: 10_000,
}, () => {
  const { startedHere, relaunched } = computerMoveHome();

  it("waits for the turn to end, keeps working here while it waits, and carries the work to the Mac mini", async () => {
    const h = await startedHere();
    const asked = await h.supervisor.moves.requestComputerMove(
      h.taskId,
      "Kun's Mac mini",
      "captain",
    );
    expect(asked.ok).toBe(true);
    expect(asked.text).toContain("once its crewmate's current turn ends");
    expect(h.supervisor.moves.computerMoveFacts(h.tasks.get(h.taskId) as TaskRecord)).toEqual({
      computerMove: {
        from: HERE.this,
        to: "Kun's Mac mini",
        state: "waiting",
        waitingFor: ["its crewmate's current turn ends"],
        messages: "reach",
      },
    });
    // The Mac mini goes out of reach: the turn ends on its own, and the
    // task does not move until it is back. A waiting move holds no turn
    // (INF-7437): a steer meanwhile starts its next turn here, and the move
    // then waits for that turn too.
    h.reach.mini = false;
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "mid-turn",
    );
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(2), REAL_GIT_WAIT);
    expect(h.crewmate.promptCalls[1]).toContain("Check the header too.");
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.supervisor.moves.computerMoveFacts(h.tasks.get(h.taskId) as TaskRecord)).toEqual({
      computerMove: {
        from: HERE.this,
        to: "Kun's Mac mini",
        state: "waiting",
        waitingFor: ["its crewmate's current turn ends", "Kun's Mac mini is in reach"],
        messages: "reach",
      },
    });
    h.reach.mini = true;
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.moveIn).not.toHaveBeenCalled();
    h.crewmate.finishPrompt();

    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(h.crewmate.promptCalls).toHaveLength(2);
    const work = join(h.there, "work");
    expect(await git(work, ["log", "-1", "--format=%s"])).toBe("fix: meter unit");
    expect(await git(work, ["diff", "--cached", "--name-only"])).toBe("staged.ts");
    expect(readFileSync(join(work, "meter.ts"), "utf8")).toBe("export const unit = 'mWh';\n");
    expect(readFileSync(join(work, "notes.md"), "utf8")).toBe("untracked notes\n");
    expect(readFileSync(join(h.there, "evidence", "before.txt"), "utf8")).toBe("evidence\n");
    expect(h.tasks.get(h.taskId)).toMatchObject({
      status: "active",
      worktreeDir: "",
      branch: h.branch,
    });
    expect(existsSync(h.cwd)).toBe(false);
    expect(h.opened).toHaveLength(1);
    expect(h.opened[0]).toMatchObject({ machine: MINI });
    // Never the conversation it left here.
    expect(JSON.stringify(h.opened[0])).not.toContain("s1.jsonl");
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the footer too.")).toBe(
      "mid-turn",
    );
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boot.promptCalls[0]).toContain("your task moved to Kun's Mac mini");
    expect(h.boot.promptCalls[0]).toContain("Check the footer too.");
    const notes = h.tasks.timeline(h.taskId).map((event) => event.text);
    expect(notes).toContain(
      `the captain moved it from ${HERE.this} to Kun's Mac mini; it keeps its key, branch, working copy and files`,
    );
    expect(notes).toContain(`the working copy it left on ${HERE.this} was removed`);
    await h.supervisor.disposeAll();
  });

  it("moves at the turn's end before a job result that came in during that turn, which reaches the new conversation", async () => {
    // INF-7437: the move still claims the safe pause; a message waiting at
    // that boundary never starts a new turn here ahead of it.
    const h = await startedHere();
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.supervisor.watch.deliverJobResult(h.taskId, {
      facts: {
        kind: "job-exit",
        to: "crewmate",
        jobId: "j1",
        command: "pnpm test meter",
        exitCode: 0,
        durationMs: 1000,
      },
    });
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boot.promptCalls[0]).toContain("pnpm test meter");
    expect(h.crewmate.promptCalls).toHaveLength(1);
    await h.supervisor.disposeAll();
  });

  it("moves before a job's exit reaches an idle crewmate, which hears it on the new computer", async () => {
    // The captain's approved plan for long heavy-run line waits, part 3: a heavy run
    // the line refused for the move ends its command, and that exit must not wake
    // the crewmate to run it again on the computer it leaves.
    const jobs = { running: true };
    const h = await startedHere({ jobs });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    expect(h.tasks.get(h.taskId)?.shape?.computer_move?.phase).toBe("waiting");
    jobs.running = false;
    h.supervisor.watch.deliverJobResult(h.taskId, {
      facts: {
        kind: "job-exit",
        to: "crewmate",
        jobId: "j1",
        command: "infinitary-load-axi run --processors 6 --memory-mib 10240 -- pnpm test",
        exitCode: 1,
        durationMs: 2000,
      },
    });
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boot.promptCalls[0]).toContain("infinitary-load-axi run");
    expect(h.crewmate.promptCalls).toHaveLength(1);
    await h.supervisor.disposeAll();
  });

  it("cancels a move that has not started crossing, and the task carries on where it is", async () => {
    const h = await startedHere();
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    expect(await h.supervisor.moves.cancelComputerMove(h.taskId, "captain")).toEqual({
      ok: true,
      text: `${h.tasks.get(h.taskId)?.key} "Fix the meter" stays on ${HERE.this}.`,
    });
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "mid-turn",
    );
    expect(h.crewmate.promptCalls.at(-1)).toContain("Check the header too.");
    expect(h.moveIn).not.toHaveBeenCalled();
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: null, worktreeDir: h.cwd });
    await h.supervisor.disposeAll();
  });

  // The captain's approved plan for long heavy-run line waits, part 3: the line the task
  // leaves hears of the move and of its cancel at once, not at its next load round.
  it("tells the line the task leaves at once when its move is asked and when it is cancelled", async () => {
    const moveChangedLine = vi.fn((_computerId: string) => ({
      confirmed: Promise.resolve(true),
      applied: Promise.resolve(),
    }));
    const h = await startedHere({ moveChangedLine });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    expect(moveChangedLine.mock.calls).toEqual([[RUNS_ON_THIS_MAC]]);
    expect((await h.supervisor.moves.cancelComputerMove(h.taskId, "captain")).ok).toBe(true);
    expect(moveChangedLine.mock.calls).toEqual([[RUNS_ON_THIS_MAC], [RUNS_ON_THIS_MAC]]);
    // Confirmed at once, the cancel keeps nothing waiting on the task.
    expect(h.tasks.get(h.taskId)?.shape?.move_cancel).toBeUndefined();
    expect(
      h.supervisor.moves.computerMoveFacts(h.tasks.get(h.taskId) as TaskRecord).computerMove,
    ).toBeUndefined();
    h.crewmate.finishPrompt();
    await h.supervisor.disposeAll();
  });

  // The captain's choice on the review of this part: a move or its cancel counts only
  // once the line it leaves confirmed it; until then the answer says so, the move does
  // not look for its pause, and what waits for the crewmate stays.
  it("holds a move its source line has not answered yet on every look, and moves once that line answers", async () => {
    const confirmed = deferred<boolean>();
    const applied = deferred<void>();
    const moveChangedLine = vi.fn((_computerId: string) => ({
      confirmed: confirmed.promise,
      applied: applied.promise,
    }));
    const h = await startedHere({ moveChangedLine });
    const record = () => h.tasks.get(h.taskId) as TaskRecord;
    const handle = `${record().key} "Fix the meter"`;
    const asked = h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain");
    // Before the line's first reply: the record already holds the move back.
    await vi.waitFor(() => expect(moveChangedLine).toHaveBeenCalled());
    expect(record().shape?.computer_move).toMatchObject({ phase: "waiting", unconfirmed: true });
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    await h.supervisor.moves.driveComputerMoves();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.moveIn).not.toHaveBeenCalled();
    const view = h.supervisor.moves.computerMoveFacts(record()).computerMove;
    expect(view?.waitingFor).toEqual([`${HERE.this} confirms the move`]);
    confirmed.resolve(false);
    expect(await asked).toEqual({
      ok: true,
      text: `Asked to move ${handle} to Kun's Mac mini; ${HERE.this} has not confirmed it yet, so it has not moved and its heavy runs there keep their places until ${HERE.this} answers.`,
    });
    expect(h.moveIn).not.toHaveBeenCalled();
    applied.resolve();
    await vi.waitFor(() => expect(record().deviceId).toBe(MINI), REAL_GIT_WAIT);
    await h.supervisor.disposeAll();
  });

  it("asks the line again after a restart for a move it never confirmed, and moves only once it answers", async () => {
    const unanswered = vi.fn((_computerId: string) => ({
      confirmed: Promise.resolve(false),
      applied: new Promise<void>(() => {}),
    }));
    const h = await startedHere({ moveChangedLine: unanswered });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await h.supervisor.disposeAll();

    const applied = deferred<void>();
    const moveChangedLine = vi.fn((_computerId: string) => ({
      confirmed: Promise.resolve(false),
      applied: applied.promise,
    }));
    const { fresh } = relaunched(h, { moveChangedLine });
    await fresh.moves.driveComputerMoves();
    expect(moveChangedLine.mock.calls).toEqual([[RUNS_ON_THIS_MAC]]);
    await fresh.moves.driveComputerMoves();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(moveChangedLine).toHaveBeenCalledTimes(1);
    expect(h.moveIn).not.toHaveBeenCalled();
    expect(h.tasks.get(h.taskId)?.shape?.computer_move).toMatchObject({ unconfirmed: true });
    applied.resolve();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI), REAL_GIT_WAIT);
    await fresh.disposeAll();
  });

  it("holds what waits for the crewmate while the line it stays on has not confirmed the cancel", async () => {
    const cancelApplied = deferred<void>();
    const moveChangedLine = vi.fn((_computerId: string) =>
      moveChangedLine.mock.calls.length === 1
        ? { confirmed: Promise.resolve(true), applied: Promise.resolve() }
        : { confirmed: Promise.resolve(false), applied: cancelApplied.promise },
    );
    const h = await startedHere({ moveChangedLine });
    const record = () => h.tasks.get(h.taskId) as TaskRecord;
    const handle = `${record().key} "Fix the meter"`;
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    expect(await h.supervisor.moves.cancelComputerMove(h.taskId, "captain")).toEqual({
      ok: true,
      text: `Asked to cancel ${handle}'s move; ${HERE.this} has not confirmed the cancel yet, so its heavy runs there are refused and messages to it wait until ${HERE.this} answers.`,
    });
    const said = () =>
      h.tasks
        .timeline(h.taskId)
        .map((event) => (event.data as { said?: { m: string } } | undefined)?.said?.m);
    expect(said()).toContain("crewmateMoveCancelAsked");
    expect(said()).not.toContain("crewmateMoveCancelled");
    const view = h.supervisor.moves.computerMoveFacts(record()).computerMove;
    expect(view).toEqual({
      from: HERE.this,
      to: "Kun's Mac mini",
      state: "waiting",
      waitingFor: [],
      cancelling: true,
      messages: "wait",
    });
    expect(view && computerMoveLine(view)).toBe(m.recordMoveCancelling({ computer: HERE.this }));
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "recorded-held",
    );
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.crewmate.promptCalls).toHaveLength(1);
    cancelApplied.resolve();
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(2));
    expect(h.crewmate.promptCalls[1]).toContain("Check the header too.");
    expect(record().shape?.move_cancel).toBeUndefined();
    expect(said()).toContain("crewmateMoveCancelConfirmed");
    expect(h.supervisor.moves.computerMoveFacts(record()).computerMove).toBeUndefined();
    expect(h.moveIn).not.toHaveBeenCalled();
    await h.supervisor.disposeAll();
  });

  it("lets a cancel's late answer settle nothing once the move is asked again", async () => {
    const cancelConfirmed = deferred<boolean>();
    const cancelApplied = deferred<void>();
    const againApplied = deferred<void>();
    const answers = [
      { confirmed: Promise.resolve(true), applied: Promise.resolve() },
      { confirmed: cancelConfirmed.promise, applied: cancelApplied.promise },
      { confirmed: Promise.resolve(false), applied: againApplied.promise },
    ];
    const moveChangedLine = vi.fn(
      (_computerId: string) =>
        answers[moveChangedLine.mock.calls.length - 1] as (typeof answers)[0],
    );
    const h = await startedHere({ moveChangedLine });
    const record = () => h.tasks.get(h.taskId) as TaskRecord;
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    const cancelled = h.supervisor.moves.cancelComputerMove(h.taskId, "captain");
    await vi.waitFor(() => expect(moveChangedLine).toHaveBeenCalledTimes(2));
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    expect(record().shape?.move_cancel).toBeUndefined();
    // The cancel's own first reply comes only now, after the move was asked again.
    cancelConfirmed.resolve(true);
    expect(await cancelled).toEqual({
      ok: true,
      text: `${record().key} "Fix the meter"'s move was asked for again before ${HERE.this} confirmed the cancel, so that move stands.`,
    });
    const lane = vi.spyOn(h.supervisor.watch, "deliverLane");
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    // The reply that carries the move asked again answers the cancel's order too.
    cancelApplied.resolve();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(lane).not.toHaveBeenCalled();
    expect(record().shape?.computer_move).toMatchObject({ phase: "waiting", unconfirmed: true });
    expect(h.moveIn).not.toHaveBeenCalled();
    againApplied.resolve();
    await vi.waitFor(() => expect(record().deviceId).toBe(MINI), REAL_GIT_WAIT);
    await h.supervisor.disposeAll();
  });

  it("leaves the task and its work where they were when the destination cannot take it", async () => {
    const h = await startedHere({ moveIn: "fail" });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "firstmate")).ok).toBe(
      true,
    );
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined(),
      REAL_GIT_WAIT,
    );
    expect(h.retireMoved).toHaveBeenCalledWith(MINI, h.taskId);
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: null, worktreeDir: h.cwd });
    expect(readFileSync(join(h.cwd, "meter.ts"), "utf8")).toBe("export const unit = 'mWh';\n");
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContain(
      `its move to Kun's Mac mini did not finish: the Mac mini's disk is full. It stays on ${HERE.this}`,
    );
    await h.supervisor.steer.steerCrewmate(h.taskId, "carry on");
    await vi.waitFor(
      () => expect(h.crewmate.promptCalls.at(-1)).toContain("carry on"),
      REAL_GIT_WAIT,
    );
    expect(h.opened).toHaveLength(0);
    await h.supervisor.disposeAll();
  });

  // INF-1772 R11 added the move between two computers that run work.
  it("moves from one computer that runs work to another, and removes the copy it left", async () => {
    const h = await startedHere();
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, AIR, "firstmate")).ok).toBe(
      true,
    );
    await h.supervisor.watch.sweepGates(Date.now());
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(AIR);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(h.moveOut).toHaveBeenCalledWith(
      MINI,
      h.taskId,
      expect.any(String),
      expect.any(String),
      undefined,
    );
    const work = join(h.thereOf(AIR), "work");
    expect(await git(work, ["log", "-1", "--format=%s"])).toBe("fix: meter unit");
    expect(await git(work, ["diff", "--cached", "--name-only"])).toBe("staged.ts");
    expect(readFileSync(join(work, "meter.ts"), "utf8")).toBe("export const unit = 'mWh';\n");
    expect(readFileSync(join(work, "notes.md"), "utf8")).toBe("untracked notes\n");
    expect(readFileSync(join(h.thereOf(AIR), "evidence", "before.txt"), "utf8")).toBe("evidence\n");
    expect(h.retireMoved).toHaveBeenLastCalledWith(MINI, h.taskId);
    expect(existsSync(h.thereOf(MINI))).toBe(false);
    expect(h.opened.map((spec) => spec.machine)).toEqual([MINI, AIR]);
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "mid-turn",
    );
    await vi.waitFor(() => expect(h.boots[1]?.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boots[1]?.promptCalls[0]).toContain("your task moved to Kun's MacBook Air");
    expect(h.boot.promptCalls).toHaveLength(0);
    await h.supervisor.disposeAll();
  });

  it("carries the ignored files the move names to keep", async () => {
    // R7, the captain: "Build the planned way to name ignored files that must move".
    const h = await startedHere();
    writeFileSync(join(h.cwd, ".gitignore"), ".env.local\nbuild/\n");
    writeFileSync(join(h.cwd, ".env.local"), "METER_KEY=local\n");
    mkdirSync(join(h.cwd, "build"));
    writeFileSync(join(h.cwd, "build", "meter.js"), "built\n");
    expect(
      (await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "firstmate", [".env.local"]))
        .ok,
    ).toBe(true);
    expect(h.tasks.get(h.taskId)?.shape?.computer_move?.keep).toEqual([".env.local"]);
    expect(
      (await h.supervisor.moves.requestComputerMove(h.taskId, AIR, "firstmate", ["../elsewhere"]))
        .text,
    ).toContain("is already moving");
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(readFileSync(join(h.there, "work", ".env.local"), "utf8")).toBe("METER_KEY=local\n");
    expect(existsSync(join(h.there, "work", "build", "meter.js"))).toBe(false);
    await h.supervisor.disposeAll();
  });
});
