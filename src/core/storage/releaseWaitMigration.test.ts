import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it, vi } from "vitest";
import { tmpUserData } from "../../../tests/helpers/migrations";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { Scheduler } from "../orchestrator/scheduler";
import { withTaskEvents } from "../orchestrator/taskEvents";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { addCardWriterColumns } from "./cardMigrations";
import { CardStore } from "./cardStore";
import { openDatabase, RELEASE_WAITS_TO_TAGS_VERSION } from "./db";
import { InboxStore } from "./inboxStore";
import { type ScheduleRecord, ScheduleStore } from "./scheduleStore";
import type { TaskDelivery } from "./taskRecords";

/**
 * INF-7716's approved plan, Part 3, "Saved data": rules and holds on
 * tasks/task_released move to tasks/task_tagged with no expression, side-effect
 * tasks with moment release move to tag, and old first releases stay saved
 * untouched. The rows are what the release before this step saved: a hold the
 * first mate put on a side-effect task, a release moment, an open release
 * check with the in_place facts its filing wrote and a card it showed, a
 * merged task's recorded first release, and a release watch that already
 * delivered its release. The review of this step (INF-7806) asked that the
 * delivered watch stay quiet, a pending one or one that delivered for the task it named before an edit stay due, and the dropped
 * check's cards come down.
 */
