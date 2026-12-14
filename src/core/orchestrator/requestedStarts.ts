import { randomUUID } from "node:crypto";
import { TASK_CARD_VIA } from "@shared/provenance";
import { assignedToFirstmate } from "@shared/routingPolicy";
import type { BacklogStart } from "@shared/taskQueue";
import type { TaskRecord } from "../storage/taskRecords";
import { isBuildRowShape } from "./buildRows";
import type { CrewCore } from "./crewCore";
import { handToFirstmate } from "./firstmateHandoff";
import { servedTaskTitle, withReaderDataReminder } from "./readerData";
import type { StartSettle } from "./startSettle";
import type { CrewStarts } from "./starts";
import { withDeliverable, workShape } from "./workShape";

/**
 * Starting a task on request (docs/task-graph.md, "Tools"): the first
 * mate's update_task start_now, the captain's Start, and dropped work
 * started again as a fresh record.
 */
export class RequestedStarts {
  constructor(
    private readonly core: CrewCore,
    private readonly settle: StartSettle,
    /** `CrewStarts.captainStarts`, which a captain's start this accepts adds to. */
    private readonly captainStarts: Set<string>,
    /**
     * Every start this makes goes in through `CrewStarts`, a start again's
     * start_now included, so each one passes the door any other caller uses.
     */
    private readonly starts: Pick<
      CrewStarts,
      "dispatchQueuedTask" | "startBehind" | "startQueuedNow"
    >,
  ) {}

  /**
   * update_task start_now: a queued row starts on the Firstmate's word,
   * past the reasoning re-ask (the one operation the retired wait card's
   * button carried; cards/tasks/agents P0, WI-3), or on the captain's Start
   * in the task record (`start-task`). A refusal is text; the captain's
   * leaves out the tool's way around it. `from` marks the captain's click on
   * the task card, which the history records as his. The first mate reads
   * a reader's follow-up's title marked in every answer, a refusal or a
   * start from the backlog included, with the reminder after it
   * (`servedTaskTitle`); the captain reads it as written.
   */
  async startQueuedNow(
    taskRef: string,
    options: {
      audience?: "tool" | "captain";
      from?: typeof TASK_CARD_VIA;
      panel?: string;
      /** The captain's Start that skips the first mate's directions. */
      direct?: boolean;
      /** The first mate starts it because a message of the captain's asked. */
      captainAsked?: boolean;
      /** What the first mate's start from a crew stop rested on (`HostOps.startFromBacklog`). */
      basis?: BacklogStart;
    } = {},
  ): Promise<string> {
    const audience = options.audience ?? "tool";
    const record = this.core.intake.resolveTaskRef(taskRef, "task");
    const title =
      audience === "tool"
        ? servedTaskTitle(record, this.core.options.tasks.graph, "line")
        : record.title;
    const text = await this.startQueued(record, `${record.key || record.id} "${title}"`, {
      ...options,
      audience,
    });
    return audience === "tool" ? withReaderDataReminder(text) : text;
  }

