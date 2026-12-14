import type Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { outsideCensus } from "../../../tests/helpers/statementCheck";
import { askEndingOf } from "../orchestrator/askEnding";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

/**
 * The open threads read ahead (INF-11590's answer, the fix its card
 * specified): `openThreads` reads the walk's facts for every open message
 * at once, one statement per kind for each level of work, and must return
 * exactly the threads each message's own walk returns (`thread`, which
 * reads with no read-ahead).
 */
function fixture() {
  const db = freshDatabase();
  let clock = 1_000;
  const now = () => (clock += 1);
  const tasks = new TaskService({ db, strict: true, now });
  const ending = askEndingOf(tasks, {
    values: () => [],
    stored: () => undefined,
    shownAt: () => 0,
    seenCards: () => [],
  });
  const message = (id: string, taskId: string, options: { tie?: boolean } = {}) => {
    tasks.capture.openAsk({ id, text: `Message ${id}` });
    tasks.capture.attachAsk(id, taskId, "tool:spawn_crewmate", !options.tie, options.tie);
    tasks.capture.closeAsk(id, "closed");
  };
  const keyOf = (id: string) => tasks.get(id)?.key;
  return { db, tasks, ending, message, keyOf, now };
}
type Fixture = ReturnType<typeof fixture>;

/**
 * Every way work goes on from a task, and the origins that stop or join a
 * thread: each adds task `id` after `earlier`.
 */
const HOPS = {
  part: (f: Fixture, earlier: string, id: string) =>
    seedTask(f.tasks, { id, title: `Part ${id}`, status: "idle", parentId: earlier }),
  handed: (f: Fixture, earlier: string, id: string) => {
    seedTask(f.tasks, { id, title: `Replacement ${id}`, status: "idle" });
    f.tasks.graph.link(earlier, id, "replaced-by", "firstmate");
  },
  basis: (f: Fixture, earlier: string, id: string) =>
    seedTask(f.tasks, {
      id,
      title: `Built on ${earlier}`,
      status: "idle",
      shape: { kind: "implement", basis: f.keyOf(earlier) },
    }),
  retry: (f: Fixture, earlier: string, id: string) =>
    seedTask(f.tasks, {
      id,
      title: `Retry of ${earlier}`,
      status: "idle",
      shape: { kind: "implement", escalate_from: f.keyOf(earlier) },
    }),
  branch: (f: Fixture, earlier: string, id: string) =>
    seedTask(f.tasks, {
      id,
      title: `Branched from ${earlier}`,
      status: "idle",
      shape: { kind: "implement", branch_from: f.keyOf(earlier) },
    }),
  escalated: (f: Fixture, earlier: string, id: string) => {
    seedTask(f.tasks, { id, title: `Stronger model for ${earlier}`, status: "idle" });
    f.tasks.turns.recordEscalation({
      from: { id: earlier, key: f.keyOf(earlier) ?? earlier },
      to: { id, key: f.keyOf(id) ?? id },
      attempt: 2,
      tier: "high",
    });
  },
  merge: (f: Fixture, earlier: string, id: string) => {
    seedTask(f.tasks, { id, title: `Continue: ${earlier}`, status: "idle" });
    f.tasks.graph.linkMergeStep(id, earlier, f.now(), true);
  },
  // A click on a card raised on the earlier task: joins once that task is in the thread.
  card: (f: Fixture, earlier: string, id: string) => {
    const cardId = `card-${id}`;
    f.tasks.capture.recordCardRaised(earlier, { cardId, kind: "choice", title: "Pick one" });
    seedTask(f.tasks, { id, title: `Chosen ${id}`, status: "idle", parentId: earlier });
    f.tasks.capture.saveOrigin(id, { kind: "chose", cardId, card: "Pick one", choice: "go" });
  },
  // A click on a card no task in the thread raised: stays out.
  "card elsewhere": (f: Fixture, earlier: string, id: string) => {
    const cardId = `card-${id}`;
    seedTask(f.tasks, { id: `${id}-other`, title: "Unrelated work", status: "idle" });
    f.tasks.capture.recordCardRaised(`${id}-other`, { cardId, kind: "choice", title: "Other" });
    seedTask(f.tasks, { id, title: `Chosen ${id}`, status: "idle", parentId: earlier });
    f.tasks.capture.saveOrigin(id, { kind: "chose", cardId, card: "Other", choice: "go" });
  },
  report: (f: Fixture, earlier: string, id: string) => {
    seedTask(f.tasks, { id, title: `Passed on ${id}`, status: "idle", parentId: earlier });
    f.tasks.capture.saveOrigin(id, { kind: "report", taskId: earlier });
  },
  // Another message started it: its own thread, never this one's.
  asked: (f: Fixture, earlier: string, id: string) => {
    seedTask(f.tasks, { id, title: `Asked ${id}`, status: "idle", parentId: earlier });
    f.message(`${id}-ask`, id);
  },
  automation: (f: Fixture, earlier: string, id: string) => {
    seedTask(f.tasks, { id, title: `Automated ${id}`, status: "idle", parentId: earlier });
    f.tasks.capture.saveOrigin(id, { kind: "automation", ruleId: `rule-${id}` });
  },
} satisfies Record<string, (f: Fixture, earlier: string, id: string) => unknown>;
type Hop = keyof typeof HOPS;
const KINDS = Object.keys(HOPS) as Hop[];

