import { createHash } from "node:crypto";
import {
  AFTER_MERGE_TITLE_PREFIX,
  type AfterMergeShown,
  type AfterMergeStep,
  afterMergeShapeRefusal,
  type FiledAfterMergeStep,
  type FirstmateAfterMergeStep,
} from "@shared/afterMerge";
import type { CaptainAllowance } from "@shared/captainAllowances";
import { renderFollowupBrief } from "../orchestrator/intentBrief";
import type { TaskRecord } from "../storage/taskRecords";
import { fileFirstmateSteps } from "./firstmateSteps";
import { captainMergeClick, mergedStoryRevision } from "./mergeClick";
import { TaskGraphRefusal } from "./taskGraph";
import { TaskService } from "./taskService";
import { keyOrId, type TaskWriter } from "./taskWriter";
import { liveWaitCycle } from "./waitCycles";

/**
 * The steps a change's story says follow its merge (`afterMerge`): what
 * refuses them, how the merge card draws them, and the tasks a merge files or
 * starts from them. Reached through `tasks.delivery`.
 */
export class AfterMergeSteps {
  constructor(
    private readonly writer: TaskWriter,
    private readonly tasks: TaskService,
    private readonly recordAllowance: (id: string, entry: CaptainAllowance) => void,
  ) {}

  /**
   * Why a story's after-merge steps cannot stand (INF-2796), read when the
   * story is prepared: a step's shape (`afterMergeShapeRefusal`), and each
   * task and project it names. An existing task the merge would start must
   * be open and not yet started: a running or closed task has nothing to
   * start. A step may not wait on its own origin, whose merge it follows,
   * and each task a step holds must wait on the origin now (`holdsRefusal`).
   */
  afterMergeRefusal(sourceId: string, steps: readonly AfterMergeStep[]): string | undefined {
    const held = new Set<string>();
    for (const [index, step] of steps.entries()) {
      const shape = afterMergeShapeRefusal(step, index);
      if (shape) return shape;
      const at = `afterMerge step ${index + 1}`;
      if (step.task) {
        const named = this.tasks.resolve(step.task);
        if (!named) return `${at} names no task "${step.task}".`;
        if (named.id === sourceId) return `${at} names this task itself.`;
        if (named.status !== "open" || named.startedAt !== null)
          return `${at} names ${keyOrId(named)}, which is ${named.status === "open" || named.status === "active" ? "already running" : "closed"}; only an unstarted open task can start at the merge.`;
        // Already set to start on its own, it could start before this merges.
        if (
          named.startPolicy === "when-ready" &&
          !this.tasks.graph.blockers(named.id).some((blocker) => blocker.id === sourceId)
        )
          return `${at} names ${keyOrId(named)}, which is already set to start on its own and could start before this merges.`;
      }
      if (step.project) {
        const project =
          this.tasks.projects.byKey(step.project) ?? this.tasks.projects.get(step.project);
        if (!project || project.archivedAt !== null)
          return `${at} names no project "${step.project}".`;
      }
      const placing = this.stepRepository(sourceId, step, at);
      if ("refused" in placing) return placing.refused;
      for (const ref of step.blockedBy ?? []) {
        const blocker = this.tasks.resolve(ref);
        if (!blocker) return `${at} waits for no task "${ref}".`;
        if (blocker.id === sourceId) return `${at} waits for this task, which it already follows.`;
        const named = step.task ? this.tasks.resolve(step.task) : undefined;
        if (named && this.waitCycle(blocker.id, named.id))
          return `${at} waits for ${keyOrId(blocker)}, which already waits for ${keyOrId(named)}; nothing could ever start.`;
      }
      const holding = this.holdsRefusal(sourceId, step, at, held);
      if (holding) return holding;
    }
    return undefined;
  }

