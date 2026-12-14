import {
  type BatchChange,
  type BatchRecord,
  type BatchTrial,
  type OpenBatch,
  repairTrialOf,
} from "@shared/batches";
import { type CheckItem, checkSnapshotSummary, isRedCheckState } from "@shared/checkSnapshot";
import type { RepoView } from "@shared/repos";
import type { Forge, ForgeChange, ForgePull } from "../forge";
import type { BatchesOptions } from "./batches";
import { combine as combineChanges, pushBatch } from "./combine";
import { batchCombineInput } from "./combineInput";
import {
  asChange,
  declarationOf,
  declarationsOf,
  hasJoinedFixRefusal,
  hasMemberRefusal,
  promoted,
  setFixRefusal,
  setMemberRefusal,
  setTrial,
  trialStands,
  withBases,
  withoutTrial,
} from "./line";
import { batchRunsNoChecks } from "./noChecks";
import { stackReady } from "./stackPractice";
import { BATCH_WORDS } from "./words";
import { awaitingWorkflows } from "./workflows";

/**
 * A held batch's early run with its declared fix (docs/forge.md, "A held
 * batch"; `repairSet.fixes[].trial`): once the fix's story is confirmed on its own
 * branch, the batch's own checks run at the held version plus the fix, so
 * a passing run merges at the fix's approval as it is, with no run after it.
 * `Batches` owns the record and its passes; these are the steps it hands over.
 */
export type TrialOwner = {
  options: BatchesOptions;
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  recombine: (repo: RepoView, record: BatchRecord, join: "none" | "fixes") => Promise<BatchRecord>;
  follow: (repo: RepoView, record: BatchRecord) => Promise<BatchRecord>;
  pushedHead: (forge: Forge, branch: string) => Promise<string | undefined>;
  read: (repoId: string, head: string, items: readonly CheckItem[]) => void;
  label: (repo: RepoView, open: OpenBatch) => string;
  atBatchAddress: (repo: RepoView, open: OpenBatch) => boolean;
  stillAt: (repo: RepoView) => boolean;
  /** A generated commit on `head` written again and pushed: undefined for none, null once moved away. */
  generated: (
    repo: RepoView,
    branch: string,
    head: string,
    pushed: string,
  ) => Promise<string | null | undefined>;
  /** Give the pull request the run's words: `open` at the run's commit, with its members. */
  describe: (repo: RepoView, open: OpenBatch, forge: Forge) => Promise<void>;
  /** The early run each fix last heard did not start, by project and task: its version and why. */
  notStarted: Map<string, string>;
};

/** The fix's story as confirmed on its own branch, at its version. */
export type ConfirmedFix = Pick<
  BatchChange,
  "taskId" | "branch" | "head" | "title" | "squashSubject" | "body"
>;

/**
 * Resolve whether `fix` would start or restart an early run on `repoId`, shared by `startTrial`
 * and `Batches.revise` so their eligibility guards cannot drift.
 */
export function trialStartTarget(owner: TrialOwner, repoId: string, fix: ConfirmedFix) {
  const { options } = owner;
  const repo = options.repos.get(repoId);
  const record = owner.record(repoId);
  const open = record.open;
  const hold = open?.hold;
  const rs = record.repairSet;
  if (!repo || !open || !hold || open.number === undefined) return undefined;
  if (hold.reason !== "checks" || hold.head !== open.head || !owner.atBatchAddress(repo, open))
    return undefined;
  if (rs?.passed?.head === open.head || open.unconfirmed || open.queued) return undefined;
  // Do not start an early run while a held member or joined fix holds an active refusal.
  if (hasMemberRefusal(record) || hasJoinedFixRefusal(record)) return undefined;
  const repair = declarationOf(record, fix);
  if (!repair || !options.live(fix.taskId)) return undefined;
  if (rs?.awaits && !declarationsOf(record, fix).includes(rs.awaits)) return undefined;
  // Approved already at this version: it joins the held changes as without a run.
  if (record.line.some((entry) => entry.taskId === fix.taskId && entry.head === fix.head))
    return undefined;
  const currentTrial = repairTrialOf(record);
  const earlier = currentTrial?.members.at(-1);
  if (
    currentTrial?.task === fix.taskId &&
    currentTrial.version === fix.head &&
    earlier?.title === fix.title &&
    earlier.squashSubject === fix.squashSubject &&
    earlier.body === fix.body
  )
    return undefined;
  return { repo, record, open, hold, rs, repair, currentTrial };
}

