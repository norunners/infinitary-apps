import { z } from "zod";
import { formatTime } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";

/**
 * Batches of your own (docs/forge.md, "Batches of your own"): one person's
 * approved changes of one project, combined at home into one pull request.
 * These are the shapes of the local record `Batches` keeps on the project's
 * row; nothing here is written where the project lives.
 */

/** Every batch branch the app pushes starts with this, so a person and a rule can name them. */
export const BATCH_BRANCH_PREFIX = "infinitary-batch/";

/** An approved change, as the line holds it: a pushed branch at the approved version. */
export const batchChangeSchema = z.object({
  taskId: z.string(),
  branch: z.string(),
  /** The approved version of the branch. */
  head: z.string(),
  /** The kept approval that put this version in line, not a later approval at the same head. */
  approval: z.string().optional(),
  /** The change's presentation title. */
  title: z.string(),
  /** Absent for a change whose commit carries its presentation title. */
  squashSubject: z.string().optional(),
  /** The commit body, distinct from the pull request description. */
  body: z.string(),
  /** When it was approved (epoch ms): the line's order. */
  at: z.number(),
  /** Its own pull request, where it has one; closed with a link once the batch merges. */
  number: z.number().int().positive().optional(),
  /**
   * The repository an outside pull request comes from (`owner/name`), whose
   * approved head the batch carries unchanged as a merge commit's second
   * parent, so the host reads that pull request merged once the batch merges
   * and its author keeps their own commits (docs/forge.md, "An outside pull
   * request in a batch"). `number` names it, and is never closed with a note.
   */
  fork: z.string().optional(),
  /**
   * The branch its own pull request targets, when that is not the default
   * branch: a change stacked on another. It joins a batch only once that
   * branch's work is already in, so a batch never carries unapproved work.
   */
  base: z.string().optional(),
  /**
   * The task whose approved version this change was built on, while that
   * task had not merged (docs/task-graph.md, "A part that starts at
   * approval"); `base` names its pushed branch. The change waits in line,
   * never left out, until that task's work is merged or ahead of it.
   */
  after: z.string().optional(),
  /** The exact candidate and its host-read boundary at admission; older entries cannot substitute a parent. */
  admission: z
    .object({
      approval: z.string(),
      base: z.string(),
      parent: z
        .object({
          child: z.string(),
          task: z.string(),
          branch: z.string(),
          permission: z.string(),
          head: z.string(),
          base: z.string(),
        })
        .optional(),
    })
    .optional(),
  /** Legacy read-only field mapped into `BatchRecord.repairSet.fixes` on load. */
  fix: z.literal(true).optional(),
  /**
   * The held batch version a fix was built on, once its approval or a combine
   * verified it: the fix is carried as its own difference from it from then
   * on, and is left out, never carried whole, when its branch no longer builds
   * on it.
   */
  heldBase: z.string().optional(),
  /**
   * The open batch's version this change was rebuilt on while that batch
   * ran (docs/forge.md, "A change rebuilt on an open batch"), and the
   * changes, by task and approved version, that version carries. It goes
   * right behind those changes, carried as its own difference from `head`,
   * never whole; once any of them is neither ahead of it at that version nor
   * merged at it, that difference still goes while it combines, and the
   * change is left out for its crewmate to rebuild only when it clashes.
   */
  onBatch: z
    .object({
      head: z.string(),
      members: z.array(z.object({ taskId: z.string(), head: z.string() })),
    })
    .optional(),
});
export type BatchChange = z.infer<typeof batchChangeSchema>;

/** One person a batch's commit credits, as git names them. */
export const creditPersonSchema = z.object({ name: z.string(), email: z.string() });
export type CreditPerson = z.infer<typeof creditPersonSchema>;

/**
 * Who wrote a change's own commits (docs/forge.md, "Credit on a batch's
 * commit"): the author of the oldest one, and everyone else who authored one
 * or was named in one's `Co-authored-by` lines, each once, in the order met.
 */
export const batchCreditSchema = z.object({
  author: creditPersonSchema,
  coAuthors: z.array(creditPersonSchema),
});
export type BatchCredit = z.infer<typeof batchCreditSchema>;

/**
 * A change in the open batch: its own commit on the batch branch, and the
 * credit that commit carries, absent on records saved before credit was kept
 * and for an outside pull request, whose own commits keep their names.
 */
export const batchMemberSchema = batchChangeSchema.extend({
  /** Current approved parent whose verified replay let this member keep its earlier boundary. */
  appliedParent: z.string().optional(),
  commit: z.string(),
  credit: batchCreditSchema.optional(),
  /**
   * The files its merge with the batch clashed in, all marked generated on both sides, that
   * kept the batch's copy for the batch's generated commit to write again (docs/forge.md, "A
   * clash only in generated files"). Absent when there were none.
   */
  generatedKept: z.array(z.string()).optional(),
});
export type BatchMember = z.infer<typeof batchMemberSchema>;

/**
 * Why a batch holds: its checks failed, the project allows no merge that
 * keeps its commits or refused the merge, or the host reads its pull request
 * as blocked by a rule of the default branch, such as a required review or
 * signed commits (`rules`), which ends by itself once the host lets it through.
 */
export const batchHoldSchema = z.object({
  at: z.number(),
  /** The batch's version the hold is about. */
  head: z.string(),
  reason: z.enum(["checks", "merge-way", "rules"]),
  /** The failed checks' names, as the host reads them. */
  checks: z.array(z.string()),
  /** The host's own words for a merge it refused. */
  detail: z.string().optional(),
  /**
   * The checks of the held version that were cancelled, skipped or still
   * unfinished when last read: none of them ran to an end on its changes.
   * Absent where it is not known: the reading was incomplete, the batch is
   * held for something other than its checks, or the hold was kept before
   * it was recorded.
   */
  notRun: z.array(z.string()).optional(),
});
export type BatchHold = z.infer<typeof batchHoldSchema>;

/**
 * A held batch's early run with its declared fix (docs/forge.md, "A held batch"):
 * once the fix's story is confirmed on its own branch at `version`, built on the
 * newest held version, the held members plus the fix's own difference are combined
 * at `head` and pushed to the batch's branch and pull request, while `open.head`
 * and `open.members` stay the held version. The fix is no member until approved;
 * approved at `version` with the checks at `head` passed, the batch merges `head`
 * as it is. `failed` names the checks that failed there.
 */
export const batchTrialSchema = z.object({
  /** The fix's task, whose story was confirmed. */
  task: z.string(),
  /** The fix's confirmed version on its own branch. */
  version: z.string(),
  head: z.string(),
  base: z.string(),
  /** The held members, then the fix, each with its commit at `head`. */
  members: z.array(batchMemberSchema),
  at: z.number(),
  /**
   * When the app last pushed `head` to the batch's branch, so a reading where no check
   * ran counts as no checks only a minute later (`batchRunsNoChecks`). Absent on a run
   * saved before it was kept: `at` stands in.
   */
  pushed: z.number().optional(),
  /** The checks that failed at `head` as last read; gone once they read otherwise. */
  failed: z.array(z.string()).optional(),
  /** Whether checks at `head` last read green (including a declared pass); gone when red, pending or replaced. */
  passed: z.literal(true).optional(),
  /**
   * The commit of generated files the project's checks added on the run, written again
   * on it and pushed: `head` then names it (docs/forge.md, "A generated commit").
   */
  generated: z.string().optional(),
});
export type BatchTrial = z.infer<typeof batchTrialSchema>;

