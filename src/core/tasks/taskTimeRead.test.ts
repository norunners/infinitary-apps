import type { Card } from "@shared/cards";
import type { CheckSnapshot } from "@shared/checkSnapshot";
import type { LoadRun } from "@shared/load";
import type { TaskTime, TaskTimeLane } from "@shared/taskTime";
import { describe, expect, it } from "vitest";
import { CardService } from "../orchestrator/cardService";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import { condenseActivity } from "./recordActivity";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";
import { taskTimeFrom } from "./taskTimeRead";

// The plan for outside request #457, part time-on-record: where a task's
// time went, worked out at each read from the records the app keeps, each
// kind of record giving one lane by a fixed table, from created to closed or
// to now. Each task here is written through the app's own writers.

const T0 = Date.parse("2026-11-02T17:00:00.000Z");
const MIN = 60_000;
const at = (minutes: number) => T0 + minutes * MIN;

function world() {
  const db = openInMemoryDatabase();
  let clock = T0;
  const now = () => clock;
  const tasks = new TaskService({ db, strict: true, now });
  const cardStore = new CardStore(db);
  const cards = new CardService({
    now,
    tasks,
    cardStore,
    syncCaptainGate: () => {},
    closeAnsweredTask: () => false,
    settleFacts: () => undefined,
    followupNotice: () => undefined,
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
    broadcastCards: () => {},
    broadcastThread: () => {},
  });
  const start = (id: string) =>
    tasks.starts.dispatch(id, {
      workspace: { repoDir: "", worktreeDir: "", branch: "" },
      accountId: null,
      assignee: "crewmate 7",
    });
  return {
    tasks,
    cardStore,
    cards,
    start,
    setClock: (minutes: number) => (clock = at(minutes)),
  };
}

const reading = (state: "pending" | "success"): CheckSnapshot => ({
  headSha: "4f1c9a7e2b0d3c5a6e8f9b1d2c3e4f5a6b7c8d9e",
  prNumber: 412,
  items: [
    { name: "unit", state },
    { name: "lint", state: "success" },
  ],
  complete: true,
  absenceDeclared: false,
});

const lane = (time: TaskTime, name: TaskTimeLane) => {
  const found = time.lanes.find((each) => each.lane === name);
  if (!found) throw new Error(`no ${name} lane`);
  return found;
};

const minutesOf = (time: TaskTime, name: TaskTimeLane) =>
  lane(time, name).spans.map((span) => [(span.from - T0) / MIN, (span.to - T0) / MIN]);

