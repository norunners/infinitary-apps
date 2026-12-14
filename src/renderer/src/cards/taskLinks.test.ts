import type { TaskBoard, TaskView } from "@shared/tasks";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Which task keys link, for every place the window draws one (FI3-1271):
 * one store for the window reads the board once while anything asks, looks
 * up every key the board does not list once, all of them in one exact-key
 * read (INF-3896); a task's own key on its own record stays text, while a
 * card links every key, its own task's included.
 */

const row = (id: string, key: string) => ({ id, key, waitingCardId: null }) as unknown as TaskView;

let push: ((value: unknown) => void) | null = null;
const subscribe = vi.fn(
  (_read: string, _args: unknown, sink: { onValue: (v: unknown) => void }) => {
    push = sink.onValue;
    return stop;
  },
);
const stop = vi.fn(() => {
  push = null;
});
vi.mock("../plugins/reads/appExecutor", () => ({ appReadExecutor: () => ({ subscribe }) }));
const opened = vi.fn(async (_task: TaskView) => {});
vi.mock("../plugins/point/openTask", () => ({
  openTaskFromKey: (task: TaskView) => opened(task),
}));

// The recorded tasks the board does not list, by key; F13-572 names none.
const earlier: Record<string, TaskView> = {
  "FI3-7": row("t-earlier", "FI3-7"),
  "FI3-572": row("t-near", "FI3-572"),
};
const read = vi.fn(async (_read: string, args: { keys: string[] }) =>
  args.keys.flatMap((key) => earlier[key] ?? []),
);
vi.stubGlobal("window", { infinitary: { plugins: { read } } });

const { linkedKeys, taskKeyGesture, taskKeyIndex } = await import("./taskLinks");
const { taskPeek } = await import("../plugins/point/taskPeek");

const board = (tasks: TaskView[]) =>
  push?.({ seq: 1, at: 1, projects: [], links: [], tasks } as TaskBoard);

afterEach(() => {
  subscribe.mockClear();
  stop.mockClear();
  read.mockClear();
});

