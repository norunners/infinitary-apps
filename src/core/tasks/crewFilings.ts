import type { GateRecord } from "@shared/actionGate";
import type { WorkShape } from "@shared/routingPolicy";
import type { PlanItem } from "@shared/taskPlan";
import type { TaskEventActor } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { RUN_NOTE_KEY } from "./taskOrigin";
import type { TaskService } from "./taskService";
import { keyOrId, type TaskWriter } from "./taskWriter";

/**
 * A follow-up a crewmate discovered while working (design section 7,
 * `file_followup`): a task of its own, joined to its origin by a
 * discovered-from edge alone, open on request, in the origin's project and
 * repo. It is NOT a child - discovery is provenance, not containment, and
 * the parent edge would gate the origin's close (the P2 regression: work
 * the captain asked for could not land behind follow-ups nobody chose).
 * `blocksOrigin` is the one way a follow-up holds its origin up, and it
 * says so with a blocks edge.
 */
export type FileFollowupInput = {
  id: string;
  originId: string;
  title: string;
  /** The crewmate's short title, let through `shortTitleRefusal`. */
  shortTitle?: string;
  goal: string;
  why: string;
  /** The rendered brief the follow-up runs from when dispatched. */
  prompt: string;
  /** The discovered work must land before the origin can finish. */
  blocksOrigin?: boolean;
  actor?: TaskEventActor;
  /** The follow-up is a test failure, so `testPath` is required. */
  testFailure?: boolean;
  /** The failing test's path. The host refuses a second open row for it. */
  testPath?: string;
  /** The shape it is filed with, such as a reader's Build row's (docs/agents-reach.md, "A reader's offer rows"); absent, it is sorted when it starts. */
  shape?: WorkShape;
};

export type FileFollowupResult = {
  record: TaskRecord;
  /** An open row already named this test; nothing new was filed. */
  duplicate: boolean;
};

/** The path a filing dedupes on: slashes normalized, a leading ./ dropped. */
export function normalizeTestPath(raw: string): string | undefined {
  const path = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!path || path.length > 256 || /[\n\r]/.test(path)) return undefined;
  return path;
}

/**
 * What a crewmate writes onto the record of its own accord: the lines it
 * notes on its own timeline and the follow-ups it files (docs/task-graph.md,
 * "Follow-ups are not children"), with the captain's first look at one.
 * `TaskService` reaches it behind its own methods of the same names.
 */
export class CrewFilings {
  constructor(
    private readonly writer: TaskWriter,
    private readonly tasks: TaskService,
  ) {}