describe("a task's time, read from its records", () => {
  it("puts each kept record in its lane, from created to closed, and the rest in Nothing recorded", () => {
    const { tasks, cardStore, cards, start, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "harbour",
      title: "Chart the harbour",
      intent: { goal: "Chart the harbour's soundings.", userWords: "Chart the harbour for me." },
      status: "queued",
    });
    setClock(5);
    start("harbour");
    // A plan's limit stopped a turn at 20 minutes and gave its reset at 30.
    setClock(20);
    tasks.turns.recordTurnFailure("harbour", "You've hit your limit", {
      cutOff: { class: "no_headroom", resetsAt: at(30) },
    });
    // The checks were pending from 40 minutes and passed at 50, written as
    // the checks reader writes them (`changeChecks`).
    setClock(40);
    tasks.delivery.recordChangeEvidence(
      "harbour",
      { ci: "pending", ciAt: at(40), checks: reading("pending") },
      { kind: "ci", text: "CI pending", data: { checks: reading("pending") }, feed: false },
    );
    setClock(50);
    tasks.delivery.recordChangeEvidence(
      "harbour",
      { ci: "green", ciAt: at(50), checks: reading("success") },
      { kind: "ci", text: "CI green", data: { checks: reading("success") }, feed: false },
    );
    // The review ran from 50 to 65 minutes.
    setClock(50);
    seedTask(tasks, {
      id: "harbour-review",
      title: "Review: Chart the harbour",
      intent: { goal: "Review the harbour chart.", userWords: "Chart the harbour for me." },
      parentId: "harbour",
      shape: { kind: "review" },
      status: "idle",
    });
    setClock(65);
    tasks.close("harbour-review", {
      status: "done",
      reason: "answered",
      actor: "crewmate",
      text: "passed",
    });
    // A card with two choices was up from 65 to 80 minutes.
    const cardId = cards.emitCrewmateCard(
      "harbour",
      {
        id: "which-datum",
        title: "Which datum should the chart use?",
        body: "<p>Two datums fit the soundings.</p>",
        actions: [
          { id: "lowest", label: "Lowest astronomical tide", default: true },
          { id: "mean", label: "Mean lower low water" },
        ],
      },
      "Chart",
    );
    setClock(80);
    cards.resolve(cards.get(cardId) as Card, "lowest", "lowest");
    // The merge approval at 80 minutes, as the kept approval's note writes it.
    tasks.note("harbour", "Merge approved", {
      news: true,
      data: { mergeAuthorization: "auth-1", generation: 1 },
    });
    setClock(90);
    tasks.close("harbour", { status: "done", reason: "merged", actor: "host" });

    const record = tasks.get("harbour");
    if (!record) throw new Error("no record");
    const time = taskTimeFrom({
      record,
      events: tasks.timeline("harbour"),
      children: tasks.graph.children("harbour"),
      observations: cardStore.observationsForTask("harbour"),
      turns: [{ from: at(5), to: at(35) }],
      runs: [],
      runningTurnFrom: null,
      now: at(500),
    });

    expect(time).toMatchObject({ from: at(0), to: at(90), open: false });
    expect(minutesOf(time, "working")).toEqual([[5, 35]]);
    expect(minutesOf(time, "checks")).toEqual([[40, 50]]);
    expect(minutesOf(time, "review")).toEqual([[50, 65]]);
    expect(minutesOf(time, "waiting-on-you")).toEqual([[65, 80]]);
    // Waiting to start, then the plan's limit while the turn was cut off.
    expect(minutesOf(time, "waiting-in-line")).toEqual([
      [0, 5],
      [20, 30],
    ]);
    expect(minutesOf(time, "merging")).toEqual([[80, 90]]);
    expect(minutesOf(time, "nothing-recorded")).toEqual([[35, 40]]);
    expect(time.lanes.map((each) => [each.lane, each.totalMs / MIN])).toEqual([
      ["working", 30],
      ["checks", 10],
      ["review", 15],
      ["waiting-on-you", 15],
      ["waiting-in-line", 15],
      ["merging", 10],
      ["nothing-recorded", 5],
    ]);
  });

  it("runs an open task to now, with the runs its computer's line holds and a card still up", () => {
    const { tasks, cardStore, cards, start, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "soundings",
      title: "Take the soundings",
      intent: { goal: "Take the soundings.", userWords: "Take the soundings." },
      status: "queued",
    });
    setClock(2);
    start("soundings");
    setClock(30);
    cards.emitCrewmateCard(
      "soundings",
      {
        id: "boat",
        title: "Which boat should take the soundings?",
        body: "<p>Two boats are free.</p>",
        actions: [
          { id: "skiff", label: "The skiff", default: true },
          { id: "launch", label: "The launch" },
        ],
      },
      "Soundings",
    );
    const record = tasks.get("soundings");
    if (!record) throw new Error("no record");
    // At 60 minutes one run has waited 10 minutes; another joined 25 minutes
    // ago, at 35, and has run for the last 15, since 45.
    const runs: LoadRun[] = [
      {
        id: "0b7e7f2c-3c4a-4d8e-9a51-6f0e1c2d3b4a",
        taskId: "soundings",
        demand: { cpu: 4, memoryBytes: 4 * 1024 ** 3 },
        state: "waiting",
        ahead: 1,
        reason: "capacity",
        ageMs: 10 * MIN,
      },
      {
        id: "5d2c1b0a-9e8f-4a7b-8c6d-5e4f3a2b1c0d",
        taskId: "soundings",
        demand: { cpu: 2, memoryBytes: 2 * 1024 ** 3 },
        state: "running",
        ahead: 0,
        ageMs: 25 * MIN,
        runningMs: 15 * MIN,
      },
    ];
    const time = taskTimeFrom({
      record,
      events: tasks.timeline("soundings"),
      children: [],
      observations: cardStore.observationsForTask("soundings"),
      turns: [{ from: at(2), to: at(30) }],
      runs,
      runningTurnFrom: null,
      now: at(60),
    });

    expect(time).toMatchObject({ from: at(0), to: at(60), open: true });
    expect(minutesOf(time, "waiting-on-you")).toEqual([[30, 60]]);
    expect(minutesOf(time, "checks")).toEqual([[45, 60]]);
    expect(minutesOf(time, "waiting-in-line")).toEqual([
      [0, 2],
      [35, 45],
      [50, 60],
    ]);
    expect(minutesOf(time, "nothing-recorded")).toEqual([]);
  });

  // The captain's answer on this change's review: "Working runs to now while
  // the record says the turn runs".
  it("runs the turn the record says runs from its own start to now, leaving earlier turns as recorded", () => {
    const { tasks, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "tidegauge",
      title: "Calibrate the tide gauge",
      intent: { goal: "Calibrate the tide gauge.", userWords: "Calibrate the tide gauge." },
      status: "idle",
    });
    // Two turns are in its session; a third began at 45 minutes, by the
    // supervisor's turn clock, and has written no session line yet.
    tasks.turns.setActivity("tidegauge", "running");
    const read = (runningTurnFrom: number | null) => {
      const record = tasks.get("tidegauge");
      if (!record) throw new Error("no record");
      return taskTimeFrom({
        record,
        events: tasks.timeline("tidegauge"),
        children: [],
        observations: [],
        turns: [
          { from: at(0), to: at(10) },
          { from: at(20), to: at(30) },
        ],
        runs: [],
        runningTurnFrom,
        now: at(60),
      });
    };
    expect(minutesOf(read(at(45)), "working")).toEqual([
      [0, 10],
      [20, 30],
      [45, 60],
    ]);
    expect(minutesOf(read(at(45)), "nothing-recorded")).toEqual([
      [10, 20],
      [30, 45],
    ]);
    // With no turn clock held here, nothing is added.
    expect(minutesOf(read(null), "nothing-recorded")).toEqual([
      [10, 20],
      [30, 60],
    ]);
    // Once the record says the turn ended, its session lines alone count.
    tasks.turns.setActivity("tidegauge", "idle");
    expect(minutesOf(read(at(45)), "working")).toEqual([
      [0, 10],
      [20, 30],
    ]);
  });

  it("ends a plan's limit at the crewmate's next turn when it starts before the reset", () => {
    const { tasks, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "ebb",
      title: "Time the ebb",
      intent: { goal: "Time the ebb.", userWords: "Time the ebb." },
      status: "idle",
    });
    // A weekly limit stopped the turn at 10 minutes, giving its reset days on;
    // the next turn started at 25, as on another account.
    setClock(10);
    tasks.turns.recordTurnFailure("ebb", "You've hit your limit", {
      cutOff: { class: "no_headroom", resetsAt: at(3 * 24 * 60) },
    });
    const record = tasks.get("ebb");
    if (!record) throw new Error("no record");
    const time = taskTimeFrom({
      record,
      events: tasks.timeline("ebb"),
      children: [],
      observations: [],
      turns: [
        { from: at(0), to: at(10) },
        { from: at(25), to: at(40) },
      ],
      runs: [],
      runningTurnFrom: null,
      now: at(60),
    });
    expect(minutesOf(time, "waiting-in-line")).toEqual([[10, 25]]);
    expect(minutesOf(time, "nothing-recorded")).toEqual([[40, 60]]);
  });

  it("ends Merging where the kept approval ended, and starts none for a queued approval", () => {
    const { tasks, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "quay",
      title: "Mend the quay",
      intent: { goal: "Mend the quay.", userWords: "Mend the quay." },
      status: "idle",
    });
    setClock(10);
    const approval: MergeAuthorization = {
      version: 1,
      id: "approval-quay",
      generation: 1,
      issuer: "captain",
      at: at(10),
      card: { id: "merge-quay", offerId: "offer-1", actionId: "merge" },
      target: {
        repoId: "harbour-works",
        host: "github.com",
        owner: "example",
        name: "harbour-works",
        prNumber: 41,
        branch: "mend-quay",
        delivery: "direct-pr",
        method: "squash",
      },
      approvedHead: "4f1c9a7e2b0d3c5a6e8f9b1d2c3e4f5a6b7c8d9e",
      proceedWithOpen: false,
      status: "standing",
      lineage: [],
    };
    tasks.delivery.recordPermissionRecords("quay", { mergeAuthorization: approval });
    tasks.note("quay", "Merge approved", {
      news: true,
      data: { mergeAuthorization: approval.id, generation: 1 },
    });
    // The approval was superseded at 20 minutes; nothing merged.
    setClock(20);
    tasks.delivery.recordPermissionRecords("quay", {
      mergeAuthorization: { ...approval, status: "superseded", endedAt: at(20) },
    });
    // An approval of another pull request that waits its turn starts no Merging.
    setClock(25);
    tasks.note("quay", "Merge approved; it goes ahead after the one before it", {
      news: true,
      data: { mergeAuthorization: "approval-quay-2", queued: true },
    });
    const record = tasks.get("quay");
    if (!record) throw new Error("no record");
    const time = taskTimeFrom({
      record,
      events: tasks.timeline("quay"),
      children: [],
      observations: [],
      turns: [],
      runs: [],
      runningTurnFrom: null,
      now: at(40),
    });
    expect(minutesOf(time, "merging")).toEqual([[10, 20]]);
  });

  it("records nothing for a plan's limit that gave no reset, and reads a closed task's runs as gone", () => {
    const { tasks, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "tide",
      title: "Read the tide table",
      intent: { goal: "Read the tide table.", userWords: "Read the tide table." },
      status: "idle",
    });
    setClock(10);
    tasks.turns.recordTurnFailure("tide", "You've hit your limit", {
      cutOff: { class: "no_headroom" },
    });
    setClock(20);
    tasks.close("tide", { status: "done", reason: "answered", actor: "captain", text: "answered" });
    const record = tasks.get("tide");
    if (!record) throw new Error("no record");
    const time = taskTimeFrom({
      record,
      events: tasks.timeline("tide"),
      children: [],
      observations: [],
      turns: [],
      runs: [
        {
          id: "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d",
          taskId: "tide",
          demand: { cpu: 1, memoryBytes: 1024 ** 3 },
          state: "waiting",
          ahead: 0,
          ageMs: 5 * MIN,
        },
      ],
      runningTurnFrom: null,
      now: at(30),
    });
    expect(minutesOf(time, "waiting-in-line")).toEqual([]);
    expect(minutesOf(time, "nothing-recorded")).toEqual([[0, 20]]);
  });

  // The plan for outside request #457, part heavy-runs-kept: a run that ended
  // is kept on its task as timeline evidence, never an Activity row, and the
  // read takes it into Checks while it ran and Waiting in line while it waited.
  it("reads a heavy run kept after it ended, once, though its line answered it twice, and never as Activity", () => {
    const { tasks, setClock } = world();
    setClock(0);
    seedTask(tasks, {
      id: "soundings",
      title: "Take the soundings",
      intent: { goal: "Take the soundings.", userWords: "Take the soundings for me." },
      status: "idle",
    });
    const run = {
      id: "5d2c1b0a-9e8f-4a7b-8c6d-5e4f3a2b1c0d",
      computer: "mac-mini",
      how: "released" as const,
      demand: { cpu: 2, memoryBytes: 2 * 1024 ** 3 },
      peakBytes: 900 * 1024 ** 2,
      readings: 450,
      joined: at(10),
      admitted: at(25),
      ended: at(40),
    };
    setClock(41);
    expect(tasks.keepLoadRuns([{ taskId: "soundings", run }])).toEqual([run.id]);
    // The same run answered again, as after a restart before its line heard it was kept.
    setClock(43);
    expect(tasks.keepLoadRuns([{ taskId: "soundings", run }])).toEqual([run.id]);
    // A run for a task this record does not have is answered too, so its line stops sending it.
    expect(
      tasks.keepLoadRuns([
        { taskId: "elsewhere", run: { ...run, id: "6e3d2c1b-0a9f-4b8c-9d7e-6f5a4b3c2d1e" } },
      ]),
    ).toEqual(["6e3d2c1b-0a9f-4b8c-9d7e-6f5a4b3c2d1e"]);
    setClock(60);
    tasks.close("soundings", { status: "done", reason: "answered", actor: "crewmate" });
    const record = tasks.get("soundings");
    if (!record) throw new Error("no record");
    const events = tasks.timeline("soundings");
    expect(events.filter((event) => event.data?.heavyRun)).toHaveLength(1);
    const time = taskTimeFrom({
      record,
      events,
      children: [],
      observations: [],
      turns: [],
      runs: [],
      runningTurnFrom: null,
      now: at(90),
    });
    expect(minutesOf(time, "checks")).toEqual([[25, 40]]);
    expect(minutesOf(time, "waiting-in-line")).toEqual([[10, 25]]);
    expect(minutesOf(time, "nothing-recorded")).toEqual([
      [0, 10],
      [40, 60],
    ]);
    const activity = condenseActivity(events, (model) => model);
    // Neither a row nor a line folded under one.
    const kept = events.find((event) => event.data?.heavyRun);
    expect(JSON.stringify(activity)).not.toContain(kept?.text);
  });
});
