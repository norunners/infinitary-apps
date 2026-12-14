/**
 * Where the parts a program part combines stand (`merge_from`,
 * docs/programs.md, "Parts that combine"): what files, what starts, what
 * waits and what the brief names, read from the real task record. The
 * approved plan's part combine-parts (INF-10622, the captain's Approve and
 * build) states the rule its bounded check holds.
 */
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { mergeFromShape, mergeFromSources, mergeFromWaits } from "./workShape";

function record() {
  const db = freshDatabase();
  return new TaskService({ db, repos: new RepoRegistry(db, scratchDir("merge-from-")) });
}

/** Every state a listed part's record can hold when the combining part starts. */
const STATES = [
  "queued",
  "running-here",
  "running-elsewhere",
  "done-branch-here",
  "done-saved",
  "done-coming-home",
  "done-nothing-saved",
  "dropped-saved",
  "dropped-nothing-saved",
  "dropped-coming-home",
] as const;
type State = (typeof STATES)[number];

/** A part in `state`, seeded and closed through the record's own writers. */
function seedPart(tasks: TaskService, id: string, state: State): TaskRecord {
  const elsewhere = state === "running-elsewhere" || state.endsWith("coming-home");
  seedTask(tasks, {
    id,
    title: `Part ${state}`,
    status: state === "queued" ? "queued" : "idle",
    repoId: "repo-1",
    ...(state === "queued" ? {} : { worktreeDir: `/work/${id}`, branch: `inf/${id}` }),
    ...(elsewhere ? { deviceId: "mini-1" } : {}),
  });
  if (state.endsWith("-saved") && !state.endsWith("nothing-saved"))
    tasks.note(id, "working copy removed - work saved first", {
      news: false,
      data: { saved: { ref: `refs/infinitary/kept/${id}`, sha: "a".repeat(40) } },
    });
  if (state.startsWith("done"))
    tasks.close(id, { status: "done", reason: "answered", actor: "host" });
  if (state.startsWith("dropped"))
    tasks.close(id, { status: "dropped", reason: "cancelled", actor: "host" });
  // Saved home, or closed with nothing kept: its working copy is gone.
  if (state.endsWith("saved")) tasks.placement.markWorkspaceRemoved(id);
  return tasks.get(id) as TaskRecord;
}

describe("a program part that combines others", () => {
  /**
   * The formal-verification rule: a combining part starts only after every
   * listed part closed with its work home, and its brief names exactly the
   * listed parts closed done with saved work, in the order listed. Bounded
   * check: every ordered list of one to three distinct parts over every
   * state above (10 + 90 + 720 lists), on the real record and the real
   * start decision (`mergeFromSources`), its answer worked out from the
   * states alone.
   */
  it("starts only once each listed part closed with its work home, naming exactly those done with saved work, in order", () => {
    const tasks = record();
    const parts = STATES.map((state) => ({ state, part: seedPart(tasks, `p-${state}`, state) }));
    const lists: (typeof parts)[] = [];
    const extend = (list: typeof parts) => {
      if (list.length > 0) lists.push(list);
      if (list.length === 3) return;
      for (const next of parts) if (!list.includes(next)) extend([...list, next]);
    };
    extend([]);
    expect(lists).toHaveLength(10 + 90 + 720);
    for (const list of lists) {
      const where = list.map((entry) => entry.state).join(", ");
      const read = mergeFromSources(
        tasks,
        list.map((entry) => entry.part.key),
        "repo-1",
        "combine",
      );
      // The first listed part that holds the start decides how: still open
      // refuses (its blocks link was removed), work not home yet waits.
      const holding = list.find(
        (entry) =>
          entry.state === "queued" ||
          entry.state.startsWith("running") ||
          entry.state === "done-coming-home",
      );
      if (holding) {
        expect("sources" in read, where).toBe(false);
        expect(Object.keys(read), where).toEqual([
          holding.state === "done-coming-home" ? "coming" : "refused",
        ]);
        if ("coming" in read) expect(read.coming.task.id, where).toBe(holding.part.id);
        continue;
      }
      if (!("sources" in read)) throw new Error(`${where}: did not start`);
      expect(
        read.sources.map((source) => [source.task.id, source.ref]),
        where,
      ).toEqual(
        list
          .filter((entry) => entry.state === "done-branch-here" || entry.state === "done-saved")
          .map((entry) => [
            entry.part.id,
            entry.state === "done-saved"
              ? `refs/infinitary/kept/${entry.part.id}`
              : `inf/${entry.part.id}`,
          ]),
      );
      expect(
        read.leftOut.map((part) => [part.task.id, part.why]),
        where,
      ).toEqual(
        list
          .filter(
            (entry) => entry.state.startsWith("dropped") || entry.state === "done-nothing-saved",
          )
          .map((entry) => [
            entry.part.id,
            entry.state.startsWith("dropped") ? "dropped" : "nothing-saved",
          ]),
      );
    }
  });

  it("files the parts it combines by key in the order listed, and refuses one unknown, repeated, its own or in another repository", () => {
    const tasks = record();
    const meter = seedPart(tasks, "meter", "running-here");
    const gauge = seedPart(tasks, "gauge", "queued");
    const other = seedTask(tasks, {
      id: "other",
      title: "Elsewhere",
      status: "queued",
      repoId: "repo-2",
    });
    const self = seedTask(tasks, {
      id: "self",
      title: "Combine",
      status: "queued",
      repoId: "repo-1",
    });
    expect(mergeFromShape(tasks, [gauge.id, meter.id], "repo-1", self.id)).toEqual({
      merge_from: [gauge.key, meter.key],
    });
    expect(mergeFromShape(tasks, [meter.id, "nope"], "repo-1", self.id)).toEqual({
      refused: 'Unknown merge_from "nope": name a task by its key.',
    });
    expect(mergeFromShape(tasks, [meter.id, meter.key], "repo-1", self.id)).toEqual({
      refused: `merge_from names ${meter.key} twice.`,
    });
    expect(mergeFromShape(tasks, [meter.id, self.id], "repo-1", self.id)).toEqual({
      refused: "A task cannot combine its own work.",
    });
    expect(mergeFromShape(tasks, [meter.id, other.id], "repo-1", self.id)).toEqual({
      refused: `merge_from ${other.key} is in another project; a task branches only from work in its own project.`,
    });
    expect(mergeFromShape(tasks, [meter.id], "repo-1", self.id)).toEqual({
      refused: "merge_from names two or more tasks.",
    });
  });
});

