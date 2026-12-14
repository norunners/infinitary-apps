/**
 * Held-batch answers and stop-rule refusals (`docs/forge.md`, "A held batch"):
 * declaring or withdrawing a fix, marking a repair, declaring a rerun passed,
 * answering a hold with Try again or send-back, and recording stop-rule
 * refusals when a held batch cannot carry an approved fix or held member.
 */
import {
  type BatchAnswer,
  type BatchChange,
  type BatchMember,
  type BatchRecord,
  type BatchSendBack,
  mergeWait,
  type OpenBatch,
  repairTrialOf,
} from "@shared/batches";
import type { Said } from "@shared/i18n/said";
import type { RepoView } from "@shared/repos";
import type { Forge } from "../forge";
import type { Combined, pushBatch } from "./combine";
import {
  clearMemberRefusal,
  declarationOf,
  declared,
  hold,
  type LinePlace,
  placeOf,
  repaired,
  sendBack,
  sentBackOf,
  setFixRefusal,
  setMemberRefusal,
  withBases,
  withdraw,
  withdrawnFix,
} from "./line";
import { BATCH_WORDS } from "./words";

/** Why a repair's declaration that the held version's failed checks passed was refused. */
export type BatchPassedRefusal =
  | "not-held"
  | "other-version"
  | "not-checks"
  | "sent-back"
  | "no-failed-checks";

/** What `heldAnswers` needs from `Batches`: its serial queue, store and host actions. */
export interface HeldAnswersOwner {
  repo: (repoId: string) => RepoView | undefined;
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  write: (repoId: string, change: (record: BatchRecord) => BatchRecord) => Promise<boolean>;
  serial: <T>(repoId: string, run: () => Promise<T>) => Promise<T>;
  pass: (repoId: string) => Promise<void>;
  forgeFor: (repo: RepoView) => Forge;
  now: () => number;
  stillAt: (repo: RepoView) => boolean;
  atBatchAddress: (repo: RepoView, open: OpenBatch) => boolean;
  pushedHead: (forge: Forge, branch: string) => Promise<string | undefined>;
  push: typeof pushBatch;
  label: (repo: RepoView, open: OpenBatch) => string;
  approvedFixInLine: (repo: RepoView, record: BatchRecord) => BatchRecord;
  follow: (repo: RepoView, record: BatchRecord) => Promise<BatchRecord>;
  replaceWaited: (repo: RepoView, record: BatchRecord) => Promise<string | Said | undefined>;
  recombine: (
    repo: RepoView,
    record: BatchRecord,
    join: "none" | "fixes" | "line" | "retry",
  ) => Promise<BatchRecord>;
  clashesEnded: (repoId: string) => void;
  note: (fact: Said) => void;
  taskNote: (taskId: string, text: string) => void;
  sentBack: (change: BatchMember, sent: BatchSendBack, earlier: BatchSendBack[]) => void;
  settle: (taskIds: string[]) => void;
  repairRefused?: (refused: {
    repo: RepoView;
    open: OpenBatch;
    kind: "fix" | "member";
    taskId: string;
    head: string;
    reason: string;
    cause?: "approval" | "combine";
    base?: string;
    trial?: true;
  }) => void;
}

export async function declareFixAnswer(
  owner: HeldAnswersOwner,
  repoId: string,
  taskId: string,
  at?: string,
  held?: string,
): Promise<string | undefined> {
  let refused: string | undefined;
  await owner.write(repoId, (record) => {
    const hold = record.open?.hold;
    // i18n-exempt: served to a crewmate, never shown to a person (docs/i18n.md, "What stays English")
    if (!hold) refused = "No batch of this project is held, so there is nothing to fix.";
    else if (held && hold.head !== held) refused = BATCH_WORDS.ended;
    // The task that declared the fix is the hold's repair (`OpenBatch.repair`).
    return refused ? record : repaired(declared(record, taskId, at), taskId);
  });
  if (!refused) void owner.pass(repoId);
  return refused;
}

