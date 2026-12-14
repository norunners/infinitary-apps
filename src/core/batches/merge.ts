import {
  type BatchMember,
  type BatchRecord,
  creditTrailer,
  type MergeWays,
  mergeWayFor,
  type OpenBatch,
  WORDS_WAIT_MS,
  withCredit,
} from "@shared/batches";
import type { Said } from "@shared/i18n/said";
import type { RepoView } from "@shared/repos";
import { resolvedWorkBranch } from "@shared/workingBranch";
import {
  type Forge,
  ForgeAllowanceSpent,
  type ForgeChange,
  ForgeError,
  ForgeMergeUnconfirmed,
  ForgeWriteError,
  isTransientForgeFailure,
} from "../forge";
import type { BatchesOptions } from "./batches";
import { landedCommits, missingCredit } from "./combine";
import { batchList } from "./description";
import {
  abandoned,
  declarationsOf,
  hold,
  merged,
  rebuildStands,
  reopened,
  unfixed,
  withdraw,
} from "./line";
import { stackReady } from "./stackPractice";
import { BATCH_WORDS } from "./words";

/**
 * The end of a batch (docs/forge.md, "Batches of your own"): the merge sent at
 * its version, one whose outcome the host did not confirm, a merge still
 * running replaced on a new pull request, a pull request closed and read back
 * (Try again on that wait, and Stop), the receipts once it merged, and a batch
 * every member left. `Batches` owns the record and its passes; these are the
 * steps it hands over.
 */
export type MergeOwner = {
  options: BatchesOptions;
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  label: (repo: RepoView, open: OpenBatch) => string;
  atBatchAddress: (repo: RepoView, open: OpenBatch) => boolean;
  recombine: (repo: RepoView, record: BatchRecord, join: "none" | "line") => Promise<BatchRecord>;
  withCurrentApprovals: (repo: RepoView, record: BatchRecord) => BatchRecord;
  title: (members: readonly BatchMember[]) => string;
  settleTold: (record: BatchRecord, branch: string) => void;
  toldOn: (record: BatchRecord, branch: string) => string[];
};

export class BatchMerges {
  constructor(private readonly host: MergeOwner) {}

  /**
   * A merge sent at this version whose outcome the host did not confirm,
   * the pull request still open: never sent again. The host's merge queue
   * holding it reads as queued; the host's own word that the merge failed,
   * or no word at all, holds the batch with nothing sent until Try again;
   * a merge the host still reports as running waits, shown from the first
   * such reading with Try again (`mergeWait`). A batch whose changes left,
   * or whose words changed, while that merge runs moves to a new pull
   * request as Try again does, or keeps waiting where the host did not
   * close it, since its merge could take a new version whose checks never ran.
   */
  async settleUnconfirmed(
    repo: RepoView,
    record: BatchRecord,
    forge: Forge,
    open: OpenBatch,
  ): Promise<BatchRecord> {
    const { unconfirmed, ...rest } = open;
    const number = open.number as number;
    if (forge.inHostQueue && (await forge.inHostQueue(number))) {
      const next = this.host.save(repo.id, { ...record, open: { ...rest, queued: open.head } });
      this.host.options.note(
        BATCH_WORDS.queued(repo.name, this.host.label(repo, open), forge.place),
      );
      return next;
    }
    const task = unconfirmed?.mergeTask;
    const refused =
      task && forge.mergeTaskRefused ? await forge.mergeTaskRefused(number, task) : !task;
    // The host's own merge is still running: the next pass reads it again. From the first
    // such reading Settings shows the wait with Try again, and the feed says it once, since a
    // host can read a merge that never ends as running too.
    if (!refused) {
      if (open.stale || open.members.length === 0) {
        await this.replaceWaited(repo, record);
        const now = this.host.record(repo.id);
        if (now.open?.branch !== open.branch) return now;
      }
      if (unconfirmed?.pending !== undefined) return record;
      const waiting = this.host.save(repo.id, {
        ...record,
        open: {
          ...open,
          unconfirmed: { head: open.head, ...unconfirmed, pending: this.host.options.now() },
        },
      });
      this.host.options.note(
        BATCH_WORDS.mergeRunning(repo.name, this.host.label(repo, open), forge.place),
      );
      return waiting;
    }
    const place = forge.place ?? BATCH_WORDS.host;
    const detail = task ? BATCH_WORDS.notMerged(place) : BATCH_WORDS.unconfirmed(place);
    const held = hold(
      { ...record, open: rest },
      { at: this.host.options.now(), head: open.head, reason: "merge-way", checks: [], detail },
    );
    this.host.save(repo.id, held.record);
    if (held.fresh)
      this.host.options.note(
        task
          ? BATCH_WORDS.refused(repo.name, this.host.label(repo, open), detail)
          : BATCH_WORDS.unanswered(repo.name, this.host.label(repo, open), forge.place),
      );
    return held.record;
  }

