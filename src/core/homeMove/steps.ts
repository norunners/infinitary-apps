import {
  HOME_ARRIVE_PHASES,
  HOME_MOVE_STEPS,
  type HomeArriveStep,
  type HomeMoveStep,
  type HomeMoveStepId,
  type HomeMoveSteps,
} from "@shared/homeMove";

/** The share each step with no byte count takes; projects and the record's copy share the rest by bytes. */
const COUNTED_SHARE = 5;
const BYTES_SHARE = 100 - COUNTED_SHARE * 4;

/** How far back the copy's rate reads, and how long it copies before a rate is said. */
export const RATE_WINDOW_MS = 2 * 60_000;
export const RATE_AFTER_MS = 60_000;

/**
 * A step whose end only its next step tells, such as the walk whose count
 * of files only estimates the list, stops short of full until it ends.
 */
const SHORT_OF_FULL = 0.99;

/** What the Ready list's walk measured before the move started; absent when it could not. */
export type MeasuredMove = {
  projects: number;
  projectBytes?: number;
  recordBytes?: number;
  recordFiles?: number;
};

/** Projects and the record's copy split `BYTES_SHARE` by their measured bytes, each at least `COUNTED_SHARE`. */
export function stepShares(measured: MeasuredMove): Record<HomeMoveStepId, number> {
  const projects = measured.projectBytes ?? 0;
  const record = measured.recordBytes ?? 0;
  const byBytes =
    projects + record > 0 ? Math.round((BYTES_SHARE * projects) / (projects + record)) : 0;
  const projectShare = Math.min(BYTES_SHARE - COUNTED_SHARE, Math.max(COUNTED_SHARE, byBytes));
  return {
    tasks: COUNTED_SHARE,
    projects: projectShare,
    list: COUNTED_SHARE,
    copy: BYTES_SHARE - projectShare,
    last: COUNTED_SHARE,
    start: COUNTED_SHARE,
  };
}

function ratio(done: number | undefined, total: number | undefined): number {
  if (done === undefined || !total) return 0;
  return Math.min(1, done / total);
}

/**
 * Where each step of one move stands (docs/devices.md, "Where a move
 * stands"), which every progress push carries beside its words. Steps only
 * go forward and each step's fill only grows, so the whole move's share
 * never goes down, even when a step's own total grows, such as a started
 * task that turns up while the tasks move, or when a wait says a step again
 * with the count it had before orders still on their way answered. The
 * start fills by the destination's arrive short of full, and whole only
 * once the first mate runs there, so the share reaches the whole only then.
 */
export class MoveSteps {
  private readonly steps: HomeMoveStep[];
  private at = -1;
  private readonly startedAt?: number;
  private pausedAt?: number;
  /** The record's first copy as it crossed: when, and how many bytes in all. */
  private samples: { at: number; bytes: number }[] = [];
  private copyFrom?: number;
  private readonly secretsStay: boolean;

  constructor(
    private readonly now: () => number,
    measured: MeasuredMove,
    options: { resumed?: boolean; secretsStay?: boolean } = {},
  ) {
    this.secretsStay = options.secretsStay === true;
    const shares = stepShares(measured);
    this.steps = HOME_MOVE_STEPS.map((id) => ({ id, state: "next", share: shares[id], fill: 0 }));
    this.edit("projects", {
      total: measured.projects,
      ...(measured.projectBytes !== undefined ? { ofBytes: measured.projectBytes } : {}),
    });
    if (measured.recordFiles !== undefined) this.edit("list", { total: measured.recordFiles });
    if (measured.recordBytes !== undefined) this.edit("copy", { ofBytes: measured.recordBytes });
    if (options.resumed) {
      // A launch that found the move's mark: everything before the start
      // crossed before it quit, at times and counts this launch never saw.
      for (const step of this.steps) Object.assign(step, { state: "done", fill: 1 });
      this.at = HOME_MOVE_STEPS.indexOf("start");
      this.edit("start", { state: "now", fill: 0, startedAt: now() });
      return;
    }
    this.startedAt = now();
    this.begin("tasks");
  }

  private step(id: HomeMoveStepId): HomeMoveStep {
    return this.steps[HOME_MOVE_STEPS.indexOf(id)] as HomeMoveStep;
  }

  private edit(id: HomeMoveStepId, facts: Partial<HomeMoveStep>) {
    Object.assign(this.step(id), facts);
  }

  /** Raises a step's fill, never lowers it. */
  private fill(id: HomeMoveStepId, fill: number) {
    const step = this.step(id);
    step.fill = Math.max(step.fill, Math.min(1, Math.max(0, fill)));
  }

  /** Every step before `id` is done and `id` runs from now; a step already passed is not begun again. */
  begin(id: HomeMoveStepId): void {
    const index = HOME_MOVE_STEPS.indexOf(id);
    if (index <= this.at) return;
    const now = this.now();
    for (let earlier = Math.max(0, this.at); earlier < index; earlier += 1) {
      const step = this.steps[earlier] as HomeMoveStep;
      if (step.state === "done") continue;
      step.state = "done";
      step.fill = 1;
      step.endedAt = now;
    }
    this.at = index;
    this.edit(id, { state: "now", startedAt: now });
    if (id === "last") this.pausedAt = now;
  }

  /** Started tasks moved of those asked. */
  tasks(moved: number, asked: number): void {
    this.begin("tasks");
    this.counted("tasks", moved, asked);
    this.fill("tasks", ratio(moved, asked));
  }

  /** Projects sent of all, said before each project crosses. */
  projects(sent: number, all: number): void {
    this.begin("projects");
    this.counted("projects", sent, all);
    this.fill("projects", ratio(sent, all));
  }