  private async startQueued(
    record: TaskRecord,
    handle: string,
    options: Omit<NonNullable<Parameters<RequestedStarts["startQueuedNow"]>[1]>, "audience"> & {
      audience: "tool" | "captain";
    },
  ): Promise<string> {
    const audience = options.audience;
    let { from, panel } = options;
    if (record.status === "active" && record.backlogSince != null)
      return this.core.hostOps.startFromBacklog(
        record,
        audience === "captain" ? "captain" : "firstmate",
        from,
        panel,
        handle,
        audience === "captain" ? undefined : options.basis,
      );
    const refused = this.core.hostOps.startRefusal(record, audience, handle);
    if (refused) return refused;
    // A task assigned to the first mate is handed to it at once: its Start
    // asks the first mate to do the work itself, so no directions turn waits
    // in between and no crewmate begins.
    if (assignedToFirstmate(record)) {
      this.core.hostOps.pendingStarts.delete(record.id);
      const by = audience === "captain" ? "captain" : "firstmate";
      return handToFirstmate(this.core, record, { by, from, panel }, handle);
    }
    // The captain's Start waits for the Firstmate, so his standing directions apply first;
    // its start_now finishes that press, or gives the ready sweep's pending start its go.
    const pending = this.core.hostOps.pendingStarts.get(record.id);
    if (pending) {
      this.core.hostOps.pendingStarts.delete(record.id);
      from = pending.from;
      panel = pending.panel;
    } else if (
      audience === "captain" &&
      !options.direct &&
      this.core.hostOps.askFirstmateFirst(record, from, panel)
    ) {
      return `${handle} is starting. Your first mate applies your standing directions first.`;
    }
    const asCaptain = audience === "captain" || (pending !== undefined && !pending.ready);
    // A refused or deferred start above changes nothing (INF-7712 part 1).
    if (asCaptain || options.captainAsked) this.captainStarts.add(record.id);
    // Publish before classification and routing, so both surfaces leave
    // Backlog while that work is still going. A known refusal above never
    // publishes. startOnRequest may already hold `starting`; this is the
    // shared board's copy of that attempt.
    if (!this.core.options.tasks.starts.startAttemptOf(record.id))
      this.core.options.tasks.starts.beginStartAttempt(record.id);
    if (record.gate)
      this.core.options.tasks.placement.setGate(record.id, null, "started on request");
    // The first mate's answer waits for nothing more: the task shows
    // Starting, and then its wait or its crewmate, on its tile; a wait the
    // tile does not name reaches the first mate as an [fm-op] (INF-3060).
    if (audience === "tool" && !record.shape?.program) {
      void this.starts.startBehind(record.id, {
        ignoreAsk: true,
        requested: {
          by: asCaptain ? "captain" : "firstmate",
          ...(from ? { from } : {}),
          ...(panel ? { panel } : {}),
        },
      });
      return `${handle} is starting. Its tile shows any wait, such as for room on its computer; you hear an [fm-op] if it cannot start or waits for something its tile does not name.`;
    }
    await this.starts.dispatchQueuedTask(record.id, {
      ignoreAsk: true,
      requested: {
        by: asCaptain ? "captain" : "firstmate",
        ...(from ? { from } : {}),
        ...(panel ? { panel } : {}),
      },
    });
    // A program stays open while the runner holds it; its first run is recorded on its timeline.
    const program = this.core.options.tasks.get(record.id);
    if (program?.shape?.program) {
      if (this.core.options.tasks.starts.startAttemptOf(record.id))
        this.core.options.tasks.starts.clearStartAttempt(record.id);
      return this.core.options.tasks.starts.programStarted(record.id)
        ? `Started ${handle}.`
        : `${handle} could not start.`;
    }
    await this.settle.settleStartAttempt(record, asCaptain ? "captain" : "tool");
    return (await this.settle.startOutcome(record.id, handle, audience)).text;
  }

  /** Captain-requested dropped work starts as a fresh record, never an escalation. */
  startAgain(
    taskRef: string,
    audience: "tool" | "captain" = "tool",
    panel?: string,
    // A message of the captain's asked for it, as `startQueuedNow`'s.
    captainAsked = false,
  ): { ok: false; text: string } | { ok: true; task: TaskRecord; started: Promise<string> } {
    const old = this.core.intake.resolveTaskRef(taskRef, "task");
    const refusal = this.core.options.tasks.starts.startAgainRefusal(old.id);
    if (refusal) return { ok: false, text: refusal };
    // Only declarations carry over: dispatch stamps, chosen accounts/models,
    // escalation floors and delivery outcomes all belong to the old attempt.
    const { kind: _oldKind, ...oldAsk } = old.shape ?? { kind: "unclear" };
    const shape = workShape(this.core.options.tasks, {
      ...oldAsk,
      ...(old.shape?.kind_source === "firstmate:declared" && old.shape.kind !== "review"
        ? { kind: old.shape.kind }
        : {}),
    });
    if (old.shape?.policies) shape.policies = { ...old.shape.policies, revision: 0 };
    // An offer row's kind and typed result are its offer's, which the
    // captain's pick filed and no ask restates.
    if (isBuildRowShape(old.shape)) {
      shape.kind = old.shape.kind;
      shape.kind_source = old.shape.kind_source;
      if (old.shape.deliverable) shape.deliverable = old.shape.deliverable;
      if (old.shape.result_schema) shape.result_schema = old.shape.result_schema;
    }
    const fresh = this.core.options.tasks.starts.startAgain(old.id, {
      id: randomUUID().slice(0, 8),
      shape: old.intent ? withDeliverable(shape, old.intent) : shape,
      actor: audience === "tool" ? "firstmate" : "captain",
      ...(audience === "captain" ? { via: TASK_CARD_VIA } : {}),
      ...(panel ? { panel } : {}),
    });
    this.core.hostOps.starting.add(fresh.id);
    const started = this.core.settling.closing
      .finishWorkspaceRetirement(old.id)
      .then(() =>
        this.starts.startQueuedNow(fresh.id, {
          audience,
          ...(captainAsked ? { captainAsked } : {}),
        }),
      )
      .finally(() => this.core.hostOps.starting.delete(fresh.id));
    return { ok: true, task: fresh, started };
  }
}