/** Refusal when `batch.fix` false names a task with no declared fix on the held batch. */
// i18n-exempt: served to a crewmate, never shown to a person (docs/i18n.md, "What stays English")
export const NO_DECLARED_FIX_REFUSAL =
  "This task has no declared fix on the held batch to withdraw.";

/**
 * Remove `taskId`'s fix declaration from `record` and restore the held version
 * on the batch branch if its early run sat there (shared by `withdrawFixAnswer`
 * and `answerHeldBatch`).
 */
async function applyFixWithdrawal(
  owner: HeldAnswersOwner,
  repo: RepoView | undefined,
  record: BatchRecord,
  taskId: string,
): Promise<{ record: BatchRecord; refused?: undefined } | { refused: string }> {
  const { record: next, removed, droppedTrial } = withdrawnFix(record, taskId);
  if (!removed) return { refused: NO_DECLARED_FIX_REFUSAL };
  const open = record.open;
  if (droppedTrial && repo && open && owner.atBatchAddress(repo, open)) {
    const forge = owner.forgeFor(repo);
    const headAt = await owner.pushedHead(forge, open.branch);
    if (headAt === droppedTrial.head && owner.stillAt(repo)) {
      await owner.push({
        repoDir: repo.path,
        branch: open.branch,
        ...(repo.origin ? { remote: repo.origin } : {}),
        head: open.head,
        expected: headAt,
      });
    }
  }
  return { record: next };
}

/**
 * Withdraw a repair's own fix declaration (`batch.fix` false). If its early run
 * still sits on the batch's branch, puts the held version back there. Refused in
 * words when this task has no declared fix on the held batch.
 */
export async function withdrawFixAnswer(
  owner: HeldAnswersOwner,
  repoId: string,
  taskId: string,
): Promise<string | undefined> {
  let refused: string | undefined;
  await owner.serial(repoId, async () => {
    const repo = owner.repo(repoId);
    const record = owner.record(repoId);
    const done = await applyFixWithdrawal(owner, repo, record, taskId);
    if (done.refused !== undefined) {
      refused = done.refused;
      return;
    }
    owner.save(repoId, done.record);
    owner.settle([taskId]);
  });
  if (!refused) void owner.pass(repoId);
  return refused;
}

export async function markRepairAnswer(
  owner: HeldAnswersOwner,
  repoId: string,
  taskId: string,
): Promise<string | undefined> {
  let refused: string | undefined;
  await owner.write(repoId, (record) => {
    if (!record.open?.hold) {
      refused = BATCH_WORDS.noRepairHeld;
      return record;
    }
    return repaired(record, taskId);
  });
  return refused;
}

export async function declarePassedAnswer(
  owner: HeldAnswersOwner,
  repoId: string,
  head: string,
  fix?: string,
  by?: string,
  at?: string,
): Promise<BatchPassedRefusal | undefined> {
  let refused: BatchPassedRefusal | undefined;
  await owner.write(repoId, (record) => {
    const open = record.open;
    const rs = record.repairSet;
    const trial = repairTrialOf(record);
    const isHeld = open?.hold?.head === head && open.head === head;
    const isTrial = Boolean(trial && trial.head === head && open?.hold?.head === open?.head);
    if (!open?.hold || open.unconfirmed?.result) refused = "not-held";
    else if (!isHeld && !isTrial) refused = "other-version";
    else if (open.hold.reason !== "checks") refused = "not-checks";
    else if (isHeld && rs?.awaits !== undefined) refused = "sent-back";
    if (refused || !open?.hold) return record;
    const currentChecks = isTrial ? (trial?.failed ?? []) : open.hold.checks;
    if (currentChecks.length === 0) {
      refused = "no-failed-checks";
      return record;
    }
    // Union with checks already credited at this exact commit so a second pass after a later
    // failure keeps earlier credited checks answered instead of dropping them.
    const prior = rs?.passed?.head === head ? rs.passed.checks : [];
    const checks = [...new Set([...prior, ...currentChecks])];
    const nextRs = {
      ...(rs ?? {
        held: [open.hold.head],
        members: open.members.map(({ taskId, head: h }) => ({ taskId, head: h })),
        sentBack: [],
        fixes: [],
      }),
      passed: { head, checks },
    };
    const passed = { ...record, repairSet: nextRs };
    const next = by ? repaired(passed, by) : passed;
    return fix ? declared(next, fix, at) : next;
  });
  if (!refused) void owner.pass(repoId);
  return refused;
}

