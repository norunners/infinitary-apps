/**
 * A repair of an approved change (INF-10951's approved plan, part 2: "fresh
 * Normal conversation repairs approved changes"; docs/forge.md, "A repair of
 * an approved change"). Once the builder rests while its approval waits, a
 * host row that asks for work opens a fresh conversation on the same task,
 * routed as a grounded fix at Normal; the captain's words bring the builder
 * back at its own level, the first mate's the conversation that worked last,
 * and each conversation reopens at the level it opened at.
 * Each case drives a real CrewSupervisor and the real router through the crew
 * harness (tests/helpers/crewHarness.ts) over a real project folder
 * (tests/helpers/crewHarnessGit.ts), and reads what each stand-in
 * conversation was opened on and served.
 */
import { CREWMATE_TAB_VIA } from "@shared/provenance";
import { describe, expect, it, vi } from "vitest";
import {
  catalogLessRouter,
  endTurn,
  fakeCrewTimersEachTest,
  tick,
} from "../../../tests/helpers/crewHarness";
import { APPROVED, approved } from "../../../tests/helpers/crewHarnessGit";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { TaskService } from "../tasks/taskService";
import { SUPERVISOR_STEER } from "./crewRuntime";
import { keptStopSentNote } from "./mergeAuthorization";
import { Ticker } from "./ticker";
import { renderWake, type WakeFacts } from "./wakes";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

/** The builder's level and Normal each hold one model, so a conversation's model names its level. */
const DEEP = { provider: "openrouter", id: "deep/builder-1" };
const NORMAL = { provider: "openrouter", id: "plain/normal-1" };

const restingEnded = (tasks: TaskService, taskId: string) =>
  tasks
    .timeline(taskId)
    .filter((event) => event.kind === "note" && event.data?.restingEnded === true);

const BASE_MOVED: WakeFacts = {
  kind: "base-moved",
  base: { key: "INF-1", title: "Count the meter", branch: "fm/task-earlier" },
  from: "1111111111111111111111111111111111111111",
  to: "2222222222222222222222222222222222222222",
};

const SENT_BACK: WakeFacts = {
  kind: "batch-sent-back",
  head: APPROVED,
  reason: "The meter test fails with this change in the batch.",
  failed: ["linux-checks"],
  notRun: [],
};

/** An approved change whose merge waits in the host's queue, its builder resting. */
async function resting(
  levels: { held: (model: { id: string }) => boolean } = { held: () => true },
) {
  const harness = await approved({
    conversations: true,
    realRouter: (db) =>
      catalogLessRouter(db, [DEEP, NORMAL], {
        slotsFor: (model) =>
          !levels.held(model) ? [] : model.id === NORMAL.id ? ["medium"] : ["high"],
      }),
  });
  const { supervisor, taskId } = harness;
  harness.forge.hostQueue = true;
  supervisor.cardActions.act(harness.card.id, "merge");
  await vi.waitFor(() =>
    expect(harness.authorization()).toMatchObject({
      status: "standing",
      waiting: { on: "host-queue", head: APPROVED },
    }),
  );
  const idleSince = harness.tasks.get(taskId)?.idleSince ?? Date.now();
  supervisor.watch.reconcileIdle(idleSince + 1);
  await vi.waitFor(() => expect(restingEnded(harness.tasks, taskId)).toHaveLength(1));
  expect(supervisor.sessions.conversationHeld(taskId)).toBe(false);
  const rule = () =>
    (
      harness.db
        .prepare(
          "SELECT rule FROM decisions WHERE kind = 'routing' AND task_id = ? ORDER BY id DESC LIMIT 1",
        )
        .get(taskId) as { rule: string } | undefined
    )?.rule;
  const lastOpen = () => {
    const spec = harness.sessionSpecs.at(-1);
    const record = spec?.shape.turns === "rolling" ? spec.shape.record : undefined;
    return {
      model: spec?.model,
      level: spec?.thinking.level,
      resume: record?.resume?.backend === "pi" ? record.resume.sessionFile : undefined,
      fresh: record?.fresh === true,
    };
  };
  const hostRow = (facts: WakeFacts) =>
    supervisor.steer.steerInternal(taskId, { facts }, SUPERVISOR_STEER);
  return { ...harness, builderOpen: lastOpen(), rule, lastOpen, hostRow };
}