/** Each statement the reads in `read` ran, by its text, as SQLite runs it. */
function statementsRun(db: Database.Database, read: () => void): string[] {
  const statement = Object.getPrototypeOf(db.prepare("SELECT 1")) as Database.Statement;
  const { get, all } = statement;
  const sources: string[] = [];
  statement.get = function (...args: unknown[]) {
    sources.push(this.source);
    return get.apply(this, args as never);
  };
  statement.all = function (...args: unknown[]) {
    sources.push(this.source);
    return all.apply(this, args as never);
  };
  try {
    read();
  } finally {
    statement.get = get;
    statement.all = all;
  }
  return sources;
}

/** The reads the walk makes for one task alone, which the read-ahead replaces. */
const ONE_TASK_READS = [
  /FROM tasks WHERE id = \?/,
  /FROM tasks WHERE parent_id = \?/,
  /FROM task_links WHERE from_id = \? AND type = \?/,
  /FROM task_links WHERE to_id = \? ORDER/,
  /WHERE kind = \? AND upper\(trim\(ref\)\)/,
  /WHERE task_id = \? AND kind = 'escalated'/,
  /WHERE task_id = \? AND \(kind = 'ask'/,
];

describe("the open threads read ahead", () => {
  // INF-11590's spec, step 4: one task's work goes on through every kind of
  // link at once, so the read-ahead orders the work after it as the walk does.
  it("returns each message's own thread when one task's work goes on through every link", () => {
    const f = fixture();
    try {
      outsideCensus(() => {
        seedTask(f.tasks, { id: "root", title: "Plan the release", status: "running" });
        f.message("m-root", "root");
        for (const kind of KINDS) HOPS[kind](f, "root", `root-${kind.replace(" ", "-")}`);
        // Two levels deep, so the read-ahead walks past the first.
        HOPS.part(f, "root-part", "root-part-part");
        HOPS.escalated(f, "root-handed", "root-handed-stronger");
        seedTask(f.tasks, { id: "asked-about", title: "Question raised", status: "idle" });
        f.message("m-tie", "asked-about", { tie: true });
      });
      const threads = f.ending.openThreads();
      const alone = threads.map((thread) => f.ending.thread(thread.ask.id));
      expect(threads).toEqual(alone);
      const root = threads.find((thread) => thread.ask.id === "m-root");
      expect(root?.work.map((task) => task.id).sort()).toEqual(
        [
          "root",
          "root-part",
          "root-part-part",
          "root-handed",
          "root-handed-stronger",
          "root-basis",
          "root-retry",
          "root-branch",
          "root-escalated",
          "root-merge",
          "root-card",
          "root-report",
        ].sort(),
      );
      expect(threads.find((thread) => thread.ask.id === "m-tie")?.tied).toEqual(
        new Set(["asked-about"]),
      );
    } finally {
      f.db.close();
    }
  });

  it("reads no task alone when every task is within the read-ahead's levels", () => {
    const f = fixture();
    try {
      outsideCensus(() => {
        seedTask(f.tasks, { id: "root", title: "Plan the release", status: "running" });
        f.message("m-root", "root");
        for (const kind of KINDS) HOPS[kind](f, "root", `root-${kind.replace(" ", "-")}`);
      });
      const run = statementsRun(f.db, () => f.ending.openThreads());
      expect(run.filter((source) => ONE_TASK_READS.some((read) => read.test(source)))).toEqual([]);
    } finally {
      f.db.close();
    }
  });

  // Bounded check: every chain of up to three hops of every kind, each chain
  // its own message, all read ahead in one projection.
  it("returns each message's own thread for every chain of up to three links", () => {
    const f = fixture();
    const chains: Hop[][] = [];
    const extend = (chain: Hop[]): void => {
      if (chain.length) chains.push(chain);
      if (chain.length < 3) for (const kind of KINDS) extend([...chain, kind]);
    };
    extend([]);
    try {
      outsideCensus(() =>
        chains.forEach((chain, index) => {
          const ids = [0, ...chain.map((_, hop) => hop + 1)].map((at) => `c${index}-t${at}`);
          seedTask(f.tasks, { id: ids[0] as string, title: `Chain ${index}`, status: "running" });
          f.message(`c${index}`, ids[0] as string);
          chain.forEach((hop, at) => {
            HOPS[hop](f, ids[at] as string, ids[at + 1] as string);
          });
        }),
      );
      const threads = f.ending.openThreads();
      expect(threads.filter((thread) => /^c\d+$/.test(thread.ask.id))).toHaveLength(
        KINDS.length + KINDS.length ** 2 + KINDS.length ** 3,
      );
      for (const thread of threads)
        expect(thread, thread.ask.id).toEqual(f.ending.thread(thread.ask.id));
    } finally {
      f.db.close();
    }
  });

  it("reads escalations through the escalation index", () => {
    const f = fixture();
    try {
      seedTask(f.tasks, { id: "first", title: "First attempt", status: "idle" });
      HOPS.escalated(f, "first", "second");
      f.message("m-first", "first");
      // The read-ahead's read, then the walk's own for one message.
      const run = statementsRun(f.db, () => {
        f.ending.openThreads();
        f.ending.thread("m-first");
      });
      const reads = [...new Set(run.filter((source) => source.includes("kind = 'escalated'")))];
      expect(reads).toHaveLength(2);
      for (const source of reads) {
        const nulls = source
          .split("?")
          .slice(1)
          .map(() => null);
        const plan = f.db.prepare(`EXPLAIN QUERY PLAN ${source}`).all(...nulls) as {
          detail: string;
        }[];
        expect(plan.map((row) => row.detail).join(" / ")).toContain(
          "USING INDEX task_events_escalated",
        );
      }
    } finally {
      f.db.close();
    }
  });
});