/** Why a held batch's repair set could not carry a fix or member at `head` (INF-5323). */
export const batchRepairRefusalSchema = z.object({
  head: z.string(),
  reason: z.string(),
  at: z.number(),
  /** Whether the refusal came from an ended approval or from a combine failure. */
  cause: z.enum(["approval", "combine"]).optional(),
});
export type BatchRepairRefusal = z.infer<typeof batchRepairRefusalSchema>;

/** One declared fix inside a held batch's repair set (docs/forge.md, "A held batch"). */
export const batchRepairFixSchema = z.object({
  taskId: z.string(),
  /** The exact commit its task had committed as it declared it. */
  boundCommit: z.string().optional(),
  /** The held version it builds on, once verified by an approval or combine. */
  base: z.string().optional(),
  /** The approved version of the fix, when approved in line or promoted. */
  approved: z.string().optional(),
  /** The batch's early run with this fix before approval. */
  trial: batchTrialSchema.optional(),
  /** Why this fix could not be carried by a combine or early run; clears on a new version. */
  refusal: batchRepairRefusalSchema.optional(),
});
export type BatchRepairFix = z.infer<typeof batchRepairFixSchema>;

/** One member of a held batch's repair set, at its version when the batch held. */
export const batchRepairMemberSchema = z.object({
  taskId: z.string(),
  head: z.string(),
  /** Why this member could not be carried (for example, its approval ended while held). */
  refusal: batchRepairRefusalSchema.optional(),
});
export type BatchRepairMember = z.infer<typeof batchRepairMemberSchema>;

/**
 * The one repair set of a held batch (docs/forge.md, "A held batch"): held versions,
 * members at their versions, changes sent back, each declared fix (with bound commit,
 * verified base, approved version, early run and refusal), the awaited fix and any
 * declared pass. Outlives the batch while a declared fix is outstanding, and replaces
 * the earlier scattered fields, which `normalizeBatchRecord` maps in on read.
 */
export const batchRepairSetSchema = z.object({
  held: z.array(z.string()),
  members: z.array(batchRepairMemberSchema),
  sentBack: z.array(z.string()),
  fixes: z.array(batchRepairFixSchema),
  awaits: z.string().optional(),
  passed: z.object({ head: z.string(), checks: z.array(z.string()) }).optional(),
});
export type BatchRepairSet = z.infer<typeof batchRepairSetSchema>;

/** The one open batch of a project at this home. */
export const openBatchSchema = z.object({
  /** Approved repository address when this batch branch was first pushed. */
  origin: z.string().nullable().optional(),
  /** The batch branch the app owns. */
  branch: z.string(),
  /** Its version: the last member's commit, or the generated commit on top of it (`generated`). */
  head: z.string(),
  /** The default branch's commit it was combined onto. */
  base: z.string(),
  /** Absent until the host confirmed the pull request. */
  number: z.number().int().positive().optional(),
  url: z.string().nullable().optional(),
  /** Empty once every member was withdrawn: the pull request is then closed. */
  members: z.array(batchMemberSchema),
  since: z.number(),
  /**
   * When the app last pushed `head` or the host confirmed the batch's pull request, whichever
   * is later, so a reading where no check ran counts as no checks only a minute later
   * (`batchRunsNoChecks`). Absent on a batch saved before it was kept: the first pass that
   * reads no check started there keeps its own time, so that batch too waits its minute.
   */
  pushed: z.number().optional(),
  hold: batchHoldSchema.optional(),
  /**
   * The version the host's own merge queue took (docs/forge.md, "The host's
   * merge queue"): its place there is read, and nothing is sent again.
   */
  queued: z.string().optional(),
  /**
   * A sent merge awaiting its outcome, delivered-source verification or receipt
   * preparation (docs/forge.md, "Batches of your own"): failed reads keep its
   * delivery facts available without another send.
   * `mergeTask` is the host's own reference to that merge, when it gave one.
   * `pending` is when a pass first read the host's merge as still running:
   * from then Settings → Projects shows the wait with Try again, and the
   * Activity feed said so once. No time decides that the merge ended.
   */
  unconfirmed: z
    .object({
      head: z.string(),
      mergeTask: z.string().optional(),
      pending: z.number().optional(),
      /** Sent facts survive confirmation and receipt-read failures without a second request. */
      result: z
        .object({
          sha: z.string().optional(),
          head: z.string().optional(),
          squash: z.literal(true).optional(),
          /** The sent order and words remain evidence even after approvals change. */
          members: z.array(batchMemberSchema).optional(),
          /** Raw endpoint/source pairs never inherit a source from another reading. */
          reports: z.array(z.object({ sha: z.string(), head: z.string() })).optional(),
        })
        .optional(),
    })
    .optional(),
  /** Its members, or the words of one, changed since it was pushed: the next pass combines it again. */
  stale: z.literal(true).optional(),
  /** Legacy read-only field mapped into `BatchRecord.repairSet.awaits` on load. */
  awaits: z.string().optional(),
  /** Legacy read-only field mapped into `BatchRecord.repairSet.passed` on load. */
  passed: z.object({ head: z.string(), checks: z.array(z.string()) }).optional(),
  /** How many times it was held, counted at each fresh hold; absent before its first. */
  holds: z.number().int().positive().optional(),
  /**
   * The task repairing its hold, by id (docs/forge.md, "A held batch"): the
   * one task the first mate started with the `repairs_batch` mark, or the
   * last task whose `check_change` batch declaration answered the hold. Kept
   * while that task is open and the batch is, through a combine on the same
   * pull request, so a later hold names it; the app judges nothing from it.
   */
  repair: z.string().optional(),
  /**
   * The version the project's own checks added on top of the members'
   * commits, changing only files the project marks generated, as the app
   * wrote it again under its own push (docs/forge.md, "A generated commit"):
   * then `head`. Taken once per combine; the next combine starts without it.
   */
  generated: z.string().optional(),
  /** Legacy read-only field mapped into `BatchRecord.repairSet.fixes[].trial` on read. */
  trial: batchTrialSchema.optional(),
  /**
   * Its members whose crewmates had not yet answered the captain's newer words when the batch
   * was ready to merge at this version, each since the first pass that found it so (docs/forge.md,
   * "Words to a change's crewmate"): nothing is sent while one stands, and one still standing
   * `WORDS_WAIT_MS` later leaves the batch. A combine starts without it.
   */
  waits: z.array(z.object({ taskId: z.string(), since: z.number() })).optional(),
});
export type OpenBatch = z.infer<typeof openBatchSchema>;

/**
 * How long a batch ready to merge waits for a member's crewmate to answer the captain's newer
 * words before that member leaves it: the captain's answer on the plan that kept such a change
 * in its batch, "Wait up to 30 minutes for the answer, then leave that change out".
 */
export const WORDS_WAIT_MS = 30 * 60 * 1000;

/**
 * The merge an open batch waits on while its host still reads it as running
 * (`unconfirmed.pending`), at the version the batch holds now: Settings →
 * Projects shows it with Try again, which closes that pull request and
 * combines its changes on a new one, until a delivery result is saved.
 * A held batch shows its hold instead.
 */
export function mergeWait(
  open: OpenBatch | undefined,
): { head: string; pending: number } | undefined {
  const sent = open?.unconfirmed;
  if (!open || open.hold || sent?.result || sent?.pending === undefined || sent.head !== open.head)
    return undefined;
  return { head: sent.head, pending: sent.pending };
}

