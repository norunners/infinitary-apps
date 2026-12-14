import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import type { TaskEvent, TaskEventActor } from "../storage/taskEventStore";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";
import { TIMELINE_CAP } from "./timelineCompaction";

/**
 * Timeline compaction and the lines a once-per-stay guard reads back
 * (#1110; docs/task-retention.md, "Ordinary timeline history";
 * docs/report-sort.md, "The next-move check"), checked over seeded random
 * histories of real writes on a started task and an unstarted one, each
 * long enough to pass the cap several times:
 *
 * 1. However many lines a task's timeline holds, compaction never removes or
 *    changes a card's raised line or a line that stopped or started the
 *    task: a move into or out of the backlog, an edit of its start policy,
 *    a record of the captain's stop, or a failed start back on request.
 * 2. Every other ordinary line still folds: after each write the timeline
 *    holds at most TIMELINE_CAP lines, or at most one line compaction may
 *    fold (the compacted head, or a lone ordinary line).
 */

const SEED = 1110;
const CASES = 6;
const STEPS = 1400;
const STARTED = "started";
const UNSTARTED = "unstarted";

/** The provenance kinds docs/task-retention.md names as exempt, typed here rather than read from the code under test. */
const PROVENANCE = new Set([
  "decided",
  "steered",
  "interrupted",
  "report",
  "card_resolved",
  "briefed",
]);

/** A guard line as docs/report-sort.md names it, read from the line's own kind and data. */
function isGuardLine(event: TaskEvent): boolean {
  if (event.kind === "card_raised") return true;
  if (event.kind !== "note" && event.kind !== "status") return false;
  const data = event.data ?? {};
  const changes = data.changes as { startPolicy?: unknown } | undefined;
  return (
    data.backlog !== undefined ||
    data.startPolicy !== undefined ||
    changes?.startPolicy !== undefined ||
    data.captainStop !== undefined
  );
}

function mayFold(event: TaskEvent): boolean {
  return !PROVENANCE.has(event.kind) && event.data?.journal !== true && !isGuardLine(event);
}

function random(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    // The high bits: the low bits of this generator repeat with a short period.
    return (state >>> 16) % n;
  };
}

type Op = {
  name: string;
  task: string;
  /** Runs the write and answers how many guard lines it wrote. */
  run: () => number;
};

