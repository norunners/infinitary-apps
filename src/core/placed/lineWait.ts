import type { LoadDemand, LoadRun } from "@shared/load";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { ComputerResourcesView } from "@shared/resources";
import type { TypedWake } from "../orchestrator/wakes";
import { pressureBlocksAdmission, resourceCapacity } from "./resourceCapacity";

export const LINE_WAIT_BOUND_MS = 30 * 60_000;
const ONCE_PREFIX = "line-wait:";

type Computer = { computerId: string | null; label: string };
/** A computer a move may go to, `moveTo` the value move_task's computer takes for it. */
type MoveDestination = Computer & { moveTo: string };
type TaskRun = LoadRun & { key: string; taskState: "open" | "finished" | "unknown" };
/**
 * The room the waiting computer's line last compared its first waiting run's ask
 * against: the sampled room less what running runs reserve, or installed memory
 * when nothing runs. A sampled reading alone can show far more than the line gives.
 */
export type LineRoom = { id: string; key: string; ask: LoadDemand; free: LoadDemand };
/**
 * A task with a run past the bound in this computer's line that could move
 * now: the oldest wait of its runs, where it could go, and what its move
 * would still wait for once its waiting run left the line.
 */
export type LineMoveOffer = {
  taskId: string;
  key: string;
  ageMs: number;
  to: MoveDestination[];
  waitsFor?: string[];
};
export type LineWaitFacts = Computer & {
  kind: "line-wait";
  run: TaskRun & { ageMs: number };
  running: TaskRun[];
  lineRoom?: LineRoom;
  destinations: (Computer & { room: LoadDemand })[];
  /** The one move card this computer's line keeps (`lineMoveCard`). */
  card?: string;
  /** Every task in this computer's line that could move when the wake was queued. */
  movable?: LineMoveOffer[];
  /** A wake saved before `movable`: this run's own destinations, without `moveTo`. */
  moveDestinations?: Computer[];
};

/**
 * The id of the one card offering moves out of a computer's line, so each
 * later wait revises that card instead of raising another beside it.
 */
