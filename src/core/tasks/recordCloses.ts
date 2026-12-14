import type { DropEffects } from "@shared/tasks";
import type { TaskEventActor } from "../storage/taskEventStore";
import type {
  TaskClosedReason,
  TaskDelivery,
  TaskRecord,
  TaskStatus,
} from "../storage/taskRecords";
import { CLOSE_EVENT_KIND } from "./taskCloses";
import { TaskGraphRefusal } from "./taskGraph";
import type { TaskService } from "./taskService";
import { keyOrId, type TaskWriter } from "./taskWriter";

export type CloseInput = {
  status: Extract<TaskStatus, "done" | "dropped">;
  reason: TaskClosedReason;
  actor: TaskEventActor;
  /** The feed-ready line; a default is phrased from the reason. */
  text?: string;
  error?: string;
  /** Extra facts the close records, e.g. an escalation's `escalated_to`. */
  data?: Record<string, unknown>;
  /** Delivery facts learned by the same act (a landing's mode). */
  delivery?: Partial<TaskDelivery>;
  /**
   * Whether the close's own event reaches the feed. True by default; the
   * one caller that passes false is an escalation's supersede (S4), where
   * the `escalated` line already says the row was replaced and names its
   * successor, so a second "superseded" line would only repeat it.
   */
  feed?: boolean;
};

/**
 * The close of work another task carries on (INF-1825): done, superseded,
 * with the replaced-by link's end and its key, so Activity says "Carried on
 * by KEY" and no closing note goes up (`closedWithoutClick`).
 */
export function carriedOnClose<A extends TaskEventActor>(
  carrier: Pick<TaskRecord, "id" | "key">,
  actor: A,
): CloseInput & { status: "done"; reason: "superseded"; actor: A; text: string } {
  const key = keyOrId(carrier);
  return {
    status: "done",
    reason: "superseded",
    actor,
    text: `Carried on by ${key}`,
    data: { replacedBy: carrier.id, carriedBy: key },
  };
}

function defaultCloseText(input: CloseInput): string {
  switch (input.reason) {
    case "landed":
      return `landed${input.delivery?.landedMode ? ` (${input.delivery.landedMode})` : ""}`;
    case "merged":
      return "merged";
    case "released":
      return "released through an external process";
    case "failed":
      return `failed: ${input.error ?? "unknown error"}`;
    default:
      return input.reason;
  }
}

/**
 * The record's close, and the drop of an open row with its open parts
 * (docs/task-graph.md, "The close rules"). `TaskService` reaches it behind
 * its own methods of the same names.
 */
export class RecordCloses {
  constructor(
    private readonly writer: TaskWriter,
    private readonly tasks: TaskService,
  ) {}

  /**
   * Drop an open row and, with the captain's confirm, its open descendants
   * as superseded (design section 7). Rows a crewmate holds are never
   * touched here - the supervisor's settle path owns those - so the caller
   * checks `closeRefusal` and the descendants' states first. `replacedBy`
   * names the task that does its work instead: a `replaced-by` link is
   * written before the close, so the close and that task's milestones reach
   * whatever the dropped one concerned (FI3-1189's rule 1).
   */
  dropWithChildren(
    id: string,
    input: { reason: string; actor: TaskEventActor; text?: string; replacedBy?: string },
  ): TaskRecord[] {
    const run = this.writer.write((): TaskRecord[] => {
      const record = this.writer.mustGet(id);
      const replacement = input.replacedBy ? this.writer.mustGet(input.replacedBy) : undefined;
      if (replacement) {
        const refusal = this.tasks.graph.carrierRefusal(id, replacement.id);
        if (refusal) throw new TaskGraphRefusal(refusal);
        this.tasks.graph.insertLink(
          id,
          replacement.id,
          "replaced-by",
          input.actor,
          this.writer.now(),
        );
      }
      const dropped: TaskRecord[] = [];
      // Deepest first, so every parent closes after its children.
      for (const descendant of this.tasks.graph.descendants(id).reverse()) {
        if (descendant.status !== "open") continue;
        this.tasks.close(descendant.id, {
          status: "dropped",
          reason: "superseded",
          actor: input.actor,
          text: `superseded - "${record.title}" (${keyOrId(record)}) was dropped`,
        });
        dropped.push(this.writer.mustGet(descendant.id));
      }
      const action = record.delivery?.captainAction;
      const unconfirmedAction =
        action && action.state !== "confirmed" && action.state !== "checked";
      // A replacement can carry the work, but it cannot confirm the captain’s step.
      if (replacement && !unconfirmedAction) {
        this.tasks.close(id, carriedOnClose(replacement, input.actor));
        return dropped;
      }
      // The first mate's reason is its closing sentence (INF-547): what
      // Activity's line for the drop says.
      const closingSentence = input.actor === "firstmate" ? input.reason.trim() : "";
      this.tasks.close(id, {
        status: "dropped",
        reason: replacement ? "superseded" : "cancelled",
        actor: input.actor,
        text: input.text ?? `dropped - ${input.reason}`,
        ...(closingSentence || replacement
          ? {
              data: {
                ...(closingSentence ? { closingSentence } : {}),
                ...(replacement ? { replacedBy: replacement.id } : {}),
              },
            }
          : {}),
      });
      return dropped;
    });
    return run();
  }