  /**
   * A crewmate's line onto its own timeline; never a feed line. With `plan`,
   * the note also carries the whole list the crewmate reports (FI3-734), in
   * the event's data: the newest such note is the task's plan, read off the
   * timeline, never stored twice.
   */
  noteProgress(
    id: string,
    text: string,
    actor: TaskEventActor = "crewmate",
    plan?: readonly PlanItem[],
    /** Facts the line's writer reads back, such as a program's count of its lines. */
    facts?: Record<string, unknown>,
  ): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      this.writer.mustGet(id);
      this.writer.patch(id, { updatedAt: at });
      this.writer.addEvent({
        taskId: id,
        at,
        actor,
        kind: "progress",
        text,
        ...(plan || facts
          ? { data: { ...facts, ...(plan ? { plan: plan.map((item) => ({ ...item })) } : {}) } }
          : {}),
        feed: false,
      });
    });
    run();
  }

  /**
   * One action gate verdict (docs/action-gate.md, "The record"): a host
   * note off the feed, its typed facts under `data.actionGate`, which an
   * audit export reads. It leaves the task's updated time alone, so a busy
   * crewmate's calls never move the board.
   */
  noteActionVerdict(id: string, record: GateRecord, text: string): void {
    const run = this.writer.write(() => {
      if (!this.writer.store.get(id)) return;
      this.writer.addEvent({
        taskId: id,
        at: this.writer.now(),
        actor: "host",
        kind: "note",
        text,
        data: { actionGate: { ...record } },
        feed: false,
      });
    });
    run();
  }

  /**
   * A follow-up the crewmate found (design section 7, `file_followup`): a
   * task of its own, discovered-from its origin, open and on request - the
   * Firstmate decides when it runs. It is deliberately NOT a child of the
   * origin: discovery is provenance, and a parent edge would make every
   * filed follow-up a silent gate on the origin's close. `blocksOrigin`
   * records a real dependency, and only that gates the origin.
   */
  fileFollowup(input: FileFollowupInput): FileFollowupResult {
    const at = this.writer.now();
    const actor = input.actor ?? "crewmate";
    const testPath = input.testPath ? normalizeTestPath(input.testPath) : undefined;
    if (input.testFailure && !testPath) {
      throw new Error("test_path is required when the follow-up is a test failure.");
    }
    const run = this.writer.write((): FileFollowupResult => {
      if (testPath) {
        const existing = this.writer.store.openByTestPath(testPath);
        if (existing) return { record: existing, duplicate: true };
      }
      const origin = this.writer.mustGet(input.originId);
      // A follow-up a crewmate of an automation's work files carries that
      // automation forward, and is the crew's own (INF-7712 part 1); the
      // captain's own filing, such as a Build row they chose, stays theirs
      // and keeps only the run it came from.
      const lead = actor === "captain" ? undefined : this.tasks.capture.automationLead(origin.id);
      const run = lead ? undefined : this.tasks.capture.automationRun(origin.id);
      const marked = lead !== undefined && input.shape?.internal_step === undefined;
      const shape = marked
        ? {
            // The shape a follow-up filed without one is sorted from when it starts.
            ...(input.shape ?? { kind: "unclear" as const, kind_source: "none" as const }),
            internal_step: true,
          }
        : input.shape;
      const record = this.tasks.create({
        id: input.id,
        kind: "work",
        title: input.title,
        ...(input.shortTitle ? { shortTitle: input.shortTitle } : {}),
        goal: input.goal,
        prompt: input.prompt,
        repoId: origin.repoId,
        // No parentId: the discovered-from edge below is the whole
        // relationship. A child would gate the origin's close.
        projectId: origin.projectId,
        startPolicy: "on-request",
        actor,
        createdAt: at,
        ...(shape ? { shape } : {}),
      });
      if (testPath) this.writer.patch(record.id, { testPath });
      if (lead) this.tasks.capture.saveOrigin(record.id, lead, marked);
      this.tasks.graph.insertLink(record.id, origin.id, "discovered-from", actor, at);
      this.writer.addEvent({
        taskId: record.id,
        at,
        actor,
        kind: "note",
        text: `filed while working on "${origin.title}" (${keyOrId(origin)}): ${input.why}`,
        data: {
          why: input.why,
          originId: origin.id,
          news: true,
          ...(run ? { [RUN_NOTE_KEY]: run } : {}),
        },
        ref: origin.id,
        feed: false,
      });
      if (input.blocksOrigin)
        this.tasks.graph.insertLink(record.id, origin.id, "blocks", actor, at, true);
      return { record: this.writer.mustGet(record.id), duplicate: false };
    });
    return run();
  }

  /**
   * The origin a crewmate filed this row from. A discovered-from edge whose
   * actor is not a crewmate is not a filing the ledger counts.
   */
  crewFilingOrigin(id: string): TaskRecord | undefined {
    const link = this.writer.links
      .listFrom(id, "discovered-from")
      .find((edge) => edge.actor === "crewmate");
    return link ? this.writer.store.get(link.toId) : undefined;
  }

  /**
   * The captain opened the record. Clears the Charted "new" mark. Idempotent
   * and silent: opening is not a verdict, so it writes no feed line.
   */
  markOpened(id: string, at = this.writer.now()): boolean {
    const run = this.writer.write((): boolean => {
      const record = this.writer.mustGet(id);
      if (!this.tasks.crewFilingOrigin(id) || record.captainOpenedAt != null) return false;
      this.writer.patch(id, { captainOpenedAt: at, updatedAt: at });
      return true;
    });
    return run();
  }
}
