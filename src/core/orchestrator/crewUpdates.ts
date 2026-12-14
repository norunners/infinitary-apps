import { UPDATE_SAVE_LIMIT_MS } from "@shared/workUpdate";
import type { ComputerBehindError } from "../connection/contractChanges";
import { LOCAL_MACHINE_ID } from "../session/session";
import { UpdateStops, type UpdateStopsOutcome } from "../session/updateStops";
import { QUIT_SETTLE_MS, type TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { TurnPause } from "./crewTurn";
import type { RestartWatch } from "./restartWatch";

/**
 * How a save for this computer's own update ended (`saveForUpdate`); past
 * its limit (`UPDATE_SAVE_LIMIT_MS`) it cuts what still runs and is `saved`.
 */
export type UpdateSaveOutcome = Exclude<UpdateStopsOutcome, "limit">;
/**
 * How a computer's pause for its update ended (`pauseForUpdate`); its limit
 * is counted by the update that asked it (`Computers.saveWork`).
 */
type PauseOutcome = "saved" | "withdrawn";

/** One turn this computer's own update stops (`stopForUpdate`). */
type UpdateTurn = {
  task: TaskRuntime;
  /** The lane row that carries it on; a quiet look has none (`pauseOfLook`). */
  row?: number;
  /** How many calls it runs that the stop waits for. */
  running: number;
};

/**
 * What a computer that runs work does itself to save its crew's work before
 * its home updates it (`work-update-saving.md`; docs/helper.md, "Saving its
 * work before an update").
 */
export type SaveThere = {
  /**
   * Its turns stop safely there; resolves once each stopped turn's end is
   * here, naming the tasks whose turn it stopped. Rejects once `signal`
   * aborts, or when the computer could not be asked or did not come back.
   */
  save(signal: AbortSignal): Promise<{ stopped: string[] }>;
  /**
   * Lets the save there go, naming the tasks whose turn it stopped and those
   * whose stop it withdrew, whose turn goes on there; undefined when it
   * could not be asked.
   */
  release(): Promise<{ stopped: string[]; withdrawn: string[] } | undefined>;
  /**
   * Its save may go on waiting once every turn there has ended (a computer
   * without `work-update-save-past-let-go`): the update goes on once no
   * turn runs there, as it does past the save's limit.
   */
  mayWaitPastTurns?: boolean;
};

/** A computer that runs work while its home updates it (`pauseForUpdate`). */
type RemoteUpdate = {
  computer: string;
  /** The home restarts it rather than updating it (`Computers.restartingOf`). */
  restart: boolean;
  /** It saves its own crew's work, and is let go after (`resumeAfterUpdate`). */
  there: SaveThere | undefined;
  /** Each task whose turn there the update holds, with the lane row that carries it on. */
  turns: Map<string, { task: TaskRuntime; row?: number }>;
  /** Tells the update which tasks' running turns there it waits for now. */
  report: () => void;
  /** The pause under way, which a second ask joins. */
  saving: Promise<PauseOutcome>;
};

/** This computer's own update while it saves the crew's work (`saveForUpdate`). */
type LocalUpdate = {
  /** Each task's latest turn the update stops. */
  turns: Map<string, UpdateTurn>;
  /** Each turn's stop, and the wait for them all. */
  stops: UpdateStops;
  /** Tells the update which tasks' running work it waits for now. */
  report: () => void;
  /** Every turn here has stopped: the copy may be replaced. */
  saved: boolean;
  /** Past the save's limit: each turn it stops is cut at once, rather than waited for. */
  now: boolean;
  /** The save under way, which a second ask joins. */
  saving: Promise<UpdateSaveOutcome>;
};

/**
 * How long a computer that refused a turn for a save this Mac does not follow
 * waits before the turn goes again when it could not be asked to let that
 * save go (`letGoHeld`): its connection is closing, or it lets the save go by
 * itself later, and asking again at once would only be refused again.
 */
export const HELD_ASK_AGAIN_MS = 10_000;

/** A paused task's timeline line while this computer is updated. */
const UPDATE_PAUSE_NOTE = "paused while Infinitary is updated";

/** Why a task this computer's own update stopped has not carried on (`stopForUpdate`). */
const LOCAL_UPDATE_WAIT = "Infinitary is being updated";

/** Why a task its computer's update paused has not carried on (`notePaused`). */
function remoteUpdateWait({ computer, restart }: RemoteUpdate): string {
  return `Infinitary on ${computer} is being ${restart ? "restarted" : "updated"}`;
}

/**
 * The feed's one line for a turn an update paused: another computer's
 * update names that computer, and this computer's own names none, since
 * its pause carries no computer (INF-3060 finding 6: it read "undefined").
 * A computer that must be updated before it takes the turn (`behind`)
 * says so: no update may be under way yet.
 */
export function updatePauseLine(
  title: string,
  computer: string | undefined,
  behind?: boolean,
  restart?: boolean,
): string {
  if (computer === undefined)
    return `${title} paused while Infinitary is updated. It carries on after the update.`;
  if (behind)
    return `${title} waits for Infinitary on ${computer} to be updated. It carries on once ${computer} is.`;
  return `${title} paused while Infinitary on ${computer} is ${restart ? "restarted" : "updated"}. It carries on once ${computer} is back.`;
}

/** What the crew's updates reach of the supervisor beyond its options. */
export type CrewUpdatesHost = {
  now(): number;
  /** The crew a restart or an update cut, watched until each carries on. */
  readonly restarts: RestartWatch;
  /** The app is quitting: nothing is paused, saved or carried on now. */
  disposed(): boolean;
  /** Every crewmate open here now. */
  runtimes(): Iterable<TaskRuntime>;
  /** Where a task's crewmate runs: the computer that runs work its record names, or this Mac. */
  machineOf(taskId: string): string;
  /** Resolves once the task's running turn here has ended, at once when none runs. */
  untilTurnOver(task: TaskRuntime): Promise<void>;
  /** Deliver what is due on a task's lane now. */
  sweepTaskLane(taskId: string, now: number): Promise<void>;
  /** Run the ready sweep now. */
  sweepGates(now: number): Promise<void>;
  broadcastCrewCounts(): void;
};

/**
 * The crew's side of an update (docs/helper.md, "Updated by its home";
 * docs/alpha.md, "Saving work before an update"): a computer that runs
 * work pauses its crewmates while its home updates it, and this computer
 * saves its own crew's work before its copy is replaced, then carries on.
 */
export class CrewUpdates {
  /**
   * The computers being updated now, each by its device id: their
   * crewmates wait as for a computer out of reach (`outOfReach`) until the
   * update is over and the computer is back and caught up.
   */
  private readonly updating = new Map<string, RemoteUpdate>();
  /**
   * Computers whose last update is over while this Mac still lets their own
   * save go (`letGoThere`): the next update of one waits for that answer, so
   * a turn that save held is cut, not taken for a pause already asked.
   */
  private readonly releasing = new Map<string, Promise<void>>();
  /**
   * Computers that refused a turn for a save this Mac does not follow, each
   * with that save's let-go under way (`letGoHeld`): their lanes wait as for
   * a computer being updated (`lettingGoThere`) until it is over.
   */
  private readonly unfollowed = new Map<string, Promise<void>>();
  /**
   * This computer's own update while it saves its crew's work and until
   * the copy is replaced or the update is let go (`saveForUpdate`): no
   * turn here starts, and each one running stops where nothing is lost.
   */
  private localUpdate: LocalUpdate | undefined;

  /**
   * The tasks whose order their computer refused until it is updated
   * (`waitForUpdate`), each with the computer and the change it lacks.
   */
  private readonly behind = new Map<
    string,
    Pick<ComputerBehindError, "deviceId" | "change" | "stillRequired">
  >();

  constructor(
    private readonly options: Pick<
      CrewSupervisorOptions,
      "inbox" | "machines" | "tasks" | "recallUpdateCard" | "restartingOf" | "broadcastEvent"
    >,
    private readonly host: CrewUpdatesHost,
  ) {}

  /** A computer that runs work is being updated now (`pauseForUpdate`). */
  isUpdating(deviceId: string): boolean {
    return this.updating.has(deviceId);
  }

  /**
   * Why the task has not carried on while an update under way holds it -
   * this computer's own, or the one of the computer it runs on - in the
   * words its pause recorded; undefined when none does. A lane sweep
   * meanwhile records the same words, so it never replaces that pause's
   * record with another reason (INF-11644).
   */
  updateWait(taskId: string): string | undefined {
    if (this.heldForUpdate(taskId)) return LOCAL_UPDATE_WAIT;
    const update = this.updating.get(this.host.machineOf(taskId));
    return update ? remoteUpdateWait(update) : undefined;
  }

  /** That computer refused a turn for a save this Mac does not follow, which is being let go (`letGoHeld`). */
  lettingGoThere(deviceId: string): boolean {
    return this.unfollowed.has(deviceId);
  }

  /**
   * The task's computer refused its turn before its model took it, for a
   * save there that no pause of this Mac's follows (`StoppedBeforeStartError`
   * with no pause; docs/helper.md, "Saving its work before an update"): this
   * Mac's update of it is over, its release went astray or is still on its
   * way, or this Mac never asked it. The turn ends as a pause whose words go
   * again, and the computer's lanes wait (`lettingGoThere`) while its save is
   * let go as for a computer that came back (`letGoReturned`), after any
   * release still on its way; then they carry on. One that could not be
   * asked holds them `HELD_ASK_AGAIN_MS` first, so the turn is never sent
   * again at once to be refused again. While this Mac updates it, its
   * update's end carries the lanes on instead.
   */
  letGoHeld(task: TaskRuntime): void {
    const deviceId = this.host.machineOf(task.id);
    task.turn.hold({ unstarted: true, notOpen: true });
    if (this.updating.has(deviceId) || this.unfollowed.has(deviceId)) return;
    const letGo: Promise<void> = (async () => {
      await this.releasing.get(deviceId);
      if (this.host.disposed() || this.isUpdating(deviceId)) return;
      const answered = await this.letGoReturned(
        deviceId,
        this.options.machines?.saveThere?.(deviceId),
      );
      if (!answered && !this.host.disposed() && !this.isUpdating(deviceId))
        await new Promise<void>((resolve) => setTimeout(resolve, HELD_ASK_AGAIN_MS).unref?.());
    })()
      .catch((caught: unknown) => {
        console.warn("[crew] a computer's save for an update could not be let go:", caught);
      })
      .finally(() => {
        if (this.unfollowed.get(deviceId) === letGo) this.unfollowed.delete(deviceId);
        if (!this.isUpdating(deviceId)) this.carryOn(deviceId);
      });
    this.unfollowed.set(deviceId, letGo);
  }

  /**
   * A computer that saves its own work (`there`) came back in reach: unless
   * this Mac is updating it now, a save there for an update this Mac no
   * longer follows is let go, so the carry-on turn it would refuse runs
   * (docs/devices.md, "Saving work before an update"). A turn the let-go
   * did not name stopped goes on there - its stop withdrawn, or a save it
   * never got - so its pause and its lane rows go, as `letGoThere` takes
   * them. That computer names a turn its save stopped until a turn starts
   * in that task there again, even after it restarted or let the save go
   * by itself, so such a turn keeps both. Answers whether the computer
   * answered the let-go.
   */
  async letGoReturned(deviceId: string, there: SaveThere | undefined): Promise<boolean> {
    if (this.isUpdating(deviceId)) return false;
    // The answer speaks only for rows written before it was asked: a turn a
    // save's limit cut while it was on its way keeps its own row and carries on.
    const later = new Set<number>();
    const stop = this.options.inbox.onEnqueue((row) => later.add(row.id));
    const watches = new Map(
      [...this.host.restarts.observed()].map((id) => [id, this.host.restarts.watchOf(id)]),
    );
    let answer: Awaited<ReturnType<SaveThere["release"]>> | undefined;
    try {
      answer = await there?.release();
    } finally {
      stop();
    }
    if (!answer) return false;
    const rowsOf = (taskId: string) =>
      this.options.inbox
        .allFor(taskId)
        .filter(
          ({ id, facts }) =>
            !later.has(id) &&
            facts?.kind === "turn-resumed" &&
            facts.stopped === "update" &&
            facts.computer !== undefined,
        )
        .map((row) => row.id);
    const runtimes = new Map([...this.host.runtimes()].map((task) => [task.id, task]));
    const held = [...runtimes.values()].filter((task) => {
      const row = task.turn.pause?.row;
      return row !== undefined && rowsOf(task.id).includes(row);
    });
    for (const taskId of new Set([...answer.withdrawn, ...held.map((task) => task.id)])) {
      if (answer.stopped.includes(taskId) || this.host.machineOf(taskId) !== deviceId) continue;
      const rows = rowsOf(taskId);
      const task = runtimes.get(taskId);
      const row = task?.turn.pause?.row;
      if (row !== undefined && rows.includes(row)) task?.turn.takePause();
      this.options.inbox.withdraw(rows);
      // A turn cut since is watched anew by that newer update, which carries it on,
      // even after its turn ended and its pause went: only the watch the answer speaks for goes.
      const watch = watches.get(taskId);
      if (watch) this.host.restarts.forget(taskId, watch);
    }
    return true;
  }

  /** This computer's own update is saving its crew's work, or saved it and has not replaced the copy. */
  updatingHere(): boolean {
    return this.localUpdate !== undefined;
  }

  /** Every turn this computer's own update stopped has ended: the copy may be replaced. */
  savedHere(): boolean {
    return this.localUpdate?.saved === true;
  }

  /**
   * This computer is being updated and the task's turns run here
   * (`saveForUpdate`): nothing starts a turn for it until the update is
   * over, and what it is sent waits on its lane in order.
   */
  heldForUpdate(taskId: string): boolean {
    return this.localUpdate !== undefined && this.host.machineOf(taskId) === LOCAL_MACHINE_ID;
  }

  /**
   * The task's computer refused its turn until it is updated
   * (`ComputerBehindError`; docs/helper.md, "Waiting for its update"): the
   * turn ends as a pause that never reached its model, so its words go
   * again, and its lane waits (`waitForUpdate`).
   */
  waitForUpdateThere(task: TaskRuntime, behind: ComputerBehindError): void {
    // The turn's end says it in the feed (`updatePauseLine`).
    this.waitForUpdate(task.id, behind, true);
    task.turn.hold({ computer: this.computerName(behind.deviceId), unstarted: true, behind: true });
    task.lastTurnError ??= behind.message;
  }

  /**
   * The task's computer refused an order for it until it is updated - a
   * turn, a start's working copy or conversation, a reopen, a move's reopen
   * (`ComputerBehindError`; docs/helper.md, "Waiting for its update"): the
   * task waits (`waitsForUpdateThere`), open, until the computer lists the
   * change, and nobody is woken: there is nothing to act on but the update,
   * which that computer's one Update card asks the captain for. The first
   * task to wait on that computer brings the card back, even after Not now;
   * the tasks that wait beside it raise no second one, and a task already
   * waiting on that computer says nothing again.
   */
  waitForUpdate(taskId: string, behind: ComputerBehindError, turnEndSays = false): void {
    const computer = this.computerName(behind.deviceId);
    const waiting = this.waitsForUpdateThere(taskId);
    const first = ![...this.behind.keys()].some(
      (other) =>
        this.behind.get(other)?.deviceId === behind.deviceId && this.waitsForUpdateThere(other),
    );
    this.behind.set(taskId, behind);
    if (first) this.options.recallUpdateCard?.(behind.deviceId);
    this.host.restarts.recordRestartOutcome(
      taskId,
      "waiting",
      `Infinitary on ${computer} must be updated first`,
    );
    if (waiting) return;
    this.options.tasks.note(taskId, `waits for Infinitary on ${computer} to be updated`, {
      news: true,
    });
    const title = this.options.tasks.get(taskId)?.title;
    if (!turnEndSays && title)
      this.options.broadcastEvent({
        type: "firstmate_note",
        text: updatePauseLine(title, computer, true),
      });
  }

  private computerName(deviceId: string): string {
    return this.options.machines?.nameOf(deviceId) ?? deviceId;
  }

  /**
   * The task waits for its computer's update (`waitForUpdate`): true until
   * that computer, connected, lists the change it lacked. A task that moved
   * to another computer, or closed, waits no more.
   */
  waitsForUpdateThere(taskId: string): boolean {
    const behind = this.behind.get(taskId);
    if (!behind) return false;
    const record = this.options.tasks.get(taskId);
    const machines = this.options.machines;
    if (
      (record?.status !== "active" && record?.status !== "open") ||
      record.deviceId !== behind.deviceId ||
      behind.stillRequired?.() === false ||
      !machines?.listsChange ||
      machines.listsChange(behind.deviceId, behind.change)
    ) {
      this.behind.delete(taskId);
      return false;
    }
    return true;
  }

  /**
   * Each task whose running turn here this computer's own update would stop
   * now, by its title: what a view confirms an update against
   * (`src/shared/homeUpdate.ts`). Turns on other computers go on there.
   */
  wouldStopHere(): string[] {
    return [...this.host.runtimes()]
      .filter((task) => task.turn.running && this.host.machineOf(task.id) === LOCAL_MACHINE_ID)
      .map((task) => task.title);
  }

  /** A turn began while its computer is being updated: it stops too. */
  turnBegan(task: TaskRuntime): void {
    const update = this.updating.get(this.host.machineOf(task.id));
    if (update?.there) this.holdTurn(task, update);
    else if (update) void this.pauseTurn(task, update);
    if (this.localUpdate && this.heldForUpdate(task.id)) this.stopForUpdate(task, this.localUpdate);
  }

  /**
   * The computer is about to be updated (docs/helper.md, "Updated by its
   * home"): nothing is handed to its crew until the update is over and the
   * computer is back and caught up (`outOfReach`), and each crewmate turn
   * running there stops, as a pause and never a failure, with a lane row
   * that carries it on after.
   *
   * A computer that saves its own work (`there`; docs/helper.md, "Saving
   * its work before an update") stops each turn where nothing is lost and
   * decides when it is saved: this resolves `saved` once it says so, with
   * every stopped turn's end here, telling `waiting` meanwhile which tasks'
   * turns there it waits for. Aborting `signal` first lets the update go
   * (Update later) and resolves `withdrawn`; `resumeAfterUpdate` then lets
   * the computer go. Any other computer's turns are cut, and the update
   * waits at most `QUIT_SETTLE_MS` for them to end there. A second ask
   * joins the first; one after an update whose save there is still being
   * let go starts once it is, and resolves `withdrawn` with nothing paused
   * when `signal` aborts first, or `saved` when `caughtUp` reads true then.
   * Aborting `cut` (the save's limit passed) cuts each held turn there still
   * running, as any other computer's are cut, and resolves `saved` once they
   * ended or `QUIT_SETTLE_MS` passed.
   */
  pauseForUpdate(
    deviceId: string,
    options: {
      signal?: AbortSignal;
      waiting?: (tasks: string[]) => void;
      there?: SaveThere;
      caughtUp?: () => boolean;
      cut?: AbortSignal;
    } = {},
  ): Promise<PauseOutcome> {
    const known = this.updating.get(deviceId);
    if (known) return known.saving;
    if (this.host.disposed()) return Promise.resolve("saved");
    const releasing = this.releasing.get(deviceId);
    if (releasing) {
      // Update later or a restart's limit ends this wait too: then nothing is paused or cut.
      // An update's limit does not; its save goes on within a quit's settle time.
      const { signal } = options;
      const ended = new Promise<void>((resolve) => {
        if (signal?.aborted) resolve();
        else signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      return Promise.race([releasing, ended]).then(() =>
        signal?.aborted
          ? "withdrawn"
          : options.caughtUp?.()
            ? "saved"
            : this.pauseForUpdate(deviceId, options),
      );
    }
    const computer = this.options.machines?.nameOf(deviceId) ?? deviceId;
    const turns = new Map<string, { task: TaskRuntime; row?: number }>();
    const update: RemoteUpdate = {
      computer,
      restart: this.options.restartingOf?.(deviceId) === true,
      there: options.there,
      turns,
      report: () =>
        options.waiting?.(
          [...turns.values()].filter(({ task }) => task.turn.running).map(({ task }) => task.title),
        ),
      saving: Promise.resolve("saved"),
    };
    this.updating.set(deviceId, update);
    const running = [...this.host.runtimes()].filter(
      (task) => task.turn.running && this.host.machineOf(task.id) === deviceId,
    );
    if (options.there) {
      for (const task of running) this.holdTurn(task, update);
      update.saving = this.saveThere(deviceId, update, options.there, options.signal, options.cut);
    } else if (running.length > 0) {
      const stopping = running.map((task) => this.pauseTurn(task, update));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const bound = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, QUIT_SETTLE_MS);
      });
      update.saving = Promise.race([Promise.all(stopping), bound])
        .finally(() => clearTimeout(timer))
        .then(() => "saved" as const);
    }
    return update.saving;
  }

  /**
   * Waits for the computer to save its own crew's work: it decides when it
   * is saved, until `cut` (the save's limit) cuts what still runs there.
   * Update later (`signal`) stops waiting.
   */
  private async saveThere(
    deviceId: string,
    update: RemoteUpdate,
    there: SaveThere,
    signal = new AbortController().signal,
    cut?: AbortSignal,
  ): Promise<PauseOutcome> {
    update.report();
    // Its own ask, so going on without its answer stops asking: a save asked
    // again once the update brought the computer back would hold its turns.
    const asking = new AbortController();
    const withdraw = () => asking.abort(signal.reason);
    if (signal.aborted) withdraw();
    else signal.addEventListener("abort", withdraw, { once: true });
    const answered = there.save(asking.signal).then(() => "answered" as const);
    const cutting = cut ? this.cutThere(update, cut) : undefined;
    try {
      const outcome = await Promise.race([
        there.mayWaitPastTurns ? Promise.race([answered, this.noTurnThere(deviceId)]) : answered,
        ...(cutting ? [cutting] : []),
      ]);
      if (signal.aborted) return "withdrawn";
      if (outcome !== "answered") {
        answered.catch(() => {});
        asking.abort();
      }
      update.report();
      return "saved";
    } catch (caught) {
      if (signal.aborted) return "withdrawn";
      throw caught;
    } finally {
      signal.removeEventListener("abort", withdraw);
    }
  }

  /**
   * Once `cut` aborts, cuts each turn the update holds there that still
   * runs, as `pauseTurn` cuts one, and resolves once each ended or
   * `QUIT_SETTLE_MS` passed: a turn cut there that never says so holds the
   * update no longer than a quit would.
   */
  private async cutThere(update: RemoteUpdate, cut: AbortSignal): Promise<"cut"> {
    if (!cut.aborted)
      await new Promise((resolve) => cut.addEventListener("abort", resolve, { once: true }));
    const running = [...update.turns.values()]
      .map(({ task }) => task)
      .filter((task) => task.turn.running);
    for (const task of running)
      task.session?.abort().catch((caught: unknown) => {
        // Its end comes with the update instead, and is read as the pause.
        console.warn("[crew] a turn the update cut could not be stopped:", caught);
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, QUIT_SETTLE_MS);
    });
    await Promise.race([Promise.all(running.map((task) => this.host.untilTurnOver(task))), bound]);
    clearTimeout(timer);
    return "cut";
  }

  /**
   * Resolves once no turn of the computer's runs, as this Mac records them:
   * each stopped turn's end is here by then, so nothing its save stopped is lost.
   */
  private async noTurnThere(deviceId: string): Promise<"idle"> {
    for (;;) {
      const running = [...this.host.runtimes()].filter(
        (task) => task.turn.running && this.host.machineOf(task.id) === deviceId,
      );
      if (running.length === 0) return "idle";
      await Promise.all(running.map((task) => this.host.untilTurnOver(task)));
    }
  }

  /**
   * One crewmate's turn there is held for its computer's update, which
   * stops it there where nothing is lost: a lane row says why for the turn
   * that carries it on, and its end is a pause (`turnComplete`) - one that
   * kept what it read, unless the computer quit first or stopped it before
   * its model took it. No interrupt is recorded, so a kept merge approval stands.
   * A later turn of a task whose earlier one the update already stopped is
   * held too, carried on by that one's row.
   */
  private holdTurn(task: TaskRuntime, update: RemoteUpdate): void {
    if (task.turn.pause || task.turn.closing || !task.session) return;
    if (task.quietLook !== undefined) {
      task.turn.hold(pauseOfLook(update));
      update.turns.set(task.id, { task });
      void this.host.untilTurnOver(task).then(() => update.report());
      return;
    }
    const kept = this.undelivered(update.turns.get(task.id)?.row);
    const row =
      kept ??
      this.options.inbox.enqueue(task.id, {
        facts: { kind: "turn-resumed", stopped: "update", computer: update.computer },
      });
    task.turn.hold({
      computer: update.computer,
      row,
      ...(update.restart ? { restart: true } : {}),
    });
    if (kept === undefined) this.notePaused(task, update);
    update.turns.set(task.id, { task, row });
    void this.host.untilTurnOver(task).then(() => update.report());
  }

  /**
   * The update is over, whatever came of it: the computer's crew carries
   * on, each paused crewmate with the lane row its pause left - once the
   * computer is back and caught up (`placedCaughtUp`), or now when it
   * never stopped. A computer that saved its own work is let go first, so
   * a turn it did not stop goes on as if never asked.
   */
  resumeAfterUpdate(deviceId: string): void {
    const update = this.updating.get(deviceId);
    if (!update) return;
    this.updating.delete(deviceId);
    if (this.host.disposed()) return;
    if (!update.there) {
      this.carryOn(deviceId);
      return;
    }
    const released: Promise<void> = this.letGoThere(update, update.there)
      .catch((caught: unknown) => {
        console.warn("[crew] a computer's saved work could not be let go:", caught);
      })
      .finally(() => {
        if (this.releasing.get(deviceId) === released) this.releasing.delete(deviceId);
        this.carryOn(deviceId);
      });
    this.releasing.set(deviceId, released);
  }

  /**
   * Lets the computer's save go there: a held turn it did not stop still
   * runs there, so its pause and its lane row go. One it could not be
   * asked about keeps both, and is carried on.
   */
  private async letGoThere(update: RemoteUpdate, there: SaveThere): Promise<void> {
    const answer = await there.release();
    if (!answer) return;
    for (const { task, row } of update.turns.values()) {
      if (answer.stopped.includes(task.id) || task.turn.pause?.row !== row) continue;
      task.turn.takePause();
      if (row !== undefined) this.options.inbox.withdraw([row]);
      this.host.restarts.forget(task.id);
    }
  }

  /** What waited on the computer's lanes goes now, in order. */
  private carryOn(deviceId: string): void {
    if (this.host.disposed()) return;
    const now = this.host.now();
    for (const taskId of this.options.inbox.recipientsWithRows())
      if (this.host.machineOf(taskId) === deviceId) void this.host.sweepTaskLane(taskId, now);
    void this.host.sweepGates(now);
    this.host.broadcastCrewCounts();
  }

  /**
   * One crewmate's turn stops for its computer's update: a lane row says
   * why, for the turn that carries it on, and the turn's end there is a
   * pause (`turnComplete`). No interrupt is recorded, so a kept merge
   * approval stands.
   */
  private async pauseTurn(task: TaskRuntime, update: RemoteUpdate): Promise<void> {
    if (task.turn.pause || task.turn.closing || !task.session) return;
    const { computer } = update;
    if (task.quietLook !== undefined) task.turn.hold(pauseOfLook(update));
    else {
      const row = this.options.inbox.enqueue(task.id, {
        facts: { kind: "turn-resumed", stopped: "update", computer },
      });
      task.turn.hold({ computer, row, ...(update.restart ? { restart: true } : {}) });
      this.notePaused(task, update);
    }
    try {
      await task.session.abort();
    } catch (caught) {
      // Its end comes with the update instead, and is read as the pause.
      console.warn("[crew] a paused turn could not be stopped:", caught);
    }
  }

  /** The lane row, while no turn was handed it yet. */
  private undelivered(row: number | undefined): number | undefined {
    return row !== undefined && this.options.inbox.get(row)?.deliveredAt === null ? row : undefined;
  }

  /** A task paused for its computer's update: its restart record waits, and its timeline says why. */
  private notePaused(task: TaskRuntime, update: RemoteUpdate): void {
    const done = update.restart ? "restarted" : "updated";
    this.host.restarts.observe(task.id);
    this.host.restarts.recordRestartOutcome(task.id, "waiting", remoteUpdateWait(update));
    this.options.tasks.note(task.id, `paused while Infinitary on ${update.computer} is ${done}`, {
      news: true,
    });
  }

  /**
   * This computer's own copy is about to be replaced (docs/alpha.md,
   * "Saving work before an update"). No new turn starts here and what the
   * crew is sent waits on its lanes in order (`heldForUpdate`); each turn
   * running here stops where nothing is lost - the calls it runs finish and
   * keep their results, the ones it would start are refused and say so,
   * and then the turn is cut, with a lane row that carries it on after the
   * restart. Resolves `saved` once every turn here has stopped, telling
   * `waiting` meanwhile which tasks' running work it waits for. Aborting
   * `signal` lets the update go (`releaseUpdate`) and resolves `withdrawn`.
   * A save still waiting `limitMs` after it began cuts each turn still
   * running, and each one it stops from then on, waits at most
   * `QUIT_SETTLE_MS` more for them to end, as a quit does, then resolves
   * `saved` with their rows kept. A second ask joins the
   * first. Turns on other computers go on there, and an idle or paused task
   * is left as it is.
   */
  saveForUpdate(
    options: { signal?: AbortSignal; waiting?: (tasks: string[]) => void; limitMs?: number } = {},
  ): Promise<UpdateSaveOutcome> {
    if (this.localUpdate) return this.localUpdate.saving;
    if (this.host.disposed()) return Promise.resolve("saved");
    const turns = new Map<string, UpdateTurn>();
    const report = () =>
      options.waiting?.(
        [...turns.values()].filter((turn) => turn.running > 0).map((turn) => turn.task.title),
      );
    const update: LocalUpdate = {
      turns,
      stops: new UpdateStops(),
      report,
      saved: false,
      now: false,
      saving: Promise.resolve("saved"),
    };
    this.localUpdate = update;
    for (const task of [...this.host.runtimes()])
      if (task.turn.running && this.heldForUpdate(task.id)) this.stopForUpdate(task, update);
    update.saving = this.saveTurns(update, options.signal, options.limitMs ?? UPDATE_SAVE_LIMIT_MS);
    return update.saving;
  }

  /**
   * Waits for every turn the update stops, including one that began
   * meanwhile, for at most `limitMs` from now: a command that waits on
   * something that never comes, such as checks a conflicted branch never
   * runs, would otherwise hold the update, and every task here behind it.
   * Past it each turn still running is cut, as a quit cuts it, and the
   * save waits for those only as a quit does, at most `QUIT_SETTLE_MS`;
   * every cut turn keeps the lane row that carries it on after the restart.
   */
  private async saveTurns(
    update: LocalUpdate,
    signal: AbortSignal | undefined,
    limitMs: number,
  ): Promise<UpdateSaveOutcome> {
    const settle = (ms: number, atLimit: "limit" | "saved") =>
      update.stops.settle({
        current: () => this.localUpdate === update,
        signal,
        limitMs: ms,
        atLimit,
      });
    let outcome = await settle(limitMs, "limit");
    if (outcome === "limit") {
      update.now = true;
      for (const { task } of update.turns.values())
        if (task.turn.running && task.session?.stopSafely) this.cutTurn(task);
      outcome = await settle(QUIT_SETTLE_MS, "saved");
    }
    // Only Update later, or a save that no longer holds, lets the update go.
    if (outcome === "withdrawn") {
      if (this.localUpdate === update) this.releaseUpdate();
      return outcome;
    }
    update.saved = true;
    update.report();
    return "saved";
  }

  /**
   * Past the save's limit the turn is cut, as a quit cuts it, and its stop ends
   * `stopped`, so the lane row it already has carries it on after the restart.
   */
  private cutTurn(task: TaskRuntime): void {
    task.session?.abort().catch((caught: unknown) => {
      // Its end comes with the update instead, and is read as the pause.
      console.warn("[crew] a turn the update cut could not be stopped:", caught);
    });
  }

  /**
   * One crewmate's turn here stops for this computer's update: a lane row
   * says why for the turn that carries it on, and its end is a pause
   * (`turnComplete`). A session that cannot hold its calls is cut. A later
   * turn of a task whose earlier one the update already stopped stops too,
   * carried on by that one's row.
   */
  private stopForUpdate(task: TaskRuntime, update: LocalUpdate): void {
    const session = task.session;
    const earlier = update.turns.get(task.id)?.row;
    if (
      (earlier !== undefined && task.turn.pause?.row === earlier) ||
      (task.quietLook !== undefined && task.turn.pause !== undefined) ||
      task.turn.closing ||
      !session
    )
      return;
    const kept = this.undelivered(earlier);
    const look = task.quietLook !== undefined;
    const row = look
      ? undefined
      : (kept ??
        this.options.inbox.enqueue(task.id, {
          facts: { kind: "turn-resumed", stopped: "update" },
        }));
    task.turn.hold(row === undefined ? {} : { row });
    if (!look) {
      this.host.restarts.observe(task.id);
      this.host.restarts.recordRestartOutcome(task.id, "waiting", LOCAL_UPDATE_WAIT);
      if (kept === undefined) this.options.tasks.note(task.id, UPDATE_PAUSE_NOTE, { news: true });
    }
    const turn: UpdateTurn = { task, row, running: 0 };
    const stopped = update.stops.stop(session, {
      waiting: (calls) => {
        turn.running = calls.length;
        update.report();
      },
      // Its end comes with the update instead, and is read as the pause.
      failed: (caught) => console.warn("[crew] a paused turn could not be stopped:", caught),
    });
    const ended = stopped.then((outcome) => {
      turn.running = 0;
      if (outcome === "stopped") return this.host.untilTurnOver(task);
      // Let go before it was cut: the turn goes on as if never asked. A
      // row an earlier stopped turn carries on with stays, with its pause.
      if (kept === undefined && task.turn.pause?.row === row) {
        task.turn.takePause();
        if (row !== undefined) this.options.inbox.withdraw([row]);
        this.host.restarts.forget(task.id);
      }
    });
    update.turns.set(task.id, turn);
    update.stops.add(task.id, ended);
    update.report();
    if (update.now && session.stopSafely) this.cutTurn(task);
  }

  /**
   * This computer's update was let go, or did not replace the copy
   * (docs/alpha.md, "Saving work before an update"): a turn still stopping
   * goes on as if never asked, one that stopped carries on from its lane
   * row, and what waited on the lanes goes now, in order.
   */
  releaseUpdate(): void {
    const update = this.localUpdate;
    if (!update) return;
    this.localUpdate = undefined;
    update.stops.withdraw.abort();
    if (this.host.disposed()) return;
    const now = this.host.now();
    for (const taskId of this.options.inbox.recipientsWithRows())
      if (this.host.machineOf(taskId) === LOCAL_MACHINE_ID)
        void this.host.sweepTaskLane(taskId, now);
    void this.host.sweepGates(now);
    this.host.broadcastCrewCounts();
  }

  /**
   * The tasks whose turn this computer's own update stopped and which have
   * not started again, by title: the update's Resuming work.
   */
  resumingAfterUpdate(): string[] {
    return this.resumingByComputer().get(LOCAL_MACHINE_ID) ?? [];
  }

  /** Monotonic version of the inbox backing `resumingByComputer`, for cache invalidation. */
  resumingVersion(): number {
    return this.options.inbox.changeSeq();
  }

  /**
   * The tasks whose turn an update stopped and which have not started
   * again, by title, under the computer that update was of - this
   * computer's own under `LOCAL_MACHINE_ID` - read once for every
   * computer's Resuming work.
   */
  resumingByComputer(): Map<string, string[]> {
    const byComputer = new Map<string, string[]>();
    for (const taskId of this.options.inbox.recipientsWithRows()) {
      const on = new Set<string>();
      for (const row of this.options.inbox.allFor(taskId))
        if (
          row.deliveredAt === null &&
          row.facts?.kind === "turn-resumed" &&
          row.facts.stopped === "update"
        )
          on.add(row.facts.computer === undefined ? LOCAL_MACHINE_ID : this.host.machineOf(taskId));
      const title = on.size > 0 ? this.options.tasks.get(taskId)?.title : undefined;
      if (title)
        for (const computer of on)
          byComputer.set(computer, [...(byComputer.get(computer) ?? []), title]);
    }
    return byComputer;
  }
}

/**
 * A quiet look an update stops (docs/report-sort.md, "The quiet look"): its
 * pause writes no note, sets no restart watch and keeps no lane row, since a
 * row would run the look again as an ordinary turn past the cache's hour;
 * the look's end drops it and the task rests as it was.
 */
function pauseOfLook(update: RemoteUpdate): TurnPause {
  return { computer: update.computer, ...(update.restart ? { restart: true } : {}) };
}
