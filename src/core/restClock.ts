/**
 * The background's clock for the looks it repeats every few seconds whatever
 * else runs (docs/architecture.md, "The rest clock"): the disk's idle reading,
 * pairing's look at this computer's network, the run's backup reads of its
 * stop and force-stop folders and the disk pause scan. Each wake of the
 * process costs about the same however little runs on it, so the looks share
 * one interval of `REST_STEP_MS` and a look repeating every `n` steps runs on
 * every `n`-th of them: looks due at one moment run on one wake. A look runs
 * at most its period after it joins, and every period after that.
 *
 * A look that throws does not skip the others; every throw of a step is
 * raised once they all ran, as the separate timers they replace raised theirs.
 */

/** A repeated look's seam: runs `run` every `everyMs` until the answer stops it. */
export type Repeat = (everyMs: number, run: () => void) => () => void;

/** A look's own interval, which holds the process open no more than the look it runs. */
export const ownInterval: Repeat = (everyMs, run) => {
  const timer = setInterval(run, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
};

export const REST_STEP_MS = 5_000;

type Look = { steps: number; run: () => void };

export class RestClock {
  private readonly looks = new Set<Look>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private step = 0;

  constructor(private readonly stepMs: number = REST_STEP_MS) {}

  /** Joins the clock; `everyMs` is a whole number of steps. */
  readonly every: Repeat = (everyMs, run) => {
    const steps = everyMs / this.stepMs;
    if (!Number.isInteger(steps) || steps < 1)
      throw new Error(`a rest clock look repeats every whole ${this.stepMs} ms, not ${everyMs} ms`);
    const look = { steps, run };
    this.looks.add(look);
    if (!this.timer) {
      this.timer = setInterval(() => this.tick(), this.stepMs);
      this.timer.unref?.();
    }
    return () => {
      this.looks.delete(look);
      if (this.looks.size || !this.timer) return;
      clearInterval(this.timer);
      this.timer = undefined;
    };
  };

  private tick(): void {
    this.step += 1;
    const thrown: unknown[] = [];
    for (const look of [...this.looks]) {
      // A look stopped by one that ran before it in this step does not run.
      if (this.step % look.steps !== 0 || !this.looks.has(look)) continue;
      try {
        look.run();
      } catch (error) {
        thrown.push(error);
      }
    }
    if (thrown.length === 1) throw thrown[0];
    if (thrown.length > 1) throw new AggregateError(thrown, "rest clock looks threw");
  }
}

/** The process's one rest clock. */
export const restClock = new RestClock();
