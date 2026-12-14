import { openInMemoryDatabase } from "@core/storage/db";
import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it } from "vitest";
import { renderDirections } from "../knowledge/directions";
import { KnowledgeService } from "../knowledge/knowledgeService";
import type { TaskClosedReason } from "../storage/taskRecordTypes";
import { seedTask } from "../tasks/seedTask";
import { CLOSE_EVENT_KIND } from "../tasks/taskCloses";
import { TaskService } from "../tasks/taskService";
import { DirectionsUntilTask, resolveDirectionUntil } from "./directionsUntilTask";
import type { TypedWake } from "./wakes";

/**
 * Intent: the Dec 9 session audit's finding 1, which the captain started -
 * a rule the captain wants applied now, while the build that makes it
 * permanent waits, is kept as a direction naming a task, and "the app
 * retires it at that merge and says so on the task's timeline"; a build
 * that is dropped instead of merged "leaves the direction standing", and the
 * first mate asks whether to keep it. The captain's reply on the change:
 * "it needs to be released right? ... a direction's retire can wait for
 * anything a task waits" - so the named task may be a waiting task assigned
 * to the first mate, whose done close after its own waits retires it.
 */

const HARBOR = { id: "repo-harbor", name: "harbor", path: "/projects/harbor" };
const RULE =
  "Careful review runs only before the captain's approval; later rebases and repairs skip it.";

/** A task that waits for a tag holding the build's merge, assigned to the first mate. */
const RELEASE_WAIT: WorkShape = {
  kind: "chore",
  side_effect: true,
  side_effect_moment: "tag",
  doer: "firstmate",
};

function fixture(shape?: WorkShape) {
  const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
  const knowledge = new KnowledgeService({
    projects: { get: (id) => (id === HARBOR.id ? HARBOR : undefined), list: () => [HARBOR] },
  });
  // The first mate's inbox keeps one wake per once key, as `enqueueWake` does.
  const wakes: TypedWake[] = [];
  const watcher = new DirectionsUntilTask({
    directions: knowledge.directions,
    tasks,
    notify: (wake) => {
      if (!wakes.some((kept) => kept.once === wake.once)) wakes.push(wake);
    },
  });
  const build = seedTask(tasks, {
    id: "build-review-rule",
    title: "Skip careful review after approval",
    repoId: HARBOR.id,
    status: "running",
    ...(shape ? { shape } : {}),
  });
  /** The direction as the dispatcher saves it: until resolved from the build's key. */
  const keep = () =>
    knowledge.directions.change(
      resolveDirectionUntil(tasks, {
        op: "add",
        text: RULE,
        scope: HARBOR.id,
        until: { task: build.key },
        reason: "The captain wants it now, until its build merges.",
      }),
    ).direction;
  const current = () =>
    knowledge.directions.standing({ kind: "firstmate", origin: "agent", canCreate: false });
  return { tasks, knowledge, wakes, watcher, build, keep, current };
}

