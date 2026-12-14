import { regionalLocale } from "@shared/i18n/current";
import { dateTimeFormat, formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { wordSaid } from "@shared/i18n/said";
import { providerLabel } from "@shared/modelSlots";
import { assignedToFirstmate } from "@shared/routingPolicy";
import type { TaskView } from "@shared/tasks";
import type { TaskRecord } from "../storage/taskRecords";
import { type CrewFilingState, crewFilingWaitWords, waitedTaskWords } from "./taskWaits";

/**
 * What an unstarted part's start waits for when it waits for an outside
 * event (docs/task-graph.md, "A part that waits for an outside event"): an
 * `at-time` gate with no time, whose reason names the event. Every other
 * `at-time` gate of an unstarted row has its time.
 */
export function eventStartWait(record: Pick<TaskRecord, "status" | "gate">): string | undefined {
  const gate = record.status === "open" ? record.gate : undefined;
  return gate?.kind === "at-time" && gate.until === undefined && gate.reason
    ? gate.reason
    : undefined;
}

/** A step for the captain whose card still waits: shown, put off or waiting on work. */
export function waitingStep(
  record: Pick<TaskRecord, "status" | "kind" | "delivery"> | undefined,
): boolean {
  const state = record?.delivery?.captainAction?.state;
  return (
    record?.status === "open" &&
    record.kind === "operation" &&
    (state === "blocked" || state === "ready" || state === "deferred")
  );
}

/**
 * The gate an outside event's wait leaves behind once it lifts: a step for
 * the captain goes back to waiting on its own card (docs/required-actions.md,
 * "A step's waits"), and any other task to no gate.
 */
export function gateAfterEventWait(
  record: Pick<TaskRecord, "kind" | "delivery"> | undefined,
): TaskRecord["gate"] {
  const action = record?.kind === "operation" ? record.delivery?.captainAction : undefined;
  return action ? { kind: "captain", ref: action.cardId } : null;
}

/**
 * A crew filing's state: open, unstarted work on request that a crewmate
 * filed (`TaskService.crewFilingOrigin`), which the
 * captain did not stop, the first mate was not assigned and no merge waits
 * on as a side-effect task. Any other row has none and keeps its own wait.
 * `stoppedByCaptain` reads the timeline, so it runs only once the record's
 * own fields qualify.
 */
export function crewFilingStateOf(
  record: Pick<TaskRecord, "status" | "kind" | "startPolicy" | "shape" | "verdict">,
  crewFiled: boolean,
  stoppedByCaptain: () => boolean,
): CrewFilingState | undefined {
  if (!crewFiled || record.status !== "open" || record.kind !== "work") return undefined;
  if (record.startPolicy !== "on-request" || assignedToFirstmate(record)) return undefined;
  if (record.shape?.side_effect || stoppedByCaptain()) return undefined;
  return record.verdict?.trim() ? "yours" : "unread";
}

/** Only unstarted work reads a start wait; callers can avoid fetching its unused inputs. */
export function hasStartQueueWait(
  record: Pick<TaskRecord, "status" | "kind" | "activity">,
): boolean {
  return record.status === "open" && record.kind === "work" && record.activity !== "starting";
}

/**
 * The clock words of a wait's start, in this computer's language and time
 * zone. `toLocaleString` with options builds a new formatter on every call,
 * about half a millisecond each, and a board build reads one for every
 * unstarted row (INF-3453), so the formatter is kept for the zone and
 * language it was built in and built again once either moves.
 */
const SINCE_FORMAT = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
} as const;
let sinceFormat: { place: string; format: Intl.DateTimeFormat } | undefined;
function sinceWords(since: number): string {
  const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const place = `${regionalLocale() ?? locale} ${timeZone}`;
  if (sinceFormat?.place !== place) sinceFormat = { place, format: dateTimeFormat(SINCE_FORMAT) };
  return sinceFormat.format.format(since);
}

