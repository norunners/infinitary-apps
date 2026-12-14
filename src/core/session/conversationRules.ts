import type { JobExit } from "../jobs/jobManager";
import type { ClientBackgroundTask } from "./session";

/**
 * The rules about a crewmate's conversation that hold wherever it runs, on
 * the home or on a computer that runs work (docs/helper.md, "A new
 * feature"): written once here and read by both sides' holders, the home's
 * crew (`CrewSessions`, `CrewToolHooks`, `CrewSupervisor`, boot recovery)
 * and a computer's `SessionHost`. What differs between them is where the
 * rows are kept (`JobRowStore`) and how an owner is told (`JobEnds.tell`).
 *
 * - When a conversation counts as busy or working, and when its client may
 *   be let go.
 * - Every background job's end - its exit, a job a stop or crash of the
 *   computer running it cut off, and a Claude client's background task
 *   that ended with its client - reaches its owner exactly once, across any
 *   restart of either computer: its row stays kept until its owner's home
 *   has kept the end, and the home keeps each job's end once.
 * - The provider's retries a crewmate's turn gets.
 */

/** The provider's retries a crewmate's turn gets when routing named none. */
export const CREWMATE_RETRIES = 2;

/** What a holder knows of one conversation now. */
export type ConversationFacts = {
  /** An opening, or a move, is under way: what it opens is not known yet. */
  opening: boolean;
  /** A prompt's turn its holder started, from its start until its end is written. */
  turn: boolean;
  /** The live session says it works: a prompt's turn, or one its crewmate carries on by itself. */
  streaming: boolean;
  /** Background tasks its own client runs (a Claude conversation's). */
  clientTasks: number;
};

/** In a turn, opening or streaming: nothing else may write its files or end its client now. */
export function conversationBusy(facts: ConversationFacts): boolean {
  return facts.opening || facts.turn || facts.streaming;
}

/** Busy, or its client still runs background work of its own that ends with the client. */
export function conversationWorking(facts: ConversationFacts): boolean {
  return conversationBusy(facts) || facts.clientTasks > 0;
}

/**
 * Whether a conversation keeps its client when asked to let it go
 * (docs/claude-client.md, "A waiting client lets go"). Any let-go waits
 * out a busy conversation; the idle let-go also waits out work its client
 * runs, the task's own background jobs, and messages waiting for it.
 */
export function keepsClient(
  facts: ConversationFacts & { jobs?: number; waiting?: number },
  idle: boolean,
): boolean {
  if (!idle) return conversationBusy(facts);
  return conversationWorking(facts) || (facts.jobs ?? 0) > 0 || (facts.waiting ?? 0) > 0;
}

/**
 * One background job as its computer keeps it: a shell job from its start,
 * or a Claude client's background task from when its client first named
 * it, until its owner's home has kept its end.
 */
export type JobRow = {
  id: string;
  /** The task, or `firstmate`, that started it. */
  ownerId: string;
  command: string;
  /** On the clock of the computer it runs on. */
  startedAt: number;
  /** That computer's stop killed it, at this time on its clock. */
  stoppedAt?: number;
  /** How it ended, kept until its owner's home kept it. */
  exit?: KeptExit;
};

export type KeptExit = {
  exitCode: number | null;
  durationMs: number;
  tail: string;
  /** It ended with the Claude client it ran in, while its computer ran on. */
  interrupted?: "client";
  /** Its owner stopped it by its id (`JobExit.stopped`). */
  stopped?: "owner";
};

/**
 * Where a computer keeps its job rows, which outlive the process: the
 * home's `jobs` table (`JobStore`), or each task's `jobs.json` on a
 * computer that runs work (`PlacedTasks.jobRowStore`).
 */
export type JobRowStore = {
  /** Every row kept now, oldest first. */
  rows(): JobRow[];
  /** Adds the row, or replaces the one with its id. */
  keep(row: JobRow): void;
  forget(id: string, ownerId: string): void;
  /** The stop of the computer it runs on killed it at `at`: its end, told at the next start, says so. */
  markStopped(id: string, ownerId: string, at: number): void;
  /** Runs `run` so its row changes and whatever it tells land together or not at all, where the store can. */
  atomically?<T>(run: () => T): T;
};

/** Rows that end with their holder, for a crew whose app keeps none of its own. */
export function memoryJobRows(): JobRowStore {
  const rows = new Map<string, JobRow>();
  return {
    rows: () => [...rows.values()],
    keep: (row) => void rows.set(row.id, row),
    forget: (id) => void rows.delete(id),
    markStopped: (id, _ownerId, at) => {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, stoppedAt: at });
    },
  };
}

/**
 * What a job's row says of its end: its kept exit, or that it never exited
 * where it ran, because that computer's stop killed it (`quit`) or the
 * computer ended without its stop (`crash`), so its command may have run on.
 */
export function jobEnd(row: JobRow): JobExit {
  if (row.exit) return { jobId: row.id, ownerId: row.ownerId, command: row.command, ...row.exit };
  return {
    jobId: row.id,
    ownerId: row.ownerId,
    command: row.command,
    exitCode: null,
    durationMs: Math.max(0, (row.stoppedAt ?? row.startedAt) - row.startedAt),
    tail: "",
    interrupted: row.stoppedAt === undefined ? "crash" : "quit",
  };
}

