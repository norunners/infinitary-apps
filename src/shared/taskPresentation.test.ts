import { describe, expect, it } from "vitest";
import { inLanguage } from "./i18n/current";
import * as m from "./i18n/messages.generated.ts";
import {
  STARTED_BACKLOG_REASON,
  type TaskStatusInput,
  taskStatusLabel,
  taskStatusOf,
  waitRecordedTime,
} from "./taskPresentation";
import type { TaskPlace, TaskView } from "./tasks";
import { presentTask } from "./taskWaiting";

const base: TaskStatusInput = {
  status: "open",
  activity: null,
  closedReason: null,
  startPolicy: "on-request",
  flags: { blocked: false, held: false, needsYou: false, ready: true },
  waitingCardId: null,
  children: { total: 0, closed: 0 },
};
const read = (changes: Partial<TaskStatusInput>) => taskStatusOf({ ...base, ...changes });
describe("one task status", () => {
  // INF-5578 finding 4: a passed review read "No continuing work" for a day
  // while its change waited on a task held for an app update. The row names
  // where its wait stops and until when, from the view's typed chain.
  it("names where a started task's wait stops, and that task's hold", () => {
    const now = Date.UTC(2026, 10, 20, 21, 0);
    const until = Date.UTC(2026, 10, 21, 20, 0);
    const review = {
      status: "active",
      activity: "idle",
      workPosture: { state: "idle", reason: "inactive" },
    } as const;
    const reason = (changes: Partial<TaskStatusInput>) =>
      taskStatusOf({ ...base, ...review, ...changes }, now).reason;
    // The review: its change, and the held task that change waits on.
    expect(reason({ waitChain: { on: "INF-5278", end: "INF-5277", until } })).toBe(
      m.taskWaitChainUntil({ on: "INF-5278", end: "INF-5277", time: waitRecordedTime(until, now) }),
    );
    expect(reason({ waitChain: { on: "INF-5278", end: "INF-5277", update: true } })).toBe(
      m.taskWaitChainUpdate({ on: "INF-5278", end: "INF-5277" }),
    );
    expect(reason({ waitChain: { on: "INF-5278", end: "INF-5277" } })).toBe(
      m.taskWaitChainVia({ on: "INF-5278", end: "INF-5277" }),
    );
    expect(reason({ waitChain: { on: "INF-5278" } })).toBe(m.taskWaitOn({ on: "INF-5278" }));
    // The change itself, waiting on the held task by its own blocks link.
    const dependency = { state: "idle", reason: "dependency" } as const;
    expect(
      reason({
        workPosture: dependency,
        blockedBy: ["INF-5277"],
        waitChain: { on: "INF-5277", until },
      }),
    ).toBe(m.taskWaitOnUntil({ on: "INF-5277", time: waitRecordedTime(until, now) }));
    expect(
      reason({
        workPosture: dependency,
        blockedBy: ["INF-5277"],
        waitChain: { on: "INF-5277", update: true },
      }),
    ).toBe(m.taskWaitOnUpdate({ on: "INF-5277" }));
    // A row working, or failing at its provider, keeps its own words.
    expect(
      taskStatusOf(
        {
          ...base,
          status: "active",
          activity: "running",
          workPosture: { state: "active", reason: "turn" },
          waitChain: { on: "INF-5278" },
        },
        now,
      ).reason,
    ).toBe("");
    expect(
      reason({
        workPosture: { state: "idle", reason: "inactive", atProvider: "stuck" },
        waitChain: { on: "INF-5278" },
      }),
    ).not.toBe(m.taskWaitOn({ on: "INF-5278" }));
  });
  // INF-2062: started work back in the backlog reads as Backlog, marked started, since it went.
  it("reads started work in the backlog as Backlog, marked started, with its wait", () => {
    const parked = read({ status: "active", activity: "idle", backlogSince: 9 });
    expect(parked).toMatchObject({ mark: "backlog", word: "Backlog", since: 9 });
    expect(taskStatusLabel(parked)).toBe(`Backlog · ${STARTED_BACKLOG_REASON}`);
  });
  // #357: a stop the crew declared names who stopped it and why on the tile.
  it("reads a crew stop as Backlog with who stopped it and why", () => {
    const why = "CONTRIBUTING.md asks a maintainer first";
    const own = read({
      status: "active",
      activity: "idle",
      backlogSince: 9,
      backlogStop: { by: "crewmate", why, until: "a maintainer replies" },
    });
    expect(own).toMatchObject({ mark: "backlog", reason: `Stopped by its crewmate · ${why}` });
    const review = read({
      status: "active",
      activity: "idle",
      backlogSince: 9,
      backlogStop: { by: "review", review: "INF-12", why, until: "a maintainer replies" },
    });
    expect(review.reason).toBe(`Stopped by its review INF-12 · ${why}`);
  });
  it.each([
    [{}, "backlog", "Backlog"],
    [{ startPolicy: "when-ready" }, "queued", "Queued"],
    [{ status: "active", activity: "running" }, "working", "Working"],
    [{ status: "active", activity: "idle" }, "idle", "Idle"],
    [{ status: "active", activity: "interrupted" }, "interrupted", "Interrupted"],
    [{ waitingCardId: "card" }, "waiting", "Waiting on you"],
    [{ status: "done", activity: "running" }, "done", "Done"],
    [{ status: "dropped", closedReason: "failed" }, "dropped", "Dropped"],
  ] as const)("reads %j as %s", (input, mark, word) => {
    expect(read(input)).toMatchObject({ mark, word });
  });
  // The captain's choice on INF-8452's review (card-b7110f58-review-8452-r1):
  // a task handed to the first mate shows "under Working, marked first mate,
  // Start off", since starting it means asking the first mate to work on it
  // (the captain's message 7874).
  it("reads a task handed to the first mate as Working with it, and one not yet handed as its Start", () => {
    expect(taskStatusLabel(read({ firstmate: "handed" }))).toBe("Working · With your first mate");
    expect(taskStatusLabel(read({ firstmate: "assigned" }))).toBe(
      "Backlog · Your first mate does it when you press Start",
    );
  });
  // The task's goal (INF-11647, part waiting-model-move): "while it runs,
  // the status reads Switching model"; a switch still waiting changes nothing.
  it("reads a started task switching to another model as Working on the switch", () => {
    const running = { status: "active", activity: "running" } as const;
    const switching = { to: "GPT-6.1 Sol", running: "Grok 5", state: "switching" } as const;
    expect(taskStatusLabel(read({ ...running, modelSwitch: switching }))).toBe(
      "Working · Switching model",
    );
    expect(
      taskStatusLabel(read({ ...running, modelSwitch: { ...switching, state: "waiting" } })),
    ).toBe(taskStatusLabel(read(running)));
  });
  it("preserves honest reasons without expanding the status vocabulary", () => {
    for (const [state, reason] of [
      ["idle", "checks"],
      ["paused", "access"],
      ["unknown", "unobserved"],
    ] as const) {
      expect(read({ status: "active", workPosture: { state, reason } }).mark).toBe("idle");
      expect(read({ status: "active", workPosture: { state, reason } }).reason).not.toBe("");
    }
    expect(
      taskStatusLabel(read({ status: "active", workPosture: { state: "idle", reason: "checks" } })),
    ).toBe("Idle · Waiting for checks");
  });
  it("puts closure then ready decisions then continuing work ahead of stale interruption", () => {
    expect(read({ status: "done", waitingCardId: "old", activity: "interrupted" }).mark).toBe(
      "done",
    );
    expect(read({ status: "active", captainWait: true, activity: "running" }).mark).toBe("working");
    expect(read({ status: "active", waitingCardId: "ready", activity: "running" }).mark).toBe(
      "waiting",
    );
    expect(
      read({
        status: "active",
        activity: "interrupted",
        workPosture: { state: "active", reason: "job" },
      }),
    ).toEqual({
      mark: "working",
      word: "Working",
      reason: "Background work continues",
      wait: "job",
    });
    expect(
      read({
        status: "active",
        activity: "interrupted",
        workPosture: { state: "unknown", reason: "unobserved" },
      }).mark,
    ).toBe("interrupted");
  });
  it("a declared wait is not a decision and cannot hide continuing checks", () => {
    expect(
      read({
        status: "active",
        captainWait: true,
        workPosture: { state: "active", reason: "checks" },
      }),
    ).toEqual({ mark: "working", word: "Working", reason: "Waiting for checks", wait: "checks" });
    expect(
      read({
        status: "active",
        captainWait: true,
        activity: "idle",
        workPosture: { state: "idle", reason: "captain" },
      }),
    ).toEqual({ mark: "idle", word: "Idle", reason: "Work is paused" });
  });
  // INF-676 (captain's direction A) and INF-1777 (the captain's approved
  // plan): the checks watch and local background work keep Working and their
  // reasons, and only they carry the wait the shared mark draws.
  it("marks only the checks watch and background work as a wait inside Working", () => {
    const checks = read({ status: "active", workPosture: { state: "active", reason: "checks" } });
    expect(checks).toMatchObject({ mark: "working", word: "Working", wait: "checks" });
    expect(taskStatusLabel(checks)).toBe("Working · Waiting for checks");
    const job = read({ status: "active", workPosture: { state: "active", reason: "job" } });
    expect(job).toMatchObject({ mark: "working", word: "Working", wait: "job" });
    expect(taskStatusLabel(job)).toBe("Working · Background work continues");
    for (const reason of ["turn", "guidance", "settlement", "timed-wait"] as const)
      expect(
        read({ status: "active", workPosture: { state: "active", reason } }),
      ).not.toHaveProperty("wait");
    for (const reason of ["checks", "job"] as const)
      expect(read({ status: "active", workPosture: { state: "idle", reason } })).not.toHaveProperty(
        "wait",
      );
  });
  // INF-38 (INF-1137 friction 5, "should they resume?"): a started crewmate
  // idle on other work names that work and, when known, when the wait was
  // recorded; a merge card says it waits for the captain's merge.
  it("names what a started crewmate waits on, and when that wait was recorded", () => {
    const idle = {
      status: "active",
      activity: "idle",
      workPosture: { state: "idle", reason: "dependency" },
    } as const;
    const one = read({ ...idle, blockedBy: ["INF-12"], blockedSince: { "INF-12": 1_000 } });
    expect(one).toMatchObject({ mark: "idle", reason: "Waiting on INF-12", since: 1_000 });
    expect(one.waitsOn).toEqual(["INF-12"]);
    expect(read({ ...idle, blockedBy: ["INF-12"] }).since).toBeUndefined();
    const two = read({ ...idle, blockedBy: ["INF-12", "INF-13"], blockedSince: { "INF-12": 1 } });
    expect(taskStatusLabel(two)).toBe("Idle · Waiting on 2 tasks");
    expect(two.since).toBeUndefined();
    // A wait whose blocker the view cannot name keeps the posture's own words.
    expect(read({ ...idle, blockedBy: [] })).toMatchObject({ reason: "Blocked by another task" });
    expect(read({ ...idle, blockedBy: [] }).waitsOn).toBeUndefined();
    expect(
      read({ status: "active", activity: "idle", waitingCardId: "c", waitingCardMerges: true }),
    ).toMatchObject({ mark: "waiting", word: "Waiting on you", reason: "Waiting for your merge" });
  });
  it("reads open work by its start policy, with a blocker or hold as the reason", () => {
    expect(
      read({ startPolicy: "when-ready", flags: { ...base.flags, blocked: true } }),
    ).toMatchObject({ mark: "queued", word: "Queued", reason: "Blocked by another task" });
    expect(read({ startPolicy: "when-ready", flags: { ...base.flags, held: true } })).toMatchObject(
      { mark: "queued", word: "Queued", reason: "Held" },
    );
    expect(read({ flags: { ...base.flags, blocked: true } })).toMatchObject({
      mark: "backlog",
      word: "Backlog",
      reason: "Blocked by another task",
    });
    expect(read({})).toMatchObject({ reason: "Starts when you press Start" });
    expect(read({ startPolicy: "when-ready" })).toMatchObject({
      reason: "Starts by itself when ready",
    });
  });
  it("says a parent's parts do the work, after a blocker or hold", () => {
    expect(taskStatusLabel(read({ children: { total: 3, closed: 1 } }))).toBe(
      "Backlog · Its 3 parts do the work",
    );
    expect(
      taskStatusLabel(read({ startPolicy: "when-ready", children: { total: 1, closed: 0 } })),
    ).toBe("Queued · Its 1 part does the work");
    expect(
      read({ children: { total: 2, closed: 0 }, flags: { ...base.flags, held: true } }).reason,
    ).toBe("Held");
    // Started work reads by its activity, parts or not.
    expect(
      read({ status: "active", activity: "running", children: { total: 2, closed: 0 } }).reason,
    ).toBe("");
  });

  // INF-6805's plan, piece 2, the captain's answer status_word: "Follow its parts: Working while
  // a part works, Waiting on you while a part's card waits".
  it("reads a parent's word from its parts' status, its own reason beside it", () => {
    const parent = { children: { total: 3, closed: 1 } };
    expect(taskStatusLabel(read({ ...parent, partsStatus: "working" }))).toBe(
      "Working · Its 3 parts do the work",
    );
    expect(
      read({
        ...parent,
        partsStatus: "waiting",
        queueWait: { line: "Waiting for its parts", since: 1 },
      }),
    ).toMatchObject({ mark: "waiting", word: "Waiting on you", reason: "Waiting for its parts" });
    // The parent's own card still leads.
    expect(read({ ...parent, partsStatus: "working", waitingCardId: "card" }).mark).toBe("waiting");
  });

  it("says a task on a computer whose connection is being made is connecting, with no warn mark", () => {
    const place = { name: "Mac mini", where: "on Mac mini" };
    const away = read({
      status: "active",
      activity: "running",
      place: { ...place, reach: "out-of-reach" },
    });
    expect(away).toMatchObject({
      mark: "working",
      reason: "Mac mini is out of reach",
      outOfReach: true,
    });
    const connecting = read({
      status: "active",
      activity: "running",
      place: { ...place, reach: "connecting" },
    });
    expect(connecting).toMatchObject({ mark: "working", reason: "Mac mini is connecting" });
    expect(connecting.outOfReach).toBeUndefined();
    // As sent on the wire: `outOfReach` beside `connecting`, for a paired view on protocol 8.5.
    const sent = read({
      status: "active",
      activity: "running",
      place: { ...place, reach: "connecting" },
    });
    expect(sent).toMatchObject({ mark: "working", reason: "Mac mini is connecting" });
    expect(sent.outOfReach).toBeUndefined();
    expect(read({ place: { ...place, reach: "connecting" } }).reason).toBe(
      "Mac mini is connecting",
    );
  });

  // The captain's ask: an updating work computer should not read "out of reach",
  // which is scary; only one truly out of reach should (`computer-updating.md`).
  it("says a task on a computer being updated is updating, with no warn mark, then out of reach once the update ends", () => {
    const place = { name: "Mac mini", where: "on Mac mini" };
    for (const reach of ["out-of-reach", "in-reach"] as const) {
      const updating = read({
        status: "active",
        activity: "running",
        place: { ...place, reach, updating: true },
      });
      expect(updating).toMatchObject({ mark: "working", reason: "Mac mini is updating" });
      expect(updating.outOfReach).toBeUndefined();
    }
    // An older computer being updated reads updating too, not "takes no new work".
    expect(
      read({ place: { ...place, reach: "out-of-reach", noNewWork: true, updating: true } }).reason,
    ).toBe("Mac mini is updating");
    // The update over and the computer not back: out of reach, in warn.
    expect(
      read({ status: "active", activity: "running", place: { ...place, reach: "out-of-reach" } }),
    ).toMatchObject({ reason: "Mac mini is out of reach", outOfReach: true });
  });

  // INF-1810 finding 7: a restart's catching up is in reach, not out of it.
  it("says a task whose connected computer it is catching up with is catching up since then, with no warn mark", () => {
    const since = new Date(2026, 10, 7, 12, 57).getTime();
    const later = new Date(2026, 10, 7, 13, 5).getTime();
    const place = { name: "Mac mini", where: "on Mac mini", reach: "in-reach" as const };
    const at = (time: string) => `Catching up with Mac mini since ${time}`;
    const time = new Date(since).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const idle = taskStatusOf(
      { ...base, status: "active", activity: "idle", place: { ...place, catchingUpSince: since } },
      later,
    );
    expect(idle).toMatchObject({ mark: "idle", word: "Idle", reason: at(time) });
    expect(idle.outOfReach).toBeUndefined();
    const working = taskStatusOf(
      {
        ...base,
        status: "active",
        activity: "running",
        place: { ...place, catchingUpSince: since },
      },
      later,
    );
    expect(working).toMatchObject({ mark: "working", reason: at(time) });
    expect(working.outOfReach).toBeUndefined();
    // Open work keeps its blocker as the reason, and its mark as it was.
    const held = taskStatusOf(
      {
        ...base,
        startPolicy: "when-ready",
        flags: { ...base.flags, held: true },
        place: { ...place, catchingUpSince: since },
      },
      later,
    );
    expect(held).toMatchObject({ mark: "queued", reason: "Held" });
    expect(held.outOfReach).toBeUndefined();
    // A day later the time names its date.
    const nextDay = taskStatusOf(
      { ...base, status: "active", activity: "idle", place: { ...place, catchingUpSince: since } },
      later + 24 * 60 * 60 * 1000,
    );
    const day = new Date(since).toLocaleDateString([], { month: "short", day: "numeric" });
    expect(nextDay.reason).toBe(at(`${day}, ${time}`));
    // Caught up: an in-reach place reads as any task here.
    expect(read({ status: "active", activity: "idle", place })).toMatchObject({
      mark: "idle",
      reason: "No continuing work",
    });
  });
});