  /**
   * Try again, or a pass whose batch's changes left or changed, on a merge
   * the host still reads as running (`mergeWait`): that merge may still
   * finish, and a host whose merge names no version would merge whatever its
   * branch holds then, so no new version goes on its pull request. The pull
   * request is closed first and read again; once it reads closed, it is kept
   * as closed, its branch goes and its changes combine with the line on a
   * new branch and pull request, or alone while new batches are paused. A close the host refused or did not take keeps
   * the wait and answers so; a merge that finished meanwhile is recorded as
   * merged. Answers the refusal, or nothing once the new batch is combined.
   */
  async replaceWaited(repo: RepoView, record: BatchRecord): Promise<string | Said | undefined> {
    const open = record.open as OpenBatch;
    const closed = await this.closeAndReadBack(repo, record, (at) => reopened(record, at));
    if (closed === "ended") return BATCH_WORDS.ended;
    if (closed === "still-open")
      return BATCH_WORDS.stillOpen(
        this.host.label(repo, open),
        this.host.options.forgeFor(repo).place,
      );
    if (!closed.paused) {
      await this.host.recombine(repo, closed, "line");
      return undefined;
    }
    // While the captain paused new batches, the waited batch's own changes go up again and
    // the rest of the line keeps waiting behind whatever of them the combine left out.
    // The line is saved without the rest first, so whatever the combine saves or throws,
    // the rest goes back exactly once.
    const waiting = new Set(record.line);
    const own = closed.line.filter((change) => !waiting.has(change));
    try {
      await this.host.recombine(repo, this.host.save(repo.id, { ...closed, line: own }), "line");
    } finally {
      const after = this.host.record(repo.id);
      this.host.save(repo.id, { ...after, line: [...after.line, ...record.line] });
    }
    return undefined;
  }

  /**
   * Close the open batch's pull request where the project lives and read it back, for Try
   * again on a merge still running (`replaceWaited`) and the captain's Stop (`control`).
   * Once it reads closed, its branch goes and `after` saves the record without it, which is
   * answered. A pull request that merged meanwhile is followed as merged, and one gone from
   * this batch's address answers `ended`; a close the host refused or did not take keeps the
   * batch and answers `still-open`.
   */
  async closeAndReadBack(
    repo: RepoView,
    record: BatchRecord,
    after: (at: number) => BatchRecord,
  ): Promise<BatchRecord | "ended" | "still-open"> {
    const forge = this.host.options.forgeFor(repo);
    const open = record.open as OpenBatch;
    const number = open.number as number;
    if (!forge.pull) return "ended";
    // A refused or failed close is answered by the reading below: the pull request
    // says what became of it and of its merge.
    await forge
      .close({ number, branch: open.branch, headSha: open.head, url: open.url ?? null })
      .catch(() => {});
    const pull = await forge.pull(number);
    if (
      !this.host.atBatchAddress(repo, open) ||
      pull.number !== number ||
      (pull.branch && pull.branch !== open.branch)
    )
      return "ended";
    if (pull.merged) {
      if (pull.headSha === open.head)
        await this.finish(repo, record, forge, pull.mergedSha, pull.headSha);
      return "ended";
    }
    if (pull.state !== "closed") return "still-open";
    await forge.deleteBranch?.(open.branch).catch(() => {});
    const saved = this.host.save(repo.id, after(this.host.options.now()));
    this.host.settleTold(saved, open.branch);
    return saved;
  }

