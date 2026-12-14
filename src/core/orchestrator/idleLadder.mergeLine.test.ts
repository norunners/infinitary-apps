/**
 * A kept merge waiting in a line (INF-4497 finding 2, the captain's note:
 * "perhaps only for PRs being batched? normal PRs should not take too
 * long"): while the captain's approved change waits in a line - here the
 * merge queue where the project lives, which a real merge click reaches -
 * the idle ladder raises no stalled flag. Since INF-10951's approved plan
 * (part 1, "end an approved builder while its approval waits") the builder's
 * conversation ends there instead of being told why, and an approval
 * waiting on checks still running with none failed rests the same way; one
 * with a failed check climbs the ladder as before.
 * Each case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts) and reads what it answers and the record.
 * The kept merge fixture (tests/helpers/crewHarnessGit.ts) is a real project
 * folder.
 */
import { describe, expect, it, vi } from "vitest";
import { endTurn, fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import { APPROVED, approved, type KeptForge } from "../../../tests/helpers/crewHarnessGit";
import { idleWakes, minutes } from "../../../tests/helpers/idleLadderHarness";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { seedTask } from "../tasks/seedTask";
import type { TaskService } from "../tasks/taskService";
import { mergeLineWake } from "./deliveryWakes";
import { STALL_WAKE_MS } from "./idleLadder";
import { IDLE_NUDGE_TEXT } from "./idleWakes";
import { renderWake } from "./wakes";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const restingEnded = (tasks: TaskService, taskId: string) =>
  tasks
    .timeline(taskId)
    .filter((event) => event.kind === "note" && event.data?.restingEnded === true);

describe("a kept merge waiting in a line is not a stall (INF-4497 finding 2)", () => {
  it("ends the builder's conversation and raises nothing while the host's merge queue holds the approved version", async () => {
    const harness = await approved();
    const { crewmate, ops, sorts, supervisor, taskId } = harness;
    harness.forge.hostQueue = true;
    supervisor.cardActions.act(harness.card.id, "merge");
    await vi.waitFor(() =>
      expect(harness.authorization()).toMatchObject({
        status: "standing",
        waiting: { on: "host-queue", head: APPROVED },
      }),
    );
    const before = harness.tasks.get(taskId);
    const idleSince = before?.idleSince ?? Date.now();
    const prompts = crewmate.promptCalls.length;

    // INF-10951: at the idle boundary the builder rests - its conversation
    // ends with one timeline line, and the task keeps everything it holds.
    supervisor.watch.reconcileIdle(idleSince + 1);
    await vi.waitFor(() => expect(restingEnded(harness.tasks, taskId)).toHaveLength(1));
    expect(crewmate.dispose).toHaveBeenCalled();
    const after = harness.tasks.get(taskId);
    expect(after).toMatchObject({
      status: before?.status,
      branch: before?.branch,
      sessionFile: before?.sessionFile,
    });
    expect(harness.authorization()).toMatchObject({ status: "standing" });

    // Hours on, past every rung: no steer, no nudge, no wake to the first
    // mate, no stall card and no stalled line; the merge-line notice the
    // ladder kept for an open conversation is not sent.
    for (const idle of [10, 20, 50, 80, 300]) {
      supervisor.watch.reconcileIdle(idleSince + minutes(idle));
      await tick();
    }
    expect(crewmate.promptCalls).toHaveLength(prompts);
    expect(harness.sessions.open).toHaveBeenCalledTimes(1);
    expect(idleWakes(ops)).toEqual([]);
    expect(sorts.filter((sort) => sort.taskId === taskId && sort.verdict === "captain")).toEqual(
      [],
    );
    expect(harness.cards().some((card) => card.id === `card-stall-${taskId}`)).toBe(false);
    expect(supervisor.facts.crewStatus(taskId)[0]?.stalled).toBeUndefined();
    expect(restingEnded(harness.tasks, taskId)).toHaveLength(1);
    expect(harness.authorization()).toMatchObject({ status: "standing" });
    expect(harness.forge.sends).toBe(1);
    supervisor.disposeAll();
  });

  it("tells a crewmate whose conversation stays open once why it is quiet, and raises nothing", async () => {
    const harness = await approved();
    const { crewmate, ops, supervisor, taskId } = harness;
    harness.forge.hostQueue = true;
    supervisor.cardActions.act(harness.card.id, "merge");
    await vi.waitFor(() =>
      expect(harness.authorization()).toMatchObject({
        status: "standing",
        waiting: { on: "host-queue", head: APPROVED },
      }),
    );
    const approval = harness.authorization();
    if (!approval) throw new Error("the click kept no approval");
    // A conversation with no saved session to reopen is not ended (`restBuilder`): it stays open
    // until a turn saves one again.
    harness.tasks.turns.setSessionFile(taskId, null);
    const idleSince = harness.tasks.get(taskId)?.idleSince ?? Date.now();
    const prompts = crewmate.promptCalls.length;
    supervisor.watch.reconcileIdle(idleSince + minutes(10) - 1);
    await tick();
    expect(crewmate.promptCalls).toHaveLength(prompts);
    expect(restingEnded(harness.tasks, taskId)).toEqual([]);
    // The one notice, in the nudge's place: its words name the queue and the version.
    supervisor.watch.reconcileIdle(idleSince + minutes(10));
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(prompts + 1));
    expect(crewmate.promptCalls.at(-1)).toContain(
      renderWake(mergeLineWake(approval, "host-queue", APPROVED)),
    );
    await endTurn(crewmate, taskId, "Waiting for the merge queue.");
    const since = harness.tasks.get(taskId)?.idleSince ?? idleSince;
    for (const idle of [10, 20, 50, 80, 300]) {
      supervisor.watch.reconcileIdle(since + minutes(idle));
      await tick();
    }
    expect(crewmate.promptCalls).toHaveLength(prompts + 1);
    // That turn saved its conversation, so the builder rests from then on.
    expect(restingEnded(harness.tasks, taskId)).toHaveLength(1);
    expect(supervisor.sessions.conversationHeld(taskId)).toBe(false);
    expect(idleWakes(ops)).toEqual([]);
    expect(harness.cards().some((card) => card.id === `card-stall-${taskId}`)).toBe(false);
    supervisor.disposeAll();
  });

  it("rests while its checks still run with none failed, as the queue does", async () => {
    const harness = await approved();
    const { crewmate, ops, supervisor, taskId } = harness;
    harness.forge.states = ["pending"];
    supervisor.cardActions.act(harness.card.id, "merge");
    await vi.waitFor(() =>
      expect(harness.authorization()).toMatchObject({
        status: "standing",
        waiting: { on: "checks" },
      }),
    );
    const idleSince = harness.tasks.get(taskId)?.idleSince ?? Date.now();
    const prompts = crewmate.promptCalls.length;
    supervisor.watch.reconcileIdle(idleSince + 1);
    await vi.waitFor(() => expect(restingEnded(harness.tasks, taskId)).toHaveLength(1));
    for (const idle of [10, 20, 80]) {
      supervisor.watch.reconcileIdle(idleSince + minutes(idle));
      await tick();
    }
    expect(crewmate.promptCalls).toHaveLength(prompts);
    expect(idleWakes(ops)).toEqual([]);
    supervisor.disposeAll();
  });

  it("climbs as before once a check failed, and keeps the conversation open", async () => {
    const harness = await approved();
    const { crewmate, ops, supervisor, taskId } = harness;
    harness.forge.states = ["pending", "failure"];
    supervisor.cardActions.act(harness.card.id, "merge");
    await vi.waitFor(() =>
      expect(harness.authorization()).toMatchObject({
        status: "standing",
        waiting: { on: "checks" },
      }),
    );
    const idleSince = harness.tasks.get(taskId)?.idleSince ?? Date.now();
    supervisor.watch.reconcileIdle(idleSince + minutes(10));
    // INF-12323: the kept merge stopped on its failed check, so the nudge names that stop and
    // the red check from the host's reading, and asks for no merge card.
    await vi.waitFor(() =>
      expect(crewmate.promptCalls.at(-1)).toContain(
        `it stopped at ${APPROVED} because its checks have not all passed`,
      ),
    );
    expect(crewmate.promptCalls.at(-1)).toContain('these checks red: "linux-checks"');
    expect(crewmate.promptCalls.at(-1)).not.toContain("emit your merge card");
    await endTurn(crewmate, taskId);
    supervisor.watch.reconcileIdle(idleSince + minutes(20));
    await vi.waitFor(() => expect(idleWakes(ops)).toHaveLength(1));
    expect(restingEnded(harness.tasks, taskId)).toEqual([]);
    supervisor.disposeAll();
  });
});