/** The repair a base-moved row opened, its turn ended with the version waiting again, and rested. */
async function repairedAndRested(harness: Awaited<ReturnType<typeof resting>>) {
  await harness.hostRow(BASE_MOVED);
  await vi.waitFor(() => expect(harness.opened).toHaveLength(2));
  const repair = harness.opened[1];
  if (!repair) throw new Error("no repair conversation opened");
  await vi.waitFor(() => expect(repair.promptCalls).toHaveLength(1));
  await endTurn(repair, harness.taskId, "Brought the branch up to date; nothing changed.");
  const since = harness.tasks.get(harness.taskId)?.idleSince ?? Date.now();
  harness.supervisor.watch.reconcileIdle(since + 1);
  await vi.waitFor(() => expect(restingEnded(harness.tasks, harness.taskId)).toHaveLength(2));
  return repair;
}

describe("a repair of an approved change while its builder rests (INF-10951 part 2)", () => {
  it("opens a fresh conversation at Normal for a host row, serves its work there, and ends once the version waits again", async () => {
    const harness = await resting();
    const { crewmate, supervisor, taskId } = harness;
    expect(harness.builderOpen.model).toEqual(DEEP);
    const builderPrompts = crewmate.promptCalls.length;

    await harness.hostRow(BASE_MOVED);
    await vi.waitFor(() => expect(harness.opened).toHaveLength(2));
    const repair = harness.opened[1];
    if (!repair) throw new Error("no repair conversation opened");
    // Routed as a grounded fix (R6) at Normal, recorded as the task's newest
    // routing, and opened fresh: nothing of the builder's conversation resumes.
    expect(harness.lastOpen()).toMatchObject({ model: NORMAL, fresh: true, resume: undefined });
    expect(harness.rule()).toBe("R6");
    await vi.waitFor(() => expect(repair.promptCalls).toHaveLength(1));
    const first = repair.promptCalls[0] ?? "";
    expect(first).toContain(
      "the captain approved your change, and while it waited to merge your earlier conversation ended.",
    );
    expect(first).toContain(`The captain's merge approval covers version ${APPROVED}`);
    expect(first).toContain(renderWake({ facts: BASE_MOVED }));
    expect(crewmate.promptCalls).toHaveLength(builderPrompts);
    expect(harness.tasks.get(taskId)?.sessionFile).toBe(harness.conversationFile(2));

    // One lane: a second work row while the repair is open goes to it.
    const second: WakeFacts = { ...BASE_MOVED, to: "3333333333333333333333333333333333333333" };
    await harness.hostRow(second);
    await endTurn(repair, taskId, "Brought the branch up to date; nothing changed.");
    const heard = () => [...repair.promptCalls, ...repair.steers.map((steer) => steer.text)];
    await vi.waitFor(() => expect(heard().join("\n")).toContain(renderWake({ facts: second })));
    await endTurn(repair, taskId, "Nothing more to change.");
    expect(harness.opened).toHaveLength(2);
    expect(crewmate.promptCalls).toHaveLength(builderPrompts);

    // Its version waits in the queue again, so at the idle boundary it ends.
    const since = harness.tasks.get(taskId)?.idleSince ?? Date.now();
    supervisor.watch.reconcileIdle(since + 1);
    await vi.waitFor(() => expect(restingEnded(harness.tasks, taskId)).toHaveLength(2));
    expect(repair.dispose).toHaveBeenCalled();
    expect(supervisor.sessions.conversationHeld(taskId)).toBe(false);
    expect(harness.tasks.get(taskId)?.status).toBe("active");
    expect(harness.authorization()).toMatchObject({ status: "standing" });
    supervisor.disposeAll();
  });

  it("sends a kept merge's stop to the task as one repair row, which opens the repair, and tells the first mate once", async () => {
    const harness = await resting();
    const { ops, supervisor, taskId } = harness;
    const ticker = new Ticker({
      now: () => Date.now(),
      timers: { repeat: () => 0, cancel: () => {} },
    });
    supervisor.watch.startWatchdog(ticker);
    // The host's merge queue removes the approved version without merging it.
    harness.forge.inQueue = false;
    vi.setSystemTime((harness.authorization()?.retryAt ?? 0) + 1);
    ticker.tick();
    await vi.waitFor(() =>
      expect(harness.authorization()?.waiting).toMatchObject({ on: "host-removed" }),
    );
    await vi.waitFor(() => expect(harness.opened).toHaveLength(2));
    const repair = harness.opened[1];
    if (!repair) throw new Error("no repair conversation opened");
    expect(harness.lastOpen()).toMatchObject({ model: NORMAL, fresh: true, resume: undefined });
    await vi.waitFor(() => expect(repair.promptCalls).toHaveLength(1));
    const first = repair.promptCalls[0] ?? "";
    expect(first).toContain("Your conversation has restarted: the captain approved your change");
    expect(first).toContain(
      `The captain's kept merge of your approved change stopped: GitHub removed ${APPROVED} from the merge queue of its branch without merging it.`,
    );
    expect(harness.inbox.woken(taskId, `kept-merge-stopped:host-removed:${APPROVED}`)).toBe(true);
    // Read again on the next tick, the same stop sends the task nothing more.
    vi.setSystemTime(Date.now() + 60_000);
    ticker.tick();
    await tick();
    const heard = [...repair.promptCalls, ...repair.steers.map((steer) => steer.text)].join("\n");
    expect(heard.split("kept merge of your approved change stopped")).toHaveLength(2);
    const told = ops.filter((line) => line.includes(keptStopSentNote(APPROVED, "captain")));
    expect(told).toHaveLength(1);
    supervisor.disposeAll();
  });

  it("opens a change its batch sent back at the builder's own level", async () => {
    const harness = await resting();
    await harness.hostRow(SENT_BACK);
    await vi.waitFor(() => expect(harness.opened).toHaveLength(2));
    expect(harness.lastOpen()).toMatchObject({
      model: DEEP,
      level: harness.builderOpen.level,
      fresh: true,
      resume: undefined,
    });
    harness.supervisor.disposeAll();
  });

  it("brings the builder's own conversation back at its level for the captain's words, told of the repair once", async () => {
    const harness = await resting();
    const { supervisor, taskId } = harness;
    await repairedAndRested(harness);
    // The repair's accepted version moved the change past the approved one before it rested.
    const moved = "3333333333333333333333333333333333333333";
    seedDelivery(harness.tasks, taskId, { headSha: moved });

    await supervisor.steer.steerCrewmate(taskId, "Also rename the meter.", "captain", {
      via: CREWMATE_TAB_VIA,
    });
    const builder = () => harness.opened[0];
    await vi.waitFor(() => expect(builder()?.disposed).toBe(false));
    await vi.waitFor(() => expect(builder()?.promptCalls).toHaveLength(1));
    expect(harness.opened).toHaveLength(2);
    expect(harness.lastOpen()).toMatchObject({
      model: DEEP,
      level: harness.builderOpen.level,
      resume: "/tmp/s1.jsonl",
      fresh: false,
    });
    const served = builder()?.promptCalls[0] ?? "";
    expect(served).toContain("a separate repair conversation worked on this task");
    // The wake names the repair's saved transcript and the versions it moved between.
    expect(served).toContain(
      `Its transcript is saved at ${harness.conversationFile(2)}; read only the parts you need.`,
    );
    expect(served).toContain(
      `It moved the change from version ${APPROVED} to ${moved}: read what changed with git log ${APPROVED}..${moved} before you act.`,
    );
    expect(served).toContain("Also rename the meter.");
    expect(harness.tasks.get(taskId)?.sessionFile).toBe("/tmp/s1.jsonl");

    // Told once: the builder's next words carry no second notice.
    const back = builder();
    if (!back) throw new Error("the builder did not come back");
    await endTurn(back, taskId, "Renamed it.");
    await supervisor.steer.steerCrewmate(taskId, "Thanks, and the test too.", "captain", {
      via: CREWMATE_TAB_VIA,
    });
    // The builder may have rested again between the two: what it heard is in its newest session.
    const words = () =>
      [
        ...(builder()?.promptCalls ?? []),
        ...(builder()?.steers.map((steer) => steer.text) ?? []),
      ].find((text) => text.includes("Thanks, and the test too."));
    await vi.waitFor(() => expect(words()).toBeDefined());
    expect(words()).not.toContain("a separate repair conversation");
    supervisor.disposeAll();
  });

  it("brings the builder back on its own level when the repair's model left every level since", async () => {
    let normalHeld = true;
    const harness = await resting({ held: (model) => normalHeld || model.id !== NORMAL.id });
    const { supervisor, taskId } = harness;
    await repairedAndRested(harness);
    const routings = () =>
      (
        harness.db
          .prepare("SELECT COUNT(*) AS n FROM decisions WHERE kind = 'routing' AND task_id = ?")
          .get(taskId) as { n: number }
      ).n;
    const routed = routings();
    // The task's newest routing row is the repair's, whose model no level holds now; the
    // builder's model still holds at its own.
    normalHeld = false;

    await supervisor.steer.steerCrewmate(taskId, "Also rename the meter.", "captain", {
      via: CREWMATE_TAB_VIA,
    });
    const builder = () => harness.opened[0];
    await vi.waitFor(() => expect(builder()?.promptCalls).toHaveLength(1));
    expect(harness.lastOpen()).toMatchObject({
      model: DEEP,
      level: harness.builderOpen.level,
      resume: "/tmp/s1.jsonl",
      fresh: false,
    });
    expect(routings()).toBe(routed);
    supervisor.disposeAll();
  });

  it("routes the builder again when its own model left every level since it rested", async () => {
    let deepHeld = true;
    const harness = await resting({ held: (model) => deepHeld || model.id !== DEEP.id });
    const { supervisor, taskId } = harness;
    await repairedAndRested(harness);
    const routings = () =>
      (
        harness.db
          .prepare("SELECT COUNT(*) AS n FROM decisions WHERE kind = 'routing' AND task_id = ?")
          .get(taskId) as { n: number }
      ).n;
    const routed = routings();
    deepHeld = false;

    await supervisor.steer.steerCrewmate(taskId, "Also rename the meter.", "captain", {
      via: CREWMATE_TAB_VIA,
    });
    const builder = () => harness.opened[0];
    await vi.waitFor(() => expect(builder()?.promptCalls).toHaveLength(1));
    // Normal's model is the only one a level holds now: the builder's conversation resumes on it.
    expect(harness.lastOpen()).toMatchObject({ model: NORMAL, resume: "/tmp/s1.jsonl" });
    expect(routings()).toBe(routed + 1);
    supervisor.disposeAll();
  });

  it("reopens the conversation that worked last, at its own level, for the first mate's words", async () => {
    const harness = await resting();
    const { supervisor, taskId } = harness;
    const ended = await repairedAndRested(harness);

    await supervisor.steer.steerCrewmate(taskId, "Is the queue still holding it?");
    const repair = () => harness.opened[1];
    await vi.waitFor(() => expect(repair()).not.toBe(ended));
    await vi.waitFor(() => expect(repair()?.promptCalls).toHaveLength(1));
    expect(repair()?.promptCalls[0]).toContain("Is the queue still holding it?");
    expect(harness.opened).toHaveLength(2);
    expect(harness.lastOpen()).toMatchObject({
      model: NORMAL,
      resume: harness.conversationFile(2),
      fresh: false,
    });
    expect(harness.opened[0]?.disposed).toBe(true);
    supervisor.disposeAll();
  });

  it("reopens a repair let go before it finished at its own level, opening nothing new", async () => {
    const harness = await resting();
    const { supervisor, taskId } = harness;
    await harness.hostRow(BASE_MOVED);
    await vi.waitFor(() => expect(harness.opened).toHaveLength(2));
    const first = harness.opened[1];
    if (!first) throw new Error("no repair conversation opened");
    await vi.waitFor(() => expect(first.promptCalls).toHaveLength(1));
    // Its commit is not pushed yet, so it does not rest: it is let go as a move lets a conversation go.
    seedDelivery(harness.tasks, taskId, {
      unpushed: { pushed: APPROVED, head: "rebased0005", commits: ["rebased0005"] },
    });
    await endTurn(first, taskId, "Halfway through the rebase.");
    expect(restingEnded(harness.tasks, taskId)).toHaveLength(1);
    const repairOpen = harness.lastOpen();
    expect(await supervisor.sessions.releaseConversation(taskId)).toBe(true);
    await tick();
    const opens = harness.sessionSpecs.length;

    const again: WakeFacts = { ...BASE_MOVED, to: "4444444444444444444444444444444444444444" };
    await harness.hostRow(again);
    const repair = () => harness.opened[1];
    await vi.waitFor(() => expect(harness.sessionSpecs).toHaveLength(opens + 1));
    const heard = () =>
      repair()?.promptCalls.find((text) => text.includes(renderWake({ facts: again })));
    await vi.waitFor(() => expect(heard()).toBeDefined());
    expect(heard()).not.toContain("Your conversation has restarted");
    expect(harness.opened).toHaveLength(2);
    expect(harness.lastOpen()).toMatchObject({
      model: NORMAL,
      level: repairOpen.level,
      resume: harness.conversationFile(2),
      fresh: false,
    });
    expect(harness.opened[0]?.disposed).toBe(true);
    supervisor.disposeAll();
  });
});