  /** Merge at the batch's version, keeping one commit per change. */
  async merge(
    repo: RepoView,
    followed: BatchRecord,
    forge: Forge,
    change: ForgeChange,
  ): Promise<BatchRecord> {
    // Every save below spreads `open`, so the waits for words stay off it once no member is
    // held; only waitForWords, which reads them from `record`, writes them back.
    const { waits, ...open } = followed.open as OpenBatch;
    const ways = await this.ways(repo, forge);
    // The read keeps the allowed merges on the saved record; this pass's copy carries them too.
    let record = ways ? { ...followed, ways } : followed;
    const way = ways
      ? mergeWayFor(
          ways,
          open.members.length,
          open.members.some((member) => member.fork !== undefined),
        )
      : undefined;
    // An outside pull request goes in only as a merge commit: once the project stops allowing
    // one, the combine leaves it out and its kept approval merges it alone, while the rest go on.
    if (!way && ways && !ways.merge && open.members.some((member) => member.fork !== undefined))
      return this.host.recombine(repo, this.host.save(repo.id, record), "none");
    if (!way) {
      const held = hold(record, {
        at: this.host.options.now(),
        head: open.head,
        reason: "merge-way",
        checks: [],
      });
      if (held.fresh) {
        this.host.save(repo.id, held.record);
        this.host.options.note(BATCH_WORDS.noWay(repo.name, this.host.label(repo, open)));
      }
      return held.record;
    }
    // The last look: every member is still approved at the version the batch carries.
    if (
      !(await stackReady(this.host.options, repo, open.members)) ||
      open.members.some(
        (member) => this.host.options.approved(member.taskId, member.head, repo) !== true,
      )
    )
      return this.host.recombine(
        repo,
        this.host.save(repo.id, this.host.withCurrentApprovals(repo, record)),
        "none",
      );
    // ...and no member's crewmate still owes an answer to the captain's newer words.
    const held = open.members.filter(
      (member) => this.host.options.guidanceHolds?.(member.taskId, member.head, repo) === true,
    );
    if (held.length) return this.waitForWords(repo, record, held);
    if (waits) record = this.host.save(repo.id, { ...record, open });
    const only = open.members.length === 1 ? (open.members[0] as BatchMember) : undefined;
    let sha: string | undefined;
    let mergedHead: string | undefined;
    try {
      if (!this.host.atBatchAddress(repo, open)) return record;
      const answer = await forge.putIn(
        {
          ...change,
          title: only ? only.title : this.host.title(open.members),
          ...(only?.squashSubject ? { squashSubject: only.squashSubject } : {}),
          // A squash lets the host pick the author, so its words credit every person.
          squashMessage: only
            ? withCredit(only.body, creditTrailer(only.credit, true))
            : batchList(open.members),
        },
        open.head,
        way,
      );
      if (answer?.queued) {
        // The branch's own merge queue took it: the host merges or removes it, and the passes read which.
        const { hold: _hold, ...waiting } = open;
        const next = this.host.save(repo.id, {
          ...record,
          open: { ...waiting, queued: open.head },
        });
        this.host.options.note(
          BATCH_WORDS.queued(repo.name, this.host.label(repo, open), forge.place),
        );
        return next;
      }
      sha = answer?.sha;
      mergedHead = answer?.mergedHead;
    } catch (caught) {
      // An unbound post-write response is not a refusal, even on a version-holding host.
      const unbound = caught instanceof ForgeWriteError && caught.outcome === "uncertain";
      if (
        unbound ||
        (forge.mergeNamesNoVersion &&
          caught instanceof ForgeError &&
          !caught.beforeSend &&
          !(caught instanceof ForgeAllowanceSpent) &&
          isTransientForgeFailure(caught))
      ) {
        const { hold: _hold, ...waiting } = open;
        return this.host.save(repo.id, {
          ...record,
          open: {
            ...waiting,
            unconfirmed: {
              head: open.head,
              ...(unbound
                ? {
                    result: {
                      members: open.members,
                      ...(way === "squash" ? { squash: true as const } : {}),
                    },
                  }
                : {}),
              ...(caught instanceof ForgeMergeUnconfirmed && caught.mergeTask
                ? { mergeTask: caught.mergeTask }
                : {}),
            },
          },
        });
      }
      if (!(caught instanceof ForgeError) || caught.failure !== "refused") throw caught;
      // The host's verdict on the merge itself: held with its own words, never sent again.
      const held = hold(record, {
        at: this.host.options.now(),
        head: open.head,
        reason: "merge-way",
        checks: [],
        detail: caught.message,
      });
      if (held.fresh) {
        this.host.save(repo.id, held.record);
        this.host.options.note(
          BATCH_WORDS.refused(repo.name, this.host.label(repo, open), caught.message),
        );
      }
      return held.record;
    }
    // Persist the successful answer before either confirmation or receipt preparation can fail.
    const waiting = this.host.save(repo.id, {
      ...record,
      open: {
        ...open,
        unconfirmed: {
          head: open.head,
          result: {
            members: open.members,
            ...(sha ? { sha } : {}),
            ...(mergedHead !== undefined ? { head: mergedHead } : {}),
            ...(way === "squash" ? { squash: true } : {}),
          },
        },
      },
    });
    if (mergedHead === open.head)
      return this.finish(repo, waiting, forge, sha, mergedHead, way === "squash" ? sha : undefined);
    if (mergedHead !== undefined || !forge.pull || open.number === undefined) return waiting;
    const delivered = await forge.pull(open.number);
    if (
      !this.host.atBatchAddress(repo, open) ||
      delivered.number !== open.number ||
      (delivered.branch && delivered.branch !== open.branch) ||
      !delivered.merged
    )
      return waiting;
    return this.finish(
      repo,
      waiting,
      forge,
      delivered.mergedSha,
      delivered.headSha,
      way === "squash" ? delivered.mergedSha : undefined,
    );
  }