  /**
   * What Drop task would affect, named the way the confirmation shows it.
   * Open and active descendants are parts (refused, not dropped). Waiting
   * and underway are external tasks this one blocks; neither is changed.
   */
  dropEffects(id: string): DropEffects {
    const byKey = (left: { key: string }, right: { key: string }) =>
      left.key.localeCompare(right.key);
    const parts = this.tasks.graph
      .descendants(id)
      .filter((descendant) => descendant.status === "open" || descendant.status === "active")
      .map((descendant) => ({
        key: keyOrId(descendant),
        title: descendant.title,
        started: descendant.status === "active" || descendant.startedAt != null,
      }))
      .sort(byKey);
    const waiting = [];
    const underway = [];
    for (const dependent of this.tasks.graph.blocking(id)) {
      const named = { key: keyOrId(dependent), title: dependent.title };
      if (dependent.status === "open") waiting.push(named);
      else if (dependent.status === "active") underway.push(named);
    }
    return { parts, waiting: waiting.sort(byKey), underway: underway.sort(byKey) };
  }

  /**
   * Close the record: done (landed, merged, released, answered, settled) or dropped
   * (cancelled, discarded, failed, superseded). An idle crewmate with
   * unlanded work is not a close - it stays `active` and resumable until
   * merged, landed or discarded (WI-11). Never a delete - the row, its
   * timeline and its session JSONL survive (D2).
   */
  close(id: string, input: CloseInput): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const action = record.delivery?.captainAction;
      if (
        action &&
        input.status === "done" &&
        action.state !== "confirmed" &&
        action.state !== "checked"
      )
        throw new TaskGraphRefusal(
          "A step closes as done only on the captain’s confirmation or a supported Infinitary check. To take it down, use update_task drop with a reason and replaced_by if another task carries its work.",
        );
      const closedPolicies = this.tasks.policiesOf(record);
      // A closed task's writes that were never sent can no longer be (FI3-1571):
      // only the ones its captain's click took stay, as the record of it.
      const asks = record.delivery?.writeAsks;
      const unsent = asks?.some((ask) => ask.sentAt === undefined) ?? false;
      // Allow for the rest of this task ends with the task (INF-2993).
      const allowed =
        (record.delivery?.integrationAllowances?.length ?? 0) > 0 ||
        (record.delivery?.integrationDeclines?.length ?? 0) > 0;
      // Closing a record must never manufacture routing provenance. Keep
      // the snapshot with the closed outcome, preserving published facts.
      const delivery =
        input.delivery || closedPolicies || unsent || allowed
          ? this.writer.mergeDelivery(record, {
              ...input.delivery,
              ...(closedPolicies ? { closedPolicies } : {}),
              ...(unsent ? { writeAsks: asks?.filter((ask) => ask.sentAt !== undefined) } : {}),
              ...(allowed
                ? { integrationAllowances: undefined, integrationDeclines: undefined }
                : {}),
            })
          : record.delivery;
      if (input.status === "dropped" && delivery?.captainAction) {
        delivery.captainAction = {
          ...delivery.captainAction,
          state: "cancelled",
          completedAt: at,
          cancelledReason: input.text ?? input.reason,
        };
      }
      // A closed task never runs, so the room its start set aside ends with
      // it, whatever its preparation reached: nothing else may ever free it
      // (INF-3366).
      if (record.placement)
        this.tasks.placement.releasePlacement(id, record.placement.snapshot.orderId, "ended");
      this.writer.patch(id, {
        status: input.status,
        activity: null,
        closedReason: input.reason,
        closedAt: at,
        gate: null,
        delivery,
        pendingSettle: null,
        updatedAt: at,
      });
      if (input.reason === "merged" || input.reason === "landed") {
        this.tasks.delivery.activateRequiredActions(id);
        this.tasks.delivery.activateAfterMergeSteps(id, input.actor);
        this.tasks.delivery.activateFirstmateSteps(id);
      }
      this.writer.addEvent({
        taskId: id,
        at,
        actor: input.actor,
        kind: CLOSE_EVENT_KIND[input.reason],
        text: input.text ?? defaultCloseText(input),
        data: {
          status: input.status,
          reason: input.reason,
          ...(input.error ? { error: input.error } : {}),
          ...(input.data ?? {}),
        },
        ...(input.feed === false ? { feed: false } : {}),
      });
    });
    run();
  }
}
