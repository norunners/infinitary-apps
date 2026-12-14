export type TurnPause = {
  computer?: string;
  row?: number;
  unstarted?: true;
  cost?: true;
  /** The computer must be updated before it takes the turn (`waitForUpdateThere`). */
  behind?: true;
  /** The computer's update is a restart (`Computers.restartingOf`): its words say restarted. */
  restart?: true;
  /**
   * Its conversation did not open there again (`NotOpenThere`), or its
   * computer refused its words for want of its person's yes
   * (`LocalYesRefusal`), or it holds for an update no pause of this Mac's
   * follows (`CrewUpdates.letGoHeld`): no update paused it, and the let-go,
   * the wait for a model or the task's Waiting for a yes line says why.
   */
  notOpen?: true;
};
type End =
  | { kind: "stop"; pause?: TurnPause }
  | { kind: "cancel" | "settle" }
  | { kind: "pause"; pause: TurnPause };
/**
 * A steer the turn carries: its rows, the words the session was handed and the hand-off it was
 * handed as, `heard` once the session's read named that hand-off (`CrewSteer.readInput`).
 */
type CarriedSteer = { ids: number[]; text: string; handed?: object; heard?: boolean };
type Batch = { ids: number[]; steers: CarriedSteer[]; prompt: number[] };
type Phase =
  | { kind: "idle" | "stopped" }
  | {
      kind: "opening" | "preparing" | "prompt" | "continuation";
      batch: Batch;
      end?: End;
    };

function isRest(phase: Phase): phase is Extract<Phase, { kind: "idle" | "stopped" }> {
  return phase.kind === "idle" || phase.kind === "stopped";
}

/** A mid-turn account switch waiting for the turn's idle boundary. */
export type QueuedAccountSwitch = { providerId: string; fallbackAccountId: string };

/** One owner for a runtime's phase and the durable rows its current work carries. */
export class CrewTurn {
  private phase: Phase;
  /** An account switch asked for mid-turn, carried out at the turn's end. */
  private pendingAccountSwitch: QueuedAccountSwitch | undefined;

  constructor(kind: "opening" | "idle") {
    this.phase = kind === "idle" ? { kind } : { kind, batch: { ids: [], steers: [], prompt: [] } };
  }

  get stage(): Phase["kind"] {
    return this.phase.kind;
  }

  get busy(): boolean {
    return !isRest(this.phase);
  }

  get running(): boolean {
    return this.phase.kind === "prompt" || this.phase.kind === "continuation";
  }

  get end(): End["kind"] | undefined {
    return isRest(this.phase) ? undefined : this.phase.end?.kind;
  }

  get closing(): boolean {
    return this.end === "cancel" || this.end === "settle";
  }

  get pause(): Readonly<TurnPause> | undefined {
    return !isRest(this.phase) &&
      (this.phase.end?.kind === "pause" || this.phase.end?.kind === "stop")
      ? this.phase.end.pause
      : undefined;
  }

  get rows(): readonly number[] {
    return isRest(this.phase) ? [] : this.phase.batch.ids;
  }

  prepare(ids: number[]): void {
    if (isRest(this.phase)) return;
    this.phase = {
      ...this.phase,
      kind: "preparing",
      batch: { ids, steers: [], prompt: ids.slice() },
    };
  }

  begin(ids: number[], continuation = false): void {
    // Preparation owns the brief already; it transfers that ownership, not
    // a second copy of it, to the first real prompt. Steers stay on the lane.
    this.phase = {
      kind: continuation ? "continuation" : "prompt",
      batch: { ids, steers: [], prompt: ids.slice() },
      ...(isRest(this.phase) ? {} : { end: this.phase.end }),
    };
  }

  /** Lets rows go from the prompt this turn starts with, before it is sent; they stay on the lane. */
  leave(ids: readonly number[]): void {
    if (isRest(this.phase)) return;
    const { batch } = this.phase;
    batch.ids = batch.ids.filter((id) => !ids.includes(id));
    batch.prompt = batch.prompt.filter((id) => !ids.includes(id));
  }

  /** Undo only this request if abort fails, never an end requested later. */
  request(kind: "stop" | "cancel" | "settle"): () => void {
    const phase = this.phase;
    if (isRest(phase)) {
      if (kind !== "settle" && kind !== "cancel") return () => {};
      this.phase = { kind: "opening", batch: { ids: [], steers: [], prompt: [] }, end: { kind } };
      const requested = this.phase;
      return () => {
        if (this.phase === requested) this.phase = phase;
      };
    }
    if (phase.end?.kind === "settle" || (phase.end?.kind === "cancel" && kind === "stop"))
      return () => {};
    const before = phase.end;
    const end: End = kind === "stop" ? { kind, pause: this.pause } : { kind };
    phase.end = end;
    return () => {
      if (phase.end === end) phase.end = before;
    };
  }

