import { capWithOverflow } from "../overflow";
import type { CrewCore } from "./crewCore";
import { namedModelDiffers, namedModelFor } from "./namedModel";
import type { SpentStarts } from "./spentStarts";
import { type StartSettle, startFailureReason } from "./startSettle";
import type { CrewStarts, DispatchOptions } from "./starts";

/**
 * Starts that run behind the first mate's answer (INF-3060): a start the
 * first mate asked for, and a record born active such as a review, whose
 * tool answers while classification, routing and the working copy go on;
 * and what waits for a task's start to run, such as a hand-over of files
 * (docs/inbox.md, "A lane behind a hand-over of files"). `CrewStarts`
 * dispatches each start and tells this one when a dispatch has run.
 */
export class StartsBehind {
  /** Starts running behind the first mate's answer, until each has ended (INF-3060). */
  private readonly behind = new Map<string, Promise<void>>();
  /** Hand-overs waiting for a task's next start to run (`nextStart`). */
  private readonly awaitingStart = new Map<string, Array<() => void>>();

  constructor(
    private readonly core: CrewCore,
    private readonly settle: StartSettle,
    private readonly spent: SpentStarts,
    private readonly starts: Pick<CrewStarts, "dispatchQueuedTask">,
  ) {}

  /**
   * A start the first mate asked for, run behind its answer (INF-3060): the
   * row is recorded and shows Starting at once, and the tool returns while
   * classification, routing and the working copy, which can take minutes on
   * another computer, go on. A wait for room shows on the task itself; a
   * failure reaches the first mate as an [fm-op], and so does the model that
   * took a task the captain named one for (FI3-444).
   */
  startBehind(
    taskId: string,
    options: Omit<DispatchOptions, "requested"> & {
      requested?: Omit<NonNullable<DispatchOptions["requested"]>, "behind">;
    } = {},
  ): Promise<void> {
    if (!this.core.options.tasks.starts.startAttemptOf(taskId))
      this.core.options.tasks.starts.beginStartAttempt(taskId);
    const record = this.core.options.tasks.get(taskId);
    const audience = options.requested?.by === "captain" ? "captain" : "tool";
    // A backlog task is queued while it starts, so a quit leaves it for the
    // next launch's sweep; a failure puts it back in the backlog.
    const backlog = record?.status === "open" && record.startPolicy === "on-request";
    if (backlog) this.core.options.tasks.starts.queueForStart(taskId);
    return this.runBehind(taskId, () =>
      this.starts
        .dispatchQueuedTask(taskId, {
          ...options,
          requested: {
            by: "firstmate",
            ...options.requested,
            behind: true,
            ...(backlog ? { backlog: true } : {}),
          },
        })
        .then(async (failed) => {
          if (!record || this.core.disposed()) return;
          if (backlog && !failed) this.core.options.tasks.starts.keepOnRequest(taskId);
          await this.settle.settleStartAttempt(record, audience);
          // A failed start already told the first mate (queued-start-failed).
          if (failed) return;
          // A wait the tile names, or a start, needs no word; any other wait
          // is told to the first mate, whose answer no longer said it.
          const outcome = await this.settle.startOutcome(record.id, "It", audience);
          if (outcome.shown || this.core.disposed()) return;
          this.core.routeCrewEvent(
            record.id,
            {
              facts: {
                kind: "asked-start-waits",
                task: { id: record.id, title: record.title },
                words: outcome.text,
              },
            },
            "agent",
          );
        })
        .catch((caught: unknown) => {
          console.warn("[crew] a start behind the first mate's answer failed:", caught);
        }),
    );
  }

  /**
   * The start of a task that runs behind the first mate's answer, while it
   * runs: a message or a hand-over of files to the task waits for it.
   */
  startingBehind(taskId: string): Promise<void> | undefined {
    return this.behind.get(taskId);
  }

  private runBehind(taskId: string, start: () => Promise<void>): Promise<void> {
    const running = start();
    this.behind.set(taskId, running);
    void running.finally(() => {
      if (this.behind.get(taskId) === running) this.behind.delete(taskId);
      this.startRan(taskId);
    });
    return running;
  }

  /**
   * Resolves once a start of the task, the one running now or the next,
   * has run, whatever came of it: a hand-over of files to a task that has
   * not started waits on it (INF-3060).
   */
  nextStart(taskId: string): Promise<void> {
    return new Promise((resolve) => {
      this.awaitingStart.set(taskId, [...(this.awaitingStart.get(taskId) ?? []), resolve]);
    });
  }

  startRan(taskId: string): void {
    const waiting = this.awaitingStart.get(taskId);
    this.awaitingStart.delete(taskId);
    for (const resolve of waiting ?? []) resolve();
  }

  /**
   * A record born active whose start the first mate's answer did not wait
   * for (a review, INF-3060). One that could not start stays open, waiting
   * for update_task start_now or a drop, and the first mate hears so.
   */
  startTaskBehind(
    taskId: string,
    title: string,
    start: () => Promise<unknown>,
    /** The model the first mate's words named; the review is routed on its own (FI3-444). */
    named?: string,
  ): Promise<void> {
    return this.runBehind(taskId, () =>
      start().then(
        (started) => {
          // A start that went back in line has started nothing yet (INF-5142 part 4).
          if ((started as { crewmate?: string } | undefined)?.crewmate === "queued") return;
          const took = this.core.options.tasks.get(taskId)?.model ?? null;
          const model =
            named && namedModelFor(named, took, this.core.options.router?.servedChoice(taskId));
          // Only a model other than the one named is news (INF-5123).
          if (!model || !namedModelDiffers(model)) return;
          this.core.routeCrewEvent(
            taskId,
            {
              facts: {
                kind: "queued-started",
                task: { id: taskId, title },
                model,
                asked: true,
              },
            },
            "agent",
          );
        },
        (caught: unknown) => {
          // A quit stopped it; it did not fail (`dispatchOnce`).
          if (this.core.disposed()) return;
          const reason = startFailureReason(caught);
          this.settle.settleOutsideStart(taskId, caught, true, false);
          if (this.spent.failed(taskId, caught)) return;
          const open = this.core.options.tasks.get(taskId)?.status === "open";
          this.core.routeCrewEvent(
            taskId,
            {
              facts: {
                kind: "queued-start-failed",
                task: { id: taskId, title },
                error: capWithOverflow(reason, "queue-start-failure"),
                asked: true,
                ...(open ? { open: true as const } : {}),
              },
            },
            "agent",
          );
        },
      ),
    );
  }
}