/** An answer's refusal as its owner words it: English words, or a fact worded where it is shown. */
export async function answerHeldBatch(
  owner: HeldAnswersOwner,
  repoId: string,
  answer: BatchAnswer,
  fix?: string | { withdraw: string },
  by?: string,
  at?: string,
): Promise<string | Said | undefined> {
  const declareFix = typeof fix === "string" ? fix : undefined;
  const withdrawFix = typeof fix === "object" ? fix.withdraw : undefined;
  const refused = await owner.serial(repoId, async (): Promise<string | Said | undefined> => {
    const repo = owner.repo(repoId);
    let record = owner.record(repoId);
    const open = record.open;
    if (open?.unconfirmed?.result) return BATCH_WORDS.ended;
    // A merge the host still reads as running takes Try again alone (`mergeWait`).
    const waiting = answer.action === "try-again" && mergeWait(open)?.head === answer.head;
    if (!repo || !open || (!waiting && open.hold?.head !== answer.head)) return BATCH_WORDS.ended;
    if (!owner.atBatchAddress(repo, open)) return BATCH_WORDS.ended;
    const inLine = owner.approvedFixInLine(repo, record);
    if (inLine !== record) record = owner.save(repoId, inLine);
    const label = owner.label(repo, open);
    if (answer.action === "try-again") {
      if (waiting) {
        // The pass's own reading first: a merge that finished or was queued meanwhile is
        // followed as it is, and the first merge is never sent again. One the host says
        // failed meanwhile holds the batch at this version, so Try again goes on below
        // as on any hold, on the same pull request.
        record = await owner.follow(repo, record);
        const now = record.open;
        if (now?.unconfirmed?.result) return BATCH_WORDS.ended;
        // The reading itself moved a batch whose changes left or changed (`settleUnconfirmed`).
        if (now && now.branch !== open.branch) return undefined;
        if (now && mergeWait(now)?.head === answer.head) {
          const refusal = await owner.replaceWaited(repo, record);
          if (refusal) return refusal;
          owner.clashesEnded(repoId);
          // The new pull request's own line on the feed says what happened; the retried
          // line would say the closed one's checks run again.
          return undefined;
        }
        if (now?.hold?.head !== answer.head) return BATCH_WORDS.ended;
      }
      const afterRetry = await owner.recombine(repo, record, "retry");
      owner.clashesEnded(repoId);
      if (!afterRetry.open?.hold) owner.note(BATCH_WORDS.retried(repo.name, label));
      return undefined;
    }
    const missing = answer.changes.find(
      (change) => !open.members.some((member) => member.taskId === change.taskId),
    );
    if (missing) return BATCH_WORDS.notMember(missing.taskId);
    // One send-back per change: a change named twice, by its key and its id or by a repeated
    // row, would count one removal as two.
    const twice = answer.changes.find(
      (change, index) =>
        answer.changes.findIndex((each) => each.taskId === change.taskId) !== index,
    );
    if (twice) return BATCH_WORDS.namedTwice(twice.taskId);
    // Validate and withdraw `batch.fix` false atomically only once hold, membership and
    // duplicate checks all passed, so a refused send-back changes nothing.
    let next = by ? repaired(record, by) : record;
    if (withdrawFix) {
      const done = await applyFixWithdrawal(owner, repo, next, withdrawFix);
      if (done.refused !== undefined) return done.refused;
      next = done.record;
    }
    const sent: { member: BatchMember; entry: BatchSendBack; earlier: BatchSendBack[] }[] = [];
    for (const change of answer.changes) {
      const member = open.members.find((entry) => entry.taskId === change.taskId) as BatchMember;
      const earlier = sentBackOf(next, change.taskId);
      const done = sendBack(next, change.taskId, member, change.reason, owner.now());
      next = done.record;
      sent.push({ member, entry: done.sent, earlier });
    }
    // Held for the fix: the next pass combines once it is approved (`follow`).
    owner.save(
      repoId,
      declareFix
        ? (() => {
            const withFix = declared(next, declareFix, at);
            return withFix.repairSet
              ? { ...withFix, repairSet: { ...withFix.repairSet, awaits: declareFix } }
              : withFix;
          })()
        : next,
    );
    for (const { member, entry, earlier } of sent) {
      owner.note(BATCH_WORDS.sentBack(repo.name, member.title, entry.reason));
      owner.taskNote(member.taskId, BATCH_WORDS.sentBackTask(entry.reason));
      owner.sentBack(member, entry, earlier);
    }
    // Each kept approval reads its version sent back, as a failed batch of one's does.
    owner.settle([
      ...sent.map(({ member }) => member.taskId),
      ...(withdrawFix ? [withdrawFix] : []),
    ]);
    if (declareFix) return undefined;
    await owner.recombine(repo, next, "fixes");
    owner.clashesEnded(repoId);
    return undefined;
  });
  if (!refused && declareFix) void owner.pass(repoId);
  return refused;
}

