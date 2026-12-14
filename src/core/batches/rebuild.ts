import type { BatchChange, BatchLeftOut, BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { resolvedWorkBranch } from "@shared/workingBranch";
import type { Forge } from "../forge";
import type { BatchesOptions } from "./batches";
import {
  batchVersionIn,
  clashesWithBatch,
  combine,
  fetchDefault,
  LEFT_OUT_WORDS,
  readBatchBranches,
  readRebuildBatch,
  rebuildTargetUsable,
} from "./combine";
import {
  builtOnBatch,
  declarationsOf,
  mainTold,
  practiceStands,
  rebuildStands,
  rebuildTold,
  rebuildVersions,
  sameBatch,
  toldPractice,
  toldRebuild,
} from "./line";
import { BATCH_WORDS } from "./words";

/**
 * A change rebuilt on an open batch (docs/forge.md, "A change rebuilt on an
 * open batch"): each change in line built on a batch version is marked so,
 * each other one is tried against the open batch's version, and a change that
 * clashes with it has its crewmate told once to rebuild on it. `Batches` owns
 * the record and its passes; these are the steps it hands over.
 */
export type RebuildOwner = {
  options: Pick<
    BatchesOptions,
    | "builtOnVersion"
    | "clashes"
    | "merged"
    | "mergedBase"
    | "now"
    | "practice"
    | "rebuild"
    | "rebuildApproval"
    | "settle"
    | "stackReplay"
    | "taskNote"
    | "unmergedBase"
  > &
    Partial<Pick<BatchesOptions, "approved" | "live" | "forgeFor">>;
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  stillAt: (repo: RepoView) => boolean;
};

/** All three combines share a durable default-branch instruction for a separately landed parent. */
export function tellStackMain(
  host: {
    save: RebuildOwner["save"];
    options: Pick<BatchesOptions, "rebuild" | "now" | "taskNote">;
  },
  repoId: string,
  record: BatchRecord,
  change: BatchChange,
  reason: string,
  target: { branch: string; head: string },
): void {
  if (!host.options.rebuild || mainTold(record, change)) return;
  const told = toldPractice(
    record,
    change,
    { on: target.head, branch: target.branch, members: [] },
    host.options.now(),
  );
  host.save(repoId, {
    ...told.record,
    leftOut: told.record.leftOut.map((entry) => {
      if (entry.taskId !== change.taskId || entry.head !== change.head || !entry.rebuild)
        return entry;
      const { rebuild: _oldTarget, ahead: _oldBlocker, ...left } = entry;
      return { ...left, reason };
    }),
  });
  host.options.taskNote(change.taskId, BATCH_WORDS.rebuildMain(reason, target.head));
  host.options.rebuild({ change, reason, told: told.told, carries: [] });
}

/** A change stacked on another pull request's branch, rather than built on another task's version. */
function stacked(change: Pick<BatchChange, "after" | "base">): boolean {
  return change.base !== undefined && change.after === undefined;
}

/**
 * A stacked change no rebuild was told for. One told was practiced or left out for a clash
 * with its stacked branch's work already held, so its rebuilt version is read as built on the
 * version it was told, as an ordinary change's is.
 */
export function untoldStack(
  record: BatchRecord,
  change: Pick<BatchChange, "taskId" | "after" | "base">,
): boolean {
  return stacked(change) && !record.rebuilds?.some((told) => told.taskId === change.taskId);
}

export class BatchRebuilds {
  /**
   * The changes in line each project's passes already tried against its
   * open batch's version, by task, version and batch version, kept in
   * memory alone: after a restart each is tried once again.
   */
  private readonly tried = new Map<string, { at: string; keys: Set<string> }>();

  /** The keys tried for a project's open batch version `at`; a new version starts afresh. */
  private triedAt(repoId: string, at: string): Set<string> {
    const kept = this.tried.get(repoId);
    if (kept?.at === at) return kept.keys;
    const keys = new Set<string>();
    this.tried.set(repoId, { at, keys });
    return keys;
  }

  constructor(private readonly host: RebuildOwner) {}

  /**
   * Each ordinary change in line whose branch builds on an open batch
   * version, the one its crewmate was told to rebuild on or the open batch's
   * version now, read from git's history whatever repair was declared, is
   * marked as built on it (`onBatch`, docs/forge.md, "A change rebuilt on an
   * open batch"), so it goes behind that batch's changes and is carried as
   * its own difference from that version. Each version is read once per set
   * of batch versions; one that cannot be read now is read again next pass.
   */
  async markRebuilt(repo: RepoView, record: BatchRecord): Promise<BatchRecord> {
    // An unprompted build on a held batch's version is its repair's fix, carried from the held
    // version; only a waiting change explicitly told a provisional practice ref is marked onBatch.
    const tried = this.triedAt(repo.id, record.open?.head ?? "");
    let next = record;
    let workBranch: Promise<string | undefined> | undefined;
    for (const change of record.line) {
      // A part built on another's version is marked too: the combine counts a batch version
      // that carried that part as built on it (INF-6854). A stacked pull request is marked only
      // once told to rebuild.
      if (change.onBatch || untoldStack(record, change)) continue;
      if (declarationsOf(record, change).length) continue;
      const versions = rebuildVersions(record, change.taskId);
      if (versions.length === 0) continue;
      const key = `built:${change.taskId}:${change.head}:${versions.join(",")}`;
      if (tried.has(key)) continue;
      workBranch ??= resolvedWorkBranch(repo.workingBranch, async () => {
        const forge = this.host.options.forgeFor?.(repo);
        if (!forge) throw new Error("Cannot read the branch work goes into");
        return forge.defaultBranch();
      }).catch(() => undefined);
      const defaultBranch = await workBranch;
      if (!defaultBranch) return record;
      const on = await (this.host.options.builtOnVersion ?? batchVersionIn)({
        repoDir: repo.path,
        ...(repo.origin ? { remote: repo.origin } : {}),
        defaultBranch,
        branch: change.branch,
        head: change.head,
        versions,
      }).catch(() => null);
      if (on === null) continue;
      tried.add(key);
      const onBatch = on ? builtOnBatch(next, change.taskId, on) : undefined;
      if (!onBatch) continue;
      next = {
        ...next,
        line: next.line.map((entry) =>
          entry.taskId === change.taskId && entry.head === change.head
            ? { ...entry, onBatch }
            : entry,
        ),
      };
    }
    return next === record || !this.host.stillAt(repo) ? record : this.host.save(repo.id, next);
  }

  /**
   * While a batch is open and checked, each change waiting in line is tried
   * once against its version with `merge-tree`, which writes no ref a
   * person sees (docs/forge.md, "A change rebuilt on an open batch"): one
   * that no longer combines with it has its crewmate told to rebuild it on
   * that version now, once per version of the change and set of changes in
   * the batch, rather than when the next batch leaves it out.
   */
  async tryLine(repo: RepoView): Promise<void> {
    const record = this.host.record(repo.id);
    const open = record.open;
    if (!open || open.hold || open.stale || open.members.length === 0 || !this.host.options.rebuild)
      return;
    const tried = this.triedAt(repo.id, open.head);
    for (const change of record.line) {
      // A version rebuilt on a batch whose changes no longer stand in the open batch at their
      // versions, nor merged at them, is carried as its own difference from that version, as
      // the combine carries it; only one whose difference clashes with the open batch as it is
      // now is told once to rebuild on it (INF-10199). One that practice tries behind the
      // changes still waiting ahead of it is left to practice (`practiceJudges`).
      const isFix = declarationsOf(record, change).length > 0;
      if (change.onBatch && !isFix) {
        const key = `carried:${change.taskId}:${change.head}:${open.head}`;
        if (
          this.batchStands(record, change.onBatch) ||
          rebuildTold(record, change) ||
          tried.has(key) ||
          this.practiceJudges(record, change)
        )
          continue;
        const clashes = await (this.host.options.clashes ?? clashesWithBatch)({
          repoDir: repo.path,
          ...(repo.origin ? { remote: repo.origin } : {}),
          branch: change.branch,
          head: change.head,
          batch: open.head,
          onBatch: change.onBatch.head,
          ...(record.regenerated !== undefined ? { regenerates: true } : {}),
        });
        tried.add(key);
        if (clashes && this.host.stillAt(repo))
          this.tellRebuild(repo.id, change, LEFT_OUT_WORDS.batchChanged(change.onBatch.head));
        continue;
      }
      // A fix, a stacked change and a part built on another's version that has not merged each
      // have their own place; the combine judges them. Once that part merged, the part's own
      // difference from it is tried, as the combine carries it (INF-6854).
      const merged = change.after ? this.mergedBase(record, change.after) : undefined;
      // An older approved boundary needs the receipt-based combine, not a whole-branch clash probe.
      if (
        isFix ||
        stacked(change) ||
        (change.after && !merged) ||
        (change.admission?.parent && merged && merged !== change.admission.base)
      )
        continue;
      const key = `${change.taskId}:${change.head}:${open.head}`;
      if (tried.has(key) || rebuildTold(record, change) || rebuildStands(record, change)) continue;
      const clashes = await (this.host.options.clashes ?? clashesWithBatch)({
        repoDir: repo.path,
        ...(repo.origin ? { remote: repo.origin } : {}),
        branch: change.branch,
        head: change.head,
        batch: open.head,
        ...(merged ? { merged } : {}),
        ...(record.regenerated !== undefined ? { regenerates: true } : {}),
      });
      // One that cannot be read at this version, as a moved branch, is tried again only once
      // the batch's version or the change's version moves.
      tried.add(key);
      if (!clashes || !this.host.stillAt(repo)) continue;
      this.tellRebuild(repo.id, change, LEFT_OUT_WORDS.clashesBatch);
    }
  }

  awaitingReconciliation(repo: RepoView, record: BatchRecord, left: BatchLeftOut): boolean {
    const eligible = this.excludedCandidate(repo, record, left);
    return !!eligible && !sameBatch(eligible.told, eligible.open);
  }

  async reconcileExcluded(repo: RepoView): Promise<void> {
    if (!this.host.options.rebuild || !this.host.options.rebuildApproval) return;
    for (const left of this.host.record(repo.id).leftOut) {
      await this.reconcileOne(repo, left);
    }
  }

  private excludedCandidate(repo: RepoView, record: BatchRecord, left: BatchLeftOut) {
    const options = this.host.options;
    const open = record.open;
    const told = record.rebuilds?.find((entry) => entry.taskId === left.taskId);
    const candidate = left.candidate;
    if (
      !options.rebuild ||
      !options.rebuildApproval ||
      !open ||
      open.hold ||
      open.stale ||
      !open.members.length ||
      !left.rebuild ||
      left.fork !== undefined ||
      left.alone ||
      !told ||
      told.retired ||
      told.practice ||
      told.merged ||
      told.head !== left.head ||
      told.branch !== open.branch ||
      told.on !== left.rebuild.head ||
      told.branch !== left.rebuild.branch ||
      options.live?.(left.taskId) !== true ||
      (sameBatch(told, open) && told.on === open.head) ||
      declarationsOf(record, left).length ||
      (candidate &&
        (candidate.taskId !== left.taskId ||
          candidate.head !== left.head ||
          candidate.number !== left.number ||
          candidate.fork !== undefined ||
          candidate.heldBase)) ||
      !open.members.every((member) => options.approved?.(member.taskId, member.head, repo) === true)
    )
      return undefined;
    const approval = candidate?.approval ? options.rebuildApproval(candidate, repo) : undefined;
    const replacement =
      !approval && candidate?.approval
        ? options.rebuildApproval({ ...candidate, approval: undefined }, repo)
        : undefined;
    if (
      !approval &&
      !replacement &&
      (candidate?.approval || options.approved?.(left.taskId, left.head, repo) !== true)
    )
      return undefined;
    return { open, told, candidate, approval, replacement };
  }

  private async reconcileOne(repo: RepoView, left: BatchLeftOut): Promise<void> {
    const record = this.host.record(repo.id);
    const eligible = this.excludedCandidate(repo, record, left);
    if (!eligible) return;
    const { open, told, candidate, approval } = eligible;
    const options = this.host.options;
    const mergedWith = (current: BatchRecord, taskId: string) =>
      current.receipts.find((entry) => entry.taskId === taskId)?.head ?? options.merged?.(taskId);
    const facts = (current: BatchRecord) => {
      const parent =
        candidate?.after && current.open?.members.find((entry) => entry.taskId === candidate.after);
      return {
        replay: candidate && parent ? options.stackReplay?.(repo, candidate, parent) : undefined,
        merged: candidate?.after ? options.merged?.(candidate.after) : undefined,
        mergedBase: candidate ? options.mergedBase?.(candidate) : undefined,
        unmergedBase: candidate ? options.unmergedBase?.(candidate) : undefined,
        carriers: candidate?.onBatch?.members.map(({ taskId }) => mergedWith(current, taskId)),
      };
    };
    const before = facts(record);
    const stamp = JSON.stringify(before);
    const current = () => {
      const latest = this.host.record(repo.id);
      return this.host.stillAt(repo) &&
        JSON.stringify(this.excludedCandidate(repo, latest, left)) === JSON.stringify(eligible) &&
        latest.leftOut.some((entry) => JSON.stringify(entry) === JSON.stringify(left)) &&
        !latest.line.some((entry) => entry.taskId === left.taskId) &&
        !latest.open?.members.some((entry) => entry.taskId === left.taskId) &&
        JSON.stringify(facts(latest)) === stamp
        ? latest
        : undefined;
    };
    const git = { repoDir: repo.path, ...(repo.origin ? { remote: repo.origin } : {}) };
    const same = sameBatch(told, open);
    if (
      !(await readRebuildBatch({
        ...git,
        branch: open.branch,
        head: open.head,
        base: open.base,
      }).catch(() => false))
    )
      return;
    if (same) {
      const usable = await rebuildTargetUsable(repo.path, told.on, open.head).catch(
        () => undefined,
      );
      if (usable !== false) return;
    }

    // The default branch can advance past the open batch's base when the parent lands separately.
    let defaultBranch = "";
    let defaultTip: string | undefined;
    if (
      !same &&
      approval &&
      candidate?.admission?.parent &&
      before.merged &&
      before.mergedBase?.landed
    ) {
      const forge = options.forgeFor?.(repo);
      const branch = forge
        ? await resolvedWorkBranch(repo.workingBranch, () => forge.defaultBranch()).catch(
            () => undefined,
          )
        : undefined;
      if (!branch) return;
      defaultBranch = branch;
      defaultTip = await fetchDefault({
        ...git,
        defaultBranch,
        ref: "refs/infinitary/batch/excluded-default",
      }).catch(() => undefined);
      if (!defaultTip) return;
    }

    // The live combiner owns the boundaries, including closed parents and previously verified carriers.
    const result =
      candidate && approval && !same
        ? await combine({
            ...git,
            defaultBranch,
            defaultTip,
            onto: open.base,
            probe: { head: open.head, members: open.members },
            stackReplay: () => before.replay,
            changes: [candidate],
            at: options.now(),
            merged: () => before.merged,
            mergedBase: () => before.mergedBase,
            unmergedBase: () => before.unmergedBase,
            mergedWith: (taskId) => mergedWith(record, taskId),
            ...(record.regenerated !== undefined ? { regenerates: true } : {}),
          }).catch(() => undefined)
        : undefined;
    const heads = await readBatchBranches({
      ...git,
      branches: [
        open.branch,
        ...(candidate ? [candidate.branch] : []),
        ...(defaultTip ? [defaultBranch] : []),
      ],
    }).catch(() => undefined);
    const latest = current();
    if (
      !latest ||
      heads?.get(open.branch) !== open.head ||
      (defaultTip && heads.get(defaultBranch) !== defaultTip)
    )
      return;
    const atHead = candidate && heads.get(candidate.branch) === candidate.head;
    if (candidate && !atHead) {
      this.recovery(repo.id, latest, left, LEFT_OUT_WORDS.moved);
    } else if (!candidate || !approval || approval.id !== candidate.approval) {
      this.recovery(repo.id, latest, left, LEFT_OUT_WORDS.rebuildUnverified);
    } else if (same) {
      this.tellRebuild(repo.id, candidate, left.reason, true);
    } else if (result?.members.length === open.members.length + 1) {
      this.host.save(repo.id, {
        ...this.retire(latest, left, approval.id),
        leftOut: latest.leftOut.filter(
          (entry) => entry.taskId !== left.taskId || entry.head !== left.head,
        ),
      });
      options.rebuild?.({
        change: candidate,
        reason: left.reason,
        told,
        open,
        carries: [],
        cancelled: true,
      });
      // Only the kept merge has the last-look guards and the current story for enqueue.
      options.settle([candidate.taskId]);
    } else if (!result || result.leftOut[0]?.reason === LEFT_OUT_WORDS.moved) {
      // Exact refs are readable: try a failed object read again before asking for recovery.
      const retried = this.triedAt(repo.id, open.head);
      const key = `excluded:${candidate.taskId}:${candidate.head}:${approval.generation}`;
      if (retried.has(key)) this.recovery(repo.id, latest, left, LEFT_OUT_WORDS.rebuildUnverified);
      else retried.add(key);
    } else {
      const excluded = result.leftOut[0];
      if (excluded?.stackMain) {
        tellStackMain(this.host, repo.id, latest, candidate, excluded.reason, excluded.stackMain);
        options.settle([candidate.taskId]);
      } else if (excluded?.clash) {
        this.host.save(
          repo.id,
          this.updateExclusion(latest, left, excluded.reason, excluded.ahead),
        );
        this.tellRebuild(repo.id, candidate, excluded.reason);
      } else if (excluded) {
        this.recovery(repo.id, latest, left, excluded.reason);
      } else if (result.waiting?.length) {
        this.recovery(repo.id, latest, left, LEFT_OUT_WORDS.rebuildUnverified);
      }
    }
  }

  private updateExclusion(
    record: BatchRecord,
    left: BatchLeftOut,
    reason: string,
    ahead?: string,
  ): BatchRecord {
    return {
      ...record,
      leftOut: record.leftOut.map((entry) => {
        if (entry.taskId !== left.taskId || entry.head !== left.head) return entry;
        const { ahead: _ahead, ...rest } = entry;
        return { ...rest, reason, ...(ahead ? { ahead } : {}) };
      }),
    };
  }

  private retire(record: BatchRecord, left: BatchLeftOut, restoredApproval?: string): BatchRecord {
    return {
      ...record,
      rebuilds: record.rebuilds?.map((told) => {
        if (told.taskId !== left.taskId || told.head !== left.head) return told;
        if (!restoredApproval) return { ...told, retired: true };
        return {
          ...told,
          retired: true,
          restoredApproval,
          earlier: told.earlier?.map((base) => ({ ...base, restoredApproval })),
        };
      }),
    };
  }

  private recovery(repoId: string, record: BatchRecord, left: BatchLeftOut, reason: string): void {
    const retired = this.retire(record, left);
    this.host.save(repoId, {
      ...retired,
      leftOut: retired.leftOut.map((entry) => {
        if (entry.taskId !== left.taskId || entry.head !== left.head) return entry;
        const { rebuild: _rebuild, ...rest } = entry;
        return { ...rest, reason, recovery: true };
      }),
    });
    this.host.options.settle([left.taskId]);
  }

  /** The version of `taskId` that merged, while no open batch carries it. */
  private mergedBase(record: BatchRecord, taskId: string): string | undefined {
    if (record.open?.members.some((member) => member.taskId === taskId)) return undefined;
    return this.host.options.merged?.(taskId);
  }

  /**
   * Each change still at the version a merged batch told it to rebuild
   * (`rebuildStands`), in line or left out, whose version no merge approval
   * covers any more, has its crewmate told once to bring it up to date with
   * the branch work goes into, as a practice tells a clash with it (`merged`
   * on the wake; INF-6854): the instruction it was told went out under an
   * approval that has since ended, or never went out. The told rebuild then no
   * longer stands, so that version goes in line as any other and the combine
   * judges it; a version rebuilt on the merged batch is still read as built on
   * it (`BatchRebuild.earlier`). Its merge reads its place again. A version
   * the captain's approval still covers keeps its instruction until its
   * rebuilt version comes back, which goes as its own difference from the
   * merged version. Nothing is told while that branch cannot be read.
   */
  async wakeStanding(repo: RepoView, forge: Forge): Promise<BatchRecord> {
    const record = this.host.record(repo.id);
    const standing = [...record.line, ...record.leftOut].filter(
      (change) => rebuildStands(record, change) && !this.kept(repo, change),
    );
    if (standing.length === 0 || !this.host.options.rebuild) return record;
    const defaultBranch = await resolvedWorkBranch(repo.workingBranch, () =>
      forge.defaultBranch(),
    ).catch(() => undefined);
    const main = defaultBranch
      ? await forge.branchHead?.(defaultBranch).catch(() => undefined)
      : undefined;
    if (!defaultBranch || !main || !this.host.stillAt(repo)) return this.host.record(repo.id);
    const woken: string[] = [];
    for (const change of standing) {
      const current = this.host.record(repo.id);
      const overdue = current.rebuilds?.find((told) => told.taskId === change.taskId);
      if (!overdue || !rebuildStands(current, change) || this.kept(repo, change)) continue;
      const reason = LEFT_OUT_WORDS.rebuildOverdue(overdue.on);
      const told = toldPractice(
        current,
        change,
        { on: main, branch: defaultBranch, members: [] },
        this.host.options.now(),
      );
      const saved = this.host.save(repo.id, told.record);
      woken.push(change.taskId);
      this.host.options.taskNote(change.taskId, BATCH_WORDS.rebuildMain(reason, main));
      this.host.options.rebuild?.({
        change,
        reason,
        told: told.told,
        ...(saved.open ? { open: saved.open } : {}),
        carries: [],
        merged: true,
      });
    }
    if (woken.length) this.host.options.settle(woken);
    return this.host.record(repo.id);
  }

  /** Whether the captain's merge approval still covers `change` at its version. */
  private kept(repo: RepoView, change: Pick<BatchChange, "taskId" | "head">): boolean {
    return this.host.options.approved?.(change.taskId, change.head, repo) === true;
  }

  /**
   * Whether every change a rebuilt version was built on still stands where
   * the combine carries it: in the open batch at that version, merged at it,
   * or, for a practice version, waiting in line at it ahead of the next batch.
   */
  private batchStands(record: BatchRecord, onBatch: NonNullable<BatchChange["onBatch"]>): boolean {
    return practiceStands(
      record,
      onBatch.members,
      record.line.map(({ taskId, head }) => ({ taskId, head })),
    );
  }

  /**
   * Whether this pass's practice judges a rebuilt version whose batch
   * version carried changes that still wait in line (docs/forge.md, "A
   * change rebuilt while it waits"). Tried against the open batch alone, its
   * own difference clashes with lines only those changes add, and a rebuild
   * on the open batch's version leaves them out, so the next practice tells
   * it back onto them, again and again with no change to its work
   * (INF-10344). Practice tries it behind them and names a version that
   * carries them. The conditions are the ones under which practice tells a
   * clashing change at all: it never tells a part on a part that has not
   * merged, or a version whose rebuild stands. A stacked change is marked
   * only once told, and practice tells it only once its stacked branch
   * merged (`stackLanded`); one whose branch has not merged keeps its own
   * place until a batch forms, as an unmarked stacked change does here.
   */
  private practiceJudges(record: BatchRecord, change: BatchChange): boolean {
    if (!this.host.options.practice || rebuildStands(record, change)) return false;
    if (change.after && !this.mergedBase(record, change.after)) return false;
    return (change.onBatch?.members ?? []).some((carried) =>
      record.line.some((entry) => entry.taskId === carried.taskId),
    );
  }

  /**
   * The left-out changes whose crewmate was told to rebuild on the batch on
   * `branch`, which just ended, merged or not: their merge reads their place
   * again, which no longer asks them to rebuild on it.
   */
  toldOn(record: BatchRecord, branch: string): string[] {
    return record.leftOut
      .filter((entry) => entry.rebuild?.branch === branch)
      .map((entry) => entry.taskId);
  }

  /** Settle the left-out changes told to rebuild on the batch on `branch`, which ended unmerged. */
  settleTold(record: BatchRecord, branch: string): void {
    const told = this.toldOn(record, branch);
    if (told.length) this.host.options.settle(told);
  }

  /**
   * Tell a change's crewmate to rebuild it on the open batch's version, once
   * per version of the change and set of changes in the batch, and keep
   * that on the record (`toldRebuild`).
   */
  tellRebuild(
    repoId: string,
    change: Pick<BatchChange, "taskId" | "head">,
    reason: string,
    replaceUnavailable = false,
  ): void {
    const told = toldRebuild(
      this.host.record(repoId),
      change,
      this.host.options.now(),
      replaceUnavailable,
    );
    if (!told.told) return;
    const saved = this.host.save(repoId, told.record);
    if (!told.fresh || !saved.open) return;
    this.host.options.taskNote(change.taskId, BATCH_WORDS.rebuild(reason, told.told.on));
    this.host.options.rebuild?.({
      change,
      reason,
      told: told.told,
      open: saved.open,
      carries: saved.open.members.map(({ taskId, title }) => ({ taskId, title })),
    });
  }
}