/**
 * Start the early run for a fix whose story was just confirmed: the batch is held for its
 * checks at its version, no rerun is declared passed there, the version carries a declared
 * fix (after a send-back beside a fix, the awaited one) and is not approved yet. The held
 * members, less any sent back, and the fix's own difference from the newest held version are
 * combined, pushed to the batch's branch and pull request, and kept as the run; the line does
 * not join. Anything else starts nothing and pushes nothing: the batch goes on as without it.
 * A combine that leaves a change out records a refusal; one that leaves nothing out yet cannot
 * be the run tells the fix's task why, once for each version and reason.
 */
export async function startTrial(owner: TrialOwner, repoId: string, fix: ConfirmedFix) {
  const target = trialStartTarget(owner, repoId, fix);
  if (!target) return;
  const { options } = owner;
  const { repo, record, open, hold, rs, repair, currentTrial } = target;
  const forge = options.forgeFor(repo);
  const at = options.now();
  const heldBase = rs?.fixes.find((f) => f.taskId === repair)?.base;
  const sentBack = new Set(rs?.sentBack ?? []);
  const changes: BatchChange[] = [
    ...open.members.filter((m) => !sentBack.has(m.taskId)).map(asChange),
    { ...fix, at, ...(heldBase ? { heldBase } : {}) },
  ];
  const result = await (options.combine ?? combineChanges)({
    ...(await batchCombineInput(options, repo, record)),
    changes,
    fixTasks: new Set([fix.taskId]),
    at,
    excludeHeads: [open.head, ...(currentTrial ? [currentTrial.head] : [])],
  });
  // Only every held member, plus the fix carried as its own difference from the version that
  // held: a run of anything else would answer for content the batch will not merge. Record
  // the refusal instead of returning silently (INF-5323).
  const joined = result.members.at(-1);
  if (result.leftOut.length > 0) {
    const based = withBases(record, result);
    const fixLeft = result.leftOut.find((entry) => entry.change.taskId === fix.taskId);
    const memberLeft = result.leftOut.find((entry) => entry.change.taskId !== fix.taskId);
    if (memberLeft && !fixLeft) {
      const refused = setMemberRefusal(based, memberLeft.change.taskId, {
        head: memberLeft.change.head,
        reason: memberLeft.reason,
        at,
        cause: "combine",
      });
      if (refused.record !== record) owner.save(repoId, refused.record);
      if (refused.fresh) {
        options.repairRefused?.({
          repo,
          open,
          kind: "member",
          taskId: memberLeft.change.taskId,
          head: memberLeft.change.head,
          reason: memberLeft.reason,
          cause: "combine",
          trial: true,
        });
        options.settle([memberLeft.change.taskId]);
      }
      return;
    }
    const reason = fixLeft ? fixLeft.reason : BATCH_WORDS.trialNotCarried(hold.head);
    const refused = setFixRefusal(based, repair, {
      head: fix.head,
      reason,
      at,
      cause: "combine",
    });
    if (refused.record !== record) owner.save(repoId, refused.record);
    if (refused.fresh) {
      options.repairRefused?.({
        repo,
        open,
        kind: "fix",
        taskId: fix.taskId,
        head: fix.head,
        reason,
        cause: "combine",
        trial: true,
      });
      options.settle([fix.taskId]);
    }
    return;
  }
  const waiting = result.waiting ?? [];
  const notCarried = waiting.length
    ? BATCH_WORDS.trialWaiting(waiting.map((change) => change.title))
    : result.members.length !== changes.length || joined?.taskId !== fix.taskId
      ? BATCH_WORDS.trialNotCarried(hold.head)
      : joined.heldBase === hold.head
        ? undefined
        : joined.heldBase
          ? BATCH_WORDS.trialEarlierHeld(joined.heldBase, hold.head)
          : BATCH_WORDS.trialOffHeld(hold.head);
  const told = `${repoId}\n${fix.taskId}`;
  if (notCarried) {
    // No refusal records this, so the crewmate that confirmed the fix would otherwise wait for
    // a run that never comes; each confirmation calls here, so it hears each version and reason once.
    const said = `${fix.head}\n${notCarried}`;
    if (owner.notStarted.get(told) === said) return;
    owner.notStarted.set(told, said);
    options.taskNote(
      fix.taskId,
      BATCH_WORDS.trialNotStartedTask(owner.label(repo, open), notCarried),
    );
    options.trialNotStarted?.({
      repo,
      open,
      taskId: fix.taskId,
      head: fix.head,
      reason: notCarried,
    });
    return;
  }
  owner.notStarted.delete(told);
  const expected = (await owner.pushedHead(forge, open.branch)) ?? currentTrial?.head ?? open.head;
  if (!(await stackReady(options, repo, result.members)) || !owner.stillAt(repo)) return;
  await (options.push ?? pushBatch)({
    repoDir: repo.path,
    branch: open.branch,
    ...(repo.origin ? { remote: repo.origin } : {}),
    head: result.head,
    expected,
  });
  if (!owner.stillAt(repo)) return;
  const trial: BatchTrial = {
    task: fix.taskId,
    version: fix.head,
    head: result.head,
    base: result.base,
    members: result.members,
    at,
    pushed: options.now(),
  };
  owner.save(repoId, setTrial(withBases(record, result), repair, trial));
  const label = owner.label(repo, open);
  options.note(BATCH_WORDS.trial(repo.name, label));
  options.taskNote(fix.taskId, BATCH_WORDS.trialTask(label));
}