/** A member of a merged batch: its own commit on the default branch, where it could be read. */
export const batchReceiptSchema = z.object({
  taskId: z.string(),
  head: z.string(),
  sha: z.string().optional(),
  /** The batch's pull request. */
  number: z.number().int().positive(),
  url: z.string().nullable().optional(),
  at: z.number(),
  /**
   * The credited people the commit that landed no longer names, as its
   * author or in a `Co-authored-by` line, such as after a host's squash wrote
   * its own words; absent when every one is there or it could not be read.
   */
  creditMissing: z.array(creditPersonSchema).optional(),
});
export type BatchReceipt = z.infer<typeof batchReceiptSchema>;

/**
 * One send-back of a change from its batch (INF-5097 piece 1): the version
 * sent back, the reason its crewmate read, the batch's pull request, and
 * the batch's checks that failed and that never ran to an end there. The
 * app keeps every one while the change's task is open, so the change's
 * repair, its crewmate and its merge card read how often it went back and
 * why; it judges nothing from them.
 */
export const batchSendBackSchema = z.object({
  taskId: z.string(),
  head: z.string(),
  reason: z.string(),
  at: z.number(),
  number: z.number().int().positive().optional(),
  url: z.string().nullable().optional(),
  failed: z.array(z.string()),
  /**
   * The batch's checks that were cancelled, skipped or unfinished there;
   * absent where its hold kept no such list, so they are not known.
   */
  notRun: z.array(z.string()).optional(),
});
export type BatchSendBack = z.infer<typeof batchSendBackSchema>;

/** A change the last combine left out, until its branch moves: it no longer combines. */
export const batchLeftOutSchema = z.object({
  taskId: z.string(),
  head: z.string(),
  reason: z.string(),
  at: z.number(),
  /**
   * The task of the approved change ahead of it in the batch that it clashes
   * with, where it still combines with the default branch alone: nothing can
   * be done until that change merges or leaves the batch. Absent when it
   * clashes with the default branch itself.
   */
  ahead: z.string().optional(),
  /**
   * The open batch's version its crewmate was told to rebuild it on, and
   * that batch's branch: while that batch is open nothing else is asked,
   * since the rebuilt version goes in line behind it.
   */
  rebuild: z.object({ head: z.string(), branch: z.string() }).optional(),
  /** The exact queued candidate, including any carrier, for an ordinary clash. */
  candidate: batchChangeSchema.optional(),
  /** The old instruction cannot be used; the kept merge must report recovery instead of waiting. */
  recovery: z.literal(true).optional(),
  /**
   * An outside pull request left out because the project stopped allowing
   * merge commits: no batch carries it, so it has no batch check, and its
   * kept approval merges it alone (docs/forge.md, "An outside pull request in a batch").
   */
  alone: z.literal(true).optional(),
  /**
   * The left-out change's own pull request and, for an outside one, its
   * source repository (`BatchChange.number`, `BatchChange.fork`): an ended
   * approval takes the record away only when it names the same pull request.
   */
  number: z.number().int().positive().optional(),
  fork: z.string().optional(),
});
export type BatchLeftOut = z.infer<typeof batchLeftOutSchema>;

/**
 * The merges a project allows, as its host answers: `rebase` and `merge`
 * keep one commit per change, `squash` does not.
 */
export const mergeWaysSchema = z.object({
  squash: z.boolean(),
  rebase: z.boolean(),
  merge: z.boolean(),
});
export type MergeWays = z.infer<typeof mergeWaysSchema>;
export type MergeWay = keyof MergeWays;

/**
 * How long a batch that ended stays on the record (`BatchRecord.finished`):
 * one day, the window the Batches panel's Last day shows. It rests on that
 * panel's ask alone, and it bounds a list the app rewrites on every pass.
 */
export const FINISHED_BATCH_KEPT_MS = 24 * 60 * 60 * 1000;

/**
 * A batch that ended, as the Batches panel's Last day lists it: merged, or
 * closed without a merge where the project lives, with its members by task.
 */
export const finishedBatchSchema = z.object({
  number: z.number().int().positive(),
  url: z.string().nullable().optional(),
  /** When it was first opened (epoch ms). */
  formed: z.number(),
  ended: z.number(),
  outcome: z.enum(["merged", "closed"]),
  /**
   * Closed by the captain's Stop (docs/forge.md, "Batch controls"). Optional, so an
   * older app reads the batch as closed.
   */
  stopped: z.literal(true).optional(),
  members: z.array(z.object({ taskId: z.string(), title: z.string() })),
  /** How many times it was held while it was open. */
  holds: z.number().int().nonnegative(),
});
export type FinishedBatch = z.infer<typeof finishedBatchSchema>;

/**
 * One crewmate told to rebuild its change (`BatchRecord.rebuilds`): on an
 * open batch's version, or, while it waited in line, on a practice version
 * of the next batch or the default branch (`practice`).
 */
export const batchRebuildSchema = z.object({
  taskId: z.string(),
  /** The change's version that clashed. */
  head: z.string(),
  /**
   * The version it was told to rebuild on, and where to fetch it: the open
   * batch's version and branch, or as `practice` says.
   */
  on: z.string(),
  branch: z.string(),
  members: z.array(z.object({ taskId: z.string(), head: z.string() })),
  at: z.number(),
  /**
   * Told while the change waited in line, on a practice version of the next
   * batch (docs/forge.md, "A change rebuilt while it waits"): `on` is the
   * practice version just ahead of it, published at the ref `branch`, which
   * is no branch of the project (`BatchRecord.practiced`), and `members`
   * the changes it carries, the open batch's first. With no members, it was
   * told to bring the change up to date with the default branch at `on`.
   */
  practice: z.literal(true).optional(),
  /** Only a historical base for a repair already in flight; no outstanding instruction. */
  retired: z.literal(true).optional(),
  /** Only this kept approval, not a later click at the same version, declined its old rebuild. */
  restoredApproval: z.string().optional(),
  /**
   * Each version the crewmate was told before `on` for this task, with the
   * changes it carried, oldest first: a version the crewmate rebuilt on one
   * of them before the newer tell reached it still goes behind those changes.
   * Kept until the task closes.
   */
  earlier: z
    .array(
      z.object({
        on: z.string(),
        restoredApproval: z.string().optional(),
        members: z.array(z.object({ taskId: z.string(), head: z.string() })),
      }),
    )
    .optional(),
  /**
   * That batch merged carrying each of `members` at its version: the rebuild
   * stands, so the clashing version stays out of later batches and its merge
   * waits for the rebuilt version, until the task closes.
   */
  merged: z.literal(true).optional(),
});
export type BatchRebuild = z.infer<typeof batchRebuildSchema>;

