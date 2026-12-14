import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { crewFacts, FirstRunService } from "@core/firstRun";
import { AnswerDeliveryCheck } from "@core/orchestrator/answerDeliveryCheck";
import { CrewSupervisor } from "@core/orchestrator/crewSupervisor";
import { FirstmateAgent } from "@core/orchestrator/firstmateAgent";
import { RuleNotes } from "@core/orchestrator/ruleNotes";
import { Scheduler } from "@core/orchestrator/scheduler";
import { TICK_PERIOD_MS, Ticker } from "@core/orchestrator/ticker";
import { appPathsFor } from "@core/paths";
import { PI_CONTROL_PROFILE } from "@core/pi/controlProfile";
import type { ModelRuntime } from "@core/pi/types";
import { PlacedSessions } from "@core/placed/placedSessions";
import { WorkDevices } from "@core/placed/workDevices";
import { CardStore } from "@core/storage/cardStore";
import { InboxStore } from "@core/storage/inboxStore";
import { ScheduleStore } from "@core/storage/scheduleStore";
import { SettingsStore } from "@core/storage/settingsStore";
import { TaskEventStore } from "@core/storage/taskEventStore";
import { ClosedTaskFiles } from "@core/tasks/closedTaskFiles";
import { seedTask } from "@core/tasks/seedTask";
import { TaskProtocol } from "@core/tasks/taskProtocol";
import { TaskService } from "@core/tasks/taskService";
import { TaskTempFiles } from "@core/tasks/taskTemp";
import { WorkPresentation } from "@core/tasks/workPresentation";
import { RepoRegistry } from "@core/workspace/repoRegistry";
import { seedProject } from "@core/workspace/seedProject";
import type { WorkspaceService } from "@core/workspace/workspaceService";
import type { Card } from "@shared/cards";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { computerSelectors } from "./helpers/accountSelectors";
import { freshDatabase } from "./helpers/database";
import { fakeBinding, fakeSessionFactory } from "./helpers/fakeSession";
import { scratchDir } from "./helpers/scratchDirs";
import { outsideCensus } from "./helpers/statementCheck";

// The scale check (INF-2061, direction B, built as INF-2069): the reads the
// app repeats on its main thread - a first mate turn's context build, the
// answer-delivery sweep, one minute pass, a task board update, the first
// launch's crew facts, a task's close with the closed-task file passes
// watching, a merged close that files a required action (INF-4224), a
// work computer's contact and the round of
// the automation run that started a task (INF-8306 part 1) - must
// not grow with closed history. Five main thread freezes (INF-703, INF-940,
// INF-1348, INF-1956, INF-2059) were synchronous SQLite whose cost grew
// with the saved record while the tests used a few rows. This seeds a
// record sized from the captain's real readings, counts each read's
// statements and the rows they return, adds three times the closed history
// again, and fails when any count moved. It counts work, never time
// (captain's B1). A walk that returns no rows (INF-2059's) is the
// statement check's to catch (docs/testing.md, "The statement check").

vi.setConfig({ testTimeout: 300_000 });

/**
 * The captain's record when INF-2059 was measured: 160,094 task events
 * over about 3,400 tasks (INF-940), so about 47 events a task, and 33 open
 * messages in 13 chains.
 */
const CLOSED_TASKS = 3_400;
const EVENTS_PER_TASK = 47;
const OPEN_CHAINS = 13;
const OPEN_MESSAGES = 33;
/** The live work beside them: running crew, queued work and the last week's closed work. */
const RUNNING = OPEN_CHAINS;
const QUEUED = 20;
const RECENTLY_CLOSED = 40;
/**
 * Closed tasks that ran on a computer that runs work, whose folders are
 * still there: what its roster lists at each contact (INF-3040's reach turn).
 */
const PLACED_CLOSED = 40;
const WORK_COMPUTER = "work-computer";
/** An outside reader of one project, the round its automation run started. */
const READER = { id: "reader", repoId: "reader-project" };
/**
 * The rule whose runs filed work: one closed task in this many came from an
 * earlier run of it, and the running round is the reader with its queued
 * neighbours and a program's part (`RuleNotes.roundOf`).
 */
const RUN_FILED_EVERY = 10;
const ROUND_QUEUED = 2;

/** Closed tasks seeded per transaction; see addClosedHistory. */
const SEED_BATCH = 200;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 31, 17, 0, 0);