describe("moving release waits to tags (INF-7716 Part 3)", () => {
  it("moves each release rule, hold and moment to tags, pauses a delivered watch with its history, drops an open release check with its cards, and keeps first releases saved", async () => {
    const dir = tmpUserData();
    const older = openDatabase(dir, RELEASE_WAITS_TO_TAGS_VERSION - 1);
    addCardWriterColumns(older);
    const tasks = new TaskService({ db: older, now: () => 1_000 });
    seedTask(tasks, { id: "fix", title: "Fix the negative reading", status: "idle" });
    tasks.close("fix", { status: "done", reason: "merged", actor: "host" });
    const firstRelease = {
      version: "1.4.0-alpha.2",
      url: "https://github.com/example/nimbus-api/releases/tag/v1.4.0-alpha.2",
      evidence: "The release's notes list the fix.",
    };
    // The release before this step saved a first release on the delivery record.
    seedDelivery(tasks, "fix", {
      mergedSha: "8b1d4e7a2c5f9e0b3d6a1c4f7e2b5d8a0c3f6e9b",
      firstRelease,
    } as Partial<TaskDelivery>);
    const fixKey = tasks.get("fix")?.key ?? "";
    seedTask(tasks, {
      id: "tell-item",
      title: "Tell the issue how the fix ended",
      status: "queued",
      blockedBy: ["fix"],
      shape: {
        kind: "unclear",
        side_effect: true,
        side_effect_moment: "release",
      } as unknown as WorkShape,
    });
    seedTask(tasks, {
      id: "check",
      title: "Find the first release of merged work",
      status: "idle",
      shape: {
        kind: "research",
        deliverable: "answer",
        in_place: { release: { tasks: ["fix"] } },
      } as unknown as WorkShape,
    });
    seedTask(tasks, {
      id: "old-check",
      title: "Find the first release of merged work",
      status: "idle",
      shape: {
        kind: "research",
        in_place: { release: { tasks: ["fix"] } },
      } as unknown as WorkShape,
    });
    tasks.close("old-check", { status: "done", reason: "answered", actor: "host" });
    const schedules = new ScheduleStore(older);
    const rule = (
      id: string,
      event: string,
      extra: Partial<ScheduleRecord> = {},
      task = fixKey,
    ): void =>
      schedules.insert({
        id,
        spec: { kind: "event", integration: "tasks", event, filter: { task } },
        prompt: "Tell the issue the fix shipped.",
        nextFire: 2_000,
        createdAt: 1_000,
        state: "enabled",
        revision: 1,
        // The old build stamped a task event rule with the Tasks connection.
        connection: "tasks",
        ...extra,
      });
    rule("hold-release", "task_released", { task: "tell-item" });
    rule("rule-release", "task_released");
    rule("rule-closed", "task_closed");
    rule("rule-delivered", "task_released");
    rule("rule-retargeted", "task_released");
    // The old build saved a key as typed, padded or in lower case, and resolved it (INF-7806).
    rule("rule-typed-key", "task_released", {}, `  ${fixKey.toLowerCase()} `);
    rule("rule-screened", "task_released");
    rule("rule-recalled", "task_released");
    const releaseRun = (scheduleId: string, task: string) => ({
      scheduleId,
      revision: 1,
      plannedAt: 2_000,
      firedAt: 2_000,
      catchUp: false,
      missed: 0,
      prompt: "Tell the issue the fix shipped.",
      events: [{ id: `released:${task}:${firstRelease.version}`, summary: "Fix released" }],
    });
    const inbox = new InboxStore(older);
    const fired = (scheduleId: string, task: string): void => {
      schedules.recordFire(
        releaseRun(scheduleId, task),
        { nextFire: 2_000, state: "enabled" },
        2_000,
        () => inbox.enqueue("firstmate", "Tell the issue the fix shipped."),
      );
    };
    // A delivery a turn handled, as the old build settled it.
    const handled = (scheduleId: string): void => {
      const run = schedules.runs(scheduleId, 1)[0]?.id ?? 0;
      schedules.settle(run, { delivery: "handled", at: 2_500, tasks: [], cards: [] });
    };
    // The old build delivered this watch's release and left it enabled.
    fired("rule-delivered", "fix");
    handled("rule-delivered");
    // This one delivered for an earlier task, then was edited to name the fix (INF-7806).
    fired("rule-retargeted", "earlier-fix");
    handled("rule-retargeted");
    fired("rule-typed-key", "fix");
    handled("rule-typed-key");
    // Still queued for the first mate's next turn: its message waits in the inbox.
    rule("rule-queued", "task_released");
    fired("rule-queued", "fix");
    // A cleared conversation took this one's message before the scheduler recalled the run (INF-7806).
    rule("rule-orphaned", "task_released");
    fired("rule-orphaned", "fix");
    older
      .prepare("DELETE FROM inbox WHERE id = ?")
      .run(schedules.runs("rule-orphaned", 1)[0]?.inboxId ?? 0);
    // Neither of these reached the first mate: the event screen kept one, an edit recalled the other.
    schedules.recordScreened(
      {
        ...releaseRun("rule-screened", "fix"),
        events: [
          { id: `released:fix:${firstRelease.version}`, summary: "Fix released", screened: true },
        ],
      },
      { nextFire: 2_000, state: "enabled" },
      2_000,
    );
    fired("rule-recalled", "fix");
    const recalled = schedules.runs("rule-recalled", 1)[0]?.id ?? 0;
    schedules.settle(recalled, { delivery: "cancelled", at: 2_500, reason: "edited" });
    const cards = new CardStore(older);
    for (const [id, taskId] of [
      ["check-answer", "check"],
      ["old-check-answer", "old-check"],
    ] as const)
      cards.upsert({
        id,
        taskId,
        title: "First release of merged work",
        author: "crewmate",
        meta: "crewmate",
        priority: 30,
        createdAt: 1_000,
        status: "ready",
        body: "<p>The fix is in 1.4.0-alpha.2.</p>",
        actions: [],
      });
    cards.resolve("old-check-answer", "got-it");
    const saved = (table: string, id: string) =>
      (
        older.prepare(`SELECT value_json FROM ${table} WHERE task_id = ?`).get(id) as {
          value_json: string;
        }
      ).value_json;
    const before = {
      tell: saved("task_placement_requests", "tell-item"),
      check: saved("task_workspace_facts", "check"),
      filter: schedules.get("hold-release")?.spec,
    };
    older.close();

    const db = openDatabase(dir);
    const after = new ScheduleStore(db);
    expect(after.get("hold-release")?.spec).toEqual({
      kind: "event",
      integration: "tasks",
      event: "task_tagged",
      filter: { tasks: fixKey },
    });
    expect(after.get("hold-release")?.task).toBe("tell-item");
    expect(after.get("rule-release")?.spec).toEqual({
      kind: "event",
      integration: "tasks",
      event: "task_tagged",
      filter: { tasks: fixKey },
    });
    expect(after.get("rule-release")?.state).toBe("enabled");
    // Paused, not completed: the scheduler deletes a completed rule with its history.
    expect(after.get("rule-delivered")?.state).toBe("paused");
    expect(after.get("rule-retargeted")?.state).toBe("enabled");
    expect(after.get("rule-typed-key")?.state).toBe("paused");
    expect(after.get("rule-queued")?.state).toBe("paused");
    expect(after.get("rule-orphaned")?.state).toBe("enabled");
    expect(after.get("rule-screened")?.state).toBe("enabled");
    expect(after.get("rule-recalled")?.state).toBe("enabled");
    // A normal scheduler tick keeps each paused watch and its history.
    new Scheduler({ store: after, notify: () => {}, broadcastEvent: () => {} }).tick(4_000);
    for (const id of ["rule-delivered", "rule-typed-key", "rule-queued"]) {
      expect(after.get(id)?.state).toBe("paused");
      expect(after.runs(id, 10)).toHaveLength(1);
    }
    expect(after.get("rule-closed")?.spec).toEqual({
      kind: "event",
      integration: "tasks",
      event: "task_closed",
      filter: { task: fixKey },
    });

    const read = new TaskService({ db, now: () => 3_000 });
    expect(read.get("tell-item")?.shape).toMatchObject({
      side_effect: true,
      side_effect_moment: "tag",
    });
    expect(read.get("check")).toMatchObject({ status: "dropped", closedReason: "superseded" });
    expect(read.get("check")?.shape?.in_place).toBeUndefined();
    expect(read.get("old-check")).toMatchObject({ status: "done", closedReason: "answered" });
    expect(read.get("old-check")?.shape?.in_place).toBeUndefined();
    expect(read.get("fix")?.delivery).toMatchObject({ firstRelease });
    const readCards = new CardStore(db);
    expect(readCards.chosenAction("check-answer")).toBe("obsolete");
    expect(readCards.chosenAction("old-check-answer")).toBe("got-it");

    // The backfill keeps each rule, run, moment and fact as it was saved.
    const backfill = db
      .prepare("SELECT kind, row_id, saved FROM release_wait_backfill ORDER BY kind, row_id")
      .all() as { kind: string; row_id: string; saved: string }[];
    const runOf = (id: string) => String(after.runs(id, 1)[0]?.id);
    expect(backfill.filter((row) => row.kind === "run").map((row) => row.row_id)).toEqual(
      expect.arrayContaining(["rule-delivered", "rule-typed-key", "rule-queued"].map(runOf)),
    );
    expect(
      backfill.filter((row) => row.kind !== "run").map(({ kind, row_id }) => `${kind}:${row_id}`),
    ).toEqual([
      "check:check",
      "check:old-check",
      "moment:tell-item",
      "rule:hold-release",
      "rule:rule-delivered",
      "rule:rule-orphaned",
      "rule:rule-queued",
      "rule:rule-recalled",
      "rule:rule-release",
      "rule:rule-retargeted",
      "rule:rule-screened",
      "rule:rule-typed-key",
    ]);
    expect(backfill.find((row) => row.row_id === "tell-item")?.saved).toBe(before.tell);
    expect(backfill.find((row) => row.row_id === "check")?.saved).toBe(before.check);
    expect(JSON.parse(backfill.find((row) => row.row_id === "hold-release")?.saved ?? "")).toEqual({
      filter: JSON.stringify(before.filter?.kind === "event" ? before.filter.filter : undefined),
      state: "enabled",
    });

    // A delivered watch resumed stays quiet on its task's tag; one pointed at
    // new work, and one whose message never reached a turn, each run once (INF-7806).
    const notify = vi.fn();
    const scheduler = new Scheduler({
      store: after,
      notify,
      broadcastEvent: () => {},
      now: () => 5_000,
      events: withTaskEvents(read, undefined, {
        holding: async () => ({ repoId: "nimbus", project: "nimbus-api", tag: "v1.4.0" }),
      }),
    });
    scheduler.resume("rule-delivered");
    for (let look = 0; look < 3; look += 1) {
      scheduler.lookNow("tasks");
      await scheduler.settled();
    }
    expect(after.runs("rule-delivered", 10)).toHaveLength(1);
    expect(after.runs("rule-retargeted", 10)).toHaveLength(2);
    expect(after.runs("rule-orphaned", 10)).toHaveLength(2);
    expect(after.runs("rule-queued", 10)).toHaveLength(1);
    db.close();
  });
});
