import type { BatchRecord } from "@shared/batches";
import type { ChangePresentation } from "@shared/changePresentation";
import * as m from "@shared/i18n/messages.generated";
import {
  acceptedValidation,
  latestValidationRun,
  type ProofAwaitingReader,
  proofAwaitingReader,
  type SameFiles,
  sameFilesIn,
} from "@shared/liveValidation";
import { liveValidationSummary } from "@shared/liveValidationSummary";
import { presentationValidation } from "@shared/presentationValidation";
import { branchWorkGoesInto } from "@shared/workingBranch";
import { readingBatchBases } from "../batches/line";
import type { TaskDelivery, TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import { readChangeReading } from "../workspace/changeReading";
import { readFilesTree } from "../workspace/git";

/** Reads a version's change reading in a folder; null when it cannot be read. */
export type ChangeReader = (repoDir: string, sha: string) => Promise<string | null>;

/** The recorded batch and practice versions a task's change readings measure from (`readingBatchBases`). */
export function readingBasesOf(
  repos: { get(repoId: string): { batch?: BatchRecord } | undefined },
  record: Pick<TaskRecord, "id" | "repoId">,
): string[] {
  const batch = record.repoId ? repos.get(record.repoId)?.batch : undefined;
  return batch ? readingBatchBases(batch, record.id) : [];
}

/**
 * How the host reads a task's versions for their change reading
 * (`readChangeReading`): from the recorded batch and practice versions the
 * task's versions may be built on (`readingBatchBases`), in the folder named,
 * and for a placed task whose version that folder lacks, on the computer
 * holding it, measured the same way there (INF-8988).
 */
export function taskChangeReader(
  host: {
    /** Absent where the host reads delivery without the workspace: read as last fetched. */
    workspace?: {
      reviewChangeReading(
        repoDir: string,
        headSha: string,
        defaultBranch?: string,
        batchBases?: readonly string[],
      ): Promise<string | null>;
      /** The ref a task's own branch is read at for a review (`WorkspaceService.taskReviewBase`). */
      taskReviewBase?(repoDir: string, taskId: string, fetch: boolean): Promise<string | undefined>;
    };
    repos: {
      get(repoId: string): { batch?: BatchRecord; workingBranch?: string | null } | undefined;
    };
    machines?: {
      revision(
        machine: string,
        taskId: string,
        headSha?: string,
        builtOn?: string,
        batchBases?: readonly string[],
        freshReading?: boolean,
      ): Promise<{ headSha: string; changeReading?: string }>;
    };
  },
  record: Pick<TaskRecord, "id" | "repoId" | "deviceId"> & { shape?: TaskRecord["shape"] },
): ChangeReader {
  const bases = readingBasesOf(host.repos, record);
  const project = record.repoId ? host.repos.get(record.repoId) : undefined;
  return async (repoDir, sha) => {
    const workspace = host.workspace;
    // A task's own branch is read as the review read it (`Reviews`), so a passed review carries.
    const ownBase = await workspace
      ?.taskReviewBase?.(repoDir, record.id, false)
      .catch(() => undefined);
    const here = await (workspace
      ? workspace.reviewChangeReading(repoDir, sha, ownBase, bases)
      : readChangeReading(repoDir, sha, {
          batchBases: bases,
          workingBranch: branchWorkGoesInto(record, project),
        })
    ).catch(() => null);
    if (here || !record.deviceId || !host.machines) return here;
    const there = await host.machines
      .revision(record.deviceId, record.id, sha, undefined, bases, true)
      .catch(() => undefined);
    return there?.headSha === sha ? (there.changeReading ?? null) : null;
  };
}

/**
 * The change reading stored with `head` (INF-416 G): on the approval, on
 * the repair that produced it, or from a version seen before either.
 * A missing reading is not a mismatch.
 */
export function storedChangeReading(
  delivery: TaskDelivery | null | undefined,
  head: string | undefined,
): string | undefined {
  if (!delivery || !head) return undefined;
  const seen = delivery.versionReadings?.[head];
  if (seen) return seen;
  const authorization = delivery.mergeAuthorization;
  if (!authorization) return undefined;
  if (authorization.approvedHead === head && authorization.changeReading)
    return authorization.changeReading;
  const step =
    authorization.lineage.find((repair) => repair.toHead === head) ??
    (authorization.undecided?.toHead === head ? authorization.undecided : undefined);
  return step?.changeReading;
}

/**
 * The change reading stored for a version, the review's own included: the
 * reading taken when that review was assigned.
 */
function readingOf(delivery: TaskDelivery | null | undefined, head: string): string | undefined {
  return (
    storedChangeReading(delivery, head) ??
    (delivery?.reviewSha === head ? delivery.reviewChange : undefined)
  );
}

/** The same-files rule over the tree ids and readings this task stored (INF-7520). */
export function sameFilesOf(delivery: TaskDelivery | null | undefined): SameFiles {
  return sameFilesIn(delivery?.versionTrees, (head) => readingOf(delivery, head));
}

/** The task's live validation summary at `head`, under its same-files rule. */
export function validationSummaryOf(delivery: TaskDelivery | null | undefined, head: string) {
  return liveValidationSummary(delivery?.liveValidation, head, false, sameFilesOf(delivery));
}

/** A story's live validation table at `head`, under the task's same-files rule. */
export function storyValidationOf(
  delivery: TaskDelivery | null | undefined,
  head: string,
  rows: ChangePresentation["validationRows"],
) {
  return presentationValidation(delivery?.liveValidation, head, rows, sameFilesOf(delivery));
}

/** Whether the task's proof is accepted at `head`, under its same-files rule. */
export function acceptedValidationOf(delivery: TaskDelivery | null | undefined, head: string) {
  return acceptedValidation(delivery?.liveValidation, head, sameFilesOf(delivery));
}

/** The task's recorded proof that waits for a reader, under its same-files rule. */
export function proofAwaitingReaderOf(
  delivery: TaskDelivery | null | undefined,
): ProofAwaitingReader | undefined {
  return proofAwaitingReader(
    delivery?.liveValidation,
    delivery?.validationHead,
    sameFilesOf(delivery),
  );
}

/**
 * Whether a passed review read another version whose files are the same
 * as this head's (INF-7520): only commit messages, order or squashing
 * differ, so the review and the proof it accepted cover this head.
 */
export function reviewSameFilesAt(
  delivery: TaskDelivery | null | undefined,
  head: string | undefined,
): boolean {
  const read = delivery?.reviewVerdict === "pass" ? delivery.reviewSha : undefined;
  return Boolean(read && head && read !== head && sameFilesOf(delivery)(read, head));
}

/**
 * Whether a passed review covers this head (INF-148). Exact head, a carry
 * recorded before the reading was stored with the version, the same files
 * (INF-7520), or a stored change reading that matches the review's. A
 * missing head, a verdict that is not a pass, or no stored match does not
 * cover it.
 */
export function reviewCoversHead(
  delivery: TaskDelivery | null | undefined,
  head: string | undefined,
): boolean {
  if (!delivery) return false;
  if (delivery.reviewVerdict !== "pass" || !head) return false;
  if (delivery.reviewSha === head || delivery.reviewCarrySha === head) return true;
  if (reviewSameFilesAt(delivery, head)) return true;
  const stored = storedChangeReading(delivery, head);
  return Boolean(delivery.reviewChange && stored && stored === delivery.reviewChange);
}

/**
 * Whether a pass that does not cover `offered` read one of the commits the
 * task's working copy holds past it, never pushed (INF-7438): a newer
 * version than the one on offer, never an earlier one.
 */
export function reviewPassesUnpushed(
  delivery: TaskDelivery | null | undefined,
  offered: string | undefined,
): boolean {
  const read = delivery?.reviewVerdict === "pass" ? delivery.reviewSha : undefined;
  if (!read || !offered || reviewCoversHead(delivery, offered)) return false;
  return delivery?.unpushed?.pushed === offered && delivery.unpushed.commits.includes(read);
}

/**
 * A pass that does not cover the version now on offer (INF-3141): the
 * version it read and the one offered, so a report wake never reads an
 * earlier review as covering later work.
 */
export function earlierPassOf(
  delivery: TaskDelivery | null | undefined,
): { read: string; offered: string } | undefined {
  const read = delivery?.reviewVerdict === "pass" ? delivery.reviewSha : undefined;
  const offered = delivery?.headSha;
  return read && offered && !reviewCoversHead(delivery, offered) ? { read, offered } : undefined;
}

/**
 * Record that a passed review covers `head` when its change reading matches,
 * or when its files are the same (INF-7520). Compares stored readings. A
 * version with none yet is read once and the reading is stored, a differing
 * one too - never a second carried-to head. Unreadable versions record
 * nothing and carry nothing. A placed task's versions are read like any
 * other's, through `read` (`taskChangeReader`), so a review its computer
 * read no reading for is read now (INF-8988).
 */
export async function carryPassedReview(options: {
  tasks: TaskService;
  taskId: string;
  record: TaskRecord;
  repoDir: string | null | undefined;
  head: string;
  read?: ChangeReader;
  readTree?: (repoDir: string, sha: string) => Promise<string | null>;
}): Promise<boolean> {
  const before = options.tasks.get(options.taskId)?.delivery ?? options.record.delivery;
  await storeFilesTrees(options);
  const delivery = options.tasks.get(options.taskId)?.delivery ?? options.record.delivery;
  if (!delivery) return false;
  if (delivery.reviewVerdict !== "pass" || !delivery.reviewSha) return false;
  const sameChange = () =>
    options.tasks.note(
      options.taskId,
      `review at ${delivery.reviewSha?.slice(0, 7)} covers ${options.head.slice(0, 7)}: the same change`,
      { news: false, feed: false },
    );
  if (reviewCoversHead(delivery, options.head)) {
    if (!reviewCoversHead(before, options.head) && !reviewSameFilesAt(delivery, options.head))
      sameChange();
    return true;
  }
  if (!options.repoDir) return false;
  const read = options.read ?? readChangeReading;
  let reviewed = delivery.reviewChange ?? null;
  if (!reviewed) {
    reviewed = await read(options.repoDir, delivery.reviewSha).catch(() => null);
    if (!reviewed) return false;
    options.tasks.delivery.recordChangeEvidence(options.taskId, { reviewChange: reviewed });
  }
  const stored = storedChangeReading(options.tasks.get(options.taskId)?.delivery, options.head);
  if (stored) return stored === reviewed;
  const headReading = await read(options.repoDir, options.head).catch(() => null);
  if (!headReading || headReading !== reviewed) return false;
  const latest = options.tasks.get(options.taskId)?.delivery;
  options.tasks.delivery.recordChangeEvidence(options.taskId, {
    versionReadings: { ...latest?.versionReadings, [options.head]: headReading },
  });
  sameChange();
  return true;
}

/**
 * Store a version's tree id that the review read gave (INF-7520), where the
 * builder's own computer read it, so a later version read in another folder
 * can still be compared with the reviewed one. A missing id stores nothing.
 */
export function storeFilesTree(
  tasks: TaskService,
  taskId: string,
  head: string,
  tree: string | undefined,
): void {
  const trees = tasks.get(taskId)?.delivery?.versionTrees;
  if (!tree || trees?.[head] === tree) return;
  tasks.delivery.recordChangeEvidence(taskId, { versionTrees: { ...trees, [head]: tree } });
}

/**
 * Store the tree ids of the offered version and of the versions its review
 * and latest proof run read, and the change readings of the offered and
 * latest-run versions, where this folder holds them (INF-7520), so the
 * gates can tell a version with the same files from an edited one or one
 * set on a moved default branch. The offered version's reading is stored
 * even when it differs, so every gate reads the mismatch. A fact already
 * stored, such as the tree id the builder's computer gave at review, is
 * never read again; the reviewed version's reading is the review's own. A
 * version this folder lacks stores nothing, and nothing carries to it by
 * files. Notes once, on the task's timeline only, when the passed review
 * newly covers the offered version by its files.
 */
async function storeFilesTrees(options: {
  tasks: TaskService;
  taskId: string;
  record: TaskRecord;
  repoDir: string | null | undefined;
  head: string;
  read?: ChangeReader;
  readTree?: (repoDir: string, sha: string) => Promise<string | null>;
}): Promise<void> {
  const delivery = options.tasks.get(options.taskId)?.delivery ?? options.record.delivery;
  if (!delivery || !options.repoDir) return;
  const reviewed = delivery.reviewVerdict === "pass" ? delivery.reviewSha : undefined;
  const proved = latestValidationRun(delivery.liveValidation)?.head;
  const compared = [...new Set([reviewed, proved])].filter(
    (sha): sha is string => Boolean(sha) && sha !== options.head,
  );
  if (compared.length === 0) return;
  const trees: Record<string, string> = {};
  const readings: Record<string, string> = {};
  const readTree = options.readTree ?? readFilesTree;
  const readReading = options.read ?? readChangeReading;
  for (const sha of [options.head, ...compared]) {
    if (!delivery.versionTrees?.[sha]) {
      const tree = await readTree(options.repoDir, sha).catch(() => null);
      if (tree) trees[sha] = tree;
    }
    if (sha !== delivery.reviewSha && !readingOf(delivery, sha)) {
      const reading = await readReading(options.repoDir, sha).catch(() => null);
      if (reading) readings[sha] = reading;
    }
  }
  if (Object.keys(trees).length === 0 && Object.keys(readings).length === 0) return;
  const latest = options.tasks.get(options.taskId)?.delivery;
  options.tasks.delivery.recordChangeEvidence(options.taskId, {
    versionTrees: { ...latest?.versionTrees, ...trees },
    versionReadings: { ...latest?.versionReadings, ...readings },
  });
  const updated = options.tasks.get(options.taskId)?.delivery;
  if (reviewSameFilesAt(updated, options.head) && !reviewSameFilesAt(delivery, options.head))
    options.tasks.note(
      options.taskId,
      m.taskNoteSameFiles({
        head: options.head.slice(0, 7),
        reviewed: (updated?.reviewSha ?? "").slice(0, 7),
      }),
      { news: false, feed: false },
    );
}