/**
 * Stop rule (INF-5323): a combine of a batch that is or was held that cannot
 * carry a declared fix, or a combine of a held batch (`includeMembers`) that
 * cannot carry a held member, pushes nothing, keeps the batch held at its
 * version, records the refusal in `repairSet` and wakes each affected change's
 * crewmate and the repair once. Returns the saved record when the combine
 * stopped, or `undefined` to push.
 */
export function recordHeldRefusals(
  owner: HeldAnswersOwner,
  repo: RepoView,
  open: OpenBatch,
  result: Combined,
  fixTasks: ReadonlySet<string>,
  at: number,
  includeMembers = true,
): BatchRecord | undefined {
  const refusedLeft = result.leftOut.filter(
    (left) =>
      fixTasks.has(left.change.taskId) ||
      (includeMembers && open.members.some((m) => m.taskId === left.change.taskId)),
  );
  if (refusedLeft.length === 0) return undefined;
  let stopped = withBases(owner.record(repo.id), result);
  // If the stop fires after a previous combine released the hold (e.g. a moved default
  // branch), hold the batch at its version with the refusal detail so Settings and batch checks
  // say a change could not be carried (not that checks failed) and answers work.
  if (!stopped.open?.hold) {
    const first = refusedLeft[0] as Combined["leftOut"][number];
    stopped = hold(stopped, {
      at,
      head: open.head,
      reason: "checks",
      checks: [],
      detail: first.reason,
    }).record;
  }
  const heldOpen = stopped.open ?? open;
  const toSettle: string[] = [];
  for (const left of refusedLeft) {
    const isFix = fixTasks.has(left.change.taskId);
    if (isFix) {
      const repair = declarationOf(stopped, left.change) ?? left.change.taskId;
      const fixBase =
        stopped.repairSet?.fixes.find((f) => f.taskId === repair)?.base ?? left.change.heldBase;
      const res = setFixRefusal(stopped, repair, {
        head: left.change.head,
        reason: left.reason,
        at,
        cause: "combine",
      });
      stopped = res.record;
      if (res.fresh) {
        owner.repairRefused?.({
          repo,
          open: heldOpen,
          kind: "fix",
          taskId: left.change.taskId,
          head: left.change.head,
          reason: left.reason,
          cause: "combine",
          ...(fixBase ? { base: fixBase } : {}),
        });
        toSettle.push(left.change.taskId);
      }
    } else {
      const res = setMemberRefusal(stopped, left.change.taskId, {
        head: left.change.head,
        reason: left.reason,
        at,
        cause: "combine",
      });
      stopped = res.record;
      if (res.fresh) {
        owner.repairRefused?.({
          repo,
          open: heldOpen,
          kind: "member",
          taskId: left.change.taskId,
          head: left.change.head,
          reason: left.reason,
          cause: "combine",
        });
        toSettle.push(left.change.taskId);
      }
    }
  }
  const saved = owner.save(repo.id, stopped);
  if (toSettle.length) owner.settle(toSettle);
  return saved;
}

