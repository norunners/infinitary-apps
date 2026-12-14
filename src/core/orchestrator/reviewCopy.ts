import { isHostAssessment } from "@shared/planCritique";
import type { CrewMachines } from "../placed/crewMachines";
import type { TaskRecord } from "../storage/taskRecords";
import type { UnmergedWork } from "../workspace/unmergedWork";
import { unpushedCommits } from "./checkedOutHead";

/**
 * Whether a task is an independent review of the builder it is a part of:
 * its working copy starts at the builder's version it was assigned, never
 * at the main branch (`CrewStarts`, `ReviewReads.refreshReview`).
 */
export function readsBuilder(
  record:
    | { parentId?: string | null; shape?: { kind?: string; kind_source?: string } | null }
    | undefined,
): boolean {
  return record?.shape?.kind === "review" && !isHostAssessment(record.shape) && !!record.parentId;
}

/**
 * What a review's working copy holds of its own (#1112). Its copy starts at
 * the builder's version its latest assignment named (`delivery.headSha`),
 * so each builder commit not yet on the main branch reads as unmerged there
 * too, though the builder carries it on. Its own work is its edits and the
 * commits its checkout holds past that version, read where the copy lives
 * (`unpushedCommits`). The holds on closing it read this; its close still
 * saves the whole copy. Any other task's reading stands as read, and so
 * does a review's while nothing can say what lies past its version: a
 * computer on an older contract or out of reach, or no folder here.
 */
export async function reviewOwnWork(
  record: TaskRecord,
  work: UnmergedWork,
  machines: Pick<CrewMachines, "unpushed"> | undefined,
): Promise<UnmergedWork> {
  const assigned = readsBuilder(record) ? record.delivery?.headSha : undefined;
  // While its checks follow a change it selected, `headSha` is that change's
  // version, not the builder's.
  if (!assigned || record.delivery?.checkTarget || work.unlandedCommits === 0) return work;
  const past = await unpushedCommits(record, assigned, machines, null);
  if (past === null) return work;
  // Commits it took in from the main branch also lie past its version, and
  // the reading as read leaves those out, so the smaller count stands.
  const own = Math.min(work.unlandedCommits, past?.commits.length ?? 0);
  return { dirty: work.dirty, unlandedCommits: own };
}