/** A start wait reads typed sources only. No scheduler decision or cached readiness. */
export function queueWaitOf(
  record: TaskRecord,
  blockers: readonly TaskRecord[],
  links: readonly { fromId: string; toId: string; type: string; createdAt: number }[],
  parts: readonly TaskRecord[] = [],
  /**
   * The ready sweep leaves it for a start of the first mate's own
   * (`TaskGraph.awaitsFirstmateGo`): a side-effect task whose every wait
   * closed with nothing merged, or work waiting on an answered plan's parts.
   */
  awaitsGo: boolean | "nothing-merged" | "plan-parts" = false,
  /**
   * The merged work a tag-moment side-effect task still waits on a tag to
   * hold (`TaskGraph.awaitingTag`).
   */
  untagged: readonly TaskRecord[] = [],
  /** Its crew filing state (`crewFilingStateOf`), which words an on-request wait. */
  filing?: CrewFilingState,
): TaskView["queueWait"] {
  if (!hasStartQueueWait(record)) return undefined;
  const dated = (reason: string, since?: number): NonNullable<TaskView["queueWait"]> => ({
    line: `${reason} · ${since === undefined ? "start of wait not recorded" : `since ${sinceWords(since)}`}`,
    ...(since === undefined ? {} : { since }),
  });
  const sinceByBlocker = new Map<string, number>();
  for (const link of links) {
    if (link.type === "blocks" && link.toId === record.id && !sinceByBlocker.has(link.fromId))
      sinceByBlocker.set(link.fromId, link.createdAt);
  }
  // A dropped prerequisite still holds START; name it rather than inventing
  // readiness, and mark one nobody started, which this wait alone never starts.
  const holding = blockers.filter((task) => task.status !== "done");
  if (holding.length) {
    const dates = holding.map((task) => sinceByBlocker.get(task.id));
    return dated(
      `Waiting for ${holding.map(waitedTaskWords).join(", ")}`,
      dates.every((at) => at !== undefined) ? Math.min(...(dates as number[])) : undefined,
    );
  }
  // Its plan was answered, and no part that does the work it waits for has
  // taken its wait: none filed yet, or none that could. Each wait counts from
  // the later of its close and its own link, so a wait added after the
  // answer never reads as older than itself.
  if (awaitsGo === "plan-parts") {
    const answered = blockers.map((task) =>
      task.closedAt == null ? undefined : Math.max(task.closedAt, sinceByBlocker.get(task.id) ?? 0),
    );
    return dated(
      m.taskQueueWaitPlanParts(),
      answered.every((at) => at !== undefined)
        ? Math.max(record.createdAt, ...(answered as number[]))
        : undefined,
    );
  }
  // Only once nothing else it waits on is unfinished: a tag-moment task's
  // merged waits or parts that no tag holds yet (docs/task-graph.md, "A side-effect task").
  if (untagged.length) {
    const merged = untagged.map((task) => task.closedAt);
    return dated(
      m.taskQueueWaitTag({ tasks: formatList(untagged.map((task) => task.key || task.id)) }),
      merged.every((at) => at != null) ? Math.max(...(merged as number[])) : undefined,
    );
  }
  const holdingParts = parts.filter((part) => part.status === "open" || part.status === "active");
  if (holdingParts.length) {
    return dated("Waiting for its parts", Math.min(...holdingParts.map((part) => part.createdAt)));
  }
  const gate = record.gate;
  const stamps = record.shape?.start_wait_since;
  const event = eventStartWait(record);
  if (event) return dated(m.taskQueueWaitEvent({ event }), stamps?.gate);
  if (gate) {
    const reason =
      gate.kind === "captain"
        ? "Waiting for your decision"
        : gate.kind === "at-time"
          ? "Waiting for its start time"
          : gate.ref?.startsWith("bucket:")
            ? `Waiting for a ${gate.ref.slice("bucket:".length)} model${gate.cause === "pictures" ? " that reads pictures" : gate.cause === "empty" ? "" : " with allowance"}`
            : `Waiting for ${gate.ref ? providerLabel(gate.ref) : "a plan’s"} allowance`;
    return dated(reason, stamps?.gate);
  }
  const since = Math.max(
    record.createdAt,
    stamps?.policy ?? 0,
    stamps?.gate ?? 0,
    stamps?.dependencies ?? 0,
    ...blockers.map((task) => task.closedAt ?? record.createdAt),
    ...parts.map((part) => part.closedAt ?? record.createdAt),
  );
  if (filing) {
    // Saved with its fact, so the phone words it in its own language (`PhoneTask.QueueWait`).
    return {
      line: m.taskQueueWaitSince({ wait: crewFilingWaitWords(filing), since: sinceWords(since) }),
      said: { m: filing === "unread" ? "taskQueueWaitFilingUnread" : "taskQueueWaitFilingYours" },
      since,
    };
  }
  if (record.startPolicy === "on-request" || awaitsGo)
    return dated("Waiting for the first mate’s go", since);
  const placement = record.shape?.placement_wait;
  if (placement) {
    const at = placement.since === undefined ? undefined : Math.max(since, placement.since);
    const wait = placement.said && wordSaid(placement.said);
    if (!placement.said || !wait) return dated(placement.words, at);
    // A wait saved with its fact is worded whole in each display's language:
    // the phone words `said` and `since` itself (`PhoneTask.QueueWait`).
    return {
      line:
        at === undefined
          ? m.taskQueueWaitSinceUnrecorded({ wait })
          : m.taskQueueWaitSince({ wait, since: sinceWords(at) }),
      said: placement.said,
      ...(at === undefined ? {} : { since: at }),
    };
  }
  return dated("Waiting for a computer to start it", since);
}