  /**
   * The batch is ready to merge, and `held` are its members whose crewmates have not yet
   * answered the captain's newer words (docs/forge.md, "Words to a change's crewmate"): nothing
   * is sent, the batch keeps its version and records since when each waits, and the feed says
   * so once. A member still waiting `WORDS_WAIT_MS` after that leaves the batch, the captain's
   * answer on the plan (wait up to 30 minutes, then leave that change out), and the rest combine
   * again without it; its kept merge puts it back in line once its crewmate answers.
   */
  private async waitForWords(
    repo: RepoView,
    record: BatchRecord,
    held: readonly BatchMember[],
  ): Promise<BatchRecord> {
    const open = record.open as OpenBatch;
    const now = this.host.options.now();
    const waits = held.map((member) => ({
      taskId: member.taskId,
      since: open.waits?.find((wait) => wait.taskId === member.taskId)?.since ?? now,
    }));
    const overdue = waits.filter((wait) => now - wait.since >= WORDS_WAIT_MS);
    if (overdue.length) {
      let left: BatchRecord = { ...record, open: { ...open, waits: undefined } };
      for (const wait of overdue) left = withdraw(left, wait.taskId);
      const label = this.host.label(repo, open);
      for (const wait of overdue)
        this.host.options.note(
          BATCH_WORDS.leftForWords(
            repo.name,
            label,
            memberName(this.host.options, record, wait.taskId),
          ),
        );
      return this.host.recombine(repo, this.host.save(repo.id, left), "none");
    }
    if (JSON.stringify(waits) === JSON.stringify(open.waits)) return record;
    const saved = this.host.save(repo.id, { ...record, open: { ...open, waits } });
    const label = this.host.label(repo, open);
    for (const wait of waits)
      if (!open.waits?.some((before) => before.taskId === wait.taskId))
        this.host.options.note(
          BATCH_WORDS.waitsForWords(
            repo.name,
            label,
            memberName(this.host.options, record, wait.taskId),
          ),
        );
    return saved;
  }