type Count = { runs: number; rows: number };
type Counts = Record<string, Count>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

it("keeps each repeated read's statements and rows when closed history quadruples", async () => {
  const record = await buildRecord();
  // Each read once first: the app repeats them, so a first read's one-time
  // work (a boot sweep, a cache) is not what grows with the record.
  await record.measure();
  const base = await record.measure();
  // Each read reads the record; a read that read nothing would pass vacuously.
  for (const [read, counts] of Object.entries(base))
    expect(Object.keys(counts).length, `${read} ran no statement`).toBeGreaterThan(0);
  // The same reads again on the same record read the same: a count that
  // moves below moved because the closed history grew.
  expect(await record.measure()).toEqual(base);
  await record.addClosedHistory(3 * CLOSED_TASKS);
  const quadrupled = await record.measure();
  await record.dispose();
  expect(movedCounts(base, quadrupled), "a repeated read grew with closed history").toEqual({});
});

type Moved = { caller: string; before: Count | null; after: Count | null };

function movedCounts(
  before: Record<string, Counts>,
  after: Record<string, Counts>,
): Record<string, Record<string, Moved>> {
  const moved: Record<string, Record<string, Moved>> = {};
  for (const read of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = before[read] ?? {};
    const is = after[read] ?? {};
    for (const sql of new Set([...Object.keys(was), ...Object.keys(is)])) {
      const a = was[sql] ?? null;
      const b = is[sql] ?? null;
      if (a?.runs === b?.runs && a?.rows === b?.rows) continue;
      moved[read] ??= {};
      moved[read][sql] = {
        caller: callers.get(`${read}\n${sql}`)?.at ?? "unknown",
        before: a,
        after: b,
      };
    }
  }
  return moved;
}

/**
 * Per read and statement, the app code behind the run that returned the most
 * rows, for a failure to name: the run that grew, not the statement's first.
 */
const callers = new Map<string, { rows: number; at: string }>();

/**
 * The app's own frames that ran a statement, innermost first, up to four:
 * the store that ran it and the code that asked. A test's frames are not the app's.
 */