// A send-back reopened a batched change's builder, which committed its repair in a background
// job and ended its turn while the job ran. The builder rested there, and the job's end reached
// it only as a timeline line, so the repair never went out (own-batches.spec.ts on a held
// batch). Rule: an approved builder's conversation never ends while a background job of its own
// still runs. Bounded check: every kept-merge wait the harness reaches, against each way the
// host sees a job (this computer's runner, and work the conversation reports by count alone, as
// a computer that runs work reports its jobs), with the job running, then ended.
describe("an approved builder whose own background job still runs", () => {
  const waits = {
    "host-queue": (forge: KeptForge) => {
      forge.hostQueue = true;
    },
    checks: (forge: KeptForge) => {
      forge.states = ["pending"];
    },
  } as const;
  const jobs = ["runner", "reported work"] as const;
  for (const on of Object.keys(waits) as (keyof typeof waits)[])
    for (const job of jobs)
      it(`keeps its conversation open until a ${job} job ends, then rests, while its approval waits on ${on}`, async () => {
        const running = new Set<string>();
        const harness = await approved({ hasRunningJobs: (taskId) => running.has(taskId) });
        const { crewmate, ops, supervisor, taskId } = harness;
        const jobRuns = (runs: boolean) => {
          if (job === "runner") {
            if (runs) running.add(taskId);
            else running.delete(taskId);
          } else crewmate.emit({ type: "background_work_changed", count: runs ? 1 : 0 });
        };
        waits[on](harness.forge);
        supervisor.cardActions.act(harness.card.id, "merge");
        await vi.waitFor(() =>
          expect(harness.authorization()).toMatchObject({ status: "standing", waiting: { on } }),
        );
        const idleSince = harness.tasks.get(taskId)?.idleSince ?? Date.now();
        const prompts = crewmate.promptCalls.length;

        jobRuns(true);
        supervisor.watch.reconcileIdle(idleSince + 1);
        await tick();
        expect(restingEnded(harness.tasks, taskId)).toEqual([]);
        expect(supervisor.sessions.conversationHeld(taskId)).toBe(true);
        expect(crewmate.dispose).not.toHaveBeenCalled();

        jobRuns(false);
        supervisor.watch.reconcileIdle(idleSince + 2);
        await vi.waitFor(() => expect(restingEnded(harness.tasks, taskId)).toHaveLength(1));
        expect(supervisor.sessions.conversationHeld(taskId)).toBe(false);
        expect(crewmate.promptCalls).toHaveLength(prompts);
        expect(idleWakes(ops)).toEqual([]);
        supervisor.disposeAll();
      });
});