/**
 * Follow the open batch's early run with its fix, from the host's reading of its pull
 * request and of the checks at the run's commit. Answers the record when the run decided
 * this pass, or undefined once the run no longer answers the batch: it is dropped, and the
 * batch goes on as without one.
 *
 * - The fix approved at the run's version with the run passed: the run's commit becomes the
 *   batch's version and merges as it is, after the same last look as any batch.
 * - Approved at the run's version and words while the run still runs: the batch waits for it.
 * - Approved at another version or in other words, with the pull request behind or
 *   conflicting, or another fix approved: the run is dropped and the held changes combine
 *   with the approved fixes alone, as without a run; the line forms the next batch.
 * - Failed: the hold stays at its version, approved or not, and the fix's crewmate and the
 *   batch's repair hear it once; an approval meanwhile goes in line, so Try again takes it.
 *   Checks that then read otherwise end the failure, as they end a held version's hold.
 * - The project's checks added a generated commit on the run: it is written again and stands
 *   as the run's commit, as on any batch.
 * - The fix's task closed: the batch stays held, as without a run.
 *
 * A run dropped while the branch is still at its commit puts the held version back on it,
 * so the batch goes on held where it was.
 */
export async function followTrial(
  owner: TrialOwner,
  repo: RepoView,
  record: BatchRecord,
  forge: Forge,
  pull: ForgePull,
): Promise<BatchRecord | undefined> {
  const { options } = owner;
  const open = record.open as OpenBatch;
  const trial = repairTrialOf(record) as BatchTrial;
  const repair = declarationOf(record, { taskId: trial.task, head: trial.version }) ?? trial.task;
  const drop = async (pushed?: string) => {
    const at = pushed ?? (await owner.pushedHead(forge, open.branch));
    if (at === trial.head && owner.stillAt(repo))
      await (options.push ?? pushBatch)({
        repoDir: repo.path,
        branch: open.branch,
        ...(repo.origin ? { remote: repo.origin } : {}),
        head: open.head,
        expected: at,
      });
    owner.save(repo.id, withoutTrial(owner.record(repo.id)));
    return undefined;
  };
  // A member left or was reworded, the hold ended, or a rerun was declared passed.
  if (!trialStands(record)) return drop();
  if (pull.headSha !== trial.head) {
    const pushed = await owner.pushedHead(forge, open.branch);
    // A pull request can trail its branch for a moment after a push.
    if (pushed === trial.head) return record;
    if (pushed && trial.generated === undefined) {
      const written = await owner.generated(repo, open.branch, trial.head, pushed);
      if (written === null) return record;
      if (written) {
        const taken = { ...trial, head: written, generated: written, pushed: options.now() };
        const { failed: _failed, passed: _passed, ...run } = taken;
        return owner.save(repo.id, {
          ...setTrial(record, repair, run),
          regenerated: options.now(),
        });
      }
    }
    return drop(pushed);
  }
  const approved = record.line.find(
    (entry) => entry.taskId === trial.task && entry.head === trial.version,
  );
  const otherFix = record.line.some(
    (entry) => entry !== approved && declarationsOf(record, entry).length > 0,
  );
  if (otherFix) return owner.recombine(repo, owner.save(repo.id, withoutTrial(record)), "fixes");
  const readChecks = async () => {
    const change: ForgeChange = {
      number: pull.number,
      url: open.url ?? null,
      branch: open.branch,
      headSha: trial.head,
      title: pull.title ?? "",
    };
    const checks = await forge.checks(change);
    const answered =
      record.repairSet?.passed?.head === trial.head ? record.repairSet.passed.checks : [];
    // The same wait for the project's batch workflows as the batch's own reading's.
    const items = awaitingWorkflows(
      checks.items.map((item) =>
        isRedCheckState(item.state) && answered.includes(item.name)
          ? { ...item, state: "success" as const }
          : item,
      ),
      record.workflows,
      trial.pushed ?? trial.at,
      options.now(),
    );
    owner.read(repo.id, trial.head, items);
    return { checks, items };
  };
  // A run whose fix's task closed still has its checks read, so the panel's "a check still
  // runs" ends with them and a restart's unread checks end at this pass.
  if (!options.live(trial.task)) {
    await readChecks();
    return record;
  }
  if (!declarationsOf(record, { taskId: trial.task, head: trial.version }).length) return drop();
  const fix = trial.members.at(-1);
  await owner.describe(repo, { ...open, head: trial.head, members: trial.members }, forge);
  const { checks, items } = await readChecks();
  const summary = checkSnapshotSummary({
    headSha: trial.head,
    items,
    ...(checks.complete !== undefined ? { complete: checks.complete } : {}),
    ...(checks.problem ? { problem: checks.problem } : {}),
    // The same rule as the batch's own reading (`Batches.follow`).
    absenceDeclared: batchRunsNoChecks({
      hostHasChecks: forge.hasChecks,
      projectRecord: options.repos.get(repo.id)?.noChecks !== undefined,
      pushed: trial.pushed ?? trial.at,
      now: options.now(),
    }),
  });
  if (summary.overall === "red") {
    const failed = items.filter((item) => isRedCheckState(item.state)).map((item) => item.name);
    const inLine = approvedFixInLine(options, repo, record);
    const current = inLine === record ? record : owner.save(repo.id, inLine);
    if (!trial.passed && JSON.stringify(trial.failed) === JSON.stringify(failed)) return current;
    const { passed: _passed, ...run } = trial;
    const saved = owner.save(repo.id, setTrial(current, repair, { ...run, failed }));
    if (!trial.failed) {
      options.note(BATCH_WORDS.trialFailed(repo.name, owner.label(repo, open), failed));
      options.trialFailed?.({
        repo,
        open: saved.open as OpenBatch,
        trial: { ...run, failed },
      });
      if (approved) options.settle([trial.task]);
    }
    return saved;
  }
  // A reading where no check ran passes only where the rule above counts it as no checks.
  const green = summary.overall === "green" || summary.overall === "none";
  if (trial.failed || Boolean(trial.passed) !== green) {
    const { failed: _failed, passed: _passed, ...run } = trial;
    record = owner.save(repo.id, setTrial(record, repair, green ? { ...run, passed: true } : run));
  }
  if (!approved) return record;
  // Never promote or recombine while a held member's approval ended (promoting would
  // strip the hold and member refusals, letting the merge's last look drop the member).
  if (hasMemberRefusal(record, "approval")) return record;
  // The approved words are the commit's: a story revised since the run combines again, as
  // does a run the host reads behind or conflicting with the default branch. Approved as it
  // runs, the batch waits for the run, since combining again would check the same content.
  if (
    approved.title === fix?.title &&
    approved.squashSubject === fix.squashSubject &&
    approved.body === fix.body &&
    pull.readiness !== "behind" &&
    pull.readiness !== "conflict"
  ) {
    if (green) return owner.follow(repo, owner.save(repo.id, promoted(record, approved)));
    if (summary.overall === "pending") return record;
  }
  return owner.recombine(repo, owner.save(repo.id, withoutTrial(record)), "fixes");
}

