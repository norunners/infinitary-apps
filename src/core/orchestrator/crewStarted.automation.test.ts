/**
 * INF-7712 part 1, the plan the captain approved: "A task an automation
 * leads to raises no outcome card and never waits for your Done." Each case
 * drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts) and reads the brief its crewmate got, the
 * cards and the record.
 */
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { openInMemoryDatabase } from "../storage/db";
import { InboxStore } from "../storage/inboxStore";
import { ScheduleStore } from "../storage/scheduleStore";
import { seedTask } from "../tasks/seedTask";
import type { SavedOrigin } from "../tasks/taskOrigin";
import { CrewBrief } from "./crewBrief";
import { CrewSessions } from "./crewSessions";
import { FLEET_STARTED_ANSWER_WORDS, FLEET_STARTED_OPERATION_WORDS } from "./crewStartedWords";
import type { SpawnIntent } from "./intentBrief";
import { Scheduler } from "./scheduler";

fakeCrewTimersEachTest();

const RUN: SavedOrigin = {
  kind: "automation",
  ruleId: "r-intake",
  name: "Outside intake",
  run: 41,
};
const answer = (text: string): SpawnIntent => ({
  ...intentOf(text),
  constraints: [{ kind: "read-only" }],
});

describe("work an automation leads to", () => {
  it("gets the crew-started answer shape, unless the first mate keeps it the captain's", async () => {
    for (const internalStep of [undefined, false] as const) {
      const crewmate = fakeCrewmate();
      const { supervisor, tasks } = setup(crewmate);
      const { taskId } = await supervisor.intake.commission({
        title: "Draft issue #133's thank-you",
        intent: answer("draft issue #133's thank-you"),
        origin: RUN,
        ...(internalStep === false ? { shape: { internal_step: false } } : {}),
      });
      await tick();
      const brief = crewmate.promptCalls[0] ?? "";
      if (internalStep === false) {
        expect(tasks.get(taskId)?.shape?.internal_step).toBeUndefined();
        expect(brief).toContain("it lands as one card");
        expect(brief).not.toContain(FLEET_STARTED_ANSWER_WORDS);
      } else {
        expect(tasks.get(taskId)?.shape?.internal_step).toBe(true);
        expect(brief).toContain(FLEET_STARTED_ANSWER_WORDS);
        expect(brief).not.toContain("it lands as one card");
      }
    }
  });

  it("hands its report to the first mate as a step's answer, where work the captain asked for keeps it", async () => {
    const handed = "Your internal step's report is handed to the first mate";
    const receiptFor = async (origin: SavedOrigin | undefined) => {
      const crewmate = fakeCrewmate();
      const { supervisor, specs } = setup(crewmate);
      await supervisor.intake.commission({
        title: "Draft issue #133's thank-you",
        intent: answer("draft issue #133's thank-you"),
        ...(origin ? { origin } : {}),
      });
      await tick();
      return specs[0]?.onReport?.("The thank-you is drafted for the send task.") ?? "";
    };
    expect(await receiptFor(RUN)).toContain(handed);
    expect(await receiptFor(undefined)).not.toContain(handed);
  });

  // INF-8353's fix, part 1: the first mate filed a round's waiting task from
  // a runbook's generic words once a compaction dropped the rule's prompt, so
  // a report on work a rule's run led to points to that rule.
  it("reports to the first mate with a pointer to the rule its run came from", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, ledger, ops } = setup(crewmate);
    const scheduler = new Scheduler({
      store: new ScheduleStore(openInMemoryDatabase()),
      notify: () => {},
      broadcastEvent: () => {},
    });
    const rule = scheduler.create(
      { kind: "daily", hour: 9, minute: 0, timeZone: "America/Los_Angeles" },
      "Start one outside intake round and file each waiting task on request.",
      true,
      "Outside intake",
    );
    supervisor.bindRuleNotes(scheduler);
    const { taskId } = await supervisor.intake.commission({
      title: "Read the round's new issues",
      intent: answer("read the round's new issues"),
      origin: { kind: "automation", ruleId: rule.id, name: "Outside intake", run: 41 },
    });
    await tick();
    await reportTurn(crewmate, taskId, "Drafted two replies for the send task.");
    const heard = [...ledger, ...ops].join("\n");
    expect(heard).toContain("Drafted two replies for the send task.");
    expect(heard).toContain(
      `This task's work came from a run of the automation "Outside intake" (rule ${rule.id}).`,
    );
  });

  it("replays an intake round: its sends close with no card, and the next starts with no Done", async () => {
    // Nov 29: send and thank-you tasks filed from a round's report each ended
    // on a note the captain had to press Done on; here the second send waits
    // on the first. The controls: a send the captain asked for, and the
    // round's briefing the first mate keeps the captain's.
    const sender = fakeCrewmate();
    const thanker = fakeCrewmate();
    const asked = fakeCrewmate();
    const briefer = fakeCrewmate();
    const { supervisor, tasks, cards, specs } = setup(sender, {
      crewmates: [thanker, asked, briefer],
    });
    seedTask(tasks, { id: "round", title: "Outside intake round", status: "completed" });
    tasks.capture.saveOrigin("round", RUN);
    const fromReport: SavedOrigin = { kind: "report", taskId: "round" };
    const send = await supervisor.intake.commission({
      title: "Send the drafted replies",
      intent: answer("send the drafted replies"),
      origin: fromReport,
    });
    const thanks = await supervisor.intake.commission({
      title: "Thank the round's reporters",
      intent: answer("thank the round's reporters"),
      origin: fromReport,
      blockedBy: [send.taskId],
    });
    await tick();
    for (const { taskId } of [send, thanks]) {
      expect(tasks.get(taskId)?.shape?.internal_step).toBe(true);
      expect(tasks.capture.automationRun(taskId)).toEqual(RUN);
    }
    expect(tasks.get(thanks.taskId)?.status).toBe("open");
    await reportTurn(sender, send.taskId, "Posted the three picked replies.");
    expect(cards().filter((card) => card.taskId === send.taskId)).toEqual([]);
    const sendKey = tasks.get(send.taskId)?.key ?? send.taskId;
    expect((await supervisor.settling.done.close(sendKey, { why: "answered" })).ok).toBe(true);
    await tick();
    expect(tasks.get(send.taskId)).toMatchObject({ status: "done", closedReason: "answered" });
    expect(cards().filter((card) => card.taskId === send.taskId)).toEqual([]);
    // The thank-you starts on its own once the send it waits on closes.
    expect(tasks.get(thanks.taskId)?.status).toBe("active");
    expect(thanker.promptCalls[0] ?? "").toContain(FLEET_STARTED_ANSWER_WORDS);

    // Each control keeps its answer on the captain's stack, and the first
    // mate cannot close it past them.
    for (const control of [
      { crewmate: asked, title: "Send the replies I picked" },
      {
        crewmate: briefer,
        title: "Brief the captain on the round",
        origin: fromReport,
        shape: { internal_step: false },
      },
    ]) {
      const { crewmate, title, ...keptTheirs } = control;
      const theirs = await supervisor.intake.commission({
        title,
        intent: answer(title.toLowerCase()),
        ...keptTheirs,
      });
      await tick();
      expect(tasks.get(theirs.taskId)?.shape?.internal_step).toBeUndefined();
      expect(tasks.capture.automationRun(theirs.taskId)).toEqual(
        keptTheirs.origin ? RUN : undefined,
      );
      expect(crewmate.promptCalls[0] ?? "").toContain("it lands as one card");
      const outcome = `${title}: done`;
      await specs
        .find((spec) => spec.taskId === theirs.taskId)
        ?.onCard?.({
          id: "outcome",
          title: outcome,
          body: "<p>I finished what you asked for.</p>",
          actions: [],
        });
      await reportTurn(crewmate, theirs.taskId, "Finished.");
      expect(
        cards()
          .filter((card) => card.taskId === theirs.taskId)
          .map((card) => card.title),
      ).toEqual([outcome]);
      const theirKey = tasks.get(theirs.taskId)?.key ?? theirs.taskId;
      const refused = await supervisor.settling.done.close(theirKey, { why: "answered" });
      expect(refused.ok).toBe(false);
      expect(JSON.stringify(refused)).toContain("still up for the captain to read");
      expect(tasks.get(theirs.taskId)?.status).not.toBe("done");
    }
  });

  it("is marked when filed from a word-less report of a task an automation leads to", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, tasks } = setup(crewmate);
    seedTask(tasks, { id: "round", title: "Outside intake round", status: "completed" });
    tasks.capture.saveOrigin("round", RUN);
    const filed = async (origin: SavedOrigin) =>
      tasks.get(
        (
          await supervisor.intake.commission({
            title: "Send the drafted replies",
            intent: intentOf("send the drafted replies"),
            origin,
            startAfter: { at: Date.now() + 3_600_000 },
          })
        ).taskId,
      );
    const fromReport = await filed({ kind: "report", taskId: "round" });
    expect(fromReport?.shape?.internal_step).toBe(true);
    expect(tasks.capture.automationRun(fromReport?.id ?? "")).toEqual(RUN);
    const words = { text: "send them today", at: Date.now() };
    expect(
      (await filed({ kind: "report", taskId: "round", words }))?.shape?.internal_step,
    ).toBeUndefined();
  });

  it("carries its automation to a follow-up its crewmate files, never to the captain's own filing", () => {
    const crewmate = fakeCrewmate();
    const { tasks } = setup(crewmate);
    seedTask(tasks, { id: "round", title: "Outside intake round", status: "idle" });
    seedTask(tasks, { id: "asked", title: "Fix the meter", status: "idle" });
    tasks.capture.saveOrigin("round", RUN);
    const follow = (originId: string, actor: "crewmate" | "captain") =>
      tasks.fileFollowup({
        id: `f-${originId}-${actor}`,
        originId,
        title: "Thank issue #133's reporter",
        goal: "The reporter hears how it ended.",
        why: "The fix shipped.",
        prompt: "Thank the reporter.",
        actor,
      }).record;

    const carried = follow("round", "crewmate");
    expect(tasks.capture.savedOrigin(carried.id)).toEqual(RUN);
    expect(carried.shape?.internal_step).toBe(true);
    expect(tasks.capture.originAbout(carried.id)).toMatchObject({
      kind: "automation",
      name: "Outside intake",
      through: 0,
    });

    // A Build row the captain chose is theirs, and keeps the run it came from.
    const chosen = follow("round", "captain");
    expect(tasks.capture.savedOrigin(chosen.id)).toBeUndefined();
    expect(chosen.shape?.internal_step).toBeUndefined();
    expect(tasks.capture.automationRun(chosen.id)).toEqual(RUN);

    // Work a crewmate of that captain-chosen row, or of a program's part,
    // files leads back to the run they keep: the crew's own.
    const thanks = follow(chosen.id, "crewmate");
    expect(thanks.shape?.internal_step).toBe(true);
    expect(tasks.capture.savedOrigin(thanks.id)).toEqual(RUN);
    seedTask(tasks, {
      id: "part",
      title: "Cap one renderer",
      status: "running",
      parentId: carried.id,
      shape: {
        kind: "unclear",
        kind_source: "none",
        internal_step: true,
        program_part: { call: 0, hash: "h", label: "Cap one renderer" },
      },
    });
    const fromPart = follow("part", "crewmate");
    expect(fromPart.shape?.internal_step).toBe(true);
    expect(tasks.capture.savedOrigin(fromPart.id)).toEqual(RUN);

    const fromAsked = follow("asked", "crewmate");
    expect(tasks.capture.savedOrigin(fromAsked.id)).toBeUndefined();
    expect(fromAsked.shape ?? undefined).toBeUndefined();
    expect(tasks.capture.automationRun(fromAsked.id)).toBeUndefined();
  });

  it("is the captain's answer again once they press its Start", async () => {
    const crewmate = fakeCrewmate();
    // What the mark was while the start was routed, before its crewmate was claimed.
    const routing: (boolean | undefined)[] = [];
    let watched = "";
    const { supervisor, tasks } = setup(crewmate, {
      routedModel: { provider: "fm-mock", id: "mock-1" },
      onRouteDecide: ({ taskId }) => {
        if (taskId === watched) routing.push(tasks.get(taskId)?.shape?.internal_step);
      },
    });
    // And while its brief was being prepared, before it reached the inbox.
    const briefing: (boolean | undefined)[] = [];
    const mintBrief = CrewBrief.prototype.mintBrief;
    const mint = vi.spyOn(CrewBrief.prototype, "mintBrief").mockImplementation(function (
      this: CrewBrief,
      ...args
    ) {
      if (args[0] === watched) briefing.push(tasks.get(args[0])?.shape?.internal_step);
      return mintBrief.apply(this, args);
    });
    const { taskId } = await supervisor.intake.commission({
      title: "Post the round's replies",
      intent: answer("post the round's replies"),
      origin: RUN,
      startAfter: { at: Date.now() + 3_600_000 },
    });
    expect(tasks.get(taskId)?.shape?.internal_step).toBe(true);
    watched = taskId;
    await supervisor.starts.startQueuedNow(taskId, { audience: "captain" });
    await tick();
    // A start still waiting on routing or room keeps the crew's answer.
    mint.mockRestore();
    expect(routing).toEqual([true]);
    expect(briefing).toEqual([true]);
    expect(tasks.get(taskId)?.shape?.internal_step).toBeUndefined();
    expect(tasks.capture.automationRun(taskId)).toEqual(RUN);
    expect(crewmate.promptCalls[0] ?? "").toContain("it lands as one card");
  });

  it("stays the crew's while the captain's Start reaches no crewmate, and is theirs when a later start does", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, tasks } = setup(crewmate);
    const { taskId } = await supervisor.intake.commission({
      title: "Post the round's replies",
      intent: answer("post the round's replies"),
      origin: RUN,
      startAfter: { at: Date.now() + 3_600_000 },
    });
    // The brief fails after the claim, as a lost preparation does.
    const mint = vi
      .spyOn(CrewBrief.prototype, "mintBrief")
      .mockRejectedValueOnce(new Error("The preparation was lost."));
    await supervisor.starts.startQueuedNow(taskId, { audience: "captain" }).catch(() => "");
    await tick();
    expect(mint).toHaveBeenCalledTimes(1);
    expect(tasks.get(taskId)?.status).toBe("open");
    expect(tasks.get(taskId)?.shape?.internal_step).toBe(true);
    expect(crewmate.promptCalls).toHaveLength(0);
    // The next start, the first mate's own, carries the captain's Start to the brief.
    await supervisor.starts.startQueuedNow(taskId);
    await tick();
    mint.mockRestore();
    expect(tasks.get(taskId)?.shape?.internal_step).toBeUndefined();
    expect(crewmate.promptCalls[0] ?? "").toContain("it lands as one card");
  });

  it("keeps the row and its brief agreeing on whose answer it is", async () => {
    // The first mate tries to mark it itself while the captain's Start prepares its brief.
    const crewmate = fakeCrewmate();
    const { supervisor, tasks } = setup(crewmate);
    const { taskId } = await supervisor.intake.commission({
      title: "Post the round's replies",
      intent: answer("post the round's replies"),
      origin: RUN,
      startAfter: { at: Date.now() + 3_600_000 },
    });
    const remarks: string[] = [];
    const mintBrief = CrewBrief.prototype.mintBrief;
    const mint = vi.spyOn(CrewBrief.prototype, "mintBrief").mockImplementation(function (
      this: CrewBrief,
      ...args
    ) {
      try {
        tasks.updateFields(taskId, { internalStep: true }, "firstmate");
        remarks.push("taken");
      } catch (refused) {
        remarks.push(String(refused));
      }
      return mintBrief.apply(this, args);
    });
    await supervisor.starts.startQueuedNow(taskId, { audience: "captain" });
    await tick();
    mint.mockRestore();
    expect(remarks).toEqual([expect.stringContaining("open work that has not started")]);
    expect(tasks.get(taskId)?.shape?.internal_step).toBeUndefined();
    expect(crewmate.promptCalls[0] ?? "").toContain("it lands as one card");

    // The brief's inbox row fails to write: the start fails as any brief
    // failure does, the mark stays, and the next start carries the
    // captain's Start to a brief worded for them.
    const second = fakeCrewmate();
    const failing = setup(second);
    const { taskId: sendId } = await failing.supervisor.intake.commission({
      title: "Thank the round's reporters",
      intent: answer("thank the round's reporters"),
      origin: RUN,
      startAfter: { at: Date.now() + 3_600_000 },
    });
    const enqueue = InboxStore.prototype.enqueue;
    const insert = vi.spyOn(InboxStore.prototype, "enqueue").mockImplementation(function (
      this: InboxStore,
      ...args
    ) {
      if (args[0] === sendId) throw new Error("The database is busy.");
      return enqueue.apply(this, args);
    });
    await failing.supervisor.starts.startQueuedNow(sendId, { audience: "captain" }).catch(() => "");
    await tick();
    insert.mockRestore();
    expect(failing.tasks.get(sendId)?.status).toBe("open");
    expect(failing.tasks.get(sendId)?.shape?.internal_step).toBe(true);
    expect(second.promptCalls).toHaveLength(0);
    await failing.supervisor.starts.startQueuedNow(sendId);
    await tick();
    expect(failing.tasks.get(sendId)?.status).toBe("active");
    expect(failing.tasks.get(sendId)?.shape?.internal_step).toBeUndefined();
    expect(second.promptCalls[0] ?? "").toContain("it lands as one card");

    // The start fails before its working copy and session, as a project
    // check that rejects does: the next start still carries the captain's Start.
    const third = fakeCrewmate();
    const early = setup(third);
    const { taskId: sortId } = await early.supervisor.intake.commission({
      title: "Sort the round's reports",
      intent: answer("sort the round's reports"),
      origin: RUN,
      startAfter: { at: Date.now() + 3_600_000 },
    });
    const name = vi.spyOn(CrewSessions.prototype, "nameCrewmate").mockImplementationOnce(() => {
      throw new Error("The project could not be read.");
    });
    await early.supervisor.starts.startQueuedNow(sortId, { audience: "captain" }).catch(() => "");
    await tick();
    name.mockRestore();
    expect(early.tasks.get(sortId)?.shape?.internal_step).toBe(true);
    expect(third.promptCalls).toHaveLength(0);
    await early.supervisor.starts.startQueuedNow(sortId);
    await tick();
    expect(early.tasks.get(sortId)?.shape?.internal_step).toBeUndefined();
    expect(third.promptCalls[0] ?? "").toContain("it lands as one card");
  });

  it("carries its run and whose mark it is to the task Start again files", async () => {
    for (const audience of ["captain", "tool"] as const) {
      const crewmate = fakeCrewmate();
      const { supervisor, tasks } = setup(crewmate);
      const { taskId } = await supervisor.intake.commission({
        title: "Post the round's replies",
        intent: answer("post the round's replies"),
        origin: RUN,
        startAfter: { at: Date.now() + 3_600_000 },
      });
      tasks.close(taskId, { status: "dropped", reason: "cancelled", actor: "captain" });
      const again = supervisor.starts.startAgain(taskId, audience);
      if (!again.ok) throw new Error(again.text);
      await again.started;
      await tick();
      const fresh = tasks.get(again.task.id);
      expect(tasks.capture.automationRun(again.task.id)).toEqual(RUN);
      expect(tasks.capture.automationStart(again.task.id)).toMatchObject({ run: 41 });
      // A task an existing one closed into keeps its own provenance and mark.
      seedTask(tasks, { id: `carrier-${audience}`, title: "Carry the rest", status: "queued" });
      tasks.graph.link(again.task.id, `carrier-${audience}`, "replaced-by", "firstmate");
      expect(tasks.capture.automationRun(`carrier-${audience}`)).toBeUndefined();
      expect(tasks.capture.hostMarked(`carrier-${audience}`)).toBe(false);
      if (audience === "captain") {
        expect(fresh?.shape?.internal_step).toBeUndefined();
        expect(crewmate.promptCalls[0] ?? "").toContain("it lands as one card");
      } else {
        expect(fresh?.shape?.internal_step).toBe(true);
        expect(crewmate.promptCalls[0] ?? "").toContain(FLEET_STARTED_ANSWER_WORDS);
      }
    }
  });

  it("stays the crew's when the captain's Start is refused, or the first mate declared it a step", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, tasks } = setup(crewmate);
    seedTask(tasks, { id: "round", title: "Outside intake round", status: "running" });
    const waiting = await supervisor.intake.commission({
      title: "Post the round's replies",
      intent: answer("post the round's replies"),
      origin: RUN,
      blockedBy: ["round"],
    });
    expect(tasks.get(waiting.taskId)?.shape?.internal_step).toBe(true);
    expect(await supervisor.starts.startQueuedNow(waiting.taskId, { audience: "captain" })).toMatch(
      /round/i,
    );
    expect(tasks.get(waiting.taskId)?.shape?.internal_step).toBe(true);

    const declared = await supervisor.intake.commission({
      title: "Sort the round's reports",
      intent: answer("sort the round's reports"),
      origin: RUN,
      shape: { internal_step: true },
      startAfter: { at: Date.now() + 3_600_000 },
    });
    await supervisor.starts.startQueuedNow(declared.taskId, { audience: "captain" });
    await tick();
    expect(tasks.get(declared.taskId)?.shape?.internal_step).toBe(true);
    expect(crewmate.promptCalls[0] ?? "").toContain(FLEET_STARTED_ANSWER_WORDS);

    // The host marked it, then the first mate marked it itself: its own
    // declaration, which the captain's Start keeps.
    const edited = await supervisor.intake.commission({
      title: "Thank the round's reporters",
      intent: answer("thank the round's reporters"),
      origin: RUN,
      startAfter: { at: Date.now() + 3_600_000 },
    });
    tasks.updateFields(edited.taskId, { internalStep: true }, "firstmate");
    await supervisor.starts.startQueuedNow(edited.taskId, { audience: "captain" });
    await tick();
    expect(tasks.get(edited.taskId)?.shape?.internal_step).toBe(true);
    expect(crewmate.promptCalls[1] ?? "").toContain(FLEET_STARTED_ANSWER_WORDS);
  });
});

// INF-10301, the captain: "why i started seeing this kind of cards which are
// useless?" - a fetch step the first mate started put up an outcome note that
// waited for their Got it.
describe("an operation the crew started", () => {
  it("reports its effect to the first mate with no outcome note, where the captain's own keeps it", async () => {
    const captainNote = "Show what took effect on a factual note with no settle action";
    for (const internalStep of [true, false]) {
      const crewmate = fakeCrewmate();
      const { supervisor } = setup(crewmate);
      await supervisor.intake.commission({
        title: "Fetch PR #333's head into the local repository",
        intent: { ...intentOf("fetch PR #333's head"), constraints: [{ kind: "operation" }] },
        ...(internalStep ? { shape: { internal_step: true } } : {}),
      });
      await tick();
      const brief = crewmate.promptCalls[0] ?? "";
      expect(brief).toContain("Operation shape: the effect is the deliverable.");
      expect(brief.includes(FLEET_STARTED_OPERATION_WORDS)).toBe(internalStep);
      expect(brief.includes(captainNote)).toBe(!internalStep);
    }
  });
});
