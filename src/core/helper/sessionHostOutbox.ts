import { type PlacedEvent, type PlacedEventRecord, placedEventsAnswerSchema } from "@shared/work";
import { eventsForHome } from "../antigravity/placedContract";
import { HomeLinkStoppedError } from "../devices/homeLink";
import type { SessionEvent } from "../session/session";
import type { PlacedTaskState } from "./placedTasks";
import type { SessionHostOptions } from "./sessionHostOptions";

type Flush = { seq: number; resolve: () => void; reject: (error: Error) => void };

export type OutboxTask = {
  readonly task: string;
  state: PlacedTaskState;
  /** Every event after the home's `kept`, in order. */
  outbox: PlacedEventRecord[];
  /** Events not yet asked of the outbox's writer. */
  unwritten: PlacedEventRecord[];
  /** The newest event number on disk here: only events up to it are sent (`PlacedTasks.keepEvents`). */
  synced: number;
  /** The newest number the home said it has. */
  through: number;
  sending: boolean;
  /** The home refused this task's events; nothing more is sent until it is in reach again. */
  refused: boolean;
  flushes: Flush[];
  /** Its folder was removed (`inf:session:remove`): nothing of it is written again. */
  removed: boolean;
};

type OutboxHost = {
  held: () => Iterable<OutboxTask>;
  now: () => number;
  log: (line: string) => void;
  stopped: () => boolean;
  live: () => boolean;
  updateHolding: () => boolean;
  homeTakesAntigravity: () => boolean;
};

export class SessionHostOutbox {
  private writeTimer: NodeJS.Immediate | undefined;

  constructor(
    private readonly options: Pick<SessionHostOptions, "tasks" | "ask">,
    private readonly host: OutboxHost,
  ) {}

  clearWriteTimer(): void {
    if (this.writeTimer) clearImmediate(this.writeTimer);
    this.writeTimer = undefined;
  }

  /** One thing the conversation did, numbered, kept until the home keeps it, and sent. */
  record(held: OutboxTask, event: SessionEvent | PlacedEvent): void {
    const seq = held.state.seq + 1;
    held.state = {
      ...held.state,
      seq,
      ...(event.type === "continuation_started" ? { continuing: true as const } : {}),
      ...(event.type === "continuation_ended" ? { continuing: undefined } : {}),
      // A turn starts here, from the home's prompt or by itself, while no
      // save holds: what an update's save did is over (`markStop`).
      ...((event.type === "turn_started" || event.type === "continuation_started") &&
      !this.host.updateHolding()
        ? { updateStop: undefined }
        : {}),
    };
    const record: PlacedEventRecord = { seq, at: this.host.now(), event: event as PlacedEvent };
    held.outbox.push(record);
    held.unwritten.push(record);
    // Keep the boundary even if the home acknowledges and trims its outbox entry.
    if (event.type === "continuation_started" || event.type === "continuation_ended")
      this.writeOut(held);
    // A burst of words is one write.
    if (!this.writeTimer)
      this.writeTimer = setImmediate(() => {
        this.writeTimer = undefined;
        for (const each of this.host.held()) this.writeEvents(each);
      });
    this.pump(held);
  }

  writeEvents(held: OutboxTask): void {
    if (held.unwritten.length === 0 || held.removed) return;
    const records = held.unwritten;
    held.unwritten = [];
    try {
      this.options.tasks.keepEvents(held.task, records);
    } catch (error) {
      // Asked again with the next ones: a later event is never on disk before these.
      held.unwritten = [...records, ...held.unwritten];
      this.host.log(`could not keep ${held.task}'s events: ${messageOf(error)}`);
    }
  }

  /** The events and the state, asked of the outbox's writer in that order (`PlacedTasks.saveState`). */
  writeOut(held: OutboxTask): void {
    if (held.removed) return;
    this.writeEvents(held);
    try {
      this.options.tasks.saveState(held.task, held.state);
    } catch (error) {
      this.host.log(`could not keep ${held.task}'s state: ${messageOf(error)}`);
    }
  }