/** A standing merge approval of `id`'s work, as the captain's merge click records it. */
function approve(tasks: TaskService, id: string) {
  seedDelivery(tasks, id, {
    mergeAuthorization: {
      version: 1,
      id: `approval-${id}`,
      generation: 1,
      issuer: "captain",
      at: 1,
      card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
      target: {
        repoId: "repo-1",
        host: "github.com",
        owner: "example",
        name: "meterlab",
        branch: `inf/${id}`,
        delivery: "direct-pr",
        method: "squash",
      },
      approvedHead: "0f3c9a1e4b7d2c6a8e5f1b3d9c7a2e4f6b8d0c1a",
      proceedWithOpen: false,
      status: "standing",
      lineage: [],
    },
  });
}

// INF-10622 part firstmate-merge-from, the captain's "Yes, the first mate's
// tasks take a list too": the first mate's spawn_crewmate, create_task and
// update_task take merge_from, and the task waits for each listed task.
describe("the first mate's task that combines others", () => {
  /** Every state a listed task can hold when the first mate files the combining task. */
  const LISTED = [
    "queued",
    "running-here",
    "running-approved",
    "done-saved",
    "done-nothing-saved",
    "dropped-saved",
  ] as const;
  type Listed = (typeof LISTED)[number];
  const live = (state: Listed) => state === "queued" || state.startsWith("running");

  /**
   * The formal-verification rule: a task that combines others never starts
   * while a listed task is still open or running, even once the captain
   * approved that task's merge on batched pull requests; it starts once
   * each listed task it waits on closed done, and a listed task dropped
   * after filing leaves a dead wait the first mate hears of
   * (`listDeadBlocked`). Bounded check: every ordered list of two or three
   * distinct tasks over every state above (30 + 120 lists), each filed with
   * the waits `mergeFromWaits` gives, then each listed task it waits on
   * closed done or dropped in every combination (66 + 378 cases), on the real
   * record's ready query, dead-wait query and approval start
   * (`TaskGraph.listReady`, `listDeadBlocked`, `approvedBase`), the answer
   * worked out from the states alone.
   */
  it("waits for every listed task still open or running, starting at no approval, and starts once each closed done", () => {
    const tasks = record();
    const lists: Listed[][] = [];
    const extend = (list: Listed[]) => {
      if (list.length >= 2) lists.push(list);
      if (list.length === 3) return;
      for (const next of LISTED) if (!list.includes(next)) extend([...list, next]);
    };
    extend([]);
    expect(lists).toHaveLength(30 + 120);
    let cases = 0;
    lists.forEach((states, at) => {
      const waited = states.filter(live).length;
      for (let outcomes = 0; outcomes < 2 ** waited; outcomes++) {
        const where = `${states.join(", ")} / outcome ${outcomes}`;
        // Each case seeds its own listed tasks, since closing one is final.
        const listed = states.map((state, place) => {
          const id = `l-${at}-${outcomes}-${place}`;
          seedPart(tasks, id, state === "running-approved" ? "running-here" : (state as State));
          if (state === "running-approved") approve(tasks, id);
          return { state, task: tasks.get(id) as TaskRecord };
        });
        const keys = listed.map((entry) => entry.task.key);
        const waits = mergeFromWaits(tasks, keys);
        expect(waits, where).toEqual(
          listed.filter((entry) => live(entry.state)).map((entry) => entry.task.id),
        );
        const combining = tasks.create({
          id: `combine-${at}-${outcomes}`,
          title: "Combine",
          prompt: "p",
          repoId: "repo-1",
          startPolicy: "when-ready",
          shape: { kind: "implement", delivery_ask: "queue-pr", merge_from: keys },
          ...(waits.length > 0 ? { blockedBy: waits } : {}),
        });
        const ready = () => tasks.graph.listReady().some((row) => row.id === combining.id);
        const dead = () => tasks.graph.listDeadBlocked().some((row) => row.id === combining.id);
        expect(ready(), where).toBe(waited === 0);
        expect(tasks.graph.approvedBase(combining), where).toBeUndefined();
        // Bit n of `outcomes` drops the nth listed task it waits on; a clear bit closes it done.
        const dropped = waits.map((_, n) => Boolean(outcomes & (1 << n)));
        for (const [n, id] of waits.entries())
          tasks.close(
            id,
            dropped[n]
              ? { status: "dropped", reason: "cancelled", actor: "host" }
              : { status: "done", reason: "answered", actor: "host" },
          );
        expect(ready(), where).toBe(!dropped.includes(true));
        expect(dead(), where).toBe(dropped.includes(true));
        tasks.close(combining.id, { status: "dropped", reason: "cancelled", actor: "host" });
        cases++;
      }
    });
    expect(cases).toBe(66 + 378);
  });
});