  /**
   * Where a new step works (INF-4220): its project's repository it names,
   * else the origin's in the origin's project, else the step's project's
   * only one. A step filed in another project of several repositories must
   * name one, and is refused with their names, so nothing is guessed.
   */
  private stepRepository(
    sourceId: string,
    step: AfterMergeStep,
    at: string,
  ): { projectId: string; repoId: string | null } | { refused: string } {
    const source = this.tasks.get(sourceId);
    const named = step.project
      ? (this.tasks.projects.byKey(step.project) ?? this.tasks.projects.get(step.project))
      : undefined;
    const project =
      named && named.archivedAt === null
        ? named
        : source && this.tasks.projects.get(source.projectId);
    if (!project) return { projectId: source?.projectId ?? "", repoId: source?.repoId ?? null };
    const repositories = this.tasks.projects.repositoriesOf(project.id);
    const names = repositories.map((repository) => repository.name).join(", ");
    if (step.repository) {
      const wanted = step.repository.trim().toLowerCase();
      const found = repositories.find(
        (repository) =>
          repository.id === step.repository?.trim() || repository.name.toLowerCase() === wanted,
      );
      return found
        ? { projectId: project.id, repoId: found.id }
        : {
            refused: repositories.length
              ? `${at} names no repository "${step.repository}" in ${project.name}; its repositories are ${names}.`
              : `${at} names a repository, and ${project.name} holds none.`,
          };
    }
    if (source && project.id === source.projectId)
      return { projectId: project.id, repoId: source.repoId };
    if (repositories.length > 1)
      return {
        refused: `${at} is filed in ${project.name}, which holds several repositories (${names}): name the one it works in with repository.`,
      };
    return { projectId: project.id, repoId: repositories[0]?.id ?? null };
  }

  /**
   * Why a step's `holds` cannot stand (INF-3846 piece 4): each key must name
   * live work that waits on this task now, held by one step only, and never
   * the step's own task or work the step waits for, whose wait on the step
   * would close a cycle. Which waiters still need the rest is the
   * crewmate's judgment; the host checks only that the move can be made.
   */
  private holdsRefusal(
    sourceId: string,
    step: AfterMergeStep,
    at: string,
    held: Set<string>,
  ): string | undefined {
    const named = step.task ? this.tasks.resolve(step.task) : undefined;
    const waitsFor = new Set(
      (step.blockedBy ?? []).flatMap((ref) => this.tasks.resolve(ref)?.id ?? []),
    );
    for (const ref of step.holds ?? []) {
      const waiter = this.tasks.resolve(ref);
      if (!waiter) return `${at} holds no task "${ref}".`;
      if (waiter.id === sourceId) return `${at} holds this task itself.`;
      if (named && waiter.id === named.id) return `${at} holds its own task ${keyOrId(waiter)}.`;
      if (TaskService.isClosed(waiter))
        return `${at} holds ${keyOrId(waiter)}, which is closed and waits for nothing.`;
      if (!this.tasks.graph.blockers(waiter.id).some((blocker) => blocker.id === sourceId))
        return `${at} holds ${keyOrId(waiter)}, which does not wait for this task; only a task waiting for this task can keep waiting for the rest.`;
      if (held.has(waiter.id))
        return `${at} holds ${keyOrId(waiter)}, which another step already holds; one step carries each wait.`;
      const cycle =
        [...waitsFor].some((blocker) => this.waitCycle(blocker, waiter.id)) ||
        (named && this.waitCycle(named.id, waiter.id));
      if (cycle)
        return `${at} holds ${keyOrId(waiter)}, which the step already waits for, directly or through other tasks; nothing could ever start.`;
      held.add(waiter.id);
    }
    return undefined;
  }

  /** Whether `waiter` waiting for `blocker` would close a cycle, the test `insertLink` refuses. */
  private waitCycle(blocker: string, waiter: string): boolean {
    return (
      blocker === waiter ||
      !!this.tasks.graph.blocksReaches(waiter, blocker) ||
      !!liveWaitCycle(this.tasks, waiter, blocker, TaskService.blockerHoldsClose)
    );
  }