/**
 * How telling an owner a job's end went: its home kept it, or will never
 * take it (nobody waits on it any more, or it was refused), so its row
 * goes; or it went unanswered (this computer is stopping, or the request
 * gave up waiting), so its row stays for the next start. A link that only
 * dropped asks again by itself on each new connection, so it is never
 * unanswered for that alone.
 */
export type Told = "kept" | "refused" | "later";

/**
 * Every background job's end reaches its owner exactly once (the module
 * comment): an end is kept on its row before it is told, and the row goes
 * only once its owner's home kept it or will never take it. A row a
 * restart finds is told at the start, before anything of the new run.
 * Whoever receives an end keeps it once by its job's id, so an end told
 * again after a lost answer is kept once.
 */
export class JobEnds {
  /** The client background tasks each owner's open conversation runs, by their rows. */
  private readonly client = new Map<string, Map<string, JobRow>>();

  constructor(
    private readonly options: {
      store: JobRowStore;
      /** Tells the end to its owner. A synchronous answer lands with the row's change. */
      tell: (end: JobExit) => Told | Promise<Told>;
      now: () => number;
      log?: (line: string) => void;
    },
  ) {}

  /** At a start, before anything of this run: each row the last run left, told once. */
  recover(): void {
    for (const row of this.options.store.rows()) this.settle(row);
  }

  /** A shell job exited on its own: its end is kept on its row, then told. */
  exited(exit: JobExit): void {
    const row: JobRow = {
      id: exit.jobId,
      ownerId: exit.ownerId,
      command: exit.command,
      startedAt: this.options.now() - exit.durationMs,
      exit: {
        exitCode: exit.exitCode,
        durationMs: exit.durationMs,
        tail: exit.tail,
        ...(exit.interrupted === "client" ? { interrupted: "client" as const } : {}),
        ...(exit.stopped === "owner" ? { stopped: "owner" as const } : {}),
      },
    };
    this.settle(row, true);
  }

  /**
   * The background tasks an owner's client names now. A task it no longer
   * names ended in the client's sight, which tells its own model, so its row
   * goes; a new one gets a row. A source that names none (`undefined`), such
   * as a session whose client runs none, changes nothing.
   */
  clientNamed(ownerId: string, named: readonly ClientBackgroundTask[] | undefined): void {
    if (named === undefined) return;
    const kept = this.client.get(ownerId) ?? new Map<string, JobRow>();
    const live = new Set(named.map((task) => task.id));
    for (const id of [...kept.keys()]) {
      if (live.has(id)) continue;
      kept.delete(id);
      this.options.store.forget(id, ownerId);
    }
    for (const task of named) {
      if (kept.has(task.id)) continue;
      const row: JobRow = {
        id: task.id,
        ownerId,
        command: task.description,
        startedAt: this.options.now(),
      };
      kept.set(task.id, row);
      this.options.store.keep(row);
    }
    if (kept.size > 0) this.client.set(ownerId, kept);
    else this.client.delete(ownerId);
  }

  /** The client background tasks an owner's open conversation runs now. */
  clientTasks(ownerId: string): ReadonlyMap<string, JobRow> {
    return this.client.get(ownerId) ?? new Map();
  }

  /**
   * The owner's client ended while its computer runs on (it was let go, it
   * moved, or it stopped by itself), and each background task it still ran
   * ended with it: each end is told once, so its crewmate never waits on it.
   */
  clientEnded(ownerId: string): void {
    const kept = this.client.get(ownerId);
    this.client.delete(ownerId);
    for (const row of kept?.values() ?? [])
      this.settle(
        {
          ...row,
          exit: {
            exitCode: null,
            durationMs: Math.max(0, this.options.now() - row.startedAt),
            tail: "",
            interrupted: "client",
          },
        },
        true,
      );
  }

  /** This computer stops, and the owner's client with it: its rows say so, for the next start to tell. */
  clientStopping(ownerId: string): void {
    const kept = this.client.get(ownerId);
    this.client.delete(ownerId);
    const at = this.options.now();
    for (const row of kept?.values() ?? []) this.options.store.markStopped(row.id, ownerId, at);
  }

  /** The owner's conversation closed for good: nobody waits on its client's tasks. */
  clientClosed(ownerId: string): void {
    const kept = this.client.get(ownerId);
    this.client.delete(ownerId);
    for (const row of kept?.values() ?? []) this.options.store.forget(row.id, ownerId);
  }

  /** Keeps the row's end when it is news, tells it, and lets the row go once it is kept or refused. */
  private settle(row: JobRow, keep = false): void {
    const { store } = this.options;
    const end = jobEnd(row);
    const run = (): Told | Promise<Told> => {
      if (keep) store.keep(row);
      const told = this.options.tell(end);
      if (told === "kept" || told === "refused") store.forget(row.id, row.ownerId);
      return told;
    };
    const told = store.atomically ? store.atomically(run) : run();
    if (typeof told === "string") return;
    void told.then(
      (outcome) => {
        if (outcome !== "later") store.forget(row.id, row.ownerId);
      },
      (error: unknown) => {
        // Its row stays, so the next start tells it again.
        // i18n-exempt: a line in the app's own log, for a developer.
        this.options.log?.(
          `the end of job ${row.id} was not told: ${error instanceof Error ? error.message : String(error)}`,
        );
      },
    );
  }
}