const batchRecordShape = z.object({
  line: z.array(batchChangeSchema),
  open: openBatchSchema.optional(),
  receipts: z.array(batchReceiptSchema),
  leftOut: z.array(batchLeftOutSchema),
  /** The merges the project allows, as last read where it lives. */
  ways: mergeWaysSchema.optional(),
  /**
   * The held batch's one repair set (`BatchRepairSet`): replaces `fixes`, `held`, `fixBases`,
   * `fixHeads`, `open.awaits`, `open.trial`, `open.passed` and `line[].fix`, and outlives the
   * batch while a declared fix is outstanding.
   */
  repairSet: batchRepairSetSchema.optional(),
  /** Legacy read-only field mapped into `repairSet` on read. */
  fixes: z.array(z.string()).optional(),
  /** Every send-back of an open task's change, oldest first (`BatchSendBack`). */
  sentBack: z.array(batchSendBackSchema).optional(),
  /** Legacy read-only field mapped into `repairSet` on read. */
  held: z.array(z.string()).optional(),
  /** Legacy read-only field mapped into `repairSet` on read. */
  fixBases: z.record(z.string(), z.string()).optional(),
  /** Legacy read-only field mapped into `repairSet` on read. */
  fixHeads: z.record(z.string(), z.string()).optional(),
  /**
   * When the project's last batch formed from the line (epoch ms): a
   * project's batch gap counts from it (`batchGap` on the project). A held
   * batch combined again by its repair forms no new batch, so it moves nothing.
   */
  formed: z.number().optional(),
  /**
   * New batches are paused by the captain since `at` (epoch ms; docs/forge.md, "Batch
   * controls"): no batch forms from the line, whatever the gap, until Resume or Start now.
   * A held batch's repair never reads it. An older app ignores it and forms as before.
   */
  paused: z.object({ at: z.number() }).optional(),
  /** The batches that ended within `FINISHED_BATCH_KEPT_MS`, oldest first. */
  finished: z.array(finishedBatchSchema).optional(),
  /**
   * The last open batch version each task's crewmate was told to rebuild
   * its change on (docs/forge.md, "A change rebuilt on an open batch"), at
   * the version that clashed, with the changes that batch version carries:
   * the crewmate hears once per clashing version and set of changes, and a
   * repair declared on that version goes in line as built on them. Kept
   * until the task closes.
   */
  rebuilds: z.array(batchRebuildSchema).optional(),
  /**
   * When a batch of this project last took a generated commit (epoch ms; docs/forge.md, "A
   * generated commit"): from then on its batches settle a clash only in files both sides mark
   * generated ("A clash only in generated files"). An older app ignores it.
   */
  regenerated: z.number().optional(),
  /**
   * The workflows the project's last finished batch reading ran, each by the host's id for
   * it and the event that started it (docs/forge.md, "A batch's own workflows"): a later
   * batch version stays pending until each has a run there, or `BATCH_WORKFLOWS_WAIT_MS`
   * after its push. An older app ignores it.
   */
  workflows: z
    .array(z.object({ workflow: z.number(), event: z.string(), name: z.string() }))
    .optional(),
  /**
   * The refs, outside the project's branches, where the app published a
   * practice version for a crewmate to rebuild on, until it deletes each
   * once no told rebuild names it.
   */
  practiced: z.array(z.string()).optional(),
});
/**
 * An interface, not an alias, with the schema typed by it, so the IPC contract that embeds a
 * project's view prints `BatchRecord` by name: the checker expands an alias field by field, and
 * expanded, invokeContract's inferred type in ipc.ts passes what the compiler will serialize
 * (TS7056).
 */
export interface BatchRecord extends z.infer<typeof batchRecordShape> {}
export const batchRecordSchema: z.ZodType<BatchRecord> = batchRecordShape;

export const EMPTY_BATCH_RECORD: BatchRecord = { line: [], receipts: [], leftOut: [] };

/**
 * Map a saved `BatchRecord` from earlier scattered fields (`fixes`, `fixHeads`,
 * `fixBases`, `held`, `open.awaits`, `open.trial`, `open.passed`, `line[].fix`)
 * into `repairSet`, stripping those legacy fields so every reader and writer uses
 * `repairSet` alone (`docs/saved-data-compatibility.md`). Returns the same object
 * when already normalized.
 */
export function normalizeBatchRecord(record: BatchRecord): BatchRecord {
  const open = record.open;
  const hasLegacy =
    record.fixes !== undefined ||
    record.held !== undefined ||
    record.fixBases !== undefined ||
    record.fixHeads !== undefined ||
    open?.awaits !== undefined ||
    open?.trial !== undefined ||
    open?.passed !== undefined ||
    record.line.some((entry) => entry.fix !== undefined) ||
    (open?.hold !== undefined && record.repairSet === undefined);
  if (!hasLegacy) return record;

  const existing = record.repairSet;
  const held = [
    ...new Set([
      ...(open?.hold?.head ? [open.hold.head] : []),
      ...(existing?.held ?? []),
      ...(record.held ?? []),
    ]),
  ];
  const members: BatchRepairMember[] =
    existing && existing.members.length > 0
      ? existing.members
      : open?.hold
        ? open.members.map(({ taskId, head }) => ({ taskId, head }))
        : (existing?.members ?? []);
  const sentBack = existing?.sentBack ?? [];

  const fixMap = new Map<string, BatchRepairFix>();
  for (const fix of existing?.fixes ?? []) fixMap.set(fix.taskId, { ...fix });
  for (const taskId of record.fixes ?? []) {
    const prev = fixMap.get(taskId) ?? { taskId };
    const boundCommit = prev.boundCommit ?? record.fixHeads?.[taskId];
    const base = prev.base ?? record.fixBases?.[taskId];
    fixMap.set(taskId, {
      ...prev,
      ...(boundCommit ? { boundCommit } : {}),
      ...(base ? { base } : {}),
    });
  }
  for (const [taskId, base] of Object.entries(record.fixBases ?? {})) {
    const prev = fixMap.get(taskId);
    if (prev && !prev.base) fixMap.set(taskId, { ...prev, base });
  }
  for (const [taskId, boundCommit] of Object.entries(record.fixHeads ?? {})) {
    const prev = fixMap.get(taskId);
    if (prev && !prev.boundCommit) fixMap.set(taskId, { ...prev, boundCommit });
  }
  for (const entry of record.line) {
    const matched =
      fixMap.get(entry.taskId) ??
      [...fixMap.values()].find((fix) => fix.boundCommit === entry.head);
    if (matched) {
      fixMap.set(matched.taskId, {
        ...matched,
        approved: matched.approved ?? entry.head,
        ...(matched.base || entry.heldBase ? { base: matched.base ?? entry.heldBase } : {}),
      });
    } else if (entry.fix) {
      fixMap.set(entry.taskId, {
        taskId: entry.taskId,
        approved: entry.head,
        ...(entry.heldBase ? { base: entry.heldBase } : {}),
      });
    }
  }
  if (open?.trial) {
    const trial = open.trial;
    const matched =
      fixMap.get(trial.task) ??
      [...fixMap.values()].find((fix) => fix.boundCommit === trial.version);
    if (matched) {
      fixMap.set(matched.taskId, { ...matched, trial: matched.trial ?? trial });
    } else {
      fixMap.set(trial.task, { taskId: trial.task, trial });
    }
  }
  const awaits = existing?.awaits ?? open?.awaits;
  const passed = existing?.passed ?? open?.passed;
  const fixes = [...fixMap.values()];

  const hasRepairSet =
    held.length > 0 ||
    members.length > 0 ||
    sentBack.length > 0 ||
    fixes.length > 0 ||
    awaits !== undefined ||
    passed !== undefined;

  const {
    fixes: _fixes,
    held: _held,
    fixBases: _fixBases,
    fixHeads: _fixHeads,
    repairSet: _repairSet,
    ...rest
  } = record;
  let nextOpen = open;
  if (open) {
    const { awaits: _awaits, trial: _trial, passed: _passed, ...openRest } = open;
    nextOpen = openRest;
  }
  const line = record.line.map(({ fix: _fix, ...entry }) => entry);
  return {
    ...rest,
    line,
    ...(nextOpen ? { open: nextOpen } : {}),
    ...(hasRepairSet
      ? {
          repairSet: {
            held,
            members,
            sentBack,
            fixes,
            ...(awaits !== undefined ? { awaits } : {}),
            ...(passed !== undefined ? { passed } : {}),
          },
        }
      : {}),
  };
}

/** The active early run (`BatchTrial`) in a batch record's repair set, if any. */
export function repairTrialOf(
  record: Pick<BatchRecord, "repairSet"> | undefined,
): BatchTrial | undefined {
  return record?.repairSet?.fixes.find((fix) => fix.trial)?.trial;
}

