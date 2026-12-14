import type { Card } from "@shared/cards";
import type { TaskBoard } from "@shared/tasks";
import type { WorkPosture } from "@shared/workPosture";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "./seedTask";
import { TaskProtocol } from "./taskProtocol";
import type { TaskProtocolOptions } from "./taskProtocolOptions";
import { TaskService } from "./taskService";
import type { PresentationSource } from "./taskWriter";
import { WorkPresentation } from "./workPresentation";

/**
 * INF-12309: on alpha.169 a board update after a card change cost three
 * times one after a task write, because it read every shown row's live
 * facts again, which the presentation pass after it read once more. A card
 * or a computer's load now leaves the live rows to that pass (INF-12314,
 * the approved fix): these tests hold the board to what it showed before
 * once the pass has run, and the update to no re-read of its own.
 */

afterEach(() => {
  vi.useRealTimers();
});

/** What the host's live facts read now; each change below moves one of them with no row written. */
type Host = {
  posture: WorkPosture;
  job: boolean;
  reach: "in-reach" | "out-of-reach";
  repoName: string;
  /** What the closed row's standing move still waits for (its runs in the line). */
  moveWaitsFor: string[];
  cards: Card[];
};

const decisionCard: Card = {
  id: "card-review-scope",
  taskId: "active",
  author: "crewmate",
  priority: 1,
  title: "Which records should the export include?",
  meta: "",
  body: "",
  actions: [
    { id: "open-only", label: "Open tasks only", default: true },
    { id: "all", label: "Every task" },
  ],
  status: "ready",
  createdAt: 1,
};

function world() {
  vi.useFakeTimers();
  const db = freshDatabase();
  const tasks = new TaskService({ db, now: () => 10_000 });
  const host: Host = {
    posture: { state: "active", reason: "turn" },
    job: false,
    reach: "in-reach",
    repoName: "nimbus-api",
    moveWaitsFor: ["the commands it started finish"],
    cards: [],
  };
  seedTask(tasks, {
    id: "active",
    title: "Export the task record as CSV",
    status: "running",
    repoId: "r1",
  });
  seedTask(tasks, {
    id: "open",
    title: "Add a retry to the sync upload",
    status: "queued",
    repoId: "r1",
    deviceId: "studio",
  });
  seedTask(tasks, {
    id: "moved",
    title: "Profile the search index build",
    status: "running",
    repoId: "r1",
  });
  tasks.placement.setComputerMove("moved", {
    from: "this-mac",
    to: "studio",
    by: "captain",
    at: 1,
    phase: "waiting",
  });
  // Closed while its move still waits: the move sweep clears it on its next pass.
  tasks.close("moved", { status: "done", reason: "settled", actor: "host" });
  seedTask(tasks, {
    id: "done",
    title: "Fix the board's sort order",
    status: "completed",
    repoId: "r1",
  });
  tasks.close("done", { status: "done", reason: "merged", actor: "host" });
  const options = {
    tasks,
    repos: {
      get: (id: string) =>
        id === "r1"
          ? { name: host.repoName, delivery: "direct-pr" as const, autonomy: false }
          : undefined,
    },
    cards: { listOpen: () => host.cards, snapshot: () => host.cards },
    workPosture: (record: TaskRecord): WorkPosture =>
      record.status === "active" ? host.posture : { state: "idle", reason: "inactive" },
    waitFacts: (record: TaskRecord) =>
      record.status === "active"
        ? { job: host.job, timerOwned: false }
        : { job: false, timerOwned: false },
    place: (record: TaskRecord) =>
      record.deviceId
        ? {
            name: "Studio Mac",
            where: "on Studio Mac",
            reach: record.status === "open" ? host.reach : ("in-reach" as const),
          }
        : undefined,
    computerMove: (record: TaskRecord) => {
      const move = record.shape?.computer_move;
      // As the real reading: an undoing move shows nothing.
      return move && move.phase !== "undoing"
        ? {
            computerMove: {
              from: move.from,
              to: move.to,
              state: move.phase,
              waitingFor: host.moveWaitsFor,
            },
          }
        : {};
    },
    // The record's clock, so the closed rows are within the board's week.
    now: () => 10_000,
    coalesceMs: 40,
  } satisfies Partial<TaskProtocolOptions>;
  const postureReads = vi.fn();
  const protocol = new TaskProtocol({
    ...options,
    workPosture: (record) => {
      postureReads(record.id);
      return options.workPosture(record);
    },
    broadcastEvent: () => {},
    emit: () => {},
  });
  const presentation = new WorkPresentation({ tasks, protocol, broadcastEvent: () => {} });
  /** The board a protocol that kept nothing builds from the same record and host facts. */
  const fresh = (): TaskBoard => {
    const other = new TaskProtocol({ ...options, broadcastEvent: () => {}, emit: () => {} });
    try {
      return other.board();
    } finally {
      other.dispose();
    }
  };
  const row = (id: string) => protocol.board().tasks.find((view) => view.id === id);
  expect(
    protocol
      .board()
      .tasks.map((view) => view.id)
      .sort(),
  ).toEqual(["active", "done", "moved", "open"]);
  return {
    tasks,
    host,
    protocol,
    fresh,
    row,
    postureReads,
    close: () => {
      presentation.dispose();
      protocol.dispose();
      db.close();
    },
  };
}