/**
 * The record with the early run's fix in line once its approval stands at the run's version.
 * Approved at a failed run's version, the fix reads failed, so its merge never puts it in line
 * (`standing`): the run's follow and a by-hand answer put it there, so Try again or a send-back
 * takes it with the held changes, as an approved fix without a run.
 */
export function approvedFixInLine(
  options: Pick<BatchesOptions, "approved" | "now">,
  repo: RepoView,
  record: BatchRecord,
): BatchRecord {
  const trial = repairTrialOf(record);
  const fix = trial?.members.at(-1);
  if (!trial || fix?.taskId !== trial.task) return record;
  if (record.line.some((entry) => entry.taskId === trial.task && entry.head === trial.version))
    return record;
  if (options.approved(trial.task, trial.version, repo) !== true) return record;
  const { commit: _commit, fix: _fix, generatedKept: _kept, ...change } = fix;
  return { ...record, line: [...record.line, { ...change, at: options.now() }] };
}

/**
 * The record once the batch's pull request merged where the project lives at its early run's
 * commit, as a person may merge it by hand: that commit carried the fix, so the fix is the
 * batch's last member and gets its receipt. Undefined for any other commit.
 */
export function mergedAtTrial(record: BatchRecord, merged: string): BatchRecord | undefined {
  const trial = repairTrialOf(record);
  const fix = trial?.members.at(-1);
  if (!trial || !fix || trial.head !== merged) return undefined;
  const { commit: _commit, fix: _fix, generatedKept: _kept, ...change } = fix;
  return promoted(
    record,
    record.line.find((entry) => entry.taskId === trial.task && entry.head === trial.version) ??
      change,
  );
}
