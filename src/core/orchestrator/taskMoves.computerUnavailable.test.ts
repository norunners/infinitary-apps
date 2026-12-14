import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HERE } from "@shared/deviceNames";
import type { AwayCopy } from "@shared/placement";
import { computerMoveLine, leftBehindLine } from "@shared/recordBar";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import {
  AIR,
  author,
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

// INF-1713, “Moving a started task” in docs/helper.md: Moves off an unreachable computer say what stays behind and use only the work this Mac holds.
// Keep the real-Git integration budget (docs/test-cohorts.md).
describe("a started task moves to another computer (INF-1713, real git)", {
  timeout: 10_000,
}, () => {
  const { startedHere } = computerMoveHome();

  /**
   * The task on the Mac mini, with what this Mac brought home of its branch
   * and work only the Mac mini holds since: a later commit and an edit.
   */
  async function onMiniWithWorkThere(options: Parameters<typeof startedHere>[0] = {}) {
    const h = await startedHere(options);
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    const work = join(h.thereOf(MINI), "work");
    // A turn's end brought its branch home (`bringBranchHome`, which records it).
    await git(h.repo.path, ["fetch", "--quiet", work, `${h.branch}:refs/heads/${h.branch}`]);
    const held = await git(h.repo.path, ["rev-parse", `refs/heads/${h.branch}`]);
    const broughtAt = Date.now() - 3 * 60 * 60 * 1000;
    h.tasks.placement.recordHomeCopy(h.taskId, { sha: held, at: broughtAt });
    writeFileSync(join(work, "header.ts"), "export const header = 'Meter';\n");
    await git(work, ["add", "header.ts"]);
    await git(work, [...author, "commit", "--quiet", "-m", "feat: only on the mini"]);
    writeFileSync(join(work, "meter.ts"), "export const unit = 'only on the mini';\n");
    return { ...h, held, broughtAt };
  }

  it("moves a task off a computer out of reach from the commit this Mac holds, only after saying what stays behind", async () => {
    // INF-4835, the captain: "Continue the same task there from what your
    // main Mac holds, after saying what stays behind".
    const h = await onMiniWithWorkThere();
    h.reach.mini = false;
    const record = () => h.tasks.get(h.taskId) as TaskRecord;
    const line = leftBehindLine(
      "Kun's Mac mini",
      h.held,
      { at: h.broughtAt, now: Date.now() },
      HERE.this,
    );
    expect(line).toContain("brought here 3 hours ago");
    // The record offers the move, and the crew line says how it would go.
    expect(h.supervisor.moves.computerMoveFacts(record())).toEqual({ movable: true });
    expect(h.supervisor.moves.awayFact(record())).toContain(
      `On the captain's yes, move_task with leave_behind continues it`,
    );
    const options = await h.supervisor.moves.moveOptions(h.taskId);
    expect(options).toMatchObject({ ok: true, from: "Kun's Mac mini", leftBehind: line });
    const refused = await h.supervisor.moves.requestComputerMove(h.taskId, AIR, "firstmate");
    expect(refused.ok).toBe(false);
    expect(refused.text).toContain(line);
    expect(record().shape?.computer_move).toBeUndefined();

    const asked = await h.supervisor.moves.requestComputerMove(h.taskId, AIR, "captain", [], true);
    expect(asked).toMatchObject({ ok: true });
    expect(asked.text).toContain(`from commit ${h.held.slice(0, 7)}`);
    await h.supervisor.watch.sweepGates(Date.now());
    await vi.waitFor(() => {
      expect(record().deviceId).toBe(AIR);
      expect(record().shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    // The new copy starts at what this Mac held; the Mac mini's later work stays there.
    const air = join(h.thereOf(AIR), "work");
    expect(await git(air, ["rev-parse", "HEAD"])).toBe(h.held);
    expect(await git(air, ["status", "--porcelain"])).toBe("");
    expect(existsSync(join(air, "header.ts"))).toBe(false);
    expect(h.moveOut).not.toHaveBeenCalled();
    expect(h.retireMoved).not.toHaveBeenCalledWith(MINI, h.taskId);
    expect(existsSync(join(h.thereOf(MINI), "work", "header.ts"))).toBe(true);
    expect(record().shape?.away_copies).toEqual([
      { from: MINI, head: h.held, at: expect.any(Number) },
    ]);
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContain(
      `the captain moved it from Kun's Mac mini, out of reach, to Kun's MacBook Air; it continues from commit ${h.held.slice(0, 7)}, which ${HERE.this} held, and keeps its key, cards and branch; what only Kun's Mac mini held stays there`,
    );
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "mid-turn",
    );
    await vi.waitFor(() => expect(h.boots[1]?.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boots[1]?.promptCalls[0]).toContain(
      "your task moved to Kun's MacBook Air while Kun's Mac mini, where it ran, was out of reach",
    );
    expect(h.boots[1]?.promptCalls[0]).toContain(`starts at commit ${h.held.slice(0, 7)}`);
    h.boots[1]?.finishPrompt();
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    // The Mac mini is back and its copy was kept: its crewmate is told once.
    const [copy] = record().shape?.away_copies ?? [];
    const kept = { sha: "a".repeat(40), ref: `refs/infinitary/away-copy/${h.taskId}/1`, at: 1 };
    h.tasks.placement.setAwayCopies(h.taskId, [{ ...(copy as AwayCopy), kept }]);
    h.supervisor.moves.tellAwayCopies(h.taskId);
    h.supervisor.moves.tellAwayCopies(h.taskId);
    expect(record().shape?.away_copies?.[0]?.told).toBe(true);
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Carry on.")).toBe("mid-turn");
    await vi.waitFor(() => expect(h.boots[1]?.promptCalls).toHaveLength(2), REAL_GIT_WAIT);
    const told = h.boots[1]?.promptCalls[1] ?? "";
    expect(told.split("which your task moved off while it was out of reach, is back")).toHaveLength(
      2,
    );
    expect(told).toContain(`kept at ${kept.ref}`);
    await h.supervisor.disposeAll();
  });

  it("offers a move waiting on a computer that went out of reach to go without it", async () => {
    const h = await onMiniWithWorkThere();
    const record = () => h.tasks.get(h.taskId) as TaskRecord;
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "mid-turn",
    );
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, AIR, "captain")).ok).toBe(true);
    expect(h.supervisor.moves.computerMoveFacts(record()).computerMove?.leftBehind).toBeUndefined();
    h.reach.mini = false;
    expect(h.supervisor.moves.computerMoveFacts(record())).toEqual({
      computerMove: {
        from: "Kun's Mac mini",
        to: "Kun's MacBook Air",
        state: "waiting",
        waitingFor: ["its crewmate's current turn ends", "Kun's Mac mini is in reach"],
        leftBehind: leftBehindLine(
          "Kun's Mac mini",
          h.held,
          { at: h.broughtAt, now: Date.now() },
          HERE.this,
        ),
        toId: AIR,
      },
    });
    expect(
      (await h.supervisor.moves.requestComputerMove(h.taskId, AIR, "captain", [], true)).ok,
    ).toBe(true);
    await vi.waitFor(() => {
      expect(record().deviceId).toBe(AIR);
      expect(record().shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(await git(join(h.thereOf(AIR), "work"), ["rev-parse", "HEAD"])).toBe(h.held);
    expect(h.moveOut).not.toHaveBeenCalled();
    await h.supervisor.disposeAll();
  });

  it("says nothing of messages reaching a task whose computer is back but still catching up", async () => {
    // INF-7437 review F5: the lane is held while the computer it leaves
    // catches up, so the footer never says it keeps working then.
    const h = await onMiniWithWorkThere();
    const record = () => h.tasks.get(h.taskId) as TaskRecord;
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "mid-turn",
    );
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, AIR, "captain")).ok).toBe(true);
    expect(h.supervisor.moves.computerMoveFacts(record()).computerMove?.messages).toBe("reach");
    h.reach.mini = false;
    h.catchingUp.mini = Date.now();
    const view = h.supervisor.moves.computerMoveFacts(record()).computerMove;
    if (!view) throw new Error("The move has no view while the Mac mini catches up.");
    expect(view.messages).toBeUndefined();
    expect(computerMoveLine(view)).toBe(
      "Moves to Kun's MacBook Air once its crewmate's current turn ends and Kun's Mac mini is in reach.",
    );
    await h.supervisor.disposeAll();
  });

  it("keeps the branch this Mac holds when a move off a computer out of reach ends unfinished here", async () => {
    // Review of INF-4842: the commit an away move continues from is the only
    // copy in reach, so undoing an unfinished move removes only the tree it made.
    const h = await onMiniWithWorkThere();
    h.reach.mini = false;
    const cwd = join(h.paths.worktreesDir, h.taskId);
    await git(h.repo.path, ["worktree", "add", "--quiet", cwd, h.branch]);
    // Infinitary stopped while the work moved here.
    h.tasks.placement.setComputerMove(h.taskId, {
      from: MINI,
      to: RUNS_ON_THIS_MAC,
      by: "captain",
      at: Date.now(),
      phase: "moving",
      away: { head: h.held, at: h.broughtAt },
    });
    await h.supervisor.moves.driveComputerMoves();
    await vi.waitFor(
      () => expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined(),
      REAL_GIT_WAIT,
    );
    expect(existsSync(cwd)).toBe(false);
    expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
    expect(await git(h.repo.path, ["rev-parse", `refs/heads/${h.branch}`])).toBe(h.held);
    expect(await h.supervisor.moves.moveOptions(h.taskId)).toMatchObject({ ok: true });
    await h.supervisor.disposeAll();
  });

  it("moves with everything when the computer is back before a move without it crossed", async () => {
    const h = await onMiniWithWorkThere();
    // A move without the Mac mini, kept waiting across a quit; at the next
    // tick the Mac mini is back, so nothing needs to stay behind.
    h.tasks.placement.setComputerMove(h.taskId, {
      from: MINI,
      to: AIR,
      by: "captain",
      at: Date.now(),
      phase: "waiting",
      away: { head: h.held, at: h.broughtAt },
    });
    await h.supervisor.moves.driveComputerMoves();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(AIR);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(h.moveOut).toHaveBeenCalledTimes(1);
    const air = join(h.thereOf(AIR), "work");
    expect(await git(air, ["log", "-1", "--format=%s"])).toBe("feat: only on the mini");
    expect(h.tasks.get(h.taskId)?.shape?.away_copies).toBeUndefined();
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContain(
      "Kun's Mac mini is back before it moved, so it moves with everything it holds there",
    );
    await h.supervisor.disposeAll();
  });

  it("asks the computer that came back before a move without it crosses with everything", async () => {
    // Review of this part at 8dc408b: leaving a computer out of reach as it
    // is needs no answer, but once it is back the move takes its runs too.
    const applied = deferred<void>();
    const moveChangedLine = vi.fn((_computerId: string) =>
      moveChangedLine.mock.calls.length === 1
        ? { confirmed: Promise.resolve(true), applied: Promise.resolve() }
        : { confirmed: Promise.resolve(false), applied: applied.promise },
    );
    const h = await onMiniWithWorkThere({ moveChangedLine });
    const record = () => h.tasks.get(h.taskId) as TaskRecord;
    h.tasks.placement.setComputerMove(h.taskId, {
      from: MINI,
      to: AIR,
      by: "captain",
      at: Date.now(),
      phase: "waiting",
      away: { head: h.held, at: h.broughtAt },
    });
    // Leaving the Mac mini as it is, the move is on no list the Mac mini reads.
    expect(h.tasks.movingOffComputer(MINI)).toEqual([]);
    await h.supervisor.moves.driveComputerMoves();
    await vi.waitFor(() =>
      expect(moveChangedLine.mock.calls).toEqual([[RUNS_ON_THIS_MAC], [MINI]]),
    );
    expect(h.tasks.movingOffComputer(MINI)).toEqual([h.taskId]);
    expect(record().shape?.computer_move).toMatchObject({ phase: "waiting", unconfirmed: true });
    expect(record().shape?.computer_move?.away).toBeUndefined();
    await h.supervisor.moves.driveComputerMoves();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.moveOut).not.toHaveBeenCalled();
    applied.resolve();
    await vi.waitFor(() => expect(record().deviceId).toBe(AIR), REAL_GIT_WAIT);
    expect(h.moveOut).toHaveBeenCalledTimes(1);
    await h.supervisor.disposeAll();
  });

  it("keeps a cancel pending through a disconnect of the computer the move would leave", async () => {
    // Review of this part at c9c6818: the Mac mini may already hold the move, so its
    // cancel counts only once the Mac mini confirms it, even after it went out of reach.
    const applied = deferred<void>();
    const answers = [
      { confirmed: Promise.resolve(true), applied: Promise.resolve() },
      { confirmed: Promise.resolve(false), applied: new Promise<void>(() => {}) },
      { confirmed: Promise.resolve(false), applied: applied.promise },
    ];
    const moveChangedLine = vi.fn(
      (_computerId: string) =>
        answers[moveChangedLine.mock.calls.length - 1] as (typeof answers)[0],
    );
    const h = await onMiniWithWorkThere({ moveChangedLine });
    const record = () => h.tasks.get(h.taskId) as TaskRecord;
    const handle = `${record().key} "Fix the meter"`;
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, AIR, "captain")).ok).toBe(true);
    h.reach.mini = false;
    expect(await h.supervisor.moves.cancelComputerMove(h.taskId, "captain")).toEqual({
      ok: true,
      text: `Asked to cancel ${handle}'s move; Kun's Mac mini has not confirmed the cancel yet, so its heavy runs there are refused and messages to it wait until Kun's Mac mini answers.`,
    });
    expect(record().shape?.move_cancel).toMatchObject({ from: MINI, to: AIR });
    const lane = vi.spyOn(h.supervisor.watch, "deliverLane");
    h.reach.mini = true;
    applied.resolve();
    await vi.waitFor(() => expect(lane).toHaveBeenCalledWith(h.taskId));
    expect(record().shape?.move_cancel).toBeUndefined();
    expect(h.moveOut).not.toHaveBeenCalled();
    await h.supervisor.disposeAll();
  });

  it("keeps a cancel pending when a move leaving that computer as it is replaced one it may still list", async () => {
    // Review of this part at 909a452: a leave-behind move that replaces a move or
    // cancel the Mac mini may still list keeps its cancel waiting for the Mac mini.
    const applied = deferred<void>();
    // This Mac confirms the move onto the Mac mini, and the Mac mini the move's
    // first order; every later one only once the Mac mini is back.
    const toMini = () => moveChangedLine.mock.calls.filter(([computer]) => computer === MINI);
    const moveChangedLine = vi.fn((computerId: string) =>
      computerId !== MINI || toMini().length === 1
        ? { confirmed: Promise.resolve(true), applied: Promise.resolve() }
        : { confirmed: Promise.resolve(false), applied: applied.promise },
    );
    const h = await onMiniWithWorkThere({ moveChangedLine });
    const record = () => h.tasks.get(h.taskId) as TaskRecord;
    const handle = `${record().key} "Fix the meter"`;
    const pending = `Asked to cancel ${handle}'s move; Kun's Mac mini has not confirmed the cancel yet, so its heavy runs there are refused and messages to it wait until Kun's Mac mini answers.`;
    // Mid-turn, the ordinary move does not cross before it is replaced.
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "mid-turn",
    );
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, AIR, "captain")).ok).toBe(true);
    h.reach.mini = false;
    // The MacBook Air takes the request but is not ready when a leave-behind move would cross,
    // so each is still waiting when it is cancelled.
    const ready = h.machines.ready;
    h.machines.ready = (id: string, taskId: string) =>
      id === AIR && h.tasks.get(taskId)?.shape?.computer_move?.away ? false : ready(id, taskId);
    const leaveBehind = () =>
      h.supervisor.moves.requestComputerMove(h.taskId, AIR, "captain", [], true);
    // Replacing the move the Mac mini confirmed.
    expect((await leaveBehind()).ok).toBe(true);
    expect(record().shape?.computer_move).toMatchObject({ listed: true, away: { head: h.held } });
    expect(await h.supervisor.moves.cancelComputerMove(h.taskId, "captain")).toEqual({
      ok: true,
      text: pending,
    });
    // Replacing that cancel, which the Mac mini has not confirmed.
    expect((await leaveBehind()).ok).toBe(true);
    expect(record().shape?.computer_move?.listed).toBe(true);
    expect(record().shape?.move_cancel).toBeUndefined();
    expect(await h.supervisor.moves.cancelComputerMove(h.taskId, "captain")).toEqual({
      ok: true,
      text: pending,
    });
    expect(record().shape?.move_cancel).toMatchObject({ from: MINI, to: AIR });
    const lane = vi.spyOn(h.supervisor.watch, "deliverLane");
    h.reach.mini = true;
    applied.resolve();
    await vi.waitFor(() => expect(lane).toHaveBeenCalledWith(h.taskId));
    expect(record().shape?.move_cancel).toBeUndefined();
    // The move and both cancels, and nothing for either leave-behind move.
    expect(toMini()).toHaveLength(3);
    expect(h.moveOut).not.toHaveBeenCalled();
    await h.supervisor.disposeAll();
  });
});