/** Declared fix task IDs in a batch record's repair set. */
export function repairFixesOf(record: Pick<BatchRecord, "repairSet"> | undefined): string[] {
  return record?.repairSet?.fixes.map((fix) => fix.taskId) ?? [];
}

/** One active refusal in a held batch's repair set (fix or member). */
export type RepairRefusalEntry = {
  kind: "fix" | "member";
  taskId: string;
  head: string;
  reason: string;
  at: number;
};

/** Every active refusal on fixes and members in a held batch's repair set. */
export function repairRefusalsOf(repairSet: BatchRepairSet | undefined): RepairRefusalEntry[] {
  if (!repairSet) return [];
  const list: RepairRefusalEntry[] = [];
  for (const fix of repairSet.fixes) {
    if (fix.refusal)
      list.push({
        kind: "fix",
        taskId: fix.taskId,
        head: fix.refusal.head,
        reason: fix.refusal.reason,
        at: fix.refusal.at,
      });
  }
  for (const member of repairSet.members) {
    if (member.refusal && !repairSet.sentBack.includes(member.taskId))
      list.push({
        kind: "member",
        taskId: member.taskId,
        head: member.refusal.head,
        reason: member.refusal.reason,
        at: member.refusal.at,
      });
  }
  return list;
}

/**
 * A by-hand answer to a held batch, from Settings, the first mate or a
 * repair: try the batch again, or send changes back, each with its reason.
 * Try again also answers a batch waiting on a merge its host still reads as
 * running (`mergeWait`), which has nothing to send back. `head` names the
 * held or waiting version it answers, so an answer to a hold or a wait that
 * ended is refused.
 */
export const batchAnswerSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("try-again"), head: z.string().min(1) }),
  z.object({
    action: z.literal("send-back"),
    head: z.string().min(1),
    changes: z
      .array(
        z.object({
          taskId: z.string().min(1),
          reason: z.string().trim().min(1),
        }),
      )
      .min(1),
  }),
]);
export type BatchAnswer = z.infer<typeof batchAnswerSchema>;

/**
 * The captain's control of a project's batches (docs/forge.md, "Batch controls"), from the
 * Batches panel or the first mate: form the next batch now, pause or resume new batches, or
 * stop the open batch. `head` names the version Stop answers, so a Stop of a batch that
 * ended or was combined again since is refused.
 */
export const batchControlSchema = z.discriminatedUnion("control", [
  z.object({ control: z.literal("start-now") }),
  z.object({ control: z.literal("pause") }),
  z.object({ control: z.literal("resume") }),
  z.object({ control: z.literal("stop"), head: z.string().min(1) }),
]);
export type BatchControl = z.infer<typeof batchControlSchema>;
export const BATCH_CONTROLS = ["start-now", "pause", "resume", "stop"] as const;

/**
 * When the project's next batch may form under its gap (epoch ms), or
 * undefined when one may form at once: no gap, or no batch formed yet.
 * A pause is read apart (`BatchRecord.paused`).
 */
export function nextBatchAt(record: Pick<BatchRecord, "formed">, gap?: number): number | undefined {
  return gap && record.formed !== undefined ? record.formed + gap * 60_000 : undefined;
}

/**
 * A repair's answer to a held batch (`check_change` `batch`): its own change
 * declared the batch's fix, the changes at fault sent back, each by its
 * task key with the reason its crewmate reads, or both in one declaration. `evidence` says how every
 * failed test was accounted for against every change in the batch.
 */
export const batchDeclarationSchema = z.object({
  fix: z.boolean().optional(),
  sendBack: z.array(z.object({ task: z.string(), reason: z.string() })).optional(),
  /**
   * The held version, a full commit id, when a rerun passed its failed
   * checks: it merges at that version once its other checks pass, and a
   * fix declared beside it or meanwhile goes to the next batch.
   */
  passed: z.string().optional(),
  evidence: z.string(),
});
export type BatchDeclaration = z.infer<typeof batchDeclarationSchema>;

/**
 * A change's place in this person's batch, as its check reading and its
 * merge card's Batch check cell say it. The app keeps it on the task and
 * writes no status where the project lives.
 */
export type BatchStatus = {
  kind: "waiting" | "in-batch" | "paused" | "passed" | "failed";
  words: string;
  /** The batch's pull request. */
  link?: string;
  /** Left out of its batch, rather than failed by its batch's checks; its words say why. */
  leftOut?: true;
};

/**
 * The name a change's place in its batch takes among its checks: the app
 * adds one check of this name to the change's reading, and the merge card's
 * Batch check cell reads it. It is written nowhere the project lives. The
 * value is the name saved readings and paired views already know it by.
 */
export const BATCH_CHECK = "infinitary/queue";

/**
 * Whether a check carries the batch check's name: the app's own one, or one
 * with a bracketed suffix that the team queue an earlier Infinitary shipped
 * left on the host. Neither is one of the change's own checks.
 */
export function isBatchCheckName(name: string): boolean {
  return name === BATCH_CHECK || name.startsWith(`${BATCH_CHECK} [`);
}

/** What an approved change's batch check says while it waits in line. */
export const BATCH_WAITING_WORDS = "Waiting for the batch check";

/**
 * A change's batch check on a version, as its task's last reading kept it
 * (`BatchStatus` at `head`). A fact an earlier version kept may carry no
 * `kind`; the next reading replaces it.
 */
export type BatchCheckFact = {
  head: string;
  kind?: BatchStatus["kind"];
  words?: string;
  link?: string;
  leftOut?: true;
  /**
   * Every time the task's change was sent back from its batch, at any
   * version, oldest first: a version not in line yet carries them too.
   */
  sentBack?: BatchSendBackFact[];
};

/** A send-back as the merge card names it: the batch's pull request as its host labels it. */
export type BatchSendBackFact = Pick<BatchSendBack, "head" | "reason" | "at" | "notRun"> & {
  change?: string;
  link?: string;
};

/** The kind a batch check's state alone says, where its kept fact carries none. */
export function batchKindOf(state: string): BatchStatus["kind"] {
  return state === "pending" ? "waiting" : state === "success" ? "passed" : "failed";
}

export const BATCH_STATUS_WORDS = {
  /** A change in line while the captain paused new batches. */
  // i18n-exempt: a batch check's status words are served to models, which read English.
  paused: `${BATCH_WAITING_WORDS}; new batches are paused`,
  /** A change in line while the project's batch gap runs: the time its next batch starts. */
  waitingUntil: (time: string) => `${BATCH_WAITING_WORDS}; the next batch starts at ${time}`,
  batch: "In a batch; its checks are running",
  held: (reason: BatchHold["reason"], notCarried?: boolean) =>
    reason === "rules"
      ? "Its batch is held by a rule where the project lives, such as a required review"
      : reason === "merge-way"
        ? "Its batch is held because it could not be merged where the project lives"
        : notCarried
          ? // i18n-exempt: a batch check's status words are served to models, which read English.
            "Its batch is held because a change could not be carried"
          : "Its batch is held because the batch's checks failed",
  failed: (checks: readonly string[]) =>
    checks.length ? `Its batch's checks failed: ${checks.join(", ")}` : "Its batch's checks failed",
  leftOut: (reason: string) => `Left out of its batch: ${reason}`,
  // i18n-exempt: a batch check's status words are served to models, which read English.
  refused: (reason: string) => `Could not be carried in the held batch: ${reason}`,
  sentBack: (reason: string) => `Sent back from its batch: ${reason}`,
  merged: "Merged with its batch",
  /** Its batch passed and waits for a member whose crewmate owes an answer to the captain's words. */
  // i18n-exempt: a batch check's status words are served to models, which read English.
  waitsFor: (task: string) =>
    `In a batch whose checks passed; it waits for ${task}, whose crewmate has not yet answered the captain's newer words`,
} as const;