  /** The steps as the merge card draws them, each existing task and wait read now. */
  afterMergeShown(steps: readonly AfterMergeStep[]): AfterMergeShown[] {
    return steps.map((step): AfterMergeShown => {
      // A wait on work already closed holds nothing, so the card leaves it out.
      const waitsFor = (step.blockedBy ?? []).flatMap((ref) => {
        const blocker = this.tasks.resolve(ref);
        return blocker && TaskService.isClosed(blocker)
          ? []
          : [keyOrId(blocker ?? { id: ref, key: ref })];
      });
      const drawn = {
        ...(waitsFor.length ? { waitsFor } : {}),
        ...(step.uses?.trim() ? { uses: step.uses.trim() } : {}),
      };
      // The first mate's change in the app is its own row, never a Continue task, so it has no Continue title.
      if (step.doer === "firstmate")
        return {
          title: (step.title ?? "").trim(),
          ...(step.goal ? { goal: step.goal } : {}),
          doer: "firstmate",
        };
      const named = step.task ? this.tasks.resolve(step.task) : undefined;
      if (named)
        return {
          key: keyOrId(named),
          title: named.title,
          ...(named.goal ? { goal: named.goal } : {}),
          ...drawn,
        };
      return {
        title: `${AFTER_MERGE_TITLE_PREFIX}${(step.title ?? step.task ?? "").trim()}`,
        ...(step.goal ? { goal: step.goal } : {}),
        ...drawn,
      };
    });
  }