function history(seed: number) {
  const pick = random(seed);
  const db = freshDatabase();
  let now = 1_000;
  const tasks = new TaskService({ db, now: () => now });
  seedTask(tasks, {
    id: STARTED,
    title: "Watch the nightly build",
    status: "idle",
    createdAt: now,
  });
  seedTask(tasks, {
    id: UNSTARTED,
    title: "Read secrets through the owner",
    status: "queued",
    startPolicy: "on-request",
    createdAt: now,
  });
  const actor = (): TaskEventActor => (pick(2) === 0 ? "captain" : "firstmate");
  const ordinary = (task: string): Op[] => [
    {
      name: "report",
      task,
      run: () => {
        tasks.turns.recordReport(task, { text: `Still watching the nightly run at ${now}.` });
        return 0;
      },
    },
    {
      name: "progress",
      task,
      run: () => {
        tasks.noteProgress(task, `Checked the build log at ${now}.`);
        return 0;
      },
    },
    {
      name: "note",
      task,
      run: () => {
        tasks.note(task, "The job is still running.", { news: false });
        return 0;
      },
    },
    {
      name: "card",
      task,
      run: () => {
        tasks.capture.recordCardRaised(task, {
          cardId: `card-next-move-${task}-${pick(3)}`,
          kind: "decision",
          title: "Start it?",
          actor: "host",
        });
        return 1;
      },
    },
  ];
  const ops: Op[] = [
    ...ordinary(STARTED),
    {
      name: "backlog",
      task: STARTED,
      run: () => {
        if (tasks.get(STARTED)?.backlogSince == null) {
          const moved = tasks.starts.setQueued(STARTED, "unqueue-task", { actor: actor() });
          return moved.ok && moved.changed ? 1 : 0;
        }
        return tasks.starts.leaveBacklog(STARTED, { actor: actor() }) ? 1 : 0;
      },
    },
    {
      name: "captain-stop",
      task: STARTED,
      run: () => {
        const stopped = tasks.starts.declareCaptainStop(STARTED, "firstmate");
        return stopped.ok && stopped.changed ? 1 : 0;
      },
    },
    ...ordinary(UNSTARTED),
    {
      name: "queue",
      task: UNSTARTED,
      run: () => {
        const policy = tasks.get(UNSTARTED)?.startPolicy;
        const queued = tasks.starts.setQueued(
          UNSTARTED,
          policy === "on-request" ? "queue-task" : "unqueue-task",
          { actor: actor() },
        );
        return queued.ok && queued.changed ? 1 : 0;
      },
    },
    {
      name: "policy-edit",
      task: UNSTARTED,
      run: () => {
        const policy = tasks.get(UNSTARTED)?.startPolicy;
        const next = policy === "on-request" ? "when-ready" : "on-request";
        return tasks.updateFields(UNSTARTED, { startPolicy: next }, actor()).length > 0 ? 1 : 0;
      },
    },
    {
      name: "failed-start",
      task: UNSTARTED,
      run: () => {
        // The claim's own "starting" line carries no data and still folds.
        if (!tasks.starts.claimForDispatch(UNSTARTED)) return 0;
        tasks.starts.returnStart(UNSTARTED, { kind: "failed", reason: "no account served it" });
        return 1;
      },
    },
    {
      name: "captain-stop",
      task: UNSTARTED,
      run: () => {
        const stopped = tasks.starts.declareCaptainStop(UNSTARTED, "firstmate");
        return stopped.ok && stopped.changed ? 1 : 0;
      },
    },
  ];
  // Each history leans on its own mix, so some pass the cap on reports
  // alone and fold every other line as it is written, as #1110's task did.
  const weights = ops.map((op) => (op.name === "report" ? 1 + pick(40) : 1 + pick(8)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const next = (): Op => {
    let roll = pick(total);
    for (const [index, op] of ops.entries()) {
      roll -= weights[index] ?? 0;
      if (roll < 0) return op;
    }
    return ops[0] as Op;
  };
  // Some writes share a millisecond, as a burst of lines does, so a fold
  // takes whole timestamps (compactTimeline).
  const tick = () => {
    now += pick(2);
  };
  return { db, tasks, next, tick };
}

describe("timeline compaction keeps the lines a guard reads (#1110)", () => {
  it("never folds a card's raised line or a stop line, and still folds every other ordinary line", () => {
    let longest = 0;
    let guardsPastCap = 0;
    for (let index = 0; index < CASES; index += 1) {
      const { db, tasks, next, tick } = history(SEED + index);
      try {
        const kept = new Map(
          [STARTED, UNSTARTED].map((task) => [
            task,
            new Map(
              tasks
                .timeline(task)
                .filter(isGuardLine)
                .map((event) => [event.id, JSON.stringify(event)]),
            ),
          ]),
        );
        for (let step = 0; step < STEPS; step += 1) {
          tick();
          const op = next();
          const wrote = op.run();
          const where = `case ${index}, step ${step}, ${op.name} on ${op.task}`;
          const timeline = tasks.timeline(op.task);
          const guards = kept.get(op.task) as Map<number, string>;
          const present = new Map(
            timeline.filter(isGuardLine).map((event) => [event.id, JSON.stringify(event)]),
          );
          for (const [id, line] of guards)
            expect(present.get(id), `${where}: guard line ${id} kept whole`).toBe(line);
          expect(present.size, `${where}: every guard line written is on the timeline`).toBe(
            guards.size + wrote,
          );
          for (const [id, line] of present) guards.set(id, line);
          const foldable = timeline.filter(mayFold).length;
          if (timeline.length > TIMELINE_CAP) {
            expect(
              foldable,
              `${where}: past the cap only one foldable line stays`,
            ).toBeLessThanOrEqual(1);
            guardsPastCap += wrote;
          }
          longest = Math.max(longest, timeline.length);
        }
      } finally {
        db.close();
      }
    }
    // The histories reached the case #1110 needs: guard lines written while
    // the exempt lines alone held the timeline past the cap.
    expect(longest).toBeGreaterThan(TIMELINE_CAP + 100);
    expect(guardsPastCap).toBeGreaterThan(100);
  });
});