function appCaller(): string {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 40;
  const stack = new Error().stack ?? "";
  Error.stackTraceLimit = limit;
  const frames: string[] = [];
  for (const line of stack.split("\n").slice(1)) {
    const at = /at (?:(\S+) \()?.*?\/(src\/[^():]+):(\d+)/.exec(line);
    if (!at || /\.test\.tsx?$/.test(at[2] ?? "")) continue;
    frames.push(`${at[1] ?? "<anonymous>"} (${at[2]}:${at[3]})`);
    if (frames.length === 4) break;
  }
  return frames.join(" <- ") || "unknown";
}

/**
 * Counts every statement run on any connection while `work` runs, and the
 * rows each returned, by its text. A write returns no rows.
 */
async function counted(read: string, work: () => void | Promise<void>): Promise<Counts> {
  const counts: Counts = {};
  const add = (source: string, rows: number) => {
    const sql = source.replace(/\s+/g, " ").trim();
    const most = callers.get(`${read}\n${sql}`);
    if (!most || rows > most.rows) callers.set(`${read}\n${sql}`, { rows, at: appCaller() });
    const count = counts[sql] ?? { runs: 0, rows: 0 };
    counts[sql] = { runs: count.runs + 1, rows: count.rows + rows };
  };
  const probe = new Database(":memory:");
  const statement = Object.getPrototypeOf(probe.prepare("SELECT 1")) as Database.Statement;
  probe.close();
  const original = {
    get: statement.get,
    all: statement.all,
    iterate: statement.iterate,
    run: statement.run,
  };
  const target = statement as unknown as Record<string, unknown>;
  target.get = function (this: Database.Statement, ...args: unknown[]) {
    const row = original.get.apply(this, args as never);
    add(this.source, row === undefined ? 0 : 1);
    return row;
  };
  target.all = function (this: Database.Statement, ...args: unknown[]) {
    const rows = original.all.apply(this, args as never) as unknown[];
    add(this.source, rows.length);
    return rows;
  };
  target.iterate = function* (this: Database.Statement, ...args: unknown[]) {
    let rows = 0;
    try {
      for (const row of original.iterate.apply(this, args as never)) {
        rows += 1;
        yield row;
      }
    } finally {
      add(this.source, rows);
    }
  };
  target.run = function (this: Database.Statement, ...args: unknown[]) {
    const result = original.run.apply(this, args as never);
    add(this.source, 0);
    return result;
  };
  try {
    await work();
  } finally {
    Object.assign(target, original);
  }
  return counts;
}

async function buildRecord() {
  const paths = appPathsFor(scratchDir("infinitary-scale-check-"));
  const db = freshDatabase();
  const now = () => Date.now();
  const repos = new RepoRegistry(db, paths.fleetDir);
  const tasks = new TaskService({ db, repos, strict: true, now });
  const cardStore = new CardStore(db);
  const inbox = new InboxStore(db, { now });
  const settings = new SettingsStore(db);
  const taskEvents = new TaskEventStore(db);
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: () => {},
    broadcastEvent: () => {},
    now,
  });
  const rule = scheduler.create(
    { kind: "daily", hour: 9, minute: 0, timeZone: "America/New_York" },
    "Triage the waiting issues.",
    true,
    "Issue triage",
  );
  const ruleNotes = new RuleNotes(
    tasks,
    scheduler,
    async () => {
      throw new Error("The round's read hands out no file");
    },
    () => {},
  );

  let closedSeeded = 0;
  /**
   * Closed work from before the board's week: tasks, their events, cards,
   * threads and answered messages. The app's writers prepare about 135
   * statements a task, and better-sqlite3 frees a statement only after the
   * event loop turns, so one transaction over every task held about 3 GB at
   * 3,400 tasks and the Linux runner killed the worker. A turn between
   * batches lets them go.
   */
  const addClosedHistory = async (count: number) => {
    for (let batch = 0; batch < count; batch += SEED_BATCH) {
      await new Promise((resolve) => setImmediate(resolve));
      seedClosed(Math.min(SEED_BATCH, count - batch));
    }
  };
  const seedClosed = (count: number) => {
    outsideCensus(
      db.transaction(() => {
        for (let n = 0; n < count; n += 1) {
          const index = closedSeeded++;
          const id = `closed-${index}`;
          vi.setSystemTime(NOW - 10 * DAY - index * 60_000);
          seedTask(tasks, {
            id,
            title: `Closed work ${index}`,
            status: "idle",
            outcome: `Finished closed work ${index}.`,
          });
          const askId = `closed-ask-${index}`;
          tasks.capture.openAsk({ id: askId, text: `Please do closed work ${index}.` });
          tasks.capture.attachAsk(askId, id, "tool:spawn_task");
          tasks.capture.closeAsk(askId, "closed");
          if (index % RUN_FILED_EVERY === 0)
            tasks.capture.saveOrigin(id, { kind: "automation", ruleId: rule.id, run: 2 + index });
          // Seeding wrote about five events; the rest are the crewmate's notes.
          for (let event = 5; event < EVENTS_PER_TASK - 1; event += 1)
            taskEvents.insert({
              taskId: id,
              at: Date.now(),
              actor: "crewmate",
              kind: "note",
              text: `Step ${event} of closed work ${index}.`,
              data: { news: false },
              feed: false,
            });
          const cardId = `card-${id}`;
          cardStore.upsert(card(cardId, id, `Closed work ${index} is done`));
          cardStore.appendMessage({ cardId, who: "captain", text: "Looks good." });
          cardStore.resolve(cardId, "merge");
          tasks.capture.markAnswered(askId, cardId);
          tasks.close(id, { status: "done", reason: "merged", actor: "host" });
        }
      }),
    );
  };

  await addClosedHistory(CLOSED_TASKS);
  vi.setSystemTime(NOW - 3 * DAY);
  for (let index = 0; index < RECENTLY_CLOSED; index += 1) {
    const id = `recent-${index}`;
    seedTask(tasks, { id, title: `Recent work ${index}`, status: "idle", outcome: "Done." });
    tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  }
  for (let index = 0; index < PLACED_CLOSED; index += 1) {
    const id = `placed-${index}`;
    seedTask(tasks, { id, title: `Placed work ${index}`, status: "idle", deviceId: WORK_COMPUTER });
    tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  }
  seedProject(db, { id: READER.repoId, name: "meter", path: join(paths.userData, "meter") });
  vi.setSystemTime(NOW - DAY);
  seedTask(tasks, {
    id: READER.id,
    title: "Triage the waiting issues",
    status: "queued",
    startPolicy: "on-request",
    repoId: READER.repoId,
    shape: { kind: "research", deliverable: "answer", unsafe_data_reader: true },
  });
  // The running round: run 1 filed the reader and its queued neighbours,
  // and the reader started a program whose part came from the same run.
  tasks.capture.saveOrigin(READER.id, { kind: "automation", ruleId: rule.id, run: 1 });
  for (let index = 0; index < ROUND_QUEUED; index += 1) {
    const id = `round-${index}`;
    seedTask(tasks, {
      id,
      title: `Round work ${index}`,
      status: "queued",
      startPolicy: "on-request",
    });
    tasks.capture.saveOrigin(id, { kind: "automation", ruleId: rule.id, run: 1 });
  }
  seedTask(tasks, {
    id: "round-part",
    title: "Check one waiting issue",
    status: "queued",
    startPolicy: "on-request",
    parentId: "round-0",
    shape: { kind: "research", program_part: { call: 0, hash: "round-part", label: "issue" } },
  });
  for (let index = 0; index < QUEUED; index += 1)
    seedTask(tasks, {
      id: `queued-${index}`,
      title: `Queued work ${index}`,
      status: "queued",
      startPolicy: "on-request",
    });
  // The open messages: each chain's work is a running task, and the
  // messages after a chain's first join it.
  let message = 0;
  for (let chain = 0; chain < RUNNING; chain += 1) {
    const id = `running-${chain}`;
    seedTask(tasks, { id, title: `Running work ${chain}`, status: "idle" });
    const members =
      Math.floor(OPEN_MESSAGES / OPEN_CHAINS) + (chain < OPEN_MESSAGES % OPEN_CHAINS ? 1 : 0);
    for (let member = 0; member < members; member += 1) {
      vi.setSystemTime(Date.now() + 60_000);
      const askId = `open-ask-${message++}`;
      tasks.capture.openAsk({ id: askId, text: `About running work ${chain}, part ${member}.` });
      tasks.capture.attachAsk(askId, id, "tool:spawn_task");
      tasks.capture.closeAsk(askId, "closed");
      tasks.capture.setAskDelivery(askId, "covered");
    }
    cardStore.upsert(card(`card-${id}`, id, `Running work ${chain} has a question`));
  }
  vi.setSystemTime(NOW);

  const events: unknown[] = [];
  const supervisor = new CrewSupervisor({
    sessions: { pi: fakeSessionFactory() },
    bind: async (accountId) => fakeBinding(accountId),
    workspace: {
      removeTaskWorktree: async () => {},
      retireTaskWorktree: async () => ({ outcome: "removed" as const, kept: null }),
    } as unknown as WorkspaceService,
    repos,
    tasks,
    cardStore,
    inbox,
    paths,
    now,
    broadcastEvent: (event) => events.push(event),
    broadcastCards: () => {},
  });
  const selfSourceDir = join(paths.userData, "self-source");
  mkdirSync(selfSourceDir, { recursive: true });
  const agent = new FirstmateAgent({
    paths,
    inbox,
    settings,
    modelRuntime: {} as ModelRuntime,
    availableModels: () => [{ provider: "fm-mock", id: "mock-1" }],
    quotaModels: () => undefined,
    quotaLine: () => "codex 62% weekly on_pace",
    repos,
    supervisor,
    tasks,
    broadcastEvent: (event) => events.push(event),
    selfSourceDir,
    now,
  });
  // The answer-delivery check as the first mate builds it.
  const delivery = new AnswerDeliveryCheck({
    tasks,
    inbox,
    now,
    raiseNotice: (notice) => supervisor.cards.hostCards.raiseHostCard(notice),
    cardTitle: (cardId) => supervisor.cards.snapshot().find((shown) => shown.id === cardId)?.title,
    ending: supervisor.askEnding,
  });
  // The board as services.ts builds it, over the supervisor's facts.
  const protocol = new TaskProtocol({
    tasks,
    repos,
    cards: {
      listOpen: () => cardStore.listOpen(),
      snapshot: () => supervisor.cards.snapshot(),
      forTask: (taskId, extraIds) => cardStore.forTask(taskId, extraIds),
    },
    workPosture: (record) => supervisor.postures.workPosture(record),
    place: (record) => supervisor.placement.taskPlace(record),
    computerMove: (record) => supervisor.moves.computerMoveFacts(record),
    runsOn: (record) => supervisor.placement.runsOnFact(record),
    broadcastEvent: (event) => events.push(event),
    emit: () => {},
    now,
    coalesceMs: 60 * 60 * 1000,
  });
  // The minute pass as services.ts registers it: the crew's watchdog
  // checks and the work presentation refresh. A pass that starts async
  // work returns its promise, and the ticker runs each pass through its
  // steps, as services.ts's freeze recorder follows them (`PassSteps.run`):
  // these keep each promise for the count to await.
  const passWork: unknown[] = [];
  const ticker = new Ticker({
    now,
    timers: { repeat: () => 0, cancel: () => {} },
    steps: {
      passStarted: () => {},
      run: <T>(_name: string, step: () => T): T => {
        const result = step();
        passWork.push(result);
        return result;
      },
    },
  });
  let refreshes = 0;
  const presentation = new WorkPresentation({
    tasks,
    protocol,
    broadcastEvent: (event) => events.push(event),
    step: (_name, run) => {
      refreshes += 1;
      return run();
    },
  });
  supervisor.watch.startWatchdog(ticker);
  ticker.register("work-presentation", TICK_PERIOD_MS, () => presentation.schedule());
  // The closed-task file passes as services.ts wires them: a pass at boot,
  // then one at each close. Each close's two passes read every task record
  // on the main thread, about 450 ms on the captain's record (INF-3032).
  const fileSweeps = [
    new ClosedTaskFiles({ paths, tasks, deleteInBackground: () => {}, now }),
    new TaskTempFiles({ paths, tasks, deleteInBackground: () => {}, now }),
  ];
  for (const sweeps of fileSweeps) {
    sweeps.watch();
    await sweeps.sweep();
  }
  let closes = 0;
  // The first launch's crew facts as firstLaunch.ts wires them (INF-2338). A
  // record that lacks them, as every launch of the freeze journey's freshly
  // seeded record does, decides them at boot in the startup stretch, and a
  // fact still false is read again at each task close.
  const firstRun = new FirstRunService({
    settings,
    gateOpen: () => false,
    usable: () => true,
    hasActivity: () => true,
    ...crewFacts(tasks),
    createFirstCrewmateNote: () => {},
    now,
  });

  // A computer that runs work, as services.ts composes it, over a
  // connection that answers its roster: every contact reads what it holds
  // against the record (PlacedSessions.reach, INF-3040).
  const devices = new WorkDevices();
  let contact: (heard: { deviceId: string; contact: "in-reach" | "gone" }) => void = () => {};
  devices.attach({
    ask: async (_deviceId, channel) => {
      if (channel !== "inf:session:roster") throw new Error(`${channel} is not asked here`);
      // A connection's answer arrives in a later event-loop turn than its ask.
      await new Promise((resolve) => setImmediate(resolve));
      return {
        tasksDir: join(paths.userData, "there", "tasks"),
        worktreesDir: join(paths.userData, "there", "worktrees"),
        tasks: Array.from({ length: PLACED_CLOSED }, (_, index) => ({
          task: `placed-${index}`,
          open: false,
          closed: true,
          seq: 0,
        })),
      };
    },
    onWorkDevice: (listener) => {
      contact = listener;
      return () => {};
    },
    onViewDevice: () => () => {},
  });
  const accountSelectors = computerSelectors(() => null);
  const placed = new PlacedSessions({
    selectors: () => accountSelectors,
    tasks,
    paths,
    devices,
    profiles: { pi: PI_CONTROL_PROFILE },
    deviceName: () => "Work computer",
    projectName: (repoId) => repos.get(repoId)?.name,
    broadcastEvent: (event) => events.push(event),
    now,
    log: () => {},
  });

  /**
   * The asynchronous work a read set off, each part awaited by its own
   * promise, in the order one part sets off the next: the minute pass's
   * own work, a contact's roster read, the closed-task file passes a close
   * starts, the presentation refresh any of them asks for, and the card
   * stack's order and presentation checks a task write sets off. Those
   * checks run once in the next event-loop turn and give no promise, so
   * one turn here lets them run inside the read that set them off; the
   * seeding's own then finish before the first count.
   */
  const settled = async () => {
    await Promise.all(passWork.splice(0));
    await placed.settled();
    for (const sweeps of fileSweeps) await sweeps.settled();
    await presentation.settled();
    await new Promise((resolve) => setImmediate(resolve));
  };
  /**
   * A read whose task writes or minute pass ask for a presentation refresh:
   * the refresh runs in a later event-loop turn and is part of the read's
   * reads, so the count holds it only if it ran before the count ended.
   */
  const refreshed = async (read: () => void) => {
    const before = refreshes;
    read();
    await settled();
    expect(refreshes, "the presentation refresh it asked for ran within its count").toBeGreaterThan(
      before,
    );
  };

  return {
    addClosedHistory: async (count: number) => {
      const at = Date.now();
      await addClosedHistory(count);
      vi.setSystemTime(at);
    },
    measure: async (): Promise<Record<string, Counts>> => {
      vi.setSystemTime(Date.now() + TICK_PERIOD_MS);
      // What the seeding or the last measure set off finishes outside every count.
      await settled();
      const counts: Record<string, Counts> = {
        "first mate context": await counted("first mate context", () => {
          agent.buildContextBlock();
        }),
        "answer-delivery sweep": await counted("answer-delivery sweep", () => delivery.sweep()),
        "minute pass": await counted("minute pass", () => refreshed(() => ticker.tick())),
        "task board update": await counted("task board update", () => {
          protocol.board();
        }),
        // A Build row's standing answer counts what the reader's round filed.
        "run's round": await counted("run's round", () => {
          expect(ruleNotes.roundOf(READER.id)).toHaveLength(ROUND_QUEUED + 2);
        }),
      };
      const closing = `closing-${closes++}`;
      seedTask(tasks, { id: closing, title: `Closing work ${closing}`, status: "idle" });
      counts["task close"] = await counted("task close", () =>
        refreshed(() => tasks.close(closing, { status: "done", reason: "merged", actor: "host" })),
      );
      // A merged close whose change declared a required action: the step
      // that files the captain's action task (INF-4224, where it read every
      // task inside the close). The captain then does the action, so the
      // live set is the same size at the next measure.
      const declaring = `declaring-${closes}`;
      seedTask(tasks, { id: declaring, title: `Declaring work ${declaring}`, status: "idle" });
      tasks.delivery.declareRequiredActions(declaring, {
        cardId: `card-${declaring}`,
        offerId: `offer-${declaring}`,
        actions: [REQUIRED_ACTION],
      });
      counts["merged close with a required action"] = await counted(
        "merged close with a required action",
        () =>
          refreshed(() =>
            tasks.close(declaring, { status: "done", reason: "merged", actor: "host" }),
          ),
      );
      for (const filed of tasks.listWithRequirementFrom(declaring, [])) {
        const shown = tasks.delivery.presentCaptainAction(filed.id);
        if (
          !shown ||
          !tasks.delivery.completeCaptainAction(filed.id, shown.generation, "confirmed")
        )
          throw new Error("The filed required action could not be confirmed");
      }
      await settled();
      // A work computer coming back in reach: its roster read against the record.
      counts["work computer contact"] = await counted("work computer contact", async () => {
        contact({ deviceId: WORK_COMPUTER, contact: "gone" });
        contact({ deviceId: WORK_COMPUTER, contact: "in-reach" });
        await settled();
      });
      // A record without the crew facts, read as each such launch reads it.
      settings.setFirstRun({ welcomedAt: null, firstTurnAt: NOW, welcomeState: "skipped" });
      counts["first-run crew facts"] = await counted("first-run crew facts", () => {
        firstRun.reconcile();
      });
      return counts;
    },
    dispose: async () => {
      protocol.dispose();
      presentation.dispose();
      await supervisor.disposeAll();
      db.close();
    },
  };
}

const REQUIRED_ACTION = {
  id: "install-on-the-work-computer",
  target: "the work computer",
  title: "Install the new version on the work computer",
  consequence: "Until then the work computer runs the old version.",
  instructions: ["Open Infinitary on the work computer.", "Choose Update now."],
  criterion: "The work computer reports the new version.",
  prerequisites: [],
  completion: { kind: "manual" as const, label: "I installed it" },
};

function card(id: string, taskId: string, title: string): Card {
  return {
    id,
    taskId,
    author: "crewmate",
    priority: 30,
    title,
    meta: "crewmate",
    body: `<p>${title}.</p>`,
    actions: [],
    status: "ready",
    createdAt: Date.now(),
  };
}
