import { randomBytes } from "node:crypto";
import type { BatchChange, BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { resolvedWorkBranch } from "@shared/workingBranch";
import { gitFailure } from "../workspace/git";
import type { BatchesOptions } from "./batches";
import {
  combine as combineChanges,
  deleteRef,
  fetchDefault,
  LEFT_OUT_WORDS,
  mergedBaseIn,
  PRACTICE_REF_PREFIX,
  pushRef,
  readable,
  versionsClash,
} from "./combine";
import {
  carried,
  declarationsOf,
  practiceTold,
  rebuildStands,
  rebuildTold,
  toldPractice,
} from "./line";
import { tellStackMain } from "./rebuild";
import { type StackDisposition, stackPracticeKey, stackStands } from "./stackPractice";
import { stackRefsStand } from "./stackReplay";
import { BATCH_WORDS } from "./words";

/** Where a practice combine keeps the default branch it read and the version it wrote. */
const PRACTICE_BASE_REF = "refs/infinitary/practice/base";
const PRACTICE_HEAD_REF = "refs/infinitary/practice/head";

export type PracticeLineState = "fits" | "rebuilding" | "waiting-repair";

export type BatchPracticeSnapshot = {
  /** The open batch head practiced against, or null when practiced against the default branch alone. */
  onto: string | null;
  /** Whether practice ran against a verified held batch snapshot (never mixing waiting work into it). */
  held: boolean;
  entries: {
    taskId: string;
    head: string;
    state: PracticeLineState;
    ahead?: string;
  }[];
};

export type PracticeOwner = {
  options: Pick<
    BatchesOptions,
    | "stackReplay"
    | "combine"
    | "forgeFor"
    | "live"
    | "merged"
    | "mergedBase"
    | "now"
    | "rebuild"
    | "taskNote"
    | "unmergedBase"
  >;
  approved?: BatchesOptions["approved"];
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  stillAt: (repo: RepoView) => boolean;
  /** Tell a change's crewmate to rebuild on the open batch's version (`BatchRebuilds.tellRebuild`). */
  tellOpen: (repoId: string, change: BatchChange, reason: string) => void;
  /** Notify listeners when a project's waiting-line practice reading changed. */
  onPracticed?: (repoId: string) => void;
};

/**
 * A change rebuilt while it waits (docs/forge.md, "A change rebuilt while it
 * waits"): while approved changes wait in line, each pass practices the next
 * batch's combine at home - the same combine, onto the open batch's version
 * or the default branch, with the whole line in the order the next batch
 * takes it - and the combine itself pushes or checks nothing. Each change
 * it leaves out for a clash has its crewmate told once to rebuild it now: on
 * the default branch for a clash with it while no batch is open, on the open
 * batch's version for a clash with
 * that batch, and otherwise on the practice version just ahead of it, which
 * the app publishes only then, under a ref that is no branch
 * (`PRACTICE_REF_PREFIX`), and deletes once no told rebuild names it.
 */
export class BatchPractice {
  /**
   * Cached only in memory: practice repeats after a restart, a changed batch input
   * or a different carrier-ref reading, not for rebuild instructions it just sent.
   */
  private readonly practiced = new Map<string, string>();

  private readonly stacks = new Map<
    string,
    { key: string; outcomes: Map<string, StackDisposition> }
  >();

  private readonly snapshots = new Map<string, BatchPracticeSnapshot>();

  snapshot(repoId: string, record: BatchRecord): BatchPracticeSnapshot | undefined {
    const kept = this.snapshots.get(repoId);
    if (!kept) return undefined;
    const open = record.open?.members.length ? record.open : undefined;
    if (open?.stale) return undefined;
    if ((open?.head ?? null) !== kept.onto) return undefined;
    if (Boolean(open?.hold) !== kept.held) return undefined;
    return kept;
  }

  private key(repo: RepoView, record: BatchRecord): string {
    return JSON.stringify([
      repo.path,
      repo.origin,
      stackPracticeKey(
        record,
        (child, parent) => this.host.options.stackReplay?.(repo, child, parent),
        (c) => !this.host.approved || this.host.approved(c.taskId, c.head, repo) === true,
        (taskId) => this.host.options.merged?.(taskId),
      ),
    ]);
  }

  private stack(repo: RepoView, key: string, child: string) {
    const prior = this.stacks.get(repo.id);
    return prior?.key === key ? prior.outcomes.get(child) : undefined;
  }

  constructor(private readonly host: PracticeOwner) {}

  private readonly stackProbes = new Map<string, string>();

  /** The idle sweep reads a decision, never Git. Only a new input schedules an unresolved practice. */
  stackDisposition(
    repo: RepoView,
    taskId: string,
    childHead: string,
    parentId: string,
    parentHead: string,
    serialize: (job: () => Promise<void>) => Promise<void>,
  ): StackDisposition {
    if (!this.host.options.stackReplay || !this.host.approved) return "recover";
    const record = this.host.record(repo.id);
    const entries = [...(record.open?.members ?? []), ...record.line];
    const child = entries.find((c) => c.taskId === taskId && c.head === childHead);
    if (
      !child?.admission?.parent ||
      child.after !== parentId ||
      declarationsOf(record, child).length > 0 ||
      child.onBatch ||
      child.fork ||
      child.heldBase
    )
      return "recover";
    const parent = entries.find((c) => c.taskId === parentId && c.head === parentHead);
    if (!parent) return "wait";
    if (!this.host.options.stackReplay(repo, child, parent)) return "recover";
    if (
      !record.open?.stale &&
      record.open?.members.some(
        (c) => c.taskId === taskId && c.head === childHead && c.appliedParent === parentHead,
      ) &&
      stackStands(
        { approved: this.host.approved, stackReplay: this.host.options.stackReplay },
        repo,
        record.open.members,
      )
    )
      return "carry";
    if (
      record.open?.stale ||
      (record.open?.hold &&
        (record.open.hold.head !== record.open.head ||
          !record.open.members.every((m) => this.host.approved?.(m.taskId, m.head, repo) === true)))
    )
      return "wait";
    const key = this.key(repo, record);
    const outcome = this.stack(repo, key, taskId);
    if (outcome) return outcome;
    if (this.stackProbes.get(repo.id) === `checked:${key}`) return "recover";
    if (this.stackProbes.get(repo.id) !== key) {
      this.stackProbes.set(repo.id, key);
      void serialize(async () => {
        if (this.key(repo, this.host.record(repo.id)) === key) await this.run(repo);
      })
        .then(() => {
          if (this.stackProbes.get(repo.id) === key)
            this.stackProbes.set(repo.id, `checked:${key}`);
        })
        .catch((caught: unknown) =>
          console.warn("[batches] checking a stack:", gitFailure(caught)),
        );
    }
    return "wait";
  }

  /** The parent landed separately: practice and assembly share the durable one-tell for this child version. */
  tellStackMain(
    repo: RepoView,
    change: BatchChange,
    reason: string,
    target: { branch: string; head: string },
  ): void {
    if (this.host.stillAt(repo) && this.host.approved?.(change.taskId, change.head, repo) === true)
      tellStackMain(this.host, repo.id, this.host.record(repo.id), change, reason, target);
  }

  async run(repo: RepoView): Promise<void> {
    await this.deleteUnnamed(repo);
    const record = this.host.record(repo.id);
    const open = record.open?.members.length ? record.open : undefined;
    // A stale batch is waiting to recombine. A held batch's verified snapshot is permitted for
    // provisional next-batch practice (pinned choice), never for admission to the held repair.
    if (!this.host.options.rebuild || open?.stale) return;
    if (open?.hold) {
      if (open.hold.head !== open.head) return;
      if (
        this.host.approved &&
        !open.members.every((m) => this.host.approved?.(m.taskId, m.head, repo) === true)
      )
        return;
    }
    const closed = (taskId: string) =>
      open?.members.some((m) => m.taskId === taskId) || !this.host.options.live(taskId);
    // The line as the next batch takes it once the open batch is done; a declared fix is the
    // held batch's own, and a clashing version whose rebuild stands goes in no batch.
    const line = carried({ ...record, open: undefined }, "none", closed).filter(
      (change) => declarationsOf(record, change).length === 0,
    );
    if (line.length === 0) {
      if (this.snapshots.delete(repo.id)) this.host.onPracticed?.(repo.id);
      return;
    }
    const forge = this.host.options.forgeFor(repo);
    const defaultBranch = await resolvedWorkBranch(repo.workingBranch, () => forge.defaultBranch());
    const remote = repo.origin ? { remote: repo.origin } : {};
    const main = await fetchDefault({
      repoDir: repo.path,
      defaultBranch,
      ref: PRACTICE_BASE_REF,
      ...remote,
    });
    const onto = open?.head ?? main;
    // The open batch's version may be missing from this clone, as tryLine finds: nothing to practice on.
    if (!(await readable(repo.path, onto))) return;
    let stackKey = this.key(repo, record);
    const currentKey = () => this.key(repo, this.host.record(repo.id));
    const stands = () => this.host.stillAt(repo) && currentKey() === stackKey;
    const refs = [...(open?.members ?? []), ...line];
    const lastStack = refs.findLastIndex(
      (c) =>
        c.admission?.parent &&
        refs.some((p) => p.taskId === c.after && p.head !== c.admission?.base),
    );
    // A force-push outside the app changes no task row; the normal batch pass refreshes this input, not the idle sweep.
    const refsCurrent =
      lastStack < 0 ||
      (await stackRefsStand(repo.path, repo.origin ?? "origin", refs.slice(0, lastStack + 1)));
    const key = () => JSON.stringify([main, onto, stackKey, refsCurrent]);
    if (this.practiced.get(repo.id) === key()) return;
    const inOpen = (taskId: string) =>
      open?.members.find((member) => member.taskId === taskId)?.head;
    const { merged } = this.host.options;
    const mergedWith = (taskId: string) =>
      inOpen(taskId) ??
      record.receipts.find((entry) => entry.taskId === taskId)?.head ??
      merged?.(taskId);
    const result = await (this.host.options.combine ?? combineChanges)({
      repoDir: repo.path,
      defaultBranch,
      ...remote,
      changes: line,
      priorMembers: open?.members,
      defaultTip: main,
      stackReplay: (child, parent) => this.host.options.stackReplay?.(repo, child, parent),
      at: this.host.options.now(),
      onto,
      ...(record.ways ? { mergeCommits: record.ways.merge } : {}),
      keep: PRACTICE_HEAD_REF,
      merged: mergedWith,
      ...(this.host.options.unmergedBase ? { unmergedBase: this.host.options.unmergedBase } : {}),
      ...(this.host.options.mergedBase ? { mergedBase: this.host.options.mergedBase } : {}),
      mergedWith,
    });
    if (!stands()) return;
    const prefix = [...(open?.members ?? []), ...result.members];
    if (
      prefix.some((c) => c.appliedParent) &&
      (!this.host.approved ||
        !stackStands(
          { approved: this.host.approved, stackReplay: this.host.options.stackReplay },
          repo,
          prefix,
        ))
    )
      return;
    const outcomes = new Map<string, StackDisposition>();
    for (const c of line) {
      if (!c.admission?.parent) continue;
      outcomes.set(
        c.taskId,
        result.members.some((m) => m.taskId === c.taskId && m.appliedParent)
          ? "carry"
          : refsCurrent && result.waiting?.some((w) => w.taskId === c.taskId)
            ? "wait"
            : "recover",
      );
    }
    const baseMerged = (taskId: string) => !inOpen(taskId) && merged?.(taskId) !== undefined;
    const openMembers = (open?.members ?? []).map(({ taskId, head, title }) => ({
      taskId,
      head,
      title,
    }));
    // The changes still to be rebuilt ahead of each one, in line order.
    const clashing: BatchChange[] = [];
    const snapshotEntries: BatchPracticeSnapshot["entries"] = [];
    for (const [index, change] of line.entries()) {
      if (result.members.some((m) => m.taskId === change.taskId && m.head === change.head)) {
        snapshotEntries.push({ taskId: change.taskId, head: change.head, state: "fits" });
        continue;
      }
      if (result.waiting?.some((w) => w.taskId === change.taskId && w.head === change.head))
        continue;
      const left = result.leftOut.find((entry) => entry.change.taskId === change.taskId);
      if (left?.stackMain) {
        if (!stands()) return;
        this.tellStackMain(repo, change, left.reason, left.stackMain);
        stackKey = currentKey();
      }
      if (!left?.clash) continue;
      // A stacked change and a part built on another's version keep their own place, until
      // that part merged: then it is a change of its own (INF-6854).
      if (!left.stackFrom && (change.after ? !baseMerged(change.after) : change.base)) continue;
      // The rebuild owner alone can supply a usable target for an intervening clash.
      if (left.stackFrom) outcomes.set(change.taskId, "wait");
      const earlier = [...clashing];
      clashing.push(change);
      const current = this.host.record(repo.id);
      if (rebuildTold(current, change) || rebuildStands(current, change)) {
        snapshotEntries.push({
          taskId: change.taskId,
          head: change.head,
          state: "rebuilding",
          ...(left.ahead ? { ahead: left.ahead } : {}),
        });
        continue;
      }
      // Tried as the combine carries it: a part whose base merged, as its own difference from it.
      const from =
        left.stackFrom ??
        (change.after
          ? await mergedBaseIn(repo.path, change.head, merged?.(change.after))
          : undefined);
      // A change that no longer combines with the default branch alone, with no batch to build
      // on, is brought up to date with it: no version carrying the changes ahead is needed.
      const mainClash =
        !left.stackFrom &&
        !open &&
        !change.onBatch &&
        (await versionsClash(repo.path, main, change.head, from));
      const ahead = mainClash
        ? []
        : result.members.filter((member) =>
            line.slice(0, index).some((entry) => entry.taskId === member.taskId),
          );
      const carries = [
        ...openMembers,
        ...ahead.map(({ taskId, head, title }) => ({ taskId, head, title })),
      ];
      const members = carries.map(({ taskId, head }) => ({ taskId, head }));
      if (practiceTold(current, change, members)) {
        if (left.stackFrom) outcomes.set(change.taskId, "rebuild");
        snapshotEntries.push({
          taskId: change.taskId,
          head: change.head,
          state: "rebuilding",
          ...(left.ahead ? { ahead: left.ahead } : {}),
        });
        continue;
      }
      // A change that also clashes with an earlier one still to be rebuilt waits for that
      // rebuild, so its crewmate rebuilds once, on a version that carries both.
      let waitsOnEarlier: BatchChange | undefined;
      for (const before of mainClash ? [] : earlier)
        if (await versionsClash(repo.path, before.head, change.head, from)) {
          waitsOnEarlier = before;
          break;
        }
      if (waitsOnEarlier) {
        snapshotEntries.push({
          taskId: change.taskId,
          head: change.head,
          state: "waiting-repair",
          ahead: waitsOnEarlier.taskId,
        });
        continue;
      }
      if (!stands()) return;
      // Revalidate exact approvals for this change and every carried member before publishing or waking.
      if (
        this.host.approved &&
        (this.host.approved(change.taskId, change.head, repo) !== true ||
          !carries.every((m) => this.host.approved?.(m.taskId, m.head, repo) === true))
      )
        return;
      const on = ahead.at(-1)?.commit ?? onto;
      if (open && !open.hold && on === open.head) {
        this.host.tellOpen(repo.id, change, LEFT_OUT_WORDS.clashesBatch);
        stackKey = currentKey();
        if (left.stackFrom) outcomes.set(change.taskId, "rebuild");
        snapshotEntries.push({
          taskId: change.taskId,
          head: change.head,
          state: "rebuilding",
          ...(left.ahead ? { ahead: left.ahead } : {}),
        });
        continue;
      }
      let reason = mainClash ? LEFT_OUT_WORDS.conflict : left.reason;
      if (!mainClash && left.ahead)
        reason = LEFT_OUT_WORDS.aheadInLine(
          ahead.find((m) => m.taskId === left.ahead)?.title ?? "",
        );
      // A rebuilt version's batch reason names no change ahead: name the first one it clashes
      // with, skipping each it carries at that change's version, whose copy is already in it, so
      // git would read the two as clashing over lines the crewmate already resolved. With none,
      // the batch reason stands.
      else if (!mainClash)
        for (const member of ahead) {
          const inVersion = change.onBatch?.members.some(
            (built) => built.taskId === member.taskId && built.head === member.head,
          );
          if (!inVersion && (await versionsClash(repo.path, member.head, change.head, from))) {
            reason = LEFT_OUT_WORDS.aheadInLine(member.title);
            break;
          }
        }
      if (!stands()) return;
      let branch = defaultBranch;
      if (members.length) {
        branch = `${PRACTICE_REF_PREFIX}${randomBytes(4).toString("hex")}`;
        // Kept to delete before the push, so a push that never comes back is still deleted.
        const latest = this.host.record(repo.id);
        this.host.save(repo.id, {
          ...latest,
          practiced: [...(latest.practiced ?? []), branch],
        });
        // A host that refuses such a ref tells nothing: the change is left out as the batch forms.
        const pushed = await pushRef({ repoDir: repo.path, ref: branch, head: on, ...remote }).then(
          () => true,
          () => false,
        );
        if (!pushed) continue;
        if (!stands()) return;
      }
      const told = toldPractice(
        this.host.record(repo.id),
        change,
        { on, branch, members },
        this.host.options.now(),
      );
      this.host.save(repo.id, told.record);
      stackKey = currentKey();
      if (left.stackFrom) outcomes.set(change.taskId, "rebuild");
      snapshotEntries.push({
        taskId: change.taskId,
        head: change.head,
        state: "rebuilding",
        ...(left.ahead ? { ahead: left.ahead } : {}),
      });
      this.host.options.taskNote(
        change.taskId,
        members.length
          ? BATCH_WORDS.rebuildWaiting(reason, on)
          : BATCH_WORDS.rebuildMain(reason, on),
      );
      this.host.options.rebuild?.({
        change,
        reason,
        told: told.told,
        ...(open ? { open } : {}),
        carries: carries.map(({ taskId, title }) => ({ taskId, title })),
      });
    }
    this.practiced.set(repo.id, key());
    this.stacks.set(repo.id, { key: stackKey, outcomes });
    const nextSnapshot: BatchPracticeSnapshot = {
      onto: open?.head ?? null,
      held: Boolean(open?.hold),
      entries: snapshotEntries,
    };
    const priorSnapshot = this.snapshots.get(repo.id);
    if (JSON.stringify(priorSnapshot) !== JSON.stringify(nextSnapshot)) {
      this.snapshots.set(repo.id, nextSnapshot);
      this.host.onPracticed?.(repo.id);
    }
  }

  /** Delete each published practice version no told rebuild names any more. */
  private async deleteUnnamed(repo: RepoView): Promise<void> {
    const record = this.host.record(repo.id);
    const named = new Set((record.rebuilds ?? []).map((told) => told.branch));
    const unnamed = (record.practiced ?? []).filter((ref) => !named.has(ref));
    if (unnamed.length === 0) return;
    const remote = repo.origin ? { remote: repo.origin } : {};
    const deleted: string[] = [];
    for (const ref of unnamed)
      await deleteRef({ repoDir: repo.path, ref, ...remote }).then(
        () => deleted.push(ref),
        // The host cannot be reached now: the next pass tries again.
        () => {},
      );
    if (deleted.length === 0) return;
    const now = this.host.record(repo.id);
    const practiced = (now.practiced ?? []).filter((branch) => !deleted.includes(branch));
    const { practiced: _practiced, ...rest } = now;
    this.host.save(repo.id, practiced.length ? { ...rest, practiced } : rest);
  }
}
