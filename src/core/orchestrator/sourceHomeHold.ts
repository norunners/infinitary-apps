import { said } from "@shared/i18n/said";
import { type PlacementWait, placementSourceHomeWait } from "@shared/placement";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewCore } from "./crewCore";
import { mergeFromSources, sourceComingHome } from "./workShape";

/**
 * The wait a task that branches from another takes when that source has
 * closed with its work still on the computer that ran it (`sourceComingHome`):
 * it names the source and that computer. A part that combines others
 * (`merge_from`) takes it for the first listed part in that state. A review's version or an approved
 * base wins over the source, as at the start, so those never wait for it.
 */
export function sourceHomeWait(core: CrewCore, record: TaskRecord): PlacementWait | undefined {
  const ref = record.shape?.branch_from;
  const merging = record.shape?.merge_from ?? [];
  if (!ref && merging.length === 0) return undefined;
  if (core.reviewBuilderOf(record) && record.delivery?.headSha) return undefined;
  if (core.options.tasks.graph.approvedBase(record)) return undefined;
  const tasks = core.options.tasks;
  let home: ReturnType<typeof sourceComingHome>;
  if (ref) home = sourceComingHome(tasks, ref, record.repoId, record.id);
  else {
    // A part that combines others waits for the first listed part whose work is not home yet.
    const read = mergeFromSources(tasks, merging, record.repoId, record.id);
    home = "coming" in read ? read.coming : undefined;
  }
  if (!home) return undefined;
  const computer = core.options.machines?.nameOf(home.deviceId) ?? home.deviceId;
  return placementSourceHomeWait(home.task.key || home.task.id, computer);
}

/** A start stopped before anything began, for a source whose work is not home yet. */
export class SourceNotHome extends Error {
  constructor(readonly wait: PlacementWait) {
    super(wait.words);
  }
}

/** Throws `SourceNotHome` when the task's source has closed and its work is not home yet. */
export function stopForSourceHome(core: CrewCore, record: TaskRecord): void {
  const wait = sourceHomeWait(core, record);
  if (wait) throw new SourceNotHome(wait);
}

/**
 * A task whose `branch_from` source closed with its work still on another
 * computer goes back in line with a saved wait, never a failure, and the
 * ready sweep starts it once that work is saved home: `PlacedCopies.retire`
 * runs a sweep after its save, and the tick runs one after that. While that
 * computer is out of reach nothing is saved, so it keeps waiting. `before`
 * is the record as it stood before this attempt cleared its wait, which says
 * whether this wait was already said; `stopped` is the wait a start already
 * decided on.
 */
export function heldForSourceHome(
  core: CrewCore,
  taskId: string,
  before: TaskRecord,
  ignoreAsk: boolean,
  stopped?: PlacementWait,
): boolean {
  const wait = stopped ?? sourceHomeWait(core, before);
  if (!wait) return false;
  // A reservation whose preparation never began holds no room for a start
  // that cannot happen yet; one that may have begun is left for the start
  // that reconciles it.
  const placement = before.placement;
  if (placement?.reservation === "pending" && !placement.preparationStarted)
    core.options.tasks.placement.releasePlacement(taskId, placement.snapshot.orderId, "ended");
  core.options.tasks.placement.waitForPlacement(taskId, ignoreAsk, wait.words, wait.said);
  const earlier = before.shape?.placement_wait;
  if (earlier?.words === wait.words) core.options.tasks.placement.setPlacementWait(taskId, earlier);
  else {
    core.options.tasks.placement.setPlacementWait(taskId, wait);
    core.options.broadcastEvent({
      type: "firstmate_note",
      taskId,
      text: `"${before.title}": ${wait.words}`,
      ...(wait.said
        ? { said: said("placeTaskWait", { title: before.title, wait: wait.said }) }
        : {}),
    });
  }
  core.facts.broadcastCrewCounts();
  return true;
}
