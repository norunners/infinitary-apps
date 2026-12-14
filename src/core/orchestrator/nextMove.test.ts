/**
 * The next-move check (`NextMove`; docs/report-sort.md, "The next-move
 * check"), INF-3846 piece 2: the captain's ask to find why a workstream
 * paused half way and broke continuity, and to avoid it by design. Every
 * open part of begun work is moving, waiting on the captain with a card up,
 * or stopped by the captain; otherwise the first mate is told once, and if
 * the part still stands after its turn the captain gets one card.
 * Each case drives a real CrewSupervisor through the crew harness on seeded
 * tasks and reads what the first mate was served, the cards and the record.
 */

import type { PutOffUntil } from "@shared/putOff";
import { describe, expect, it } from "vitest";
import { fakeCrewmate, fakeCrewTimersEachTest, intentOf } from "../../../tests/helpers/crewHarness";
import {
  failTurn,
  idleLadderHarness,
  minutes,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TIMELINE_CAP } from "../tasks/timelineCompaction";
import { STALL_WAKE_MS } from "./idleLadder";
import { nextMoveCardId, nextMoveCardTitle } from "./nextMove";

fakeCrewTimersEachTest();

describe("the next-move check (INF-3846 piece 2)", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  function harness(firstmate: "live" | "paused" = "live") {
    const crewmate = fakeCrewmate();
    const h = wakesThroughInbox(clockedSetup(crewmate), firstmate);
    const start = clock.now;
    const at = async (ms: number) => {
      clock.now = start + ms;
      h.supervisor.watch.reconcileIdle(clock.now);
      await settle();
    };
    const told = (taskId: string) =>
      h.ops.filter((line) => line.includes(`"${h.tasks.get(taskId)?.title}" is begun work`));
    const card = (taskId: string) => h.cards().find((shown) => shown.id === nextMoveCardId(taskId));
    return { ...h, crewmate, start, at, told, card };
  }

  /**
   * The workstream the captain named: a main task whose first part started,
   * and a second part filed on request that nothing will ever start.
   */
  function workstream(h: ReturnType<typeof harness>) {
    const main = seedTask(h.tasks, {
      id: "secrets-main",
      title: "Move secrets behind one owner",
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    seedTask(h.tasks, {
      id: "secrets-1",
      title: "Add the secrets owner",
      parentId: main.id,
      status: "running",
      createdAt: h.start,
    });
    const part = seedTask(h.tasks, {
      id: "secrets-2",
      title: "Read secrets through the owner",
      parentId: main.id,
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    return { main, part };
  }

  /**
   * A first mate card about the task with a plain choice and a Not until
   * choice (INF-3846 piece 3), and the captain's click on Not until.
   */
  function putOff(h: ReturnType<typeof harness>, taskId: string, until: PutOffUntil): string {
    const asked = h.supervisor.cards.addFirstmateCard({
      taskId,
      title: `Go on with ${h.tasks.get(taskId)?.title}?`,
      body: "<p>It can wait for its moment.</p>",
      actions: [
        { id: "wait", label: "Leave it waiting", default: true },
        { id: "later", label: "Not until then", until },
      ],
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    h.supervisor.cardActions.act(asked, "later");
    return asked;
  }

  it("tells the first mate once after the settle time, then shows the captain one card, which comes down when the part starts", async () => {
    const h = harness();
    const { main, part } = workstream(h);
    await h.at(STALL_WAKE_MS - minutes(1));
    expect(h.told(part.id)).toEqual([]);
    await h.at(STALL_WAKE_MS);
    expect(h.told(part.id)).toHaveLength(1);
    expect(h.told(part.id)[0]).toContain(
      `it is a part of ${main.key} "Move secrets behind one owner", where work has started`,
    );
    expect(h.sorts.filter((row) => row.taskId === part.id).map((row) => row.rule)).toEqual([
      "next-move-wake",
    ]);
    // Only the part stands: the main task is read through its parts, and the
    // started part is the ladder's own.
    expect(h.ops.filter((line) => line.includes("is begun work"))).toHaveLength(1);
    // The first mate's turn handled the news and left it standing.
    await h.at(STALL_WAKE_MS + minutes(1));
    expect(h.card(part.id)?.title).toBe(nextMoveCardTitle("Read secrets through the owner"));
    expect(h.card(part.id)?.actions?.map((action) => action.label)).toEqual([
      "Start it",
      "Leave it",
    ]);
    for (const later of [30, 120, 600]) await h.at(minutes(later));
    expect(h.told(part.id)).toHaveLength(1);
    expect(h.cards().filter((shown) => shown.id === nextMoveCardId(part.id))).toHaveLength(1);
    expect(h.sorts.filter((row) => row.taskId === part.id).map((row) => row.rule)).toEqual([
      "next-move-wake",
      "next-move-card",
    ]);
    h.supervisor.cardActions.act(nextMoveCardId(part.id), "start");
    await settle();
    expect(h.tasks.get(part.id)?.status).toBe("active");
    await h.at(minutes(601));
    expect(h.card(part.id)).toBeUndefined();
  });

  it("raises no card while the first mate has not finished a turn on the news", async () => {
    const h = harness("paused");
    const { part } = workstream(h);
    for (const later of [10, 20, 60, 600]) await h.at(minutes(later));
    expect(h.told(part.id)).toHaveLength(1);
    expect(h.card(part.id)).toBeUndefined();
  });

  it("takes the card down when the first mate gives the part a next move", async () => {
    const h = harness();
    const { part } = workstream(h);
    await h.at(STALL_WAKE_MS);
    await h.at(STALL_WAKE_MS + minutes(1));
    expect(h.card(part.id)).toBeDefined();
    h.tasks.starts.declareCaptainStop(part.id, "firstmate");
    await h.at(STALL_WAKE_MS + minutes(2));
    expect(h.card(part.id)).toBeUndefined();
  });

  it("does not bring the card back once the captain chose Leave it in the same stay", async () => {
    const h = harness();
    const { part } = workstream(h);
    await h.at(STALL_WAKE_MS);
    await h.at(STALL_WAKE_MS + minutes(1));
    h.supervisor.cardActions.act(nextMoveCardId(part.id), "leave");
    await settle();
    for (const later of [30, 120, 600]) await h.at(minutes(later));
    expect(h.card(part.id)).toBeUndefined();
    expect(h.told(part.id)).toHaveLength(1);
  });

  /**
   * #1110: a long task's reports, which timeline compaction never folds,
   * past the cap, so every other line is folded in the write that adds it.
   */
  function longTask(h: ReturnType<typeof harness>, id: string, title: string) {
    seedTask(h.tasks, { id, title, status: "idle", createdAt: h.start });
    for (let index = 0; index <= TIMELINE_CAP; index += 1)
      h.tasks.turns.recordReport(id, {
        text: `Still watching the nightly run: pass ${index + 1} is green.`,
      });
  }

  // #1110: the card came back every minute after Leave it once the task's
  // timeline passed the cap, because compaction folded its raised line.
  it("does not bring the card back after Leave it on started work whose timeline is past the compaction cap", async () => {
    const h = harness();
    longTask(h, "long", "Watch the nightly build");
    h.supervisor.hostOps.moveToBacklog("long", { actor: "firstmate", via: "tool", decision: null });
    await settle();
    await h.at(STALL_WAKE_MS);
    await h.at(STALL_WAKE_MS + minutes(1));
    expect(h.card("long")).toBeDefined();
    h.supervisor.cardActions.act(nextMoveCardId("long"), "leave");
    await settle();
    for (let minute = 2; minute <= 30; minute += 1) await h.at(STALL_WAKE_MS + minutes(minute));
    expect(h.card("long")).toBeUndefined();
    expect(h.sorts.filter((row) => row.taskId === "long").map((row) => row.rule)).toEqual([
      "next-move-wake",
      "next-move-card",
    ]);
  });

  // #1110: past the cap, compaction folded the captain's own move to the
  // backlog, so their stop read as none and the wake and card came.
  it("keeps the captain's own move to the backlog as their stop on started work whose timeline is past the compaction cap", async () => {
    const h = harness();
    longTask(h, "parked", "Watch the nightly build");
    h.supervisor.hostOps.moveToBacklog("parked", { actor: "captain", via: "tool", decision: null });
    await settle();
    for (const later of [10, 11, 30, 120]) await h.at(minutes(later));
    expect(h.tasks.starts.stoppedByCaptain(h.tasks.get("parked") as TaskRecord)).toBe(true);
    expect(h.told("parked")).toEqual([]);
    expect(h.card("parked")).toBeUndefined();
  });

  it("counts a part as begun when started work waits on it", async () => {
    const h = harness();
    const blocker = seedTask(h.tasks, {
      id: "owner-first",
      title: "Settle the owner's shape",
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    const waiter = seedTask(h.tasks, {
      id: "waiter",
      title: "Migrate the callers",
      status: "running",
      createdAt: h.start,
    });
    h.tasks.graph.link(blocker.id, waiter.id, "blocks", "firstmate");
    await h.at(STALL_WAKE_MS);
    expect(h.told(blocker.id)).toHaveLength(1);
    expect(h.told(blocker.id)[0]).toContain(
      `started work waits on it: ${waiter.key} "Migrate the callers"`,
    );
  });

  it("tells the first mate about started work it moved to the backlog, and nothing about the captain's own move", async () => {
    const h = harness();
    for (const [id, actor] of [
      ["parked-by-firstmate", "firstmate"],
      ["parked-by-captain", "captain"],
    ] as const) {
      seedTask(h.tasks, { id, title: `Parked by ${actor}`, status: "idle", createdAt: h.start });
      h.supervisor.hostOps.moveToBacklog(id, { actor, via: "tool", decision: null });
    }
    await settle();
    await h.at(STALL_WAKE_MS);
    expect(h.told("parked-by-firstmate")).toHaveLength(1);
    expect(h.told("parked-by-firstmate")[0]).toContain("is begun work (it started before)");
    expect(h.told("parked-by-captain")).toEqual([]);
  });

  it("leaves alone a part the captain stopped, and a part under a main task the captain stopped", async () => {
    const h = harness();
    const { part } = workstream(h);
    const stopped = h.tasks.starts.declareCaptainStop(part.id, "firstmate");
    expect(stopped).toEqual({ ok: true, changed: true });
    await h.at(STALL_WAKE_MS);
    expect(h.told(part.id)).toEqual([]);

    const other = harness();
    const second = workstream(other);
    // Stopping the main task stops its unstarted parts too.
    expect(other.tasks.starts.declareCaptainStop(second.main.id, "firstmate").ok).toBe(true);
    await other.at(STALL_WAKE_MS);
    expect(other.told(second.part.id)).toEqual([]);
  });

  // The review of this change: a failed start and an edit of the start
  // policy are lines that stop or start a part too.
  it("begins a new stay when a start fails and puts the part back on request", async () => {
    const h = harness();
    const { part } = workstream(h);
    await h.at(STALL_WAKE_MS);
    await h.at(STALL_WAKE_MS + minutes(1));
    h.supervisor.cardActions.act(nextMoveCardId(part.id), "leave");
    await settle();
    h.tasks.starts.claimForDispatch(part.id);
    await h.at(minutes(20));
    h.tasks.starts.returnStart(part.id, { kind: "failed", reason: "no account served it" });
    await h.at(minutes(20) + STALL_WAKE_MS - minutes(1));
    expect(h.told(part.id)).toHaveLength(1);
    await h.at(minutes(20) + STALL_WAKE_MS);
    expect(h.told(part.id)).toHaveLength(2);
    await h.at(minutes(21) + STALL_WAKE_MS);
    expect(h.card(part.id)).toBeDefined();
  });

  it("ends the captain's stop when a later edit sets the start policy again", async () => {
    const h = harness();
    const { part } = workstream(h);
    h.tasks.starts.declareCaptainStop(part.id, "firstmate");
    expect(h.tasks.starts.stoppedByCaptain(h.tasks.get(part.id) ?? part)).toBe(true);
    await h.at(minutes(1));
    h.tasks.updateFields(part.id, { startPolicy: "when-ready" }, "firstmate");
    await h.at(minutes(2));
    h.tasks.updateFields(part.id, { startPolicy: "on-request" }, "firstmate");
    expect(h.tasks.starts.stoppedByCaptain(h.tasks.get(part.id) ?? part)).toBe(false);
    await h.at(minutes(2) + STALL_WAKE_MS);
    expect(h.told(part.id)).toHaveLength(1);
  });

  // The captain's answer on the review: work they stopped is no reason for begun-ness.
  it("counts no work the captain stopped as the reason a part is begun, as a waiter or as a sibling", async () => {
    const h = harness();
    const blocker = seedTask(h.tasks, {
      id: "owner-first",
      title: "Settle the owner's shape",
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    seedTask(h.tasks, {
      id: "waiter",
      title: "Migrate the callers",
      status: "idle",
      createdAt: h.start,
    });
    h.tasks.graph.link(blocker.id, "waiter", "blocks", "firstmate");
    h.supervisor.hostOps.moveToBacklog("waiter", { actor: "captain", via: "tool", decision: null });
    const { part } = workstream(h);
    h.supervisor.hostOps.moveToBacklog("secrets-1", {
      actor: "captain",
      via: "tool",
      decision: null,
    });
    await settle();
    for (const later of [10, 60, 600]) await h.at(minutes(later));
    expect(h.told(blocker.id)).toEqual([]);
    expect(h.told(part.id)).toEqual([]);
    expect(h.ops.filter((line) => line.includes("is begun work"))).toEqual([]);
  });

  // The captain's answer on the review: the stay begins when the part became standing.
  it("begins the stay when the last work the part waited on closes", async () => {
    const h = harness();
    const { part } = workstream(h);
    seedTask(h.tasks, {
      id: "first-step",
      title: "Add the owner's table",
      status: "running",
      createdAt: h.start,
    });
    h.tasks.graph.link("first-step", part.id, "blocks", "firstmate");
    await h.at(minutes(30));
    h.tasks.close("first-step", { status: "done", reason: "answered", actor: "host" });
    await h.at(minutes(30) + STALL_WAKE_MS - minutes(1));
    expect(h.told(part.id)).toEqual([]);
    await h.at(minutes(30) + STALL_WAKE_MS);
    expect(h.told(part.id)).toHaveLength(1);
    expect(h.told(part.id)[0]).toContain("has waited on request for 10m");
  });

  it("waits the settle time again after another card about the part ends", async () => {
    const h = harness();
    const { part } = workstream(h);
    const asked = h.supervisor.cards.addFirstmateCard({
      taskId: part.id,
      title: "Start the second part now?",
      body: "<p>The first part is underway.</p>",
      actions: [
        { id: "start", label: "Start it", default: true },
        { id: "wait", label: "Wait" },
      ],
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    await h.at(minutes(30));
    expect(h.told(part.id)).toEqual([]);
    h.supervisor.cardActions.act(asked, "wait");
    await settle();
    await h.at(minutes(30) + STALL_WAKE_MS - minutes(1));
    expect(h.told(part.id)).toEqual([]);
    await h.at(minutes(31) + STALL_WAKE_MS);
    expect(h.told(part.id)).toHaveLength(1);
  });

  // The captain's answer on the review: begun-ness reads through live parents.
  it("reads begun work through parents: started work waiting on a parent, and parts under a sub-task of begun work", async () => {
    const h = harness();
    seedTask(h.tasks, {
      id: "group",
      title: "Rotate the keys",
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    const leaf = seedTask(h.tasks, {
      id: "leaf",
      title: "List the keys",
      parentId: "group",
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    seedTask(h.tasks, {
      id: "rollout",
      title: "Roll the new keys out",
      status: "running",
      createdAt: h.start,
    });
    h.tasks.graph.link("group", "rollout", "blocks", "firstmate");

    const { main } = workstream(h);
    seedTask(h.tasks, {
      id: "sub",
      title: "Callers of the owner",
      parentId: main.id,
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    const deep = seedTask(h.tasks, {
      id: "deep",
      title: "Move the first caller",
      parentId: "sub",
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    await h.at(STALL_WAKE_MS);
    expect(h.told(leaf.id)).toHaveLength(1);
    expect(h.told(leaf.id)[0]).toContain(
      'started work waits on SCR-1 "Rotate the keys", which it is a part of: SCR-3 "Roll the new keys out"',
    );
    expect(h.told(deep.id)).toHaveLength(1);
    expect(h.told(deep.id)[0]).toContain('it is a part of SCR-4 "Move secrets behind one owner"');
  });

  it("leaves alone a part held at a gate, which starts by itself or waits on the captain", async () => {
    const h = harness();
    const { main } = workstream(h);
    // Reviewer's finding on INF-3860: a part whose start waits for a time is
    // not standing, since the ladder's gate sweep starts it when the time comes.
    const gated = seedTask(h.tasks, {
      id: "secrets-3",
      title: "Rotate the old secrets",
      parentId: main.id,
      status: "queued",
      startPolicy: "on-request",
      gate: { kind: "at-time", until: h.start + 24 * 60 * minutes(1) },
      createdAt: h.start,
    });
    await h.at(STALL_WAKE_MS);
    expect(h.told(gated.id)).toEqual([]);
    expect(h.told("secrets-2")).toHaveLength(1);
  });

  it("counts a part as begun when a part beside it already finished", async () => {
    const h = harness();
    const { part } = workstream(h);
    h.tasks.close("secrets-1", { status: "done", reason: "finished", actor: "host" });
    await h.at(STALL_WAKE_MS);
    expect(h.told(part.id)).toHaveLength(1);
  });

  it("refuses a stop on work that does not wait for a start", async () => {
    const h = harness();
    seedTask(h.tasks, { id: "queued-work", title: "Queued work", status: "queued" });
    const refused = h.tasks.starts.declareCaptainStop("queued-work", "firstmate");
    expect(refused.ok).toBe(false);
  });

  it("leaves alone a part with a card that asks the captain something", async () => {
    const h = harness();
    const { part } = workstream(h);
    h.supervisor.cards.addFirstmateCard({
      taskId: part.id,
      title: "Start the second part now?",
      body: "<p>The first part is underway.</p>",
      actions: [
        { id: "start", label: "Start it", default: true },
        { id: "wait", label: "Wait" },
      ],
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    await h.at(STALL_WAKE_MS);
    expect(h.told(part.id)).toEqual([]);
  });

  // INF-12216: a captain gate must not conceal a part's missing next move
  // just because its off-stack card is still open.
  it("wakes for an on-request part that names an off-stack card in its captain gate", async () => {
    const h = harness();
    const { part } = workstream(h);
    const id = h.supervisor.cards.emitCrewmateCard(
      part.id,
      {
        title: "The second part needs a decision",
        body: "<p>Should the second part start?</p>",
        actions: [
          { id: "start", label: "Start it", default: true },
          { id: "wait", label: "Wait" },
        ],
      },
      "Second part",
    );
    h.tasks.placement.setGate(part.id, { kind: "captain", ref: id });
    await h.at(STALL_WAKE_MS);
    expect(h.told(part.id)).toHaveLength(1);
    await h.at(STALL_WAKE_MS + minutes(1));
    expect(h.card(part.id)).toBeDefined();
  });

  // INF-5004: a builder moved to the backlog while its reviewer's question
  // card was up was reported as begun work standing still.
  it("leaves alone started work whose reviewer's question card asks the captain something", async () => {
    const h = harness();
    seedTask(h.tasks, {
      id: "builder",
      title: "Fix the meter",
      status: "idle",
      createdAt: h.start,
    });
    seedTask(h.tasks, {
      id: "review",
      title: "Review: Fix the meter",
      status: "idle",
      parentId: "builder",
      shape: { kind: "review", kind_source: "host:review", basis: "builder" },
      createdAt: h.start,
    });
    h.supervisor.cards.emitCrewmateCard(
      "review",
      {
        id: "review-meter",
        title: "Review of the meter fix",
        body: "<p>Keep the Later copy?</p>",
        actions: [
          { id: "keep", label: "Keep the copy", default: true },
          { id: "change", label: "Change it" },
        ],
      },
      "Review",
    );
    h.supervisor.cards.closeOut({ kind: "crewmate", taskId: "review" }, "report");
    h.supervisor.hostOps.moveToBacklog("builder", {
      actor: "firstmate",
      via: "tool",
      decision: null,
    });
    await settle();
    await h.at(STALL_WAKE_MS);
    expect(h.told("builder")).toEqual([]);
  });

  // INF-4165 finding 3: the first mate asked about three held tasks on one
  // card of its own, and the app still raised a standing-still card for each.
  it("counts a first mate question that names the part in related as its question, and takes the app's card down", async () => {
    const h = harness();
    const { part } = workstream(h);
    await h.at(STALL_WAKE_MS);
    await h.at(STALL_WAKE_MS + minutes(1));
    expect(h.card(part.id)).toBeDefined();
    // The first mate's own decision, filed as emit_card files one without
    // task_id, whose related names the part.
    const asked = h.supervisor.cards.addFirstmateCard({
      title: "Three steps wait on things only you can do",
      body: "<p>Each waits on a step only you can take.</p>",
      actions: [
        { id: "wait", label: "Leave them waiting", default: true },
        { id: "start", label: "Start them" },
      ],
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    const question = h.tasks.capture.fileDecision({
      id: "fm-question",
      title: "Three steps wait on things only you can do",
      cardId: asked,
    });
    h.tasks.graph.link(question.id, part.id, "related", "firstmate");
    await h.at(STALL_WAKE_MS + minutes(2));
    expect(h.card(part.id)).toBeUndefined();
    for (const later of [60, 600]) await h.at(minutes(later));
    expect(h.card(part.id)).toBeUndefined();
    expect(h.told(part.id)).toHaveLength(1);
    // #1001: the captain's answer that keeps it waiting changes nothing about
    // the part, so neither the wake nor the card comes back.
    h.supervisor.cardActions.act(asked, "wait");
    await settle();
    for (const later of [601 + 10, 601 + 11, 720]) await h.at(minutes(later));
    expect(h.told(part.id)).toHaveLength(1);
    expect(h.card(part.id)).toBeUndefined();
  });

  /** #1001: the first mate's own decision on the task, answered Keep it paused by the captain. */
  function keptPaused(h: ReturnType<typeof harness>, taskId: string): string {
    const asked = h.supervisor.cards.addFirstmateCard({
      taskId,
      title: `Keep ${h.tasks.get(taskId)?.title} paused?`,
      body: "<p>It went back to the backlog and nothing will start it.</p>",
      actions: [
        { id: "start", label: "Start it", default: true },
        { id: "paused", label: "Keep it paused" },
      ],
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    return asked;
  }

  // #1001: after Leave it, each Keep it paused the captain gave on a first mate
  // card about the parked task began a new stay, so the standing-still card
  // came back every 12 minutes.
  it("does not bring the card back after Leave it when the captain keeps the parked task paused on first mate cards", async () => {
    const h = harness();
    seedTask(h.tasks, {
      id: "parked",
      title: "Tidy the export",
      status: "idle",
      createdAt: h.start,
    });
    h.supervisor.hostOps.moveToBacklog("parked", {
      actor: "firstmate",
      via: "tool",
      decision: null,
    });
    await settle();
    await h.at(STALL_WAKE_MS);
    await h.at(STALL_WAKE_MS + minutes(1));
    expect(h.card("parked")).toBeDefined();
    h.supervisor.cardActions.act(nextMoveCardId("parked"), "leave");
    await settle();
    for (let minute = 12; minute <= 90; minute += 1) {
      if (minute % 12 === 0) {
        h.supervisor.cardActions.act(keptPaused(h, "parked"), "paused");
        await settle();
      }
      await h.at(minutes(minute));
    }
    expect(h.card("parked")).toBeUndefined();
    expect(h.sorts.filter((row) => row.taskId === "parked").map((row) => row.rule)).toEqual([
      "next-move-wake",
      "next-move-card",
    ]);
  });

  // #1001: when the first mate answered each wake with its own card and the
  // captain kept the task paused, the wake came back every 11 minutes.
  it("asks the captain once after the first mate's card about a parked task is answered Keep it paused", async () => {
    const h = harness();
    seedTask(h.tasks, {
      id: "parked",
      title: "Tidy the export",
      status: "idle",
      createdAt: h.start,
    });
    h.supervisor.hostOps.moveToBacklog("parked", {
      actor: "firstmate",
      via: "tool",
      decision: null,
    });
    await settle();
    await h.at(STALL_WAKE_MS);
    const first = keptPaused(h, "parked");
    await h.at(STALL_WAKE_MS + minutes(1));
    expect(h.card("parked")).toBeUndefined();
    h.supervisor.cardActions.act(first, "paused");
    await settle();
    await h.at(STALL_WAKE_MS + minutes(1) + STALL_WAKE_MS - minutes(1));
    expect(h.card("parked")).toBeUndefined();
    await h.at(STALL_WAKE_MS + minutes(1) + STALL_WAKE_MS);
    expect(h.card("parked")).toBeDefined();
    h.supervisor.cardActions.act(nextMoveCardId("parked"), "leave");
    await settle();
    for (let minute = 25; minute <= 90; minute += 1) {
      if (minute % 11 === 0) {
        h.supervisor.cardActions.act(keptPaused(h, "parked"), "paused");
        await settle();
      }
      await h.at(minutes(minute));
    }
    expect(h.card("parked")).toBeUndefined();
    expect(h.sorts.filter((row) => row.taskId === "parked").map((row) => row.rule)).toEqual([
      "next-move-wake",
      "next-move-card",
    ]);
  });

  it("does not count a first mate question that names other work, or a note naming the part", async () => {
    const h = harness();
    const { main, part } = workstream(h);
    const asked = h.supervisor.cards.addFirstmateCard({
      title: "Go on with the secrets work?",
      body: "<p>The owner is underway.</p>",
      actions: [
        { id: "go", label: "Go on", default: true },
        { id: "wait", label: "Wait" },
      ],
    });
    const told = h.supervisor.cards.addFirstmateCard({
      title: "Where the secrets work stands",
      body: "<p>Halfway.</p>",
      actions: [],
    });
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    const question = h.tasks.capture.fileDecision({
      id: "fm-other",
      title: "Go on?",
      cardId: asked,
    });
    h.tasks.graph.link(question.id, main.id, "related", "firstmate");
    // A note the first mate answered with: its record is a question, closed at birth.
    const note = h.tasks.capture.fileQuestion({
      id: "fm-note",
      title: "Where the secrets work stands",
      outcome: "<p>Halfway.</p>",
      cardId: told,
    });
    h.tasks.graph.link(note.id, part.id, "related", "firstmate");
    await h.at(STALL_WAKE_MS);
    expect(h.told(part.id)).toHaveLength(1);
  });

  it("leaves ideas filed for later alone: on-request work under a task that delivers an answer, or on its own", async () => {
    const h = harness();
    const plan = seedTask(h.tasks, {
      id: "plan",
      title: "Plan the secrets move",
      status: "idle",
      shape: { kind: "research", deliverable: "answer" },
      createdAt: h.start,
    });
    const idea = seedTask(h.tasks, {
      id: "idea",
      title: "Later: rotate every secret",
      parentId: plan.id,
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    const alone = seedTask(h.tasks, {
      id: "alone",
      title: "Someday: a secrets audit",
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    for (const later of [10, 60, 600]) await h.at(minutes(later));
    expect(h.told(idea.id)).toEqual([]);
    expect(h.told(alone.id)).toEqual([]);
  });

  it("ends the walk at a live task that delivers an answer, even under a main task with a started part", async () => {
    // The captain's answer (b) on review INF-3891's ideas-under-live-plan-begun:
    // work filed under a live plan stays an idea for later, whatever started above it.
    const h = harness();
    const { main, part } = workstream(h);
    const plan = seedTask(h.tasks, {
      id: "plan",
      title: "Plan the callers' move",
      parentId: main.id,
      status: "idle",
      shape: { kind: "research", deliverable: "answer" },
      createdAt: h.start,
    });
    const idea = seedTask(h.tasks, {
      id: "idea",
      title: "Later: move the test callers",
      parentId: plan.id,
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    await h.at(STALL_WAKE_MS);
    expect(h.told(part.id)).toHaveLength(1);
    expect(h.told(idea.id)).toEqual([]);
  });

  it("reads an on-request task that delivers an answer itself, though ideas sit under it", async () => {
    // Review INF-3891's answer-parent-skipped-as-container: the walk never reads
    // the parts of an answer task, so the task must not be skipped for them.
    const h = harness();
    const { main } = workstream(h);
    const plan = seedTask(h.tasks, {
      id: "plan",
      title: "Plan the callers' move",
      parentId: main.id,
      status: "queued",
      startPolicy: "on-request",
      shape: { kind: "research", deliverable: "answer" },
      createdAt: h.start,
    });
    const idea = seedTask(h.tasks, {
      id: "idea",
      title: "Later: move the test callers",
      parentId: plan.id,
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    await h.at(STALL_WAKE_MS);
    expect(h.told(plan.id)).toHaveLength(1);
    expect(h.told(idea.id)).toEqual([]);
  });
  // INF-3928: a put-off (Not until…) is the captain holding the work, so no
  // standing-still wake or card follows one.
  it("leaves alone a part the captain put off, and started work in the backlog they put off, until the card is back and answered", async () => {
    const h = harness();
    const { part } = workstream(h);
    seedTask(h.tasks, { id: "parked", title: "Parked work", status: "idle", createdAt: h.start });
    h.supervisor.hostOps.moveToBacklog("parked", {
      actor: "firstmate",
      via: "tool",
      decision: null,
    });
    await settle();
    const asked = putOff(h, part.id, { kind: "word" });
    putOff(h, "parked", { kind: "date", at: h.start + minutes(60 * 24) });
    await settle();
    expect(h.supervisor.cards.putOffs.forTask(part.id)).toHaveLength(1);
    expect(h.supervisor.cards.putOffs.forTask("parked")).toHaveLength(1);
    for (const later of [10, 60, 600]) await h.at(minutes(later));
    expect(h.told(part.id)).toEqual([]);
    expect(h.told("parked")).toEqual([]);
    expect(h.card(part.id)).toBeUndefined();
    expect(h.card("parked")).toBeUndefined();

    // The captain's word brings the same card back, and their answer on it
    // ends the hold: the part stands again and the first mate hears once.
    expect(h.supervisor.cards.putOffs.raiseForTask(part.id)).toBe(1);
    await h.at(minutes(601));
    expect(h.told(part.id)).toEqual([]);
    h.supervisor.cardActions.act(asked, "wait");
    await settle();
    await h.at(minutes(601) + STALL_WAKE_MS);
    expect(h.told(part.id)).toHaveLength(1);
  });

  it("leaves alone the parts of a main task the captain put off", async () => {
    const h = harness();
    const { main, part } = workstream(h);
    putOff(h, main.id, { kind: "date", at: h.start + minutes(60 * 24) });
    await settle();
    for (const later of [10, 60, 600]) await h.at(minutes(later));
    expect(h.told(part.id)).toEqual([]);
    expect(h.card(part.id)).toBeUndefined();
  });

  it("reads the task a close put-off waits for as begun through it, from when the put-off was kept", async () => {
    const h = harness();
    const { part } = workstream(h);
    // On its own, on-request work is an idea for later.
    const settings = seedTask(h.tasks, {
      id: "settings",
      title: "Turn protected storage on",
      status: "queued",
      startPolicy: "on-request",
      createdAt: h.start,
    });
    await h.at(minutes(5));
    putOff(h, part.id, { kind: "close", task: settings.key });
    await settle();
    await h.at(minutes(5) + STALL_WAKE_MS - minutes(1));
    expect(h.told(settings.id)).toEqual([]);
    await h.at(minutes(5) + STALL_WAKE_MS);
    expect(h.told(part.id)).toEqual([]);
    expect(h.told(settings.id)).toHaveLength(1);
    expect(h.told(settings.id)[0]).toContain(
      `started work waits on it: ${part.key} "Read secrets through the owner"`,
    );
    await h.at(minutes(6) + STALL_WAKE_MS);
    expect(h.card(settings.id)?.title).toBe(nextMoveCardTitle("Turn protected storage on"));
    expect(h.card(part.id)).toBeUndefined();
  });

  /**
   * #690's plan, part 2 (INF-9942, approved): no crew filing stands
   * unjudged. A crewmate files follow-ups through file_followup during its
   * turn, its report reaches the first mate, and the first mate gives some of
   * them no verdict, start, drop or stop.
   */
  describe("a crew filing nobody judged (#690's plan, part 2)", () => {
    const filingTold = (h: ReturnType<typeof harness>, taskId: string) =>
      h.ops.filter((line) =>
        line.includes(`"${h.tasks.get(taskId)?.title}", a crewmate's filing from`),
      );

    /**
     * The origin's turn files each title at its minute from the commission
     * (all at once by default), and its report ends the turn unless
     * `reported` is false.
     */
    async function filed(
      h: ReturnType<typeof harness>,
      titles: string[],
      { reported = true, at = [] }: { reported?: boolean; at?: number[] } = {},
    ) {
      const { taskId } = await h.supervisor.intake.commission({
        title: "Fix the settle card's follow-up rows",
        intent: intentOf("Fix the settle card's follow-up rows"),
      });
      await settle();
      const filings: TaskRecord[] = [];
      for (const [index, title] of titles.entries()) {
        const minute = at[index];
        if (minute) await h.at(minutes(minute));
        h.specs[0]?.onFollowup?.({
          title,
          goal: `${title}, shown on the current main line.`,
          why: "The settle card reads a start that never comes.",
        });
        const record = h.tasks.listOpen().find((open) => open.title === title);
        if (!record) throw new Error(`${title} was not filed`);
        filings.push(record);
      }
      if (reported) {
        h.crewmate.emit({ type: "assistant_delta", taskId, text: "Fixed; filed two follow-ups." });
        h.crewmate.emit({ type: "turn_end", taskId });
        h.crewmate.finishPrompt();
        await settle();
      }
      return { origin: h.tasks.get(taskId), filings };
    }

    it("tells the first mate once, naming the origin and the four outcomes, and shows the captain no card", async () => {
      const h = harness();
      const { origin, filings } = await filed(h, ["Show deferred follow-ups without a start"]);
      const [filing] = filings;
      if (!origin || !filing) throw new Error("nothing was filed");
      await h.at(STALL_WAKE_MS - minutes(1));
      expect(filingTold(h, filing.id)).toEqual([]);
      await h.at(STALL_WAKE_MS);
      expect(filingTold(h, filing.id)).toHaveLength(1);
      const told = filingTold(h, filing.id)[0];
      expect(told).toContain(
        `a crewmate's filing from ${origin.key} "Fix the settle card's follow-up rows"`,
      );
      expect(told).toContain("start it now with update_task start_now");
      expect(told).toContain("update_task start_policy when-ready and blocked_by");
      expect(told).toContain(
        "leave it for the captain's Start with update_task verdict and priority",
      );
      expect(told).toContain("drop it with update_task drop and a reason");
      expect(h.sorts.filter((row) => row.taskId === filing.id).map((row) => row.rule)).toEqual([
        "next-move-wake",
      ]);
      for (const later of [30, 120, 600]) await h.at(minutes(later));
      expect(filingTold(h, filing.id)).toHaveLength(1);
      expect(h.card(filing.id)).toBeUndefined();
    });

    it("waits for the origin's turn to report it and for the first mate to handle that report", async () => {
      const h = harness("paused");
      const { origin, filings } = await filed(h, ["Show deferred follow-ups without a start"], {
        reported: false,
      });
      const [filing] = filings;
      if (!origin || !filing) throw new Error("nothing was filed");
      // The origin's turn still runs: its report naming the filing is not made.
      await h.at(STALL_WAKE_MS + minutes(5));
      expect(filingTold(h, filing.id)).toEqual([]);
      h.crewmate.emit({ type: "assistant_delta", taskId: origin.id, text: "Filed one." });
      h.crewmate.emit({ type: "turn_end", taskId: origin.id });
      h.crewmate.finishPrompt();
      await settle();
      // The report waits on the first mate's lane, unhandled.
      await h.at(STALL_WAKE_MS + minutes(20));
      expect(filingTold(h, filing.id)).toEqual([]);
      // Its origin closes: the first mate could have judged it.
      h.tasks.close(origin.id, { status: "dropped", reason: "superseded", actor: "firstmate" });
      await h.at(STALL_WAKE_MS + minutes(21));
      expect(filingTold(h, filing.id)).toHaveLength(1);
    });

    it("tells nothing about a filing the first mate judged: a verdict, a queue, a stop or a drop", async () => {
      const h = harness();
      const titles = [
        "Verdict: wait for the captain",
        "Queued behind the merge",
        "The captain said later",
        "Dropped as covered",
        "Nobody judged this one",
      ];
      const { origin, filings } = await filed(h, titles);
      const byTitle = new Map(filings.map((record) => [record.title, record]));
      const id = (title: string) => byTitle.get(title)?.id ?? "";
      if (!origin) throw new Error("no origin");
      const [verdict, queued, stopped, dropped, unjudged] = titles.map(id);
      h.tasks.updateFields(
        verdict ?? "",
        { verdict: "Waits for your Start: only you can say whether the phone needs it." },
        "firstmate",
      );
      h.tasks.graph.link(origin.id, queued ?? "", "blocks", "firstmate");
      h.tasks.updateFields(queued ?? "", { startPolicy: "when-ready" }, "firstmate");
      h.tasks.starts.declareCaptainStop(stopped ?? "", "firstmate");
      h.tasks.close(dropped ?? "", { status: "dropped", reason: "cancelled", actor: "firstmate" });
      for (const later of [10, 30, 600]) await h.at(minutes(later));
      for (const judged of [verdict, queued, stopped, dropped])
        expect(filingTold(h, judged ?? "")).toEqual([]);
      expect(filingTold(h, unjudged ?? "")).toHaveLength(1);
    });

    it("wakes the first mate about every filing one turn made in the same pass, however far apart they were filed, so its drain serves them as one turn", async () => {
      const h = harness();
      const titles = ["First stray filing", "Second stray filing", "Third stray filing"];
      // Filed at minutes 0, 4 and 8; the turn's report follows at minute 8.
      const { filings } = await filed(h, titles, { at: [0, 4, 8] });
      await h.at(minutes(8) + STALL_WAKE_MS - minutes(1));
      expect(h.ops.filter((line) => line.includes("a crewmate's filing"))).toEqual([]);
      const before = h.ops.length;
      await h.at(minutes(8) + STALL_WAKE_MS);
      const pass = h.ops.slice(before);
      for (const filing of filings)
        expect(
          pass.filter((line) => line.includes(`"${filing.title}", a crewmate's filing`)),
        ).toHaveLength(1);
    });

    // Formal verification, bounded check. The rule, from #690's plan: an
    // unjudged crew filing gets exactly one next-move wake per stay, never
    // before the end of the turn that filed it was handled, and every filing
    // one turn's end names comes due in the same pass. Every case on the grid
    // below runs on the real check, minute by minute, and a later reporting
    // turn of the origin follows each, which must not wake it again. One test
    // per way the turn ends and per delay, each running every pair of filing
    // minutes, keeps each well inside a slow runner's per-test limit.
    const endings = (["report", "failure"] as const).flatMap((ending) =>
      [0, 2].flatMap((endDelay) =>
        [0, 5, 12].map((handlingDelay) => [ending, endDelay, handlingDelay] as const),
      ),
    );
    it.each(endings)(
      "wakes once per filing, never before its turn's end was handled, and every filing one turn made in the same pass: every pair of filings up to 9 minutes apart, a %s %i minutes later, handled %i minutes after it, and a later report",
      async (ending, endDelay, handlingDelay) => {
        const filingMinutes = [0, 3, 6, 9];
        const stall = STALL_WAKE_MS / minutes(1);
        const handle = async (h: ReturnType<typeof harness>, minute: number) => {
          const waiting = h.inbox.pending(FIRSTMATE_RECIPIENT, Number.POSITIVE_INFINITY);
          h.inbox.markDelivered(waiting.map((row) => row.id));
          h.inbox.ack(waiting.map((row) => row.id));
          h.supervisor.watch.reconcileIdle(h.start + minutes(minute));
          await settle();
        };
        const report = async (h: ReturnType<typeof harness>, taskId: string) => {
          h.crewmate.emit({ type: "assistant_delta", taskId, text: "Filed two." });
          h.crewmate.emit({ type: "turn_end", taskId });
          h.crewmate.finishPrompt();
          await settle();
        };
        for (const first of filingMinutes)
          for (const second of filingMinutes.filter((minute) => minute >= first)) {
            const name = `filed at ${first} and ${second}, a ${ending} ${endDelay} later, handled ${handlingDelay} after`;
            const h = harness("paused");
            const { origin, filings } = await filed(h, ["First of two", "Second of two"], {
              reported: false,
              at: [first, second],
            });
            if (!origin) throw new Error(name);
            const ended = second + endDelay;
            const handled = ended + handlingDelay;
            // The first settle time after both the turn's end and its handling.
            const due = Math.max(ended + stall, handled);
            const later = due + 5;
            for (let minute = second; minute <= due + 20; minute++) {
              if (minute > second) await h.at(minutes(minute));
              if (minute === ended) {
                if (ending === "report") await report(h, origin.id);
                else await failTurn(h.crewmate, origin.id);
              }
              if (minute === handled) await handle(h, minute);
              if (minute === later) {
                await h.supervisor.steer.steerCrewmate(origin.id, "Go on with the fix.");
                await settle();
                await report(h, origin.id);
                expect(
                  h.tasks.turns.firstTurnEndAtSince(origin.id, h.start + minutes(later)),
                  `${name}: the later turn reported`,
                ).toBeDefined();
                await handle(h, minute);
              }
              const expected = minute >= due ? 1 : 0;
              for (const filing of filings)
                expect(filingTold(h, filing.id), `${name}, minute ${minute}`).toHaveLength(
                  expected,
                );
            }
          }
      },
    );
  });
});
