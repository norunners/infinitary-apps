import type { TaskView } from "@shared/tasks";
import { describe, expect, it } from "vitest";
import { type CaptainConnection, captainAxi } from "./captainCommands";

/**
 * INF-7344's approved plan: the app's status command counts working the way
 * the Tasks list does, leaving out a task that rests on someone outside or on
 * the captain's own put-off ("waits on a clock should count. my own put off
 * should not"), and names each rest's count apart. Driven through the
 * command's home view on a board the app's own read answers.
 */

function task(id: string, workPosture: TaskView["workPosture"]): TaskView {
  return {
    id,
    key: `INF-${id}`,
    title: `Task ${id}`,
    projectId: "p",
    kind: "work",
    status: "active",
    activity: "idle",
    requiredAction: null,
    waitingCardId: null,
    minimizedCardId: null,
    captainWait: null,
    startPolicy: "when-ready",
    startAttempt: null,
    workPosture,
  } as unknown as TaskView;
}

function connectionWith(tasks: TaskView[], at = 0): CaptainConnection {
  const values: Record<string, unknown> = {
    "inf:cards:list": [],
    "inf:tasks:board": { tasks, projects: [], at },
    "inf:crew:counts": { working: 0, idle: 0, queued: 0 },
    "inf:quota:snapshot": { providers: [] },
  };
  return {
    call: async (_command, _op, input) => ({
      kind: "answer",
      answer: { data: { value: values[(input as { channel: string }).channel] } },
    }),
  } as CaptainConnection;
}

describe("the status command's task counts", () => {
  // INF-9261 splits Working as the pill does: moving work works now, a clock wait and a checks wait stand idle.
  it("counts moving work as working, a clock or checks wait as idle, and names each rest apart", async () => {
    const connection = connectionWith([
      task("1", { state: "active", reason: "turn" }),
      task("6", { state: "active", reason: "checks" }),
      task("2", { state: "idle", reason: "timed-wait", putOff: "date" }),
      task("3", { state: "idle", reason: "checks", maintainers: true }),
      task("4", { state: "idle", reason: "inactive", outside: "the caterer" }),
      task("5", { state: "idle", reason: "captain", putOff: "word" }),
    ]);
    const home = (await captainAxi("0.0.0", async () => connection).home(connection)) as Record<
      string,
      unknown
    >;
    expect(home.tasks).toBe(
      "0 waiting on you · 1 working · 2 idle · 2 waiting on others · 1 put off by you · 0 queued · 0 in the backlog · 0 done this week",
    );
    expect(home.working).toEqual([{ key: "INF-1", title: "Task 1", activity: "idle" }]);
  });

  // The captain's answer on INF-11309's review: "Take closed plans out of
  // Done after seven days unless pinned"; the board still holds such a plan
  // as the parent of its open part.
  it("counts a plan closed before the week, held as an open part's parent, as not done this week", async () => {
    const day = 24 * 60 * 60 * 1000;
    const at = 30 * day;
    const closed = (id: string, closedAt: number) =>
      ({ ...task(id, undefined), status: "done", activity: null, closedAt }) as unknown as TaskView;
    const part = { ...task("2", { state: "active", reason: "turn" }), parentId: "1" } as TaskView;
    const connection = connectionWith([closed("1", at - 8 * day), part, closed("3", at - day)], at);
    const home = (await captainAxi("0.0.0", async () => connection).home(connection)) as Record<
      string,
      unknown
    >;
    expect(home.tasks).toBe(
      "0 waiting on you · 1 working · 0 idle · 0 queued · 0 in the backlog · 1 done this week",
    );
  });
});
