import type { LoadRun } from "@shared/load";
import type { TaskTime } from "@shared/taskTime";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import { type AppPaths, crewmateCardPicturesDir } from "../paths";
import { readKeptValidationEvidence } from "../pi/validationEvidence";
import type { RecordReader } from "../recordReads/recordReader";
import { modelChoiceOf } from "../routing/modelChoice";
import { modelReasonOf } from "../routing/modelReason";
import { servedSlots } from "../routing/router";
import { taskCardRowsWithHolds } from "../storage/cardHolds";
import type { CardStore } from "../storage/cardStore";
import type { DecisionStore } from "../storage/decisionStore";
import type { SettingsStore } from "../storage/settingsStore";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { RepoRegistry } from "../workspace/repoRegistry";
import type { startHomeCrewRecords } from "./homeCrewRecords";
import { TaskProtocol } from "./taskProtocol";
import type { TaskProtocolOptions } from "./taskProtocolOptions";
import type { TaskService } from "./taskService";
import { taskTimeFrom } from "./taskTimeRead";

/**
 * What the task protocol reads from work built after it: each is filled in
 * once its owner exists, and reads as unknown or absent until then.
 */
export type LateTaskFacts = Partial<
  Pick<
    TaskProtocolOptions,
    | "workPosture"
    | "waitFacts"
    | "browserDisabled"
    | "browser"
    | "cost"
    | "runsOn"
    | "place"
    | "computerMove"
  >
> & {
  /** The task's runs in its computer's heavy-run line, from a fresh reading. */
  loadRuns?: (record: TaskRecord) => LoadRun[];
  /** When the crewmate's running turn began, from the supervisor's turn clock; null with no turn running here. */
  turnStartedAt?: (record: TaskRecord) => number | null;
  /** Task readers can run during async boot, before the supervisor restores the stack. */
  cardStack?: Pick<CrewSupervisor, "cards" | "cardActions">;
};

/**
 * The task protocol's emitter (P3): every committed TaskService write
 * becomes task_changed / task_event FmEvents through the event seam and
 * one coalesced inf:tasks board push, rebuilt from SQLite after the commit.
 */
export function startHomeTaskProtocol({
  tasks,
  paths,
  repos,
  cardStore,
  crewRecords,
  ledger,
  settings,
  searchClosed,
  modelLabel,
  step,
  currentStep,
  broadcastEvent,
  emit,
}: {
  tasks: TaskService;
  paths: AppPaths;
  repos: RepoRegistry;
  cardStore: CardStore;
  crewRecords: ReturnType<typeof startHomeCrewRecords>;
  ledger: DecisionStore;
  settings: Pick<SettingsStore, "getRoutingSettings">;
  /** The window's search of earlier work, in the record process when the host has one. */
  searchClosed: RecordReader | undefined;
  modelLabel: (model: string) => string | undefined;
  step: NonNullable<TaskProtocolOptions["step"]>;
  currentStep?: TaskProtocolOptions["currentStep"];
  broadcastEvent: TaskProtocolOptions["broadcastEvent"];
  emit: TaskProtocolOptions["emit"];
}): {
  taskProtocol: TaskProtocol;
  late: LateTaskFacts;
  taskTime: (record: TaskRecord) => TaskTime;
} {
  const late: LateTaskFacts = {};
  const { timeline, crewActions, crewTranscripts, crewTurns } = crewRecords;
  // Where a task's time went, from what each owner keeps, read now; the
  // record's Timeline tab and the crew's tasks key read share it, and only a
  // close keeps its totals (docs/task-record.md, "A finished task's time, kept").
  const timeOf = (record: TaskRecord, events: readonly TaskEvent[] = tasks.timeline(record.id)) =>
    taskTimeFrom({
      record,
      events,
      children: tasks.graph.children(record.id),
      observations: cardStore.observationsForTask(record.id),
      turns: crewTurns.of(record),
      runs: late.loadRuns?.(record) ?? [],
      runningTurnFrom: late.turnStartedAt?.(record) ?? null,
      now: Date.now(),
    });
  // Each close keeps the totals of the same read, once, in its own commit.
  tasks.keepTimeAtClose((record) => timeOf(record));
  const taskProtocol = new TaskProtocol({
    tasks,
    timeline: { history: (id) => timeline.history(id) },
    validationEvidence: (taskId, evidence) =>
      readKeptValidationEvidence(evidence, crewmateCardPicturesDir(paths, taskId), taskId),
    repos,
    cards: {
      listOpen: () => (late.cardStack ? [...late.cardStack.cards.values()] : cardStore.listOpen()),
      answerNoteForTask: (taskId) => late.cardStack?.cards.answerNoteForTask(taskId),
      shownAs: (cardId) => late.cardStack?.cards.shownAs(cardId) ?? cardId,
      snapshot: () => late.cardStack?.cards.taskSnapshot() ?? [],
      forTask: (taskId, extraIds) => taskCardRowsWithHolds(cardStore, taskId, extraIds),
    },
    beforePush: () => late.cardStack?.cards.flushBroadcast(),
    step,
    ...(currentStep ? { currentStep } : {}),
    workPosture: (record) =>
      late.workPosture?.(record) ?? { state: "unknown", reason: "unobserved" },
    waitFacts: (record) => late.waitFacts?.(record) ?? { job: false, timerOwned: false },
    // Each task's own browser, on a host with one.
    browser: (taskId) => late.browser?.(taskId),
    browserDisabled: (taskId) => late.browserDisabled?.(taskId) === true,
    // What a crewmate did, from its kept session.
    actions: (record) => crewActions.of(record),
    said: (record) => crewActions.said(record),
    transcript: {
      of: (record, events, closed, served) => crewTranscripts.of(record, events, closed, served),
      result: (record, ref) => crewTranscripts.result(record, ref),
      picture: (record, ref) => crewTranscripts.picture(record, ref),
      tail: (transcript, base) => crewTranscripts.tail(transcript, base),
    },
    // And where a task runs, which the crew supervisor decides.
    cost: (record) => late.cost?.(record),
    time: (record, events) => timeOf(record, events),
    runsOn: (record) => late.runsOn?.(record),
    place: (record) => late.place?.(record),
    computerMove: (record) => late.computerMove?.(record) ?? {},
    startAttempt: (taskId) => tasks.starts.startAttemptOf(taskId),
    // The crewmate's solid on the orbit: the slot its newest routing chose.
    tiers: (taskIds) => servedSlots(ledger, taskIds),
    // The window's search of earlier work reads in the record process, off this thread.
    searchClosed: searchClosed ? (input) => searchClosed.closed(input) : undefined,
    // The summary's line under the model: the same decision, its typed columns.
    modelReason: (record) =>
      modelReasonOf(record, {
        decisions: ledger,
        pins: () => settings.getRoutingSettings().pins,
        keyOf: (ref) => tasks.resolve(ref)?.key || undefined,
      }),
    // The record's Why this model: the comparison that same decision saved (INF-1714).
    modelChoice: (record) => modelChoiceOf(record, ledger),
    // The one model-name lookup the renderer applies too (FI3-565 piece 2).
    modelLabel,
    broadcastEvent,
    emit,
  });
  return { taskProtocol, late, taskTime: (record) => timeOf(record) };
}