// INF-9867 part 2: an approval in line rests only while its version is the
// task's current one, so a builder past it - a newer commit whose review sits
// idle holding findings, or a checked-out commit ahead - climbs the ladder.
describe("a kept merge in line at an older version than the task's current one", () => {
  const NEWER = "newer000004";

  async function inLine() {
    const harness = await approved();
    harness.forge.hostQueue = true;
    harness.supervisor.cardActions.act(harness.card.id, "merge");
    await vi.waitFor(() =>
      expect(harness.authorization()).toMatchObject({
        status: "standing",
        waiting: { on: "host-queue", head: APPROVED },
      }),
    );
    return harness;
  }

  async function climbsAsAStall(harness: Awaited<ReturnType<typeof inLine>>) {
    const { crewmate, ops, supervisor, taskId } = harness;
    const idleSince = harness.tasks.get(taskId)?.idleSince ?? Date.now();
    const prompts = crewmate.promptCalls.length;
    supervisor.watch.reconcileIdle(idleSince + STALL_WAKE_MS);
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(prompts + 1));
    expect(crewmate.promptCalls.at(-1)).toBe(IDLE_NUDGE_TEXT);
    const approval = harness.authorization();
    if (!approval) throw new Error("the click kept no approval");
    const line = renderWake(mergeLineWake(approval, "host-queue", APPROVED));
    expect(crewmate.promptCalls.some((prompt) => prompt.includes(line))).toBe(false);
    await endTurn(crewmate, taskId);
    supervisor.watch.reconcileIdle(idleSince + 2 * STALL_WAKE_MS);
    await vi.waitFor(() => expect(idleWakes(ops)).toHaveLength(1));
    supervisor.disposeAll();
  }

  it("nudges at the nudge's time when an idle review holds findings at a newer commit", async () => {
    const harness = await inLine();
    const reviewer = "review-of-meter";
    seedTask(harness.tasks, {
      id: reviewer,
      parentId: harness.taskId,
      title: "Review: meter",
      status: "idle",
      shape: { kind: "review", kind_source: "host:review" },
    });
    seedDelivery(harness.tasks, reviewer, { headSha: NEWER });
    const proof = noSurfaceProof(NEWER, reviewer);
    seedDelivery(harness.tasks, harness.taskId, {
      liveValidation: {
        ...proof,
        reviews: proof.reviews.map((review) => ({ ...review, code: "findings" as const })),
      },
    });
    await climbsAsAStall(harness);
  });

  it("nudges at the nudge's time when the builder's checked-out commit is ahead of the approved one", async () => {
    const harness = await inLine();
    seedDelivery(harness.tasks, harness.taskId, {
      unpushed: { pushed: APPROVED, head: NEWER, commits: [NEWER] },
    });
    await climbsAsAStall(harness);
  });
});