describe("a direction kept until a task is done", () => {
  it("applies now, names its build where it is served, and is retired with a timeline line at the build's merge", async () => {
    const { tasks, watcher, build, keep, current, wakes } = fixture();
    watcher.watch(tasks);
    const kept = keep();
    expect(kept.until).toEqual({ taskId: build.id, key: build.key });
    const served = renderDirections(current()) ?? "";
    expect(served).toContain(`"until":"${build.key} is done"`);
    expect(served).toContain("stands until that task is done");

    tasks.close(build.id, { status: "done", reason: "merged", actor: "host" });
    await Promise.resolve();

    expect(current()).toEqual([]);
    const notes = tasks
      .timeline(build.id)
      .filter((event) => event.data?.direction === `d:${kept.id}`);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.text).toBe(`The direction kept until this task was done is retired: ${RULE}`);
    expect(wakes).toEqual([]);
  });

  it("retires it at the next start when the build merged while the app was not watching", () => {
    const { tasks, watcher, build, keep, current } = fixture();
    keep();
    tasks.close(build.id, { status: "done", reason: "merged", actor: "host" });
    expect(current()).toHaveLength(1);
    watcher.settle();
    expect(current()).toEqual([]);
  });

  // Bounded check: every close reason the task record knows, each with a
  // done and a dropped status, for a build and for a waiting task assigned to
  // the first mate, against the rule: a build meets it only when its change
  // ships - merged, landed or released - and a waiting task by that or by any
  // done close that did not stop or replace it.
  const reasons = Object.keys(CLOSE_EVENT_KIND) as TaskClosedReason[];
  const unfinished = ["cancelled", "discarded", "failed", "superseded"];
  const kinds: { name: string; shape?: WorkShape }[] = [
    { name: "build", shape: undefined },
    { name: "release wait", shape: RELEASE_WAIT },
    { name: "first mate task", shape: { kind: "chore", doer: "firstmate" } },
    { name: "side-effect task", shape: { kind: "chore", side_effect: true } },
  ];
  for (const kind of kinds)
    for (const reason of reasons)
      for (const status of ["done", "dropped"] as const) {
        const met =
          reason === "merged" ||
          reason === "landed" ||
          reason === "released" ||
          (kind.shape !== undefined && status === "done" && !unfinished.includes(reason));
        it(`a ${kind.name}'s ${status} close as ${reason} ${met ? "retires it" : "leaves it standing and asks the first mate once"}`, async () => {
          const { tasks, watcher, build, keep, current, wakes } = fixture(kind.shape);
          watcher.watch(tasks);
          const kept = keep();
          tasks.close(build.id, { status, reason, actor: "host" });
          await Promise.resolve();
          watcher.settle();
          if (met) {
            expect(current()).toEqual([]);
            expect(wakes).toEqual([]);
            return;
          }
          expect(current().map((row) => row.id)).toEqual([kept.id]);
          expect(wakes).toEqual([
            {
              facts: {
                kind: "direction-until-unmet",
                id: `d:${kept.id}`,
                revision: 1,
                text: RULE,
                taskKey: build.key,
                closed: reason,
              },
              once: `direction-until-unmet:${kept.id}:1`,
            },
          ]);
        });
      }

  it("waits for a release: a waiting task assigned to the first mate retires it at its done close, not at the build's merge", async () => {
    const { tasks, knowledge, watcher, current, build } = fixture();
    watcher.watch(tasks);
    const release = seedTask(tasks, {
      id: "release-wait",
      title: "Wait for a release holding the review rule's build",
      repoId: HARBOR.id,
      shape: RELEASE_WAIT,
      blockedBy: [build.id],
      status: "queued",
    });
    const kept = knowledge.directions.change(
      resolveDirectionUntil(tasks, {
        op: "add",
        text: RULE,
        scope: HARBOR.id,
        until: { task: release.key },
        reason: "The captain wants it now, until its build is released.",
      }),
    ).direction;
    tasks.close(build.id, { status: "done", reason: "merged", actor: "host" });
    await Promise.resolve();
    expect(current().map((row) => row.id)).toEqual([kept.id]);
    tasks.close(release.id, { status: "done", reason: "finished", actor: "firstmate" });
    await Promise.resolve();
    expect(current()).toEqual([]);
  });

  it("retires it when a plan parent closes done because its parts merged, though the parent itself merged nothing", async () => {
    const { tasks, watcher, build, keep, current, wakes } = fixture();
    watcher.watch(tasks);
    keep();
    const part = seedTask(tasks, {
      id: "review-rule-part",
      title: "Skip careful review after approval: the rule's check",
      repoId: HARBOR.id,
      parentId: build.id,
      status: "running",
    });
    tasks.close(part.id, { status: "done", reason: "merged", actor: "host" });
    await Promise.resolve();
    expect(current()).toHaveLength(1);
    tasks.close(build.id, { status: "done", reason: "finished", actor: "host" });
    await Promise.resolve();
    expect(current()).toEqual([]);
    expect(wakes).toEqual([]);
  });

  it("leaves a direction naming another task, or none, alone when a task merges", async () => {
    const { tasks, knowledge, watcher, keep, current } = fixture();
    watcher.watch(tasks);
    keep();
    knowledge.directions.change({
      op: "add",
      text: "Ask before adding scope.",
      scope: HARBOR.id,
      reason: "A lasting rule.",
    });
    const other = seedTask(tasks, {
      id: "other",
      title: "Other work",
      repoId: HARBOR.id,
      status: "running",
    });
    tasks.close(other.id, { status: "done", reason: "merged", actor: "host" });
    await Promise.resolve();
    expect(current()).toHaveLength(2);
  });

  it("keeps its build on a revise that names none, and clears it on until null", () => {
    const { knowledge, build, keep } = fixture();
    const kept = keep();
    const revised = knowledge.directions.change({
      op: "revise",
      id: kept.id,
      text: `${RULE} Batch repairs too.`,
      reason: "The captain widened it.",
    }).direction;
    expect(revised.until).toEqual({ taskId: build.id, key: build.key });
    const lasting = knowledge.directions.change({
      op: "revise",
      id: kept.id,
      text: revised.text,
      until: null,
      reason: "The captain keeps it for good.",
    }).direction;
    expect(lasting.until).toBeUndefined();
    const read = knowledge.directions.read({ id: kept.id });
    expect(
      read.state === "ready" && read.direction.history.map((entry) => entry.until?.key),
    ).toEqual([undefined, build.key, build.key]);
  });

  it("refuses a task that does not exist or has closed, saving nothing", () => {
    const { tasks, knowledge, build } = fixture();
    const change = (task: string) =>
      knowledge.directions.change(
        resolveDirectionUntil(tasks, {
          op: "add",
          text: RULE,
          scope: HARBOR.id,
          until: { task },
          reason: "Kept until its build merges.",
        }),
      );
    expect(() => change("NOPE-404")).toThrow("No task NOPE-404");
    tasks.close(build.id, { status: "dropped", reason: "cancelled", actor: "host" });
    expect(() => change(build.key)).toThrow(`${build.key} is closed (cancelled)`);
    expect(knowledge.directions.untilTask()).toEqual([]);
  });
});