/**
 * Whether a project's allowed merges can keep one commit per change. A
 * project that allows only squash merges is not offered batched pull
 * requests (the captain's answer, `squash_only`).
 */
export function keepsCommits(ways: MergeWays): boolean {
  return ways.rebase || ways.merge;
}

/** Settings' reason under "Where changes go" for a project that allows only squash merges. */
export const SQUASH_ONLY_WORDS =
  "Batched pull requests are not offered for this project: it allows only squash merges, and a batch keeps one commit for each change.";

/**
 * The merge a batch takes, from what the host allows. A batch holding an
 * outside pull request (`outside`) merges with a merge commit alone, a batch
 * of one included: a squash or a rebase would write new commits in place of
 * its author's, and the host would not read that pull request merged. Any
 * other batch keeps the commits the app wrote, with their credit: a rebase
 * merge where allowed, a merge commit otherwise. A batch of one takes a squash
 * only where nothing else is allowed, since a squash lets the host pick its
 * author (docs/forge.md, "Credit on a batch's commit"). Undefined when no
 * allowed merge fits.
 */
export function mergeWayFor(
  ways: MergeWays,
  members: number,
  outside = false,
): MergeWay | undefined {
  if (outside) return ways.merge ? "merge" : undefined;
  if (ways.rebase) return "rebase";
  if (ways.merge) return "merge";
  if (members === 1 && ways.squash) return "squash";
  return undefined;
}

/**
 * Whether an address can belong to someone who could be credited: not the
 * app's own (`infinitary@localhost`), with a dot after the `@`, not under a
 * name reserved for examples, tests or a local network (RFC 2606, RFC 6761,
 * RFC 6762), such as the stand-in names a test or an unset git writes, and
 * not a known AI model's or bot's (`MODEL_ADDRESSES`), since the captain
 * chose that a batch's commit credits people, never a model.
 */
export function creditable(email: string): boolean {
  const address = email.toLowerCase();
  const at = address.lastIndexOf("@");
  const domain = address.slice(at + 1);
  if (at < 1 || !domain.includes(".")) return false;
  if (RESERVED_DOMAINS.includes(domain)) return false;
  if (MODEL_ADDRESSES.includes(address)) return false;
  // GitHub's address for an app's bot account, such as `github-actions[bot]`, and for Copilot.
  const local = address.slice(0, at);
  if (
    domain === "users.noreply.github.com" &&
    (local.endsWith("[bot]") || /^(\d+\+)?copilot$/.test(local))
  )
    return false;
  return !RESERVED_ENDINGS.some((ending) => domain.endsWith(ending));
}

/** The addresses AI coding tools write in a commit's `Co-authored-by` line or as its author. */
const MODEL_ADDRESSES: readonly string[] = ["noreply@anthropic.com", "cursoragent@cursor.com"];

const RESERVED_DOMAINS: readonly string[] = ["example.com", "example.net", "example.org"];
const RESERVED_ENDINGS: readonly string[] = [
  ".example",
  ".invalid",
  ".local",
  ".localhost",
  ".test",
];

/** A credited person as a `Co-authored-by` value. */
export function creditValue(person: CreditPerson): string {
  return `${person.name} <${person.email}>`;
}

/**
 * The trailer paragraph that credits a change's other authors. `everyone`
 * names the author too, for a squash, where the host picks the author.
 * Empty when there is no one to name.
 */
export function creditTrailer(credit: BatchCredit | undefined, everyone = false): string {
  if (!credit) return "";
  const people = everyone ? [credit.author, ...credit.coAuthors] : credit.coAuthors;
  return people.map((person) => `Co-authored-by: ${creditValue(person)}`).join("\n");
}

/**
 * A commit's words with its credit: git reads trailers only from the last
 * paragraph, so the credit is its own paragraph after any breaking-change
 * footer.
 */
export function withCredit(words: string, trailer: string): string {
  if (!trailer || !words) return words || trailer;
  const separator = words.endsWith("\n\n") ? "" : words.endsWith("\n") ? "\n" : "\n\n";
  return `${words}${separator}${trailer}`;
}

/**
 * The gaps Settings → Projects offers under When a batch starts (docs/forge.md,
 * "The batch gap"), in minutes, after As soon as a change is approved. The
 * first mate may set any whole number of minutes; Settings then offers it too.
 */
export const BATCH_GAP_CHOICES: readonly number[] = [60, 120, 180, 240, 360];

/** The words of a project's batch gap, from one owner. */
export const BATCH_GAP_WORDS = {
  get title() {
    return m.settingsProjectsBatchGap();
  },
  get description() {
    return m.settingsProjectsBatchGapDescription();
  },
  /** The sentence the row adds while the captain paused new batches (docs/forge.md, "Batch controls"). */
  paused: (at: number): string =>
    m.settingsProjectsBatchGapPaused({
      time: formatTime(at, { hour: "numeric", minute: "2-digit" }),
    }),
  /** A gap in minutes as its choice reads, or As soon as a change is approved with none. */
  label: (gap: number | null | undefined): string =>
    !gap
      ? m.settingsProjectsBatchGapNow()
      : gap % 60 === 0
        ? m.settingsProjectsBatchGapHours({ count: gap / 60 })
        : m.settingsProjectsBatchGapMinutes({ count: gap }),
} as const;

/**
 * The open batch's checks as the app's last pass read them (docs/forge.md,
 * "The Batches panel"): counted by state at the batch's version, with the
 * failed ones' names. It is kept in memory alone, so after a restart it is
 * not read until the next pass.
 */
export const batchChecksReadingSchema = z.object({
  /** The batch's version the reading is of. */
  head: z.string(),
  /** When the pass read it (epoch ms). */
  at: z.number(),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  /** Checks that are queued or running. */
  running: z.number().int().nonnegative(),
  /** The failed checks' names, as the host reads them. */
  failedNames: z.array(z.string()),
});
export type BatchChecksReading = z.infer<typeof batchChecksReadingSchema>;

/** A task in a project's batch, by its key and title; a key is null for a task no longer recorded. */
const batchTaskSchema = z.object({
  taskId: z.string(),
  key: z.string().nullable(),
  title: z.string(),
});

/**
 * `batches.list`'s answer (docs/forge.md, "The Batches panel"): each
 * project on batched pull requests, or with a batch still in its record,
 * as its record stands: the line, the open batch with its checks reading,
 * the changes left out and the batches that ended in the last day.
 */