export function lineMoveCard(computerId: string | null): string {
  return `line-move-${(computerId ?? "home").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

/** The value move_task's computer takes for a computer the line names. */
function moveTo({ computerId, label }: Computer): MoveDestination {
  return { computerId, label, moveTo: computerId ?? RUNS_ON_THIS_MAC };
}

/** What a wake offers, reading a wake saved before `movable` as an offer for its own run. */
export function lineMoveOffers(facts: LineWaitFacts): LineMoveOffer[] {
  if (facts.movable) return facts.movable;
  const to = (facts.moveDestinations ?? []).map(moveTo);
  return to.length
    ? [{ taskId: facts.run.taskId, key: facts.run.key, ageMs: facts.run.ageMs, to }]
    : [];
}

/** One notice per waiting hold, regardless of how often the resource feed rereads it. */
export class LineWait {
  private readonly told: Set<string>;
  private readonly pending = new Set<string>();

  constructor(
    private readonly options: {
      task: (taskId: string) => Pick<TaskRun, "key" | "taskState"> | undefined;
      takesWork: (computerId: string) => boolean;
      moveDestinations: (taskId: string, computers: Computer[]) => Promise<Computer[]>;
      /** What a move of the task asked now would wait for once its waiting runs left the line. */
      waitsFor?: (taskId: string) => string[];
      /**
       * The id the line's card goes up under: emit_card refuses a card with
       * actions under an id the captain already answered with a choice, so
       * after a choice the next wait offers the next id in the series.
       */
      cardId?: (stableId: string) => string;
      snapshot: () => ComputerResourcesView;
      notify: (wake: TypedWake) => unknown;
      heard: (prefix: string) => string[];
    },
  ) {
    this.told = new Set(options.heard(ONCE_PREFIX));
  }

  observe(view: ComputerResourcesView): void {
    for (const facts of this.waits(view)) {
      const once = `${ONCE_PREFIX}${facts.computerId ?? "home"}:${facts.run.id}`;
      if (!this.told.has(once) && !this.pending.has(once)) this.queue(once, facts, view);
    }
  }

  private *waits(view: ComputerResourcesView): Generator<LineWaitFacts> {
    const ready = view.computers.flatMap(({ computerId, label, load, reading }) => {
      if (load?.status !== "fresh" || load.runs.length > 0) return [];
      if (computerId !== null && !this.options.takesWork(computerId)) return [];
      if (reading.status !== "fresh" || pressureBlocksAdmission(reading.observation.memory))
        return [];
      const room = resourceCapacity(reading);
      return room ? [{ computerId, label, room }] : [];
    });
    const keyed = (run: LoadRun): TaskRun => ({
      ...run,
      ...(this.options.task(run.taskId) ?? { key: run.taskId, taskState: "unknown" }),
    });
    for (const { computerId, label, load } of view.computers) {
      if (load?.status !== "fresh") continue;
      const first = load.runs.find((run) => run.state === "waiting" && run.free);
      const lineRoom: LineRoom | undefined = first?.free && {
        id: first.id,
        key: keyed(first).key,
        ask: first.demand,
        free: first.free,
      };
      let running: TaskRun[] | undefined;
      for (const run of load.runs) {
        const { ageMs } = run;
        if (run.state !== "waiting" || ageMs === undefined || ageMs < LINE_WAIT_BOUND_MS) continue;
        running ??= load.runs.filter((other) => other.state === "running").map(keyed);
        const destinations = ready.filter(
          (other) =>
            other.computerId !== computerId &&
            other.room.cpu >= run.demand.cpu &&
            other.room.memoryBytes >= run.demand.memoryBytes,
        );
        yield {
          kind: "line-wait",
          computerId,
          label,
          run: { ...keyed(run), ageMs },
          running,
          ...(lineRoom ? { lineRoom } : {}),
          destinations,
        };
      }
    }
  }

  private queue(once: string, facts: LineWaitFacts, view: ComputerResourcesView): void {
    const stable = lineMoveCard(facts.computerId);
    const card = this.options.cardId?.(stable) ?? stable;
    const notify = (current: LineWaitFacts, movable: LineMoveOffer[]) => {
      this.told.add(once);
      this.options.notify({
        facts: movable.length ? { ...current, card, movable } : current,
        once,
      });
    };
    // Every long wait in this line is offered on the one card, not only this run.
    const line = [...this.waits(view)].filter(
      (wait) => wait.computerId === facts.computerId && wait.destinations.length > 0,
    );
    if (line.length === 0) {
      notify(facts, []);
      return;
    }
    this.pending.add(once);
    const publish = (eligible: Map<string, Computer[]>) => {
      this.pending.delete(once);
      // The qualifying observation earns the wake; only the move offer needs current room and a current wait.
      const current = [...this.waits(this.options.snapshot())].filter(
        (wait) => wait.computerId === facts.computerId,
      );
      const offered = new Map<string, LineMoveOffer>();
      for (const wait of current.sort((a, b) => b.run.ageMs - a.run.ageMs)) {
        const checked = eligible.get(wait.run.id) ?? [];
        const to = wait.destinations
          .filter(({ computerId }) => checked.some((each) => each.computerId === computerId))
          .map(moveTo);
        if (!to.length || offered.has(wait.run.taskId)) continue;
        const waitsFor = this.options.waitsFor?.(wait.run.taskId) ?? [];
        offered.set(wait.run.taskId, {
          taskId: wait.run.taskId,
          key: wait.run.key,
          ageMs: wait.run.ageMs,
          to,
          ...(waitsFor.length ? { waitsFor } : {}),
        });
      }
      const movable = [...offered.values()];
      const own = current.find((wait) => wait.run.id === facts.run.id);
      if (own) {
        notify(own, movable);
        return;
      }
      const { lineRoom: _lineRoom, ...observedWait } = facts;
      notify({ ...observedWait, destinations: [] }, movable);
    };
    void Promise.all(
      line.map((wait) =>
        this.options.moveDestinations(wait.run.taskId, wait.destinations).then(
          (eligible) => [wait.run.id, eligible] as const,
          () => [wait.run.id, [] as Computer[]] as const,
        ),
      ),
    ).then((checked) => publish(new Map(checked)));
  }
}
