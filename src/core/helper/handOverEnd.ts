import { readTakeOverAnswer, readTakeOverAsk } from "../standby/takeOver";

/** How long a run that handed its work over waits at most for the old home to let go. */
export const HAND_OVER_LINGER_MS = 10 * 60 * 1000;

/**
 * When a work run that handed its work to the first mate arriving on its
 * computer ends (docs/devices.md, "The work already there"): once the
 * first mate started on it and the old home let go, or after
 * `HAND_OVER_LINGER_MS`; and never while a takeover still has its answer
 * to write, which the window reads, since a takeover hands the work over
 * inside its own arrive.
 */
export class HandOverEnd {
  /** The first mate started on what this run handed over. */
  ending = false;
  private takingOver = 0;

  constructor(
    private readonly options: {
      workDir: string;
      /** Whether the old home is in reach of this run. */
      inReach: () => boolean;
      end: () => void;
      lingerMs?: number;
    },
  ) {}

  /** A takeover's arrive (`TakeOverHere`'s `arrive`), counted while it runs. */
  async takeOver<T>(arrive: () => Promise<T>): Promise<T> {
    this.takingOver += 1;
    try {
      return await arrive();
    } finally {
      this.takingOver -= 1;
    }
  }

  /** Whether a takeover is under way, or asked and not answered yet. */
  private pending(): boolean {
    if (this.takingOver > 0) return true;
    const ask = readTakeOverAsk(this.options.workDir);
    if (!ask) return false;
    const answer = readTakeOverAnswer(this.options.workDir);
    return answer?.id !== ask.id || answer.state === "running";
  }

  /** The first mate started on the handed-over work (`HandOverHost.finished`). */
  finished(): void {
    this.ending = true;
    setTimeout(() => this.options.end(), this.options.lingerMs ?? HAND_OVER_LINGER_MS).unref?.();
    if (!this.options.inReach() && !this.pending()) this.options.end();
  }

  /** The old home let go of this run, removed it or went out of reach. */
  letGo(): void {
    if (this.ending && !this.pending()) this.options.end();
  }

  /**
   * A takeover's first mate started (`TakeOverHere`'s `started`): its answer
   * is written right after, in the same turn, so the run ends on the next.
   */
  takeOverStarted(): void {
    if (this.ending) setImmediate(() => this.options.end());
  }
}