  /**
   * The after-merge steps of the story the merge carried (INF-2796): called
   * inside a merged close's transaction, beside the required actions. A new
   * step is filed once as a Continue task of its own, in the project it
   * names or the origin's; an existing task the step names is set to start
   * on its own, unless it started or closed since the card was shown, which
   * the answer says instead. Each step's `blockedBy` becomes `blocks` links
   * into its task, so it starts only once those merge. A story that declared
   * none does nothing, the same as before. A new step's id is derived from
   * the story's change, revision and the step's place, so a restart or a
   * second activation answers the task already filed. A first-mate step is
   * a task assigned to the first mate instead (`activateFirstmateSteps`).
   * `closedBy` is who settled the merge, which says whether a merge with no
   * kept approval was the captain's own click (`captainMergeClick`).
   */
  activateAfterMergeSteps(sourceId: string, closedBy?: string): FiledAfterMergeStep[] {
    const source = this.writer.mustGet(sourceId);
    const at = this.writer.now();
    const note = (taskId: string, text: string, why: string | undefined) =>
      this.writer.addEvent({
        taskId,
        at,
        actor: "host",
        kind: "note",
        text,
        data: { ...(why ? { why } : {}), originId: sourceId, afterMerge: true, news: true },
        ref: sourceId,
        feed: false,
      });
    const waitOn = (taskId: string, step: AfterMergeStep) => {
      for (const ref of step.blockedBy ?? []) {
        const blocker = this.tasks.resolve(ref);
        if (!blocker || blocker.id === taskId) continue;
        // Inside the merged close's transaction: a wait that closes a cycle
        // since the card was shown is skipped and noted, never thrown, so the
        // merge is still recorded.
        try {
          this.tasks.graph.insertLink(blocker.id, taskId, "blocks", "host", at);
        } catch (caught) {
          if (!(caught instanceof TaskGraphRefusal)) throw caught;
          note(
            taskId,
            `could not wait for "${blocker.title}" (${keyOrId(blocker)}) as its merge card listed: ${caught.message}`,
            undefined,
          );
        }
      }
    };
    // Each task the step holds keeps waiting, now for the step that does the
    // rest of the work (INF-3846 piece 4), before the close's sweep reads it:
    // it is never told to carry on at this merge. A move that would close a
    // cycle since the card was shown is skipped and noted on the waiter.
    const holdOn = (carrier: TaskRecord, step: AfterMergeStep) => {
      if (TaskService.isClosed(carrier)) return;
      for (const ref of step.holds ?? []) {
        const waiter = this.tasks.resolve(ref);
        if (!waiter || waiter.id === carrier.id || TaskService.isClosed(waiter)) continue;
        if (this.tasks.graph.carryWait(sourceId, waiter.id, carrier.id, "host", at)) continue;
        if (!this.tasks.graph.blockers(waiter.id).some((blocker) => blocker.id === sourceId))
          continue;
        note(
          waiter.id,
          `could not keep waiting for the rest of "${source.title}" (${keyOrId(source)}) in "${carrier.title}" (${keyOrId(carrier)}), as its merge card listed: the wait would close a cycle`,
          undefined,
        );
      }
    };
    // The captain's own click on the merge card allows what each step there
    // named it would use (INF-4574, the captain's yes to
    // merge_click_allows_listed_step): the yes is recorded on the task the
    // step starts. A merge the app made on its own records nothing.
    // Only steps read from the revision the clicked card showed: a yes never
    // covers words the captain did not see on that card.
    const clicked = captainMergeClick(source, closedBy);
    const seen = clicked !== undefined && clicked.revision === mergedStoryRevision(source);
    const allow = (taskId: string, step: AfterMergeStep) => {
      const covers = step.uses?.trim();
      if (!clicked || !seen || !covers) return;
      this.recordAllowance(taskId, {
        words: `Merge, on the merge card of "${source.title}" (${keyOrId(source)}), which listed this step`,
        covers,
        card: clicked.card,
        at,
      });
    };
    const listed = this.crewmateAfterMergeSteps(sourceId);
    // What the brief of a step the app files says about its merge's other steps.
    const stepName = (step: AfterMergeStep): string => {
      const named = step.task ? this.tasks.resolve(step.task) : undefined;
      if (named) return `${keyOrId(named)} "${named.title}"`;
      return `"${AFTER_MERGE_TITLE_PREFIX}${(step.title ?? step.task ?? "").trim()}"`;
    };
    return listed.map(({ id, step }): FiledAfterMergeStep => {
      const why = step.why?.trim();
      if (step.task) {
        const named = this.tasks.resolve(step.task);
        if (!named) return { key: step.task, title: step.task };
        const filed = { key: keyOrId(named), title: named.title };
        holdOn(named, step);
        // Started or closed since the card was shown, or on an earlier
        // activation of this merge: there is nothing left to start.
        if (named.status !== "open" || named.startedAt !== null) return filed;
        waitOn(named.id, step);
        allow(named.id, step);
        // The same link a filed step carries: the named task does the rest
        // of this work, so the message this task served covers it and its
        // brief reads this task's report and card (INF-3846 piece 4). Its line
        // says the merge did not file it, so its own origin stays its line's.
        this.tasks.graph.linkMergeStep(named.id, sourceId, at, false);
        if (named.startPolicy !== "when-ready") {
          this.writer.patch(named.id, { startPolicy: "when-ready", updatedAt: at });
          note(
            named.id,
            `set to start on its own when "${source.title}" (${keyOrId(source)}) merged, as its merge card listed${why ? `: ${why}` : ""}`,
            why,
          );
        }
        return filed;
      }
      const existing = this.tasks.get(id);
      if (existing) return { key: keyOrId(existing), title: existing.title };
      const goal = (step.goal ?? "").trim();
      // Checked when the story was prepared; a repository removed since
      // leaves the step in the origin's place.
      const placed = this.stepRepository(sourceId, step, "");
      const waitsFor = (step.blockedBy ?? []).flatMap((ref) => {
        const blocker = this.tasks.resolve(ref);
        return blocker ? [`${keyOrId(blocker)} "${blocker.title}"`] : [];
      });
      const record = this.tasks.create({
        id,
        kind: "work",
        title: `${AFTER_MERGE_TITLE_PREFIX}${(step.title ?? "").trim()}`,
        goal,
        // The posture is written at its start (`withDeliveryLine`), and the
        // origin's report and card reach it through the discovered-from link.
        prompt: renderFollowupBrief(
          {
            goal,
            why: why ?? "",
            filedBy: "its crewmate's merge card",
            originTitle: source.title,
            originKey: keyOrId(source),
            merged: {
              siblings: listed
                .filter((other) => other.id !== id)
                .map((other) => stepName(other.step)),
              waitsFor,
            },
          },
          undefined,
        ),
        ...("refused" in placed ? { repoId: source.repoId, projectId: source.projectId } : placed),
        // The app filed it, so the captain did not ask for its result
        // (INF-4574 change 2): the same typed mark the first mate's own work
        // carries. Its kind is still the classifier's to establish.
        shape: { kind: "unclear", kind_source: "none", internal_step: true },
        startPolicy: "when-ready",
        actor: "host",
        createdAt: at,
      });
      this.tasks.graph.linkMergeStep(record.id, sourceId, at, true);
      waitOn(record.id, step);
      holdOn(record, step);
      allow(record.id, step);
      note(
        record.id,
        `filed when "${source.title}" (${keyOrId(source)}) merged, as its merge card listed: ${why}`,
        why,
      );
      return { key: keyOrId(record), title: record.title };
    });
  }