type World = ReturnType<typeof world>;

const flip = (posture: WorkPosture): WorkPosture =>
  posture.state === "active"
    ? { state: "idle", reason: "captain" }
    : { state: "active", reason: "turn" };

/** Every change a card, a load or a project makes, with no row written, and a task write. */
const CHANGES: Record<string, (w: World) => void> = {
  // A card raised or answered moves the active row's posture and its card facts.
  cards: (w) => {
    w.host.posture = flip(w.host.posture);
    w.host.cards = w.host.cards.length ? [] : [decisionCard];
    w.tasks.invalidatePresentation("cards");
  },
  // A computer's declared runs: the open row's computer and the closed row's move.
  "computer-loads": (w) => {
    w.host.reach = w.host.reach === "in-reach" ? "out-of-reach" : "in-reach";
    w.host.moveWaitsFor = w.host.moveWaitsFor.length ? [] : ["the commands it started finish"];
    w.tasks.invalidatePresentation("computer-loads");
  },
  // This computer's heavy-run line: the active row's running job.
  "load-line": (w) => {
    w.host.job = !w.host.job;
    w.tasks.invalidatePresentation("load-line");
  },
  // A project renamed: every row's repository name, closed rows included.
  projects: (w) => {
    w.host.repoName = w.host.repoName === "nimbus-api" ? "nimbus-service" : "nimbus-api";
    w.tasks.invalidatePresentation("projects");
  },
  unnamed: (w) => {
    w.host.posture = flip(w.host.posture);
    w.tasks.invalidatePresentation();
  },
  write: (w) => w.tasks.noteProgress("active", "Wrote the CSV header row."),
};

/** Every order of up to `length` changes, repeats included. */
function orders(length: number): string[][] {
  const names = Object.keys(CHANGES);
  const all: string[][] = [];
  let level: string[][] = [[]];
  for (let n = 0; n < length; n += 1) {
    level = level.flatMap((order) => names.map((name) => [...order, name]));
    all.push(...level);
  }
  return all;
}

describe("a card or load change's board update (INF-12309)", () => {
  // The approved fix's own test: the posture a card change moved reaches the
  // active task's row by the presentation pass, not by the update's re-read.
  it("brings a card change's posture to its active row with the presentation pass", async () => {
    const w = world();
    try {
      w.protocol.board();
      await vi.runAllTimersAsync();
      expect(w.row("active")?.workPosture).toEqual({ state: "active", reason: "turn" });

      w.host.posture = { state: "idle", reason: "captain" };
      w.tasks.invalidatePresentation("cards");
      await vi.runAllTimersAsync();

      expect(w.row("active")?.workPosture).toEqual({ state: "idle", reason: "captain" });
      expect(w.protocol.board()).toEqual(w.fresh());
    } finally {
      w.close();
    }
  });

  it("reads only the closed row holding a move in the update a card change sets off", async () => {
    const w = world();
    try {
      w.protocol.board();
      await vi.runAllTimersAsync();
      w.postureReads.mockClear();

      w.tasks.invalidatePresentation("cards");
      await vi.advanceTimersByTimeAsync(40);
      // The board update has run; the pass, a quarter second after, has not.
      expect(w.postureReads.mock.calls.map(([id]) => id)).toEqual(["moved"]);
    } finally {
      w.close();
    }
  });

  // Bounded check: every order of up to three changes from six kinds (258 orders).
  // Each order builds a fresh world, so on a hosted Linux runner it outlasts vitest's 5 s default.
  it("equals a board built from nothing once the pass has run, after every order of up to three changes", async () => {
    const stale: string[] = [];
    for (const order of orders(3)) {
      const w = world();
      try {
        w.protocol.board();
        await vi.runAllTimersAsync();
        for (const name of order) {
          CHANGES[name]?.(w);
          await vi.runAllTimersAsync();
          const board = w.protocol.board();
          const expected = w.fresh();
          if (JSON.stringify(board) !== JSON.stringify(expected)) {
            stale.push(`${order.join(" > ")} (after ${name})`);
            break;
          }
        }
      } finally {
        w.close();
      }
    }
    expect(stale).toEqual([]);
  }, 60_000);

  it("covers every presentation source", () => {
    const sources: Record<PresentationSource, true> = {
      cards: true,
      "computer-loads": true,
      "load-line": true,
      projects: true,
    };
    for (const source of Object.keys(sources)) expect(Object.keys(CHANGES)).toContain(source);
  });
});
