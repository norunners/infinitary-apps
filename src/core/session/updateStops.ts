import type { ModelSession, SafeStopOptions, SafeStopOutcome } from "./session";

/**
 * How a save before an update ended (`UpdateStops.settle`): every turn
 * stopped, the save was let go from outside, or it passed its limit.
 */
export type UpdateStopsOutcome = "saved" | "withdrawn" | "limit";

/**
 * The turns an update's save stops on one computer, the home's own
 * (../orchestrator/crewUpdates.ts) and a computer that runs work
 * (../helper/updateSaves.ts) alike (docs/alpha.md and docs/helper.md,
 * "Saving work before an update"): each turn's latest stop, by its task,
 * and the wait for all of them, a stop asked while it waits included.
 */
export class UpdateStops {
  /** Withdraws each stop still waiting: its turn goes on as if never asked. */
  readonly withdraw = new AbortController();
  private readonly ends = new Map<string, Promise<void>>();
  /** How many stops it asked for, a later turn's of the same task included. */
  private asked = 0;

  /**
   * Stops the session's turn where nothing is lost: its running calls
   * finish and keep their results, the ones it would start are refused and
   * say so, and then the turn is cut; a session that cannot hold its calls
   * is cut at once. A stop that throws is said through `failed` and read as
   * stopped, since its end comes with the update instead.
   */
  stop(
    session: ModelSession,
    options: { waiting?: SafeStopOptions["waiting"]; failed: (caught: unknown) => void },
  ): Promise<SafeStopOutcome> {
    const stopping = session.stopSafely
      ? session.stopSafely({ signal: this.withdraw.signal, waiting: options.waiting })
      : session.abort().then(() => "stopped" as const);
    return stopping.catch((caught: unknown) => {
      options.failed(caught);
      return "stopped" as const;
    });
  }

  /** Keeps `task`'s latest stop, settled once its turn ended or the stop was withdrawn. */
  add(task: string, ended: Promise<void>): void {
    this.ends.set(task, ended);
    this.asked += 1;
  }

  /** Settles once every stop kept settled, for a save let go. */
  async all(): Promise<void> {
    await Promise.all(this.ends.values());
  }

  /**
   * Waits for every stop, one asked meanwhile included, and after each
   * round for `afterRound`: `saved` once nothing more was asked. `current` says
   * whether the save still holds; one let go meanwhile answers `withdrawn`.
   * Aborting `signal` answers `withdrawn`, and a save still waiting
   * `limitMs` after it began answers `atLimit`.
   */
  async settle(options: {
    current: () => boolean;
    signal?: AbortSignal;
    limitMs?: number;
    atLimit?: "limit" | "saved";
    afterRound?: () => Promise<void>;
  }): Promise<UpdateStopsOutcome> {
    let letGo = (_outcome: UpdateStopsOutcome) => {};
    const lettingGo = new Promise<UpdateStopsOutcome>((resolve) => {
      letGo = resolve;
    });
    const withdrawn = () => letGo("withdrawn");
    if (options.signal?.aborted) withdrawn();
    else options.signal?.addEventListener("abort", withdrawn, { once: true });
    const limit =
      options.limitMs === undefined
        ? undefined
        : setTimeout(() => letGo(options.atLimit ?? "limit"), options.limitMs);
    limit?.unref?.();
    try {
      for (let asked = -1; asked !== this.asked; ) {
        asked = this.asked;
        const outcome = await Promise.race([this.all().then(() => "saved" as const), lettingGo]);
        if (!options.current()) return "withdrawn";
        if (outcome !== "saved") return outcome;
        await options.afterRound?.();
      }
      return "saved";
    } finally {
      clearTimeout(limit);
      options.signal?.removeEventListener("abort", withdrawn);
    }
  }
}