  /** The tasks a merge filed from its story's after-merge steps, as the settled wake names them. */
  filedAfterMergeSteps(sourceId: string): FiledAfterMergeStep[] {
    return this.crewmateAfterMergeSteps(sourceId).flatMap(({ id, step }) => {
      const record = step.task ? this.tasks.resolve(step.task) : this.tasks.get(id);
      if (!record) return [];
      const closed = step.task && (record.status === "done" || record.status === "dropped");
      // The held tasks whose wait the merge moved onto this step.
      const holds = (step.holds ?? []).flatMap((ref) => {
        const waiter = this.tasks.resolve(ref);
        return waiter &&
          this.tasks.graph.blockers(waiter.id).some((blocker) => blocker.id === record.id)
          ? [keyOrId(waiter)]
          : [];
      });
      return [
        {
          key: keyOrId(record),
          title: record.title,
          ...(closed ? { skipped: "closed" } : {}),
          ...(holds.length ? { holds } : {}),
        },
      ];
    });
  }

  /**
   * The merged story's steps that are the first mate's change in the app
   * (finding 4 of INF-3060), as the merge's settled wake hands them to the
   * first mate: each by the key of the row the merge filed for it
   * (`activateFirstmateSteps`).
   */
  firstmateAfterMergeSteps(sourceId: string): FirstmateAfterMergeStep[] {
    return this.firstmateSteps(sourceId).map(({ id, step }) => {
      const row = this.tasks.get(id);
      return {
        title: (step.title ?? "").trim(),
        goal: (step.goal ?? "").trim(),
        ...(step.why?.trim() ? { why: step.why.trim() } : {}),
        ...(row?.delivery?.firstmateStep ? { key: keyOrId(row) } : {}),
      };
    });
  }

  /** Files the merged story's first-mate steps as tasks assigned to the first mate (`fileFirstmateSteps`). */
  activateFirstmateSteps(sourceId: string): void {
    fileFirstmateSteps(this.writer, this.tasks, sourceId, this.firstmateSteps(sourceId));
  }

  private firstmateSteps(
    sourceId: string,
  ): { id: string; index: number; revision: number; step: AfterMergeStep }[] {
    return this.afterMergeSteps(sourceId).filter(({ step }) => step.doer === "firstmate");
  }

  private crewmateAfterMergeSteps(sourceId: string): { id: string; step: AfterMergeStep }[] {
    return this.afterMergeSteps(sourceId).filter(({ step }) => step.doer !== "firstmate");
  }

  /** The merged story's after-merge steps, each with the id its filing takes. */
  private afterMergeSteps(
    sourceId: string,
  ): { id: string; index: number; revision: number; step: AfterMergeStep }[] {
    const record = this.tasks.get(sourceId);
    const ledger = record?.delivery?.presentation;
    const shown = record && mergedStoryRevision(record);
    const story =
      shown === undefined
        ? undefined
        : ledger?.revisions?.find((entry) => entry.revision === shown);
    if (!ledger || !story?.afterMerge?.length) return [];
    return story.afterMerge.map((step, index) => ({
      id: createHash("sha256")
        .update(`${sourceId}:${ledger.branch ?? ""}:${story.revision}:${index}`)
        .digest("hex")
        .slice(0, 8),
      index,
      revision: story.revision,
      step,
    }));
  }
}