// Intent: INF-6917's goal - in every shipped language, where a task runs ("on
// Mac mini", "as Builder") reads in that language on the Tasks row, the Now
// panel, the crew summary and the phone's Tasks. Each reads the task as
// `presentTask` gives it, from the place the core sends (`TaskPlacement.taskPlace`).
describe("where a task runs, in the reader's language", () => {
  const builder: TaskPlace = {
    name: "Running as Builder",
    where: "as Builder",
    said: {
      name: { m: "placeRunningAs", a: { user: "Builder" } },
      where: { m: "placeAs", a: { user: "Builder" } },
    },
    reach: "out-of-reach",
  };
  const mini: TaskPlace = {
    name: "Mac mini",
    where: "on Mac mini",
    said: { name: "Mac mini", where: { m: "placeOn", a: { computer: "Mac mini" } } },
    reach: "connecting",
  };
  const task = (place: TaskPlace): TaskView => ({
    ...base,
    closedReason: null,
    id: "t1",
    key: "WEB-1",
    projectId: "website",
    parentId: null,
    kind: "work",
    title: "Tighten the pricing page copy",
    goal: null,
    priority: 2,
    status: "active",
    activity: "idle",
    blockedBy: [],
    blocks: [],
    assignee: null,
    model: null,
    tier: null,
    repo: null,
    delivery: null,
    outcomeSummary: null,
    createdAt: 0,
    updatedAt: 0,
    startedAt: null,
    closedAt: null,
    place,
  });
  const shown = (place: TaskPlace) => {
    const presented = presentTask(task(place), []);
    return { where: presented.place?.where, reason: taskStatusOf(presented).reason };
  };

  it("words the place and the status reason naming its computer in German and Korean", () => {
    expect(inLanguage("de", () => [shown(builder), shown(mini)])).toEqual([
      { where: "als Builder", reason: "Außer Reichweite: Läuft als Builder" },
      { where: "auf Mac mini", reason: "Verbindet sich: Mac mini" },
    ]);
    expect(inLanguage("ko", () => [shown(builder), shown(mini)])).toEqual([
      { where: "Builder(으)로", reason: "연락 닿지 않음: Builder(으)로 실행" },
      { where: "Mac mini에서", reason: "연결하는 중: Mac mini" },
    ]);
  });

  it("keeps the English words in English, and for an older home that sends no facts", () => {
    expect(inLanguage("en", () => [shown(builder), shown(mini)])).toEqual([
      { where: "as Builder", reason: "Running as Builder is out of reach" },
      { where: "on Mac mini", reason: "Mac mini is connecting" },
    ]);
    const { said: _, ...older } = builder;
    expect(inLanguage("de", () => shown(older).where)).toBe("as Builder");
  });

  it("gives a reader of the presented task only words, so presenting it again changes nothing", () => {
    const once = inLanguage("de", () => presentTask(task(builder), []));
    expect(once.place).toEqual({
      name: "Läuft als Builder",
      where: "als Builder",
      reach: "out-of-reach",
    });
    expect(inLanguage("ko", () => presentTask(once, []))).toEqual(once);
  });
});