  /** Sends the next events the home does not have, one request at a time. */
  pump(held: OutboxTask): void {
    if (held.sending || held.refused || held.removed || this.host.stopped() || !this.host.live())
      return;
    // On disk before it is sent: what the home has not kept survives a quit,
    // and a start after a power loss never numbers an event the home holds.
    const batch = eventsForHome(held, this.host.homeTakesAntigravity());
    if (batch.length === 0) {
      this.settleFlushes(held);
      return;
    }
    held.sending = true;
    this.options
      .ask("inf:work:events", [{ task: held.task, events: batch }])
      .then(
        (raw) => {
          // Stopping first: the run that starts next from this folder may
          // already have gone on, so this answer writes nothing over it; that
          // run sends again what the home had not kept, and the home skips
          // what it has (INF-151).
          if (held.removed || this.host.stopped()) return;
          const answer = placedEventsAnswerSchema.parse(raw);
          held.through = Math.min(answer.through, held.state.seq);
          const kept = Math.min(answer.kept, held.state.seq);
          if (kept > held.state.kept) {
            held.state = { ...held.state, kept };
            held.outbox = held.outbox.filter((record) => record.seq > kept);
            // Each event the state numbers is asked of the writer before it.
            this.writeEvents(held);
            try {
              this.options.tasks.trim(held.task, kept);
              this.options.tasks.saveState(held.task, held.state);
            } catch (error) {
              this.host.log(`could not forget ${held.task}'s kept events: ${messageOf(error)}`);
            }
          }
        },
        (error: unknown) => {
          if (this.host.stopped()) return;
          held.refused = true;
          this.host.log(`the home refused ${held.task}'s events: ${messageOf(error)}`);
          if (held.state.closed) this.letGoOfEvents(held);
        },
      )
      .finally(() => {
        held.sending = false;
        this.settleFlushes(held);
        this.pump(held);
      });
  }

  /**
   * The home refused the events of a conversation it closed here for good,
   * and it takes no event of a task it closed: they go, from memory and from
   * the outbox, so no welcome or later start sends them again (INF-2080).
   * A refusal of an open conversation's events may pass, so those wait.
   */
  private letGoOfEvents(held: OutboxTask): void {
    if (held.removed) return;
    held.outbox = [];
    held.unwritten = [];
    // Nothing of it is left to wait for, after a welcome or a restart too:
    // a save waits on every event past `kept` (INF-11578).
    held.state = { ...held.state, kept: held.state.seq };
    held.through = held.state.seq;
    try {
      // After every event already asked of the writer, and nothing newer is.
      this.options.tasks.trim(held.task, held.state.seq, false);
      this.options.tasks.saveState(held.task, held.state);
    } catch (error) {
      this.host.log(`could not let go of ${held.task}'s refused events: ${messageOf(error)}`);
    }
  }

  /** Resolves once the home has every event written before now, or refused them. */
  flushed(held: OutboxTask, signal?: AbortSignal): Promise<void> {
    const seq = held.state.seq;
    if (held.through >= seq || held.refused) return Promise.resolve();
    if (this.host.stopped()) return Promise.reject(new HomeLinkStoppedError(false));
    return new Promise((resolve, reject) => {
      const abort = () => {
        held.flushes = held.flushes.filter((entry) => entry !== flush);
        reject(signal?.reason);
      };
      const flush = {
        seq,
        resolve: () => {
          signal?.removeEventListener("abort", abort);
          resolve();
        },
        reject: (error: Error) => {
          signal?.removeEventListener("abort", abort);
          reject(error);
        },
      };
      signal?.addEventListener("abort", abort, { once: true });
      held.flushes.push(flush);
      this.pump(held);
    });
  }

  private settleFlushes(held: OutboxTask): void {
    const waiting = held.flushes;
    held.flushes = [];
    for (const flush of waiting) {
      if (held.refused || held.through >= flush.seq) flush.resolve();
      else held.flushes.push(flush);
    }
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