/**
 * Check every waiting and open-batch change against its current approval:
 * checks-held members whose approval ended stay held with an `"approval"`
 * refusal instead of triggering a silent push dropping them (INF-5323), while a
 * stale line entry for a checks-held member at another version leaves only the
 * line, and a still-approved member clears only an `"approval"` refusal.
 */
export function reconcileCurrentApprovals(
  owner: Pick<HeldAnswersOwner, "now" | "taskNote" | "settle" | "repairRefused"> & {
    approved: (taskId: string, head: string, repo: RepoView) => boolean | "former-address";
    leftLine?: (left: LinePlace) => void;
    addressMoved: (change: BatchChange, reason: string) => void;
  },
  repo: RepoView,
  record: BatchRecord,
): BatchRecord {
  let next = record;
  const heldOpen = record.open?.hold?.reason === "checks" ? record.open : undefined;
  const toSettle: string[] = [];
  for (const entry of [...record.line, ...(record.open?.members ?? [])]) {
    const approved = owner.approved(entry.taskId, entry.head, repo);
    const isHeldMember =
      heldOpen?.members.some((m) => m.taskId === entry.taskId && m.head === entry.head) &&
      !next.repairSet?.sentBack.includes(entry.taskId);
    if (approved === true) {
      // Clear only an approval-ended refusal here; a combine refusal stays until a combine or answer ends it.
      if (isHeldMember) next = clearMemberRefusal(next, entry.taskId, "approval");
      continue;
    }
    // Stop rule (INF-5323): a checks-held batch's member whose approval ended while held does not
    // trigger a silent push dropping it. Keep the batch held, record the refusal and wake once.
    if (isHeldMember && approved === false && heldOpen) {
      // i18n-exempt: batch refusal reason shared with host check, crewmate wake, and Settings hold-box detail (like host refusal detail)
      const reason = "its approval ended while the batch was held";
      const refused = setMemberRefusal(next, entry.taskId, {
        head: entry.head,
        reason,
        at: owner.now(),
        cause: "approval",
      });
      next = refused.record;
      if (refused.fresh) {
        owner.repairRefused?.({
          repo,
          open: heldOpen,
          kind: "member",
          taskId: entry.taskId,
          head: entry.head,
          reason,
          cause: "approval",
        });
        toSettle.push(entry.taskId);
      }
      continue;
    }
    // A stale waiting line entry for a task that also stands as a held member at another version
    // leaves the line alone without withdrawing the held member from the held batch.
    if (
      !isHeldMember &&
      approved === false &&
      heldOpen?.members.some((m) => m.taskId === entry.taskId && m.head !== entry.head)
    ) {
      next = {
        ...next,
        line: next.line.filter(
          (item) => !(item.taskId === entry.taskId && item.head === entry.head),
        ),
      };
      continue;
    }
    const left = placeOf(next, entry.taskId);
    next = withdraw(next, entry.taskId);
    if (left && approved === false) owner.leftLine?.(left);
    if (approved === "former-address") {
      // i18n-exempt: batch send-back reason shared with host check and crewmate wake
      const reason =
        "its approval belongs to the project's former address; confirm the change at the approved address and request fresh approval";
      owner.taskNote(entry.taskId, BATCH_WORDS.sentBackTask(reason));
      owner.addressMoved(entry, reason);
    }
  }
  if (toSettle.length) owner.settle(toSettle);
  return next;
}