export const batchesViewSchema = z.object({
  repos: z.array(
    z.object({
      repoId: z.string(),
      name: z.string(),
      /** The project the repository belongs to, which the window's project focus names. */
      projectId: z.string().nullable(),
      /** Where the project lives, in the host's own name (GitHub), or null when unknown. */
      place: z.string().nullable(),
      /** The project's batch gap in minutes, or null for none. */
      gap: z.number().nullable(),
      /** When the next batch may form under the gap (epoch ms), or null for at once. */
      nextBatchAt: z.number().nullable(),
      /**
       * When the captain paused new batches (epoch ms), or null while they form. Optional,
       * as `head` and `stopped` below: a home from before batch controls sends none.
       */
      paused: z.number().nullable().optional(),
      /** Waiting-line practice ran against a verified snapshot of the currently held batch. */
      practiceOnHeld: z.boolean().optional(),
      /**
       * Waiting-line practice ran against the early run's commit of the stale held batch ahead,
       * which tells no rebuild until that commit is the batch's version.
       */
      practiceOnTrial: z.boolean().optional(),
      line: z.array(
        batchTaskSchema.extend({
          at: z.number(),
          /** The task whose approved change it waits on, by key. */
          afterKey: z.string().nullable(),
          /** Declared the held batch's fix. */
          fix: z.boolean(),
          /** Latest waiting-line practice result for this version, when known. */
          practice: z.enum(["fits", "rebuilding", "waiting-repair"]).optional(),
          /** Key of the change ahead it clashed with or waits on in practice, when known. */
          practiceAheadKey: z.string().nullable().optional(),
          /**
           * Key of the unmerged change it is built on, or that its rebuilt version carries, that
           * practice skipped it for, with no `practice` result of its own.
           */
          practiceWaitsKey: z.string().optional(),
          /** It clashes on the early run's commit (`practiceOnTrial`), with no `practice` result of its own. */
          practiceClashes: z.boolean().optional(),
          /**
           * Practice has no reading for it because the open batch ahead is stale with no early run
           * to count on: it waits for that batch's repair, or for it to combine again.
           */
          practiceWaitsBatch: z.boolean().optional(),
        }),
      ),
      open: z
        .object({
          number: z.number().int().positive().nullable(),
          url: z.string().nullable(),
          /** Its version, which Stop names. */
          head: z.string().optional(),
          since: z.number(),
          members: z.array(batchTaskSchema),
          hold: z
            .object({
              reason: z.enum(["checks", "merge-way", "rules"]),
              at: z.number(),
              checks: z.array(z.string()),
              detail: z.string().nullable(),
            })
            .nullable(),
          /** In the host's own merge queue at its version. */
          queued: z.boolean(),
          /** Its members changed: the next pass combines it again. */
          stale: z.boolean(),
          /** The declared fixes for its hold, by key. */
          fixKeys: z.array(z.string()),
          /**
           * The members it waits for, ready to merge, whose crewmates have not yet answered the
           * captain's newer words (`OpenBatch.waits`); absent with none, and from an older home.
           */
          waits: z.array(batchTaskSchema.extend({ since: z.number() })).optional(),
          /** Its checks as last read at its version; null before the first reading. */
          checks: batchChecksReadingSchema.nullable(),
          /**
           * The task repairing its hold (`OpenBatch.repair`), or a held batch of
           * one's own change, whose crewmate repairs it; null with neither.
           * `own` marks that change's own crewmate, `fixing` a repair that
           * declared its change the hold's fix.
           */
          repair: batchTaskSchema
            .extend({
              own: z.boolean(),
              fixing: z.boolean(),
              /**
               * The open review, or repair assessment, of its task, read on the board for
               * whether it moves the batch; absent from an older home.
               */
              review: batchTaskSchema.nullable().optional(),
            })
            .nullable(),
          /** It waits for its repair's fix after changes were sent back (`OpenBatch.awaits`). */
          awaitsFix: z.boolean(),
          /** Its repair declared that a rerun passed the failed checks at its version. */
          passed: z.boolean(),
          /**
           * The failed checks that declaration names (`OpenBatch.passed`);
           * absent with none, and from an older home, which names none.
           */
          passedChecks: z.array(z.string()).optional(),
          /** A declared fix joins it at the next pass (`awaitedJoins`); absent from an older home. */
          fixJoins: z.boolean().optional(),
          /** The declared fix its checks run with before approval (`OpenBatch.trial`), until they fail. */
          checkingFix: batchTaskSchema.nullable(),
          /**
           * The early run with a declared fix (`repairSet.fixes[].trial`) while it stands, failed
           * or passed included: the fix's task, when the run's commit was pushed (epoch ms) and
           * how its checks last read. `failed` while a failed check stands, even with others
           * still running; absent from an older home, which says only `checkingFix`.
           */
          fixRun: batchTaskSchema
            .extend({
              since: z.number(),
              outcome: z.enum(["running", "failed", "passed"]),
            })
            .nullable()
            .optional(),
        })
        .nullable(),
      leftOut: z.array(
        batchTaskSchema.extend({
          reason: z.string(),
          /** The change ahead it clashes with, by key. */
          aheadKey: z.string().nullable(),
          /** The open review, or repair assessment, of its task; null with none. */
          review: batchTaskSchema.nullable(),
          /**
           * The captain's approval of its task stands at a version newer than
           * the one left out, and its newest run waits on that version's
           * checks: it goes in line again once they pass.
           */
          rejoins: z.boolean(),
          /** An outside pull request that its kept approval merges alone (`BatchLeftOut.alone`). */
          alone: z.boolean(),
        }),
      ),
      finished: z.array(
        finishedBatchSchema.omit({ members: true, url: true, stopped: true }).extend({
          url: z.string().nullable(),
          /** Closed by the captain's Stop. */
          stopped: z.boolean().optional(),
          members: z.array(batchTaskSchema),
        }),
      ),
    }),
  ),
});
export type BatchesView = z.infer<typeof batchesViewSchema>;
export type BatchesRepoView = BatchesView["repos"][number];
/** The task repairing an open batch's hold, as `batches.list` gives it. */
export type BatchRepairView = NonNullable<NonNullable<BatchesRepoView["open"]>["repair"]>;

/**
 * Who has a held batch's next step (docs/forge.md, "A held batch"), by the
 * facts the app holds: the crew while something moves the batch - its
 * recorded repair, or a batch of one's own crewmate, works or waits on
 * something that ends by itself, a check of it still runs, or a declared fix
 * joins at the next pass - or a rerun declaration names every check the hold
 * names now; the captain while that repair's task waits on a card of theirs,
 * or a setting where the project lives refuses the merge; a rule there; no
 * one while no repair is recorded or it closed; and `stalled` while a repair
 * is recorded but nothing moves the batch, which draws as no one. Each state
 * draws its own words in the Batches panel and Settings, and only the
 * captain's, no one's and stalled offer the by-hand answers first. The
 * Batches panel keeps a copy (`holdState` in its `words.ts`), since a panel
 * imports only its own files; a test holds the two equal.
 */
export type BatchHoldState =
  | "repairing"
  | "own"
  | "fixing"
  | "sent-back"
  | "passed"
  | "approve"
  | "card"
  | "setting"
  | "rule"
  | "none"
  | "stalled";

/** The facts `batchHoldState` reads. */
export type BatchHoldFacts = {
  reason: BatchHold["reason"];
  /** The checks the hold names now (`BatchHold.checks`). */
  checks: readonly string[];
  /** The hold's repair (`batchRepairOf`), or null. */
  repair: { own: boolean; fixing: boolean } | null;
  /** It waits for that repair's fix after changes were sent back. */
  awaitsFix: boolean;
  /** The checks its repair's rerun declaration names at its version (`OpenBatch.passed`), or null. */
  passed: readonly string[] | null;
  /**
   * A check still runs at its version or its declared fix's early run's
   * commit, the one the app reads (`checksReading`), or the app has not read
   * them yet, as after a restart, when it cannot say none runs.
   */
  checksRun: boolean;
  /** A declared fix joins it at the next pass (`awaitedJoins`). */
  fixJoins: boolean;
  /**
   * A review, or repair assessment, of the repair's task is at work - running or starting -
   * or has a card up: the repair waits on it. An idle review kept for proof moves nothing.
   */
  reviewing: boolean;
  /**
   * The repair's task as the board lists it, or null before the board was
   * read, when the app cannot say it stopped: its status, its crewmate's
   * activity, whether it waits on something that ends by itself (`waiting`:
   * a watched run or checks, background work, another task, a scheduled
   * continuation or an allowance reset, never the captain's decision or
   * Start), the card it waits on and whether that card merges, which for a
   * repair is its fix waiting for approval. The board lists every open
   * task, so a repair it no longer lists reads as closed.
   */
  task: {
    status: string;
    activity: string | null;
    waiting: boolean;
    waitingCardId: string | null;
    waitingCardMerges?: boolean;
  } | null;
};

