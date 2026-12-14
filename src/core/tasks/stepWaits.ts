import type { CaptainAction } from "@shared/requiredActions";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskGraph } from "./taskGraph";

export type StepWaits = { ready: boolean; tag?: string; unmerged?: TaskRecord[] };

/**
 * How a step's waits stand (docs/required-actions.md, "A step's waits"); a
 * closed task or one with no step is never ready. Whether its card may show
 * is the ready query's own rule (`TaskGraph.waitsClear`), so every wait that
 * holds a start holds the card: an outside event's gate, every task it waits
 * on closed done, and with a tag wait a matching tag holding their merged
 * work, which the card then names. The step's own choice is that waits no
 * tag will ever hold, a dropped one or ones that all closed with nothing
 * merged, show the card at once, naming them, for the captain to decide.
 * The tag the step kept when its card went up (`keptStepTag`) still counts
 * while it answers for the same expression and merges, so a restart before
 * the watcher's next look keeps the card up.
 */
export function stepWaits(graph: TaskGraph, row: TaskRecord | undefined): StepWaits {
  const action = row?.status === "open" ? row.delivery?.captainAction : undefined;
  if (!row || !action) return { ready: false };
  if (!graph.waitsClear(row, { kept: action.tag, untaggedClears: true })) return { ready: false };
  const unmerged = graph.untaggedWaits(row);
  if (unmerged) return { ready: true, unmerged };
  const tag = TaskGraph.startsAtTag(row) ? graph.heldTag(row, action.tag) : undefined;
  return tag ? { ready: true, tag } : { ready: true };
}

/** The tag a step's card shows, with the expression and merges it answered for, to keep. */
export function keptStepTag(graph: TaskGraph, row: TaskRecord): Pick<CaptainAction, "tag"> {
  const { tag } = stepWaits(graph, row);
  if (!tag) return {};
  const inputs = TaskGraph.tagInputs(row.shape?.side_effect_tag, graph.mergedWaits(row));
  return { tag: { name: tag, inputs } };
}