  /** Files listed so far, of the files the Ready list's walk counted, in either pass. */
  listed(found: number, final: boolean): void {
    const id = final ? "last" : "list";
    this.begin(id);
    if (!final) {
      this.counted("list", found, this.step("list").total);
      this.fill("list", Math.min(SHORT_OF_FULL, ratio(found, this.step("list").total)));
      return;
    }
    const of = this.step("list").done;
    this.counted("last", found, of);
    this.fill("last", Math.min(SHORT_OF_FULL, ratio(found, of)) / 2);
  }

  /** Bytes of the record crossed of the pass's own total, in either pass. */
  copied(bytes: number, ofBytes: number, final: boolean): void {
    if (!final) {
      if (this.at < HOME_MOVE_STEPS.indexOf("copy")) {
        this.begin("copy");
        this.copyFrom = this.now();
      }
      const crossed = Math.max(this.step("copy").bytes ?? 0, bytes);
      this.edit("copy", { bytes: crossed, ofBytes });
      this.fill("copy", ratio(crossed, ofBytes));
      this.sample(crossed);
      return;
    }
    this.begin("last");
    const crossed = Math.max(this.step("last").bytes ?? 0, bytes);
    this.edit("last", { bytes: crossed, ofBytes });
    // The list ended once the copy began; the list file that crosses after it ends the step.
    this.fill("last", 0.5 + Math.min(SHORT_OF_FULL, ratio(crossed, ofBytes)) / 2);
  }

  /** A count that only grows; a total that grows keeps the fill where it was. */
  private counted(id: HomeMoveStepId, done: number, total: number | undefined) {
    const step = this.step(id);
    this.edit(id, {
      done: Math.max(step.done ?? 0, done),
      ...(total !== undefined ? { total: Math.max(total, step.total ?? 0) } : {}),
    });
  }

  private sample(bytes: number) {
    const now = this.now();
    this.samples.push({ at: now, bytes });
    // One sample older than the window stays, so the rate always spans the whole window.
    while (
      this.samples.length > 2 &&
      (this.samples[1] as { at: number }).at <= now - RATE_WINDOW_MS
    )
      this.samples.shift();
  }

  /**
   * Where the destination's arrive stands, as it answered
   * (`home-move-arrive-steps`): each of its steps fills a quarter of the
   * start by its own count, short of full, since the start ends only once
   * the first mate runs there. An answer after the start ended, or after the
   * move failed, says nothing.
   */
  arriving(answer: HomeArriveStep): void {
    const start = this.step("start");
    if (this.at !== HOME_MOVE_STEPS.indexOf("start")) return;
    if (start.state === "done" || start.state === "failed") return;
    start.phase = answer.phase;
    if (answer.done !== undefined) start.done = answer.done;
    else delete start.done;
    if (answer.total !== undefined) start.total = answer.total;
    else delete start.total;
    // A clone's count names the project being cloned, so the ones before it are the ones done.
    const done =
      answer.phase === "clone" && answer.done !== undefined
        ? Math.max(0, answer.done - 1)
        : answer.done;
    const part = answer.phase === "starting" ? 0 : ratio(done, answer.total);
    const index = HOME_ARRIVE_PHASES.indexOf(answer.phase);
    this.fill("start", Math.min(SHORT_OF_FULL, (index + part) / HOME_ARRIVE_PHASES.length));
  }

  /** The running step waits for the destination, or carries on once it is back. */
  waiting(on: boolean): void {
    const step = this.steps[this.at];
    if (step && step.state !== "done" && step.state !== "failed")
      step.state = on ? "waiting" : "now";
  }

  /** The move failed in the step that runs now. */
  failed(): void {
    const step = this.steps[this.at];
    if (step && step.state !== "done") step.state = "failed";
  }

  /** The first mate runs on the destination: every step is done. */
  moved(): void {
    const now = this.now();
    this.at = HOME_MOVE_STEPS.length - 1;
    for (const step of this.steps) {
      if (step.state !== "done") step.endedAt = now;
      step.state = "done";
      step.fill = 1;
    }
  }

  /** Bytes a minute over the copy's last two minutes, once it has copied for a minute and while it copies. */
  private rate(): number | undefined {
    if (this.copyFrom === undefined || this.step("copy").state === "done") return undefined;
    const last = this.samples.at(-1);
    const now = this.now();
    if (!last || now - this.copyFrom < RATE_AFTER_MS) return undefined;
    // The window's start reads the bytes of the last sample at or before it:
    // bytes cross only as orders answer, so a wait for the destination
    // inside the window counts as nothing crossed rather than as a slow copy.
    const from = Math.max(this.copyFrom, now - RATE_WINDOW_MS);
    let bytes = this.samples[0]?.bytes ?? 0;
    for (const sample of this.samples) if (sample.at <= from) bytes = sample.bytes;
    // The rate reads to now, so a copy that stopped crossing slows to nothing.
    const span = now - from;
    return span > 0 ? ((last.bytes - bytes) / span) * 60_000 : undefined;
  }

  snapshot(): HomeMoveSteps {
    const rate = this.rate();
    return {
      ...(this.startedAt !== undefined ? { startedAt: this.startedAt } : {}),
      ...(this.pausedAt !== undefined ? { pausedAt: this.pausedAt } : {}),
      steps: this.steps.map((step) => ({ ...step })),
      ...(rate !== undefined ? { rate: Math.round(rate) } : {}),
      ...(this.secretsStay ? { secretsStay: true } : {}),
    };
  }
}