/** Who has a held batch's next step, and which words say it. */
export function batchHoldState(facts: BatchHoldFacts): BatchHoldState {
  if (facts.reason === "merge-way") return "setting";
  if (facts.reason === "rules") return "rule";
  const declared = facts.passed;
  if (declared && facts.checks.every((check) => declared.includes(check))) return "passed";
  const { repair, task } = facts;
  if (!repair || task?.status === "done" || task?.status === "dropped") return "none";
  if (task?.waitingCardId) return task.waitingCardMerges ? "approve" : "card";
  const works =
    task === null ||
    task.waiting ||
    facts.reviewing ||
    (task.status === "active" && (task.activity === "running" || task.activity === "starting"));
  if (!works && !facts.checksRun && !facts.fixJoins) return "stalled";
  if (facts.awaitsFix) return "sent-back";
  if (repair.fixing) return "fixing";
  return repair.own ? "own" : "repairing";
}

/** The standing waits on a task's board row that end by themselves, so its crewmate is waiting, not stopped. */
export function waitsByItself(waits: readonly { kind: string }[] | undefined): boolean {
  return (waits ?? []).some((wait) => wait.kind !== "decision" && wait.kind !== "backlog");
}

/** What `batchHoldFactsOf` reads of an open batch in `batches.list`; `checks` null while unread. */
export type BatchHoldOpen = {
  repair: {
    taskId: string;
    own: boolean;
    fixing: boolean;
    review?: { taskId: string } | null;
  } | null;
  awaitsFix: boolean;
  passed: boolean;
  passedChecks?: readonly string[];
  fixJoins?: boolean;
  checks: { running: number } | null;
};

/** The board row facts `batchHoldFactsOf` reads of a held batch's repair. */
export type BatchHoldRow = {
  id: string;
  status: string;
  activity: string | null;
  waits?: readonly { kind: string }[];
  waitingCardId: string | null;
  waitingCardMerges?: true;
};

/**
 * The facts `batchHoldState` reads, from a held open batch as `batches.list`
 * gives it and the board's open rows, or null before the board is read. A
 * declaration from an older home names no checks: it answers the hold's. The
 * repair's open review moves it only while at work, waiting on something that
 * ends by itself, or with a card up: an idle review kept for proof, or one the
 * board does not list, moves nothing. The
 * Batches panel keeps a copy (`holdFactsOf` in its `words.ts`); a test holds
 * the two equal.
 */
export function batchHoldFactsOf(
  open: BatchHoldOpen,
  hold: { reason: BatchHoldFacts["reason"]; checks: readonly string[] },
  rows: readonly BatchHoldRow[] | null,
): BatchHoldFacts {
  const repair = open.repair;
  const row = repair ? rows?.find((task) => task.id === repair.taskId) : undefined;
  const review = repair?.review;
  const reviewRow = review ? rows?.find((task) => task.id === review.taskId) : undefined;
  return {
    reason: hold.reason,
    checks: hold.checks,
    repair: repair ? { own: repair.own, fixing: repair.fixing } : null,
    awaitsFix: open.awaitsFix,
    passed: open.passed ? (open.passedChecks ?? hold.checks) : null,
    checksRun: open.checks === null || open.checks.running > 0,
    fixJoins: open.fixJoins === true,
    reviewing:
      reviewRow !== undefined &&
      (reviewRow.waitingCardId !== null ||
        waitsByItself(reviewRow.waits) ||
        (reviewRow.status === "active" &&
          (reviewRow.activity === "running" || reviewRow.activity === "starting"))),
    task: row
      ? {
          status: row.status,
          activity: row.activity,
          waiting: waitsByItself(row.waits),
          waitingCardId: row.waitingCardId,
          ...(row.waitingCardMerges ? { waitingCardMerges: true } : {}),
        }
      : rows && repair
        ? { status: "done", activity: null, waiting: false, waitingCardId: null }
        : null,
  };
}

/** Whether the crew has a held batch's next step: nothing is asked of the captain. */
export function crewHolds(state: BatchHoldState): boolean {
  return (
    state === "repairing" ||
    state === "own" ||
    state === "fixing" ||
    state === "sent-back" ||
    state === "passed"
  );
}

/**
 * What happens next to a change left out of its batch, and who has it
 * (docs/forge.md, "The Batches panel"). The first that holds wins: the
 * captain while its task waits on a merge card (`merge`) or another card of
 * theirs (`answer`); nothing needed while its kept approval carries to a
 * newer version whose checks run (`rejoins`); the crew while its crewmate
 * works (`rebuilding`), a review of it is open (`review`) or the app watches
 * its checks or a run for its crewmate (`checks`); nothing needed while it
 * waits on a change ahead (`after`) or merges alone (`alone`); its crewmate
 * while its task is still open with none of these (`idle`); and no one once
 * its task closed or the board does not list it. A carried approval comes
 * before the crew because an open review never holds its merge. The Batches
 * panel keeps a copy (`leftOutNext` in its `words.ts`), since a panel
 * imports only its own files; a test holds the two equal.
 */
export type LeftOutNext =
  | "merge"
  | "answer"
  | "rejoins"
  | "rebuilding"
  | "review"
  | "checks"
  | "after"
  | "alone"
  | "idle"
  | "none";

/** The facts `leftOutNext` reads. */
export type LeftOutFacts = {
  /** The left-out entry's own facts, as `batches.list` gives them. */
  rejoins: boolean;
  review: boolean;
  ahead: boolean;
  alone: boolean;
  /** Its task as the board lists it, or null when the board does not list it. */
  task: {
    status: string;
    activity: string | null;
    waitingCardId: string | null;
    waitingCardMerges?: boolean;
    /** Its row's standing waits hold a `checks` or `run` wait; absent on an older home. */
    checks?: boolean;
  } | null;
};

/** What happens next to a change left out of its batch. */
export function leftOutNext(facts: LeftOutFacts): LeftOutNext {
  const { task } = facts;
  if (task?.waitingCardId) return task.waitingCardMerges ? "merge" : "answer";
  if (facts.rejoins) return "rejoins";
  if (task?.status === "active" && (task.activity === "running" || task.activity === "starting"))
    return "rebuilding";
  if (facts.review) return "review";
  if (task?.status === "active" && task.checks) return "checks";
  if (facts.ahead) return "after";
  if (facts.alone) return "alone";
  if (task?.status === "active" || task?.status === "open") return "idle";
  return "none";
}

/**
 * The task repairing an open batch's hold: the one recorded as its repair
 * (`OpenBatch.repair`), or, for a batch of one held on its checks, that
 * change's own crewmate (`own`); `fixing` when it declared its change the
 * hold's fix. Undefined with neither, or while the batch is not held.
 */
export function batchRepairOf(
  open: OpenBatch,
  fixes: readonly string[] | undefined,
): { taskId: string; own: boolean; fixing: boolean } | undefined {
  if (!open.hold) return undefined;
  const only = open.members.length === 1 ? open.members[0]?.taskId : undefined;
  const taskId = open.repair ?? (open.hold.reason === "checks" ? only : undefined);
  if (!taskId) return undefined;
  return { taskId, own: taskId === only, fixing: (fixes ?? []).includes(taskId) };
}