describe("the window's task key store", () => {
  it("reads the board once for every asker, and stops when the last lets go", () => {
    const first = taskKeyIndex.watch(["SCR-1"]);
    const second = taskKeyIndex.watch(["SCR-1", "SCR-2"]);
    expect(subscribe).toHaveBeenCalledTimes(1);
    board([row("t1", "SCR-1"), row("t2", "SCR-2")]);
    expect(taskKeyIndex.task("SCR-2")?.id).toBe("t2");
    first();
    expect(stop).not.toHaveBeenCalled();
    second();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("looks up every key the board does not list once, in one read by exact key", async () => {
    const heard = vi.fn();
    const quiet = taskKeyIndex.subscribe(heard);
    const one = taskKeyIndex.watch(["SCR-1", "FI3-7", "F13-572"]);
    const two = taskKeyIndex.watch(["FI3-7"]);
    board([row("t1", "SCR-1")]);
    await vi.waitFor(() => expect(taskKeyIndex.task("FI3-7")?.id).toBe("t-earlier"));
    // One read for the keys the board does not list, each once, however many ask.
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.[0]).toBe("tasks.keys");
    expect(read.mock.calls[0]?.[1].keys.sort()).toEqual(["F13-572", "FI3-7"]);
    expect(taskKeyIndex.task("F13-572")).toBeUndefined();
    expect(heard).toHaveBeenCalled();
    // A later asker of the same key finds it without asking again.
    const three = taskKeyIndex.watch(["FI3-7"]);
    expect(read).toHaveBeenCalledTimes(1);
    for (const done of [one, two, three, quiet]) done();
  });

  it("holds the board for a card's head, answering a task by id and the row waiting on a card (INF-358)", () => {
    const held = taskKeyIndex.hold();
    expect(subscribe).toHaveBeenCalledTimes(1);
    board([
      row("t1", "SCR-1"),
      { ...row("t-decision", "SCR-9"), waitingCardId: "card-fm-3" } as TaskView,
    ]);
    expect(taskKeyIndex.byId("t1")?.key).toBe("SCR-1");
    expect(taskKeyIndex.byId("t-none")).toBeUndefined();
    expect(taskKeyIndex.waitingOn("card-fm-3")?.key).toBe("SCR-9");
    expect(taskKeyIndex.waitingOn("card-other")).toBeUndefined();
    // A key asked for meanwhile keeps the board after the hold lets go.
    const asking = taskKeyIndex.watch(["SCR-1"]);
    held();
    expect(stop).not.toHaveBeenCalled();
    asking();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe("which keys link", () => {
  const task = (key: string) =>
    ({ "SCR-1": { id: "t1" }, "SCR-2": { id: "t2" } })[key] as { id: string } | undefined;

  it("links each recorded task's key, in order, and none that names no task", () => {
    expect(linkedKeys(["SCR-2", "F13-572", "SCR-1"], task)).toEqual(["SCR-2", "SCR-1"]);
  });

  it("leaves the task's own key on its own record as text", () => {
    expect(linkedKeys(["SCR-1", "SCR-2"], task, "t1")).toEqual(["SCR-2"]);
  });
});

/**
 * #311, the captain's "the project key part hover previews the project, and
 * the number part hover previews the task": a card body's frame says only
 * which key and which part; the window reads the task and its project.
 */
describe("a gesture on a part of a key in a card body", () => {
  const ledger = {
    id: "t-ledger",
    key: "INF-9854",
    projectId: "p-infinitary",
    waitingCardId: null,
  } as unknown as TaskView;
  const links = {
    keys: ["INF-9854"],
    lit: null,
    task: (key: string) => (key === "INF-9854" ? ledger : undefined),
  };
  // The frame sits 100px down and 40px in; its card is a little wider.
  const card = { left: 30, top: 90, right: 530, bottom: 690 };
  const frame = {
    getBoundingClientRect: () => ({ left: 40, top: 100, right: 520, bottom: 680 }),
    closest: () => ({ getBoundingClientRect: () => card }),
  } as unknown as HTMLIFrameElement;
  const box = { left: 12, top: 4, right: 40, bottom: 20 };
  const inWindow = { left: 52, top: 104, right: 80, bottom: 120 };
  const context = { frame, links, admitted: true };

  afterEach(() => {
    taskPeek.set(null);
    opened.mockClear();
  });

  it("opens the summary of the task's own project on a rest on its project part", () => {
    taskKeyGesture({ gesture: "rest", key: "INF-9854", part: "project", box }, context);
    expect(taskPeek.get()).toEqual({
      taskId: null,
      projectId: "p-infinitary",
      frame,
      key: inWindow,
      card,
    });
  });

  it("opens the task's summary on a rest on its number part", () => {
    taskKeyGesture({ gesture: "rest", key: "INF-9854", part: "number", box }, context);
    expect(taskPeek.get()).toEqual({ taskId: "t-ledger", frame, key: inWindow, card });
  });

  it("lets the summary go on a leave from either part, and opens the task from either", () => {
    taskKeyGesture({ gesture: "rest", key: "INF-9854", part: "project", box }, context);
    taskKeyGesture({ gesture: "leave", key: "INF-9854", part: "project" }, context);
    expect(taskPeek.get()).toBeNull();
    taskKeyGesture({ gesture: "open", key: "INF-9854", part: "project" }, context);
    taskKeyGesture({ gesture: "open", key: "INF-9854", part: "number" }, context);
    expect(opened.mock.calls).toEqual([[ledger], [ledger]]);
  });

  it("opens nothing for a key that names no linked task, or in a body the captain cannot act on", () => {
    taskKeyGesture({ gesture: "rest", key: "INF-1", part: "project", box }, context);
    expect(taskPeek.get()).toBeNull();
    taskKeyGesture(
      { gesture: "rest", key: "INF-9854", part: "project", box },
      { ...context, admitted: false },
    );
    expect(taskPeek.get()).toBeNull();
  });
});
