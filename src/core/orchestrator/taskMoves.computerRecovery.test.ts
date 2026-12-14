import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { HERE } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import { computerMoveLine } from "@shared/recordBar";
import type { TaskBrowserFact } from "@shared/taskBrowser";
import { describe, expect, it, vi } from "vitest";
import { computerMoveHome, MINI, REAL_GIT_WAIT } from "../../../tests/helpers/computerMoveHome";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  typedReview,
} from "../../../tests/helpers/crewHarness";
import { deferred } from "../../../tests/helpers/deferred";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { TaskRecord } from "../storage/taskRecords";
import { git } from "../workspace/git";
import type {
  DependencyInstall,
  WorkspaceService as RealWorkspaceService,
} from "../workspace/workspaceService";
import { QUIT_SETTLE_MS } from "./crewRuntime";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// INF-1713, “Moving a started task” in docs/helper.md: Interrupted moves preserve the task record and reopen its conversation only on the right computer.
// Keep the real-Git integration budget (docs/test-cohorts.md).
describe("a started task moves to another computer (INF-1713, real git)", {
  timeout: 10_000,
}, () => {
  const { startedHere, relaunched, movesFinished } = computerMoveHome();

  // INF-1772 R11 added coverage for a quit, a lost answer, a stale message, a move
  // that waits across a quit, a waiting card, and a failure after copying started.
  it("reopens there in the conversation it is opening when that computer's first word asks for it meanwhile", async () => {
    // INF-2292: task-move.spec.ts stayed retiring with "The task closed
    // while its transcript was being located." The Mac mini's first record
    // reached here before its open answered, and `adoptPlaced` opened a
    // second conversation over the one the move was opening.
    let adopting: Promise<void> | undefined;
    const h = await startedHere({
      opening: () => {
        adopting ??= h.supervisor.adoptPlaced(h.taskId);
      },
    });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    await adopting;
    expect(h.opened.map((spec) => spec.machine)).toEqual([MINI]);
    expect(existsSync(h.cwd)).toBe(false);
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "mid-turn",
    );
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boot.promptCalls[0]).toContain("your task moved to Kun's Mac mini");
    await h.supervisor.disposeAll();
  });

  it("opens a new conversation there after a quit right after the commit, never the old one, and installs before the waiting steer", async () => {
    // R3: the conversation it left is written with the commit; R9: dependencies before the lane's turn.
    const installing = deferred<DependencyInstall>();
    const h = await startedHere({ bootFails: true, install: () => installing.promise });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () =>
        expect(h.tasks.get(h.taskId)?.shape?.computer_move?.problem).toBe(
          "it moved, but could not reopen yet: Kun's Mac mini did not answer in time",
        ),
      REAL_GIT_WAIT,
    );
    expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
    // The copy it left stays until a new conversation opened there.
    expect(existsSync(h.cwd)).toBe(true);
    await h.supervisor.disposeAll();

    const { fresh } = relaunched(h);
    expect(await fresh.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "recorded-held",
    );
    await fresh.watch.sweepGates(Date.now());
    await vi.waitFor(() => expect(h.opened).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.opened[0]).toMatchObject({ machine: MINI });
    expect(JSON.stringify(h.opened[0])).not.toContain("s1.jsonl");
    await vi.waitFor(() => expect(h.install).toHaveBeenCalledWith(MINI, h.taskId), REAL_GIT_WAIT);
    await fresh.watch.sweepGates(Date.now());
    expect(h.boot.promptCalls).toHaveLength(0);
    installing.resolve({ outcome: "online", ms: 900 });
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boot.promptCalls[0]).toContain("your task moved to Kun's Mac mini");
    expect(h.boot.promptCalls[0]).toContain("Check the header too.");
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
      expect(existsSync(h.cwd)).toBe(false);
    }, REAL_GIT_WAIT);
    expect(h.crewmate.promptCalls).toHaveLength(1);
    await fresh.disposeAll();
  });

  it("installs again at the next launch when a quit cut its install off, before the steer that waited", async () => {
    // Review INF-1772 round 2 R9: the record holds its lane until the install is over.
    const installs = [deferred<DependencyInstall>(), deferred<DependencyInstall>()];
    let installing = 0;
    const h = await startedHere({
      install: () => {
        const next = installs[installing++];
        if (!next) throw new Error("A third install was asked for.");
        return next.promise;
      },
    });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => expect(h.install).toHaveBeenCalledTimes(1), REAL_GIT_WAIT);
    expect(h.tasks.get(h.taskId)?.shape?.computer_move).toMatchObject({ preparing: true });
    expect(h.tasks.get(h.taskId)?.shape?.computer_move?.restartFrom).toBeUndefined();
    // The quit, mid-install: this launch never hears it end.
    await h.supervisor.disposeAll();

    const { fresh } = relaunched(h);
    expect(await fresh.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "recorded-held",
    );
    await fresh.watch.sweepGates(Date.now());
    await vi.waitFor(() => expect(h.install).toHaveBeenCalledTimes(2), REAL_GIT_WAIT);
    await fresh.watch.sweepGates(Date.now());
    expect(h.boots.flatMap((boot) => boot.promptCalls)).toHaveLength(0);
    // Moved, but still holding the steer until its install is over: the record says so.
    const reopening = fresh.moves.computerMoveFacts(h.tasks.get(h.taskId) as TaskRecord);
    if (!reopening.computerMove) throw new Error("The move has no view while it reopens.");
    expect(computerMoveLine(reopening.computerMove)).toBe(
      `Moved to Kun's Mac mini. Removing the working copy it left on ${HERE.this}. ${m.recordMoveMessagesWait()}`,
    );
    installs[1]?.resolve({ outcome: "online", ms: 900 });
    await vi.waitFor(() => expect(h.boots[1]?.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boots[1]?.promptCalls[0]).toContain("Check the header too.");
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
      expect(existsSync(h.cwd)).toBe(false);
    }, REAL_GIT_WAIT);
    installs[0]?.resolve({ outcome: "online", ms: 900 });
    await fresh.disposeAll();
  });

  it("keeps a move that waits for a safe pause across a quit, and moves at the next launch", async () => {
    const h = await startedHere();
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    await h.supervisor.disposeAll();
    expect(h.tasks.get(h.taskId)?.shape?.computer_move).toMatchObject({
      to: MINI,
      phase: "waiting",
    });

    const { fresh, reopened } = relaunched(h);
    await fresh.watch.sweepGates(Date.now());
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(h.opened).toEqual([expect.objectContaining({ machine: MINI })]);
    expect(existsSync(h.cwd)).toBe(false);
    expect(readFileSync(join(h.there, "work", "meter.ts"), "utf8")).toBe(
      "export const unit = 'mWh';\n",
    );
    expect(reopened.promptCalls).toHaveLength(0);
    await fresh.disposeAll();
  });

  it("leaves the task here when the work crossed but the Mac mini's answer was lost", async () => {
    const h = await startedHere({ moveIn: "fail-after-copy" });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined(),
      REAL_GIT_WAIT,
    );
    expect(h.retireMoved).toHaveBeenCalledWith(MINI, h.taskId);
    expect(existsSync(h.there)).toBe(false);
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: null, worktreeDir: h.cwd });
    expect(readFileSync(join(h.cwd, "meter.ts"), "utf8")).toBe("export const unit = 'mWh';\n");
    expect(await git(h.cwd, ["diff", "--cached", "--name-only"])).toBe("staged.ts");
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContain(
      `its move to Kun's Mac mini did not finish: the answer from Kun's Mac mini was lost on the way. It stays on ${HERE.this}`,
    );
    expect(h.opened).toHaveLength(0);
    await h.supervisor.disposeAll();
  });

  it("ends a move a quit cut off while its work crossed, and the task stays here", async () => {
    const h = await startedHere({ moveIn: "wait" });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    // Review INF-1772 round 3 R11: the Mac mini already made its copy when
    // the quit comes, and nothing more of it is still being written there.
    await h.copied.promise;
    expect(existsSync(join(h.there, "work", "meter.ts"))).toBe(true);
    expect(h.tasks.get(h.taskId)?.shape?.computer_move?.phase).toBe("moving");
    // The quit: this launch never hears the Mac mini's answer. Round 4 R11:
    // `arrive` stays unresolved, as a quit leaves the call, so the quit
    // launch's move can never go on to commit after it.
    await h.supervisor.disposeAll();
    const { fresh } = relaunched(h);
    await fresh.watch.sweepGates(Date.now());
    await vi.waitFor(
      () => expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined(),
      REAL_GIT_WAIT,
    );
    expect(h.retireMoved).toHaveBeenCalledWith(MINI, h.taskId);
    expect(existsSync(h.there)).toBe(false);
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: null, worktreeDir: h.cwd });
    expect(readFileSync(join(h.cwd, "meter.ts"), "utf8")).toBe("export const unit = 'mWh';\n");
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContain(
      `its move to Kun's Mac mini did not finish: Infinitary stopped while its work moved. It stays on ${HERE.this}`,
    );
    await fresh.disposeAll();
  });

  it("holds a steer sent while the work crosses for the new conversation, never the old one", async () => {
    const h = await startedHere({ moveIn: "wait" });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => expect(h.moveIn).toHaveBeenCalled(), REAL_GIT_WAIT);
    // The record says what the hold does, from the rule the lane reads.
    const crossing = h.supervisor.moves.computerMoveFacts(h.tasks.get(h.taskId) as TaskRecord);
    if (!crossing.computerMove) throw new Error("The move has no view while its work crosses.");
    expect(computerMoveLine(crossing.computerMove)).toBe(
      `Moving to Kun's Mac mini now. ${m.recordMoveMessagesWait()}`,
    );
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Use watt-hours.")).toBe(
      "recorded-held",
    );
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.crewmate.promptCalls).toHaveLength(1);
    h.arrive.resolve();
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boot.promptCalls[0]).toContain("Use watt-hours.");
    expect(h.crewmate.promptCalls).toHaveLength(1);
    await h.supervisor.disposeAll();
  });

  it("keeps a card waiting on the captain with its thread and the reported wait, and the captain's reply and choice reach the conversation there", async () => {
    // Review INF-1772 round 3 R11: the card, its thread, the crewmate's
    // reported wait and a reply the captain sends while it moves all survive.
    const installing = deferred<DependencyInstall>();
    const h = await startedHere({ install: () => installing.promise });
    const cardId = await h.specs[0]?.onCard?.({
      title: "Which unit should the meter show?",
      body: "<p>The meter can show watt-hours or kilowatt-hours.</p>",
      actions: [
        { id: "wh", label: "Watt-hours", default: true },
        { id: "kwh", label: "Kilowatt-hours" },
      ],
    });
    const card = h.cardStore.get(String(cardId)) as Card;
    expect(card).toMatchObject({ status: "ready", taskId: h.taskId });
    h.specs[0]?.onReport?.("Asked the captain which unit the meter shows.", undefined, {
      wait: { reason: "Which unit the meter shows", cardId: card.id },
    });
    h.supervisor.cards.addMessage(card.id, "captain", "Which one do the other meters show?");
    h.supervisor.cards.addMessage(card.id, "crewmate", "The other meters show kilowatt-hours.");
    const thread = h.supervisor.cards
      .thread(card.id)
      .messages.map(({ who, text }) => ({ who, text }));
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => expect(h.install).toHaveBeenCalledWith(MINI, h.taskId), REAL_GIT_WAIT);
    expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
    expect(h.cardStore.get(card.id)).toMatchObject({ status: "ready", taskId: h.taskId });
    expect(
      h.supervisor.cards.thread(card.id).messages.map(({ who, text }) => ({ who, text })),
    ).toEqual(thread);
    expect(h.tasks.get(h.taskId)?.delivery?.captainWait).toMatchObject({
      reason: "Which unit the meter shows",
      cardId: card.id,
    });
    h.supervisor.cardActions.replyToCard(card.id, "Use watt-hours for the small screen.");
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.boot.promptCalls).toHaveLength(0);
    installing.resolve({ outcome: "online", ms: 900 });
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boot.promptCalls[0]).toContain("your task moved to Kun's Mac mini");
    expect(h.boot.promptCalls[0]).toContain("Use watt-hours for the small screen.");
    expect(h.cardStore.get(card.id)).toMatchObject({ status: "ready", taskId: h.taskId });
    h.boot.finishPrompt();
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    h.supervisor.cardActions.act(card.id, "wh");
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(2), REAL_GIT_WAIT);
    expect(h.boot.promptCalls[1]).toContain("Watt-hours");
    expect(h.crewmate.promptCalls).toHaveLength(1);
    await h.supervisor.disposeAll();
  });

  it("removes what an unfinished move made there once, however many sweeps run meanwhile", async () => {
    // R4: one removal at a time, and its end clears only the move it removed.
    const removing = deferred<void>();
    const h = await startedHere({ moveIn: "fail", retire: () => removing.promise });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => expect(h.retireMoved).toHaveBeenCalledTimes(1), REAL_GIT_WAIT);
    await h.supervisor.watch.sweepGates(Date.now());
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.retireMoved).toHaveBeenCalledTimes(1);
    expect(h.tasks.get(h.taskId)?.shape?.computer_move?.phase).toBe("undoing");
    removing.resolve();
    await vi.waitFor(
      () => expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined(),
      REAL_GIT_WAIT,
    );
    expect(h.retireMoved).toHaveBeenCalledTimes(1);
    await h.supervisor.disposeAll();
  });

  it("hands the builder its review's findings and steers while the move waits for that review, then moves once it passes", async () => {
    // INF-7437: a move that waits for the task's review never holds what
    // the builder needs to finish it; only the work crossing holds turns.
    const reviewer = fakeCrewmate();
    const h = await startedHere({ crewmates: [reviewer] });
    const endBuilderTurn = async (text: string) => {
      h.crewmate.emit({ type: "assistant_delta", taskId: h.taskId, text });
      h.crewmate.emit({ type: "turn_end", taskId: h.taskId });
      h.crewmate.finishPrompt();
      await vi.waitFor(
        () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
        REAL_GIT_WAIT,
      );
    };
    await endBuilderTurn("Intent: fix the unit. What changed: meter.ts. Risk: low.");
    const { taskId: reviewId } = await h.supervisor.intake.commission({
      title: "Review",
      intent: intentOf("Fix the meter's unit."),
      shape: { review_of: h.taskId },
    });
    await vi.waitFor(() => expect(reviewer.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.supervisor.moves.computerMoveFacts(h.tasks.get(h.taskId) as TaskRecord)).toEqual({
      computerMove: {
        from: HERE.this,
        to: "Kun's Mac mini",
        state: "waiting",
        waitingFor: ["its independent review finishes"],
        messages: "reach",
      },
    });

    // The review finds a fix to make: the host hands it to the builder here.
    const reviewerReport = h.specs[1]?.onReport;
    if (!reviewerReport) throw new Error("The reviewer has no report tool.");
    await reviewerReport("The unit is wrong.", undefined, {
      validation: typedReview(h.tasks, reviewId, {
        code: "findings",
        findings: [
          {
            id: "F1",
            severity: "error",
            file: "meter.ts",
            line: 1,
            text: "the unit reads mWh",
            action: "auto-fix",
          },
        ],
        risk: { level: "low", why: "one line." },
      }),
    });
    reviewer.emit({ type: "assistant_delta", taskId: reviewId, text: "The unit is wrong." });
    reviewer.emit({ type: "turn_end", taskId: reviewId });
    reviewer.finishPrompt();
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(2), REAL_GIT_WAIT);
    expect(h.crewmate.promptCalls[1]).toContain("the unit reads mWh");
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Address the review's findings.")).toBe(
      "mid-turn",
    );
    expect(
      vi
        .mocked(h.crewmate.steer)
        .mock.calls.map(([text]) => text)
        .join("\n"),
    ).toContain("Address the review's findings.");
    await endBuilderTurn("Intent: fix the unit. What changed: meter.ts. Risk: low.");
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.moveIn).not.toHaveBeenCalled();
    expect(h.tasks.get(h.taskId)?.deviceId).toBeNull();

    // The review closes as a pass closes it (`Reviews`): the idle builder
    // moves at once, never behind a new turn.
    await h.supervisor.settling.closing.closeTask(reviewId, {
      status: "done",
      reason: "finished",
      actor: "host",
      text: "review passed - Fix the meter",
      feed: false,
    });
    await h.supervisor.watch.sweepGates(Date.now());
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(h.crewmate.promptCalls).toHaveLength(2);
    await h.supervisor.disposeAll();
  });

  it("names a passed review's live validation read as what the move waits for, and goes once the first mate closes its clean copy", async () => {
    // #1112: the code pass keeps the reviewer for the proof read, and its copy
    // starts on the builder's commit, which is the builder's work, not its own.
    const reviewer = fakeCrewmate();
    const h = await startedHere({ crewmates: [reviewer] });
    const endTurn = async (crewmate: FakeCrewmate, taskId: string) => {
      crewmate.emit({ type: "turn_end", taskId });
      crewmate.finishPrompt();
      await vi.waitFor(
        () => expect(h.supervisor.sessions.conversationBusy(taskId)).toBe(false),
        REAL_GIT_WAIT,
      );
    };
    await endTurn(h.crewmate, h.taskId);
    const planned = noSurfaceProof(await git(h.cwd, ["rev-parse", "HEAD"]));
    seedDelivery(h.tasks, h.taskId, { liveValidation: { ...planned, runs: [], reviews: [] } });
    const { taskId: reviewId } = await h.supervisor.intake.commission({
      title: "Review",
      intent: intentOf("Fix the meter's unit."),
      shape: { review_of: h.taskId },
    });
    await vi.waitFor(() => expect(reviewer.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    await h.specs[1]?.onReport?.("The code is clean.", undefined, {
      validation: typedReview(h.tasks, reviewId, {
        code: "clear",
        coverageReason: "The scenario set covers the captain's words.",
        verdict: "inconclusive",
        reason: "Proof runs after the code passes.",
        risk: { level: "low", why: "one line." },
      }),
    });
    await endTurn(reviewer, reviewId);
    // The pass hands the builder its live validation to run.
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(2), REAL_GIT_WAIT);
    await endTurn(h.crewmate, h.taskId);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.tasks.get(reviewId)?.status).toBe("active");
    expect(h.supervisor.moves.computerMoveFacts(h.tasks.get(h.taskId) as TaskRecord)).toEqual({
      computerMove: {
        from: HERE.this,
        to: "Kun's Mac mini",
        state: "waiting",
        waitingFor: ["its independent review reads its live validation"],
        messages: "reach",
      },
    });

    const closed = await h.supervisor.settling.done.close(reviewId, {
      why: "finished",
      evidence: "The review passed at the builder's head.",
    });
    expect(closed.ok, closed.text).toBe(true);
    await h.supervisor.watch.sweepGates(Date.now());
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    await h.supervisor.disposeAll();
  });

  it("waits while its browser is open or in the captain's hands, and moves once it is closed", async () => {
    // R5: a live page, or one in the captain's hands, never moves or closes under the captain.
    const browser = {
      current: { state: "open" } as unknown as TaskBrowserFact | undefined,
      withCaptain: false,
    };
    const h = await startedHere({ browser });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.supervisor.moves.computerMoveFacts(h.tasks.get(h.taskId) as TaskRecord)).toEqual({
      computerMove: {
        from: HERE.this,
        to: "Kun's Mac mini",
        state: "waiting",
        waitingFor: ["its browser is closed"],
        messages: "reach",
      },
    });
    expect(h.moveIn).not.toHaveBeenCalled();
    // Stopped, but handed to the captain for a sign-in: still waiting.
    browser.current = undefined;
    browser.withCaptain = true;
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.moveIn).not.toHaveBeenCalled();
    browser.withCaptain = false;
    await h.supervisor.watch.sweepGates(Date.now());
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    await h.supervisor.disposeAll();
  });

  it.each(["reopening", "retiring"] as const)(
    "disposal waits for a move that is %s before the fixture settles its pool",
    async (phase) => {
      // INF-1935: disposal must own source retirement even before it queues pool work.
      const entered = deferred<void>();
      const release = deferred<void>();
      const h = await startedHere({
        ...(phase === "reopening"
          ? {
              install: async () => {
                entered.resolve();
                await release.promise;
                return { outcome: "skipped" as const };
              },
            }
          : {}),
      });
      const workspace = h.realWorkspace as RealWorkspaceService;
      const remove = workspace.removeTaskWorktree.bind(workspace);
      const retirement = vi
        .spyOn(workspace, "removeTaskWorktree")
        .mockImplementation(async (work) => {
          if (phase === "retiring") {
            entered.resolve();
            await release.promise;
          }
          await remove(work);
        });
      expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(
        true,
      );
      h.crewmate.finishPrompt();
      await entered.promise;
      // The quit's bound is wall-clock time, and the real git the released
      // move still runs can outlast it on a loaded runner (INF-2649). Its
      // expiry is the next test's subject, so this one holds the bound
      // still: disposal ends only when the move does.
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      let disposal: Promise<void>;
      try {
        disposal = h.supervisor.disposeAll();
      } finally {
        vi.useRealTimers();
      }
      let retiredAtDisposal = false;
      try {
        // A microtask checkpoint, not a timing window: the blocked operation
        // cannot finish until this test releases it.
        const state = await Promise.race([
          disposal.then(() => "disposed"),
          Promise.resolve()
            .then(() => {})
            .then(() => "pending"),
        ]);
        expect(state).toBe("pending");
      } finally {
        release.resolve();
        await disposal;
        retiredAtDisposal = !existsSync(h.cwd) && !h.tasks.get(h.taskId)?.shape?.computer_move;
        // Also settle on a failing baseline so the regression never leaks its fixture.
        await vi.waitFor(
          () => expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined(),
          REAL_GIT_WAIT,
        );
        await workspace.poolSettled();
        retirement.mockRestore();
      }
      expect(existsSync(h.cwd)).toBe(false);
      expect(retiredAtDisposal).toBe(true);
      expect(workspace.pooledTrees()).toHaveLength(1);
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
    },
  );

  it.each(["reopening", "retiring"] as const)(
    "settles %s before fixture cleanup even after the bounded quit expires",
    async (phase) => {
      // INF-1935 / INF-2386: a bounded quit is not the fixture's completion barrier.
      const entered = deferred<void>();
      const release = deferred<void>();
      const h = await startedHere({
        ...(phase === "reopening"
          ? {
              install: async () => {
                entered.resolve();
                await release.promise;
                return { outcome: "skipped" as const };
              },
            }
          : {}),
      });
      const workspace = h.realWorkspace as RealWorkspaceService;
      const remove = workspace.removeTaskWorktree.bind(workspace);
      const retirement = vi
        .spyOn(workspace, "removeTaskWorktree")
        .mockImplementation(async (work) => {
          if (phase === "retiring") {
            entered.resolve();
            await release.promise;
          }
          await remove(work);
        });
      expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(
        true,
      );
      h.crewmate.finishPrompt();
      await entered.promise;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const disposal = h.supervisor.disposeAll();
        await vi.advanceTimersByTimeAsync(QUIT_SETTLE_MS);
        await disposal;
      } finally {
        vi.useRealTimers();
      }
      let finished = false;
      const completion = movesFinished(h.tasks, h.supervisor).then(() => {
        finished = true;
      });
      try {
        expect(h.tasks.get(h.taskId)?.shape?.computer_move?.phase).toBe("retiring");
        if (phase === "reopening") {
          expect(h.tasks.get(h.taskId)?.shape?.computer_move?.preparing).toBe(true);
          expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(true);
        }
        await Promise.resolve();
        expect(finished).toBe(false);
      } finally {
        release.resolve();
        await completion;
        await workspace.poolSettled();
        await workspace.deletionsSettled();
        retirement.mockRestore();
      }
      expect(existsSync(h.cwd)).toBe(false);
      expect(workspace.pooledTrees()).toHaveLength(1);
    },
  );

  it("settles fixture cleanup after quitting at the destination commit, then reopens only at the next launch", async () => {
    // INF-2380: the real commit notification permits quit before reopening.
    // The operation can end while its durable move waits for the next launch.
    const h = await startedHere();
    let disposal: Promise<void> | undefined;
    const stopWatching = h.tasks.onChange(() => {
      if (h.tasks.get(h.taskId)?.deviceId !== MINI) return;
      stopWatching();
      disposal = h.supervisor.disposeAll();
    });
    try {
      expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(
        true,
      );
      h.crewmate.finishPrompt();
      await vi.waitFor(() => expect(disposal).toBeDefined(), REAL_GIT_WAIT);
      await disposal;
      expect(h.opened).toHaveLength(0);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toMatchObject({
        phase: "retiring",
        preparing: true,
        restartFrom: "s1",
      });
      expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false);
      expect(existsSync(h.cwd)).toBe(true);
      // Exercise the same barrier as afterEach before any next-launch work.
      await movesFinished(h.tasks, h.supervisor);
      await (h.realWorkspace as RealWorkspaceService).poolSettled();
      await (h.realWorkspace as RealWorkspaceService).deletionsSettled();
      expect(h.opened).toHaveLength(0);

      const { fresh } = relaunched(h);
      try {
        await fresh.watch.sweepGates(Date.now());
        await vi.waitFor(() => {
          expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
          expect(existsSync(h.cwd)).toBe(false);
        }, REAL_GIT_WAIT);
        expect(h.opened).toEqual([expect.objectContaining({ machine: MINI })]);
        expect(JSON.stringify(h.opened[0])).not.toContain("s1.jsonl");
        expect(readFileSync(join(h.there, "work", "meter.ts"), "utf8")).toBe(
          "export const unit = 'mWh';\n",
        );
      } finally {
        await fresh.disposeAll();
      }
    } finally {
      stopWatching();
    }
  });
});