  takeStop(): boolean {
    if (isRest(this.phase) || this.phase.end?.kind !== "stop") return false;
    this.phase.end = this.phase.end.pause
      ? { kind: "pause", pause: this.phase.end.pause }
      : undefined;
    return true;
  }

  hold(pause: TurnPause): void {
    if (!isRest(this.phase) && !this.closing)
      this.phase.end = this.end === "stop" ? { kind: "stop", pause } : { kind: "pause", pause };
  }

  takePause(): TurnPause | undefined {
    const pause = this.pause;
    if (pause && !isRest(this.phase))
      this.phase.end = this.end === "stop" ? { kind: "stop" } : undefined;
    return pause;
  }

  queueAccountSwitch(next: QueuedAccountSwitch): void {
    if (!isRest(this.phase)) this.pendingAccountSwitch = next;
  }

  takeAccountSwitch(): QueuedAccountSwitch | undefined {
    const next = this.pendingAccountSwitch;
    this.pendingAccountSwitch = undefined;
    return next;
  }

  /** A numbered prompt can arrive after the client continuation it joined. */
  adoptPrompt(ids: number[]): void {
    if (this.phase.kind !== "continuation" || ids.length === 0) return;
    const batch = this.phase.batch;
    batch.prompt = ids.slice();
    batch.ids = [...new Set([...batch.ids, ...ids])];
  }

  promptRows(): readonly number[] {
    return isRest(this.phase) ? [] : this.phase.batch.prompt;
  }

  /** A steer belongs to this exact batch even if its rejection arrives late. */
  carrySteer(ids: number[], text: string, handed?: object): () => void {
    if (!this.running || isRest(this.phase)) throw new Error("No running turn to steer");
    const batch = this.phase.batch;
    const steer: CarriedSteer = { ids, text, ...(handed ? { handed } : {}) };
    batch.ids.push(...ids);
    batch.steers.push(steer);
    return () => {
      batch.ids = batch.ids.filter((id) => !ids.includes(id));
      batch.steers = batch.steers.filter((carried) => carried !== steer);
    };
  }

  /**
   * The session read the steer handed as `handed`: it is never handed back unheard. Only that
   * hand-off, never another steer that carries one of its rows again after a retry.
   */
  noteHeard(handed: object): void {
    if (isRest(this.phase)) return;
    for (const steer of this.phase.batch.steers) if (steer.handed === handed) steer.heard = true;
  }

  /**
   * Whether row `id` rides a steer of this turn the session has not read: one it took, or one a
   * computer that runs work answered undelivered, which the turn's end hands back.
   */
  carriesUnread(id: number): boolean {
    if (isRest(this.phase)) return false;
    return this.phase.batch.steers.some((steer) => !steer.heard && steer.ids.includes(id));
  }

  /**
   * The rows of the steers the session handed back unheard, each found by
   * its words among the steers the session has not read. Which steers are
   * left over is not always the newest: a conversation on another computer
   * refuses a steer that arrives before its turn starts there, and takes the
   * later ones (INF-7116). With more unread steers of the same words than
   * are handed back, words cannot say which was left, so all of them go back:
   * a line read twice is better than one lost. Words the session changed on
   * the way match no steer and fall back to the newest still unmatched, as
   * many as are left.
   */
  takeUnheard(unheard: readonly string[]): number[] {
    if (isRest(this.phase)) return [];
    const steers = this.phase.batch.steers.filter((carried) => !carried.heard);
    this.phase.batch.steers = [];
    const found = new Set<CarriedSteer>();
    let unmatched = 0;
    for (const text of new Set(unheard)) {
      const left = unheard.filter((words) => words === text).length;
      const same = steers.filter((carried) => carried.text === text);
      for (const steer of same) found.add(steer);
      unmatched += Math.max(left - same.length, 0);
    }
    for (const steer of steers.toReversed()) {
      if (unmatched === 0) break;
      if (found.has(steer)) continue;
      found.add(steer);
      unmatched -= 1;
    }
    return steers.filter((steer) => found.has(steer)).flatMap((steer) => steer.ids);
  }

  /** Every exit takes the carried batch once, before releasing or acknowledging it. */
  takeRows(): number[] {
    if (isRest(this.phase)) return [];
    const ids = this.phase.batch.ids;
    this.phase.batch.ids = [];
    return ids;
  }

  rest(kind: "idle" | "stopped" = "idle"): void {
    if (this.rows.length) throw new Error("A turn must release its rows before resting");
    this.phase = { kind };
  }
}