  /** Resolve receipts and credit before saving completion or removing delivery evidence. */
  async finish(
    repo: RepoView,
    record: BatchRecord,
    forge: Forge,
    mergedSha: string | undefined,
    deliveredHead: string | undefined,
    squashed?: string,
  ): Promise<BatchRecord> {
    const open = record.open as OpenBatch;
    if (!this.host.atBatchAddress(repo, open) || !deliveredHead) return record;
    const result = open.unconfirmed?.head === open.head ? open.unconfirmed.result : undefined;
    const reports = [...(result?.reports ?? [])];
    if (
      result?.head &&
      result.sha &&
      !reports.some((report) => report.head === result.head && report.sha === result.sha)
    )
      reports.push({ head: result.head, sha: result.sha });
    if (deliveredHead !== open.head) {
      if (
        !result ||
        !mergedSha ||
        reports.some((report) => report.head === deliveredHead && report.sha === mergedSha)
      )
        return record;
      return this.host.save(repo.id, {
        ...record,
        open: {
          ...open,
          unconfirmed: {
            ...open.unconfirmed,
            head: open.head,
            result: {
              ...result,
              reports: [...(result.reports ?? []), { head: deliveredHead, sha: mergedSha }],
            },
          },
        },
      });
    }
    // A source-only reading can reuse an unknown-source endpoint, not relabel its raw report.
    const acceptedHead = mergedSha || !result?.sha ? deliveredHead : result?.head;
    // Replacing a report cannot make an earlier foreign endpoint eligible again.
    mergedSha ??= result?.sha;
    const foreign = reports.filter((report) => report.head !== open.head);
    if (foreign.length && (!mergedSha || foreign.some((report) => report.sha === mergedSha)))
      return record;
    const members = result?.members ?? open.members;
    const delivered = { ...open, members };
    squashed ??= result?.squash ? mergedSha : undefined;
    if (
      result?.head !== acceptedHead ||
      result?.sha !== mergedSha ||
      !result?.members ||
      open.hold ||
      open.passed ||
      open.unconfirmed?.pending !== undefined
    ) {
      record = this.host.save(repo.id, {
        ...record,
        open: {
          ...open,
          hold: undefined,
          passed: undefined,
          unconfirmed: {
            ...open.unconfirmed,
            head: open.head,
            pending: undefined,
            result: {
              ...result,
              head: acceptedHead,
              ...(mergedSha ? { sha: mergedSha } : {}),
              members,
              ...(squashed ? { squash: true as const } : {}),
              ...(reports.length ? { reports } : {}),
            },
          },
        },
      });
    }
    // Keep accepted delivery durable before a target-branch read can fail.
    const into = await resolvedWorkBranch(repo.workingBranch, () => forge.defaultBranch());
    const landed =
      squashed && members.length === 1
        ? new Map([[(members[0] as BatchMember).taskId, squashed]])
        : await (this.host.options.landed ?? landedCommits)({
            repoDir: repo.path,
            ...(repo.origin ? { remote: repo.origin } : {}),
            defaultBranch: into,
            members,
            ...(mergedSha ? { merged: mergedSha } : {}),
            ...(open.generated ? { generated: open.generated } : {}),
          });
    if (!this.host.atBatchAddress(repo, open)) return record;
    const lost = await (this.host.options.creditLost ?? missingCredit)({
      repoDir: repo.path,
      ...(repo.origin ? { remote: repo.origin } : {}),
      defaultBranch: into,
      members,
      landed,
      ...(mergedSha ? { merged: mergedSha } : {}),
    });
    if (!this.host.atBatchAddress(repo, open)) return record;
    const label = this.host.label(repo, open);
    const saved = this.host.save(
      repo.id,
      unfixed(
        merged({ ...record, open: delivered }, landed, this.host.options.now(), lost),
        open.members.flatMap((member) => declarationsOf(record, member)),
      ),
    );
    this.host.options.note(BATCH_WORDS.merged(repo.name, label, members.length));
    for (const member of members) {
      const people = lost.get(member.taskId);
      if (people?.length)
        this.host.options.note(
          BATCH_WORDS.creditMissing(
            repo.name,
            member.title,
            people.map((person) => person.name),
          ),
        );
    }
    for (const member of open.members) {
      // An outside pull request's commits went in as they were, so the host reads it merged.
      if (member.fork !== undefined) continue;
      if (member.number === undefined || !forge.closeWithNote) continue;
      // The change's own pull request carries commits the batch rewrote, so the host leaves it open.
      await forge
        .closeWithNote(
          { number: member.number, branch: member.branch, headSha: member.head, url: null },
          BATCH_WORDS.superseded(label, open.url ?? null),
        )
        .catch((caught: unknown) =>
          console.warn(`[batches] closing ${member.branch}'s pull request: ${String(caught)}`),
        );
    }
    await forge.deleteBranch?.(open.branch).catch(() => {});
    // A change left out of this batch whose crewmate was told to rebuild on it, and whose
    // rebuild does not stand since the batch merged without a change it was told about, reads
    // its place again: its left-out reason stands alone.
    this.host.options.settle([
      ...open.members.map((member) => member.taskId),
      ...this.host
        .toldOn(saved, open.branch)
        .filter(
          (taskId) =>
            !saved.leftOut.some((left) => left.taskId === taskId && rebuildStands(saved, left)),
        ),
    ]);
    return saved;
  }

  /** Every member was withdrawn: close the pull request and drop the branch. */
  async abandon(repo: RepoView, record: BatchRecord, forge: Forge): Promise<BatchRecord> {
    const open = record.open as OpenBatch;
    if (!this.host.atBatchAddress(repo, open)) return record;
    if (open.number !== undefined)
      await forge.close({
        number: open.number,
        branch: open.branch,
        headSha: open.head,
        url: open.url ?? null,
      });
    await forge.deleteBranch?.(open.branch).catch(() => {});
    const saved = this.host.save(repo.id, abandoned(record, this.host.options.now()));
    this.host.settleTold(saved, open.branch);
    return saved;
  }

  /** The merges the project allows, read now within a pass and kept for Settings. */
  private async ways(repo: RepoView, forge: Forge): Promise<MergeWays | undefined> {
    if (!forge.mergeWays) return undefined;
    const ways = await forge.mergeWays();
    const record = this.host.record(repo.id);
    if (JSON.stringify(record.ways) !== JSON.stringify(ways))
      this.host.save(repo.id, { ...record, ways });
    return ways;
  }
}

/** A member of the open batch as the batch's words name it: its task's key, else its title. */
export function memberName(
  options: Pick<BatchesOptions, "name">,
  record: BatchRecord,
  taskId: string,
): string {
  return (
    options.name?.(taskId) ??
    record.open?.members.find((member) => member.taskId === taskId)?.title ??
    taskId
  );
}
