import { type ComputerLoadReading, loadRunsKey } from "@shared/load";
import {
  type ComputerResourcesView,
  RESOURCE_DEMAND_LEASE_MS,
  RESOURCE_REFRESH_MS,
} from "@shared/resources";
import { type StepRunner, unstepped } from "../freeze/passSteps";
import { ownInterval, type Repeat } from "../restClock";
import type { ComputerResources } from "./computerResources";
import type { DiskComputerSample } from "./diskWarning";

const IDLE_DISK_INTERVAL_MS = 5_000;

/**
 * One demand-leased resource source for every screen and panel of this home.
 * Read requests renew demand and return the shared cache; they never start
 * independent sampling loops. Pushes fan each completed reading out to all
 * clients. No history, settings or database writes belong on this path.
 */
export class ComputerResourceFeed {
  private demandedUntil = 0;
  private stopIdle?: () => void;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly refreshing = new Map<string | null, Promise<void>>();
  private readonly started = new Map<string | null, number>();
  private readonly sampling = new Set<() => void>();
  /** Who waits for a computer's next round (`readNext`), handed to the round that starts after them. */
  private readonly awaiting = new Map<string | null, (() => void)[]>();
  private readonly stop: (() => void)[];
  private stopped = false;
  /** The computers and declared runs the last push carried, to tell a task change that moved them. */
  private published: string | undefined;

  constructor(
    private readonly options: {
      resources: Pick<ComputerResources, "read" | "refresh" | "sampledAt">;
      idleDisk?: {
        poll: ComputerResources["pollDisk"];
        observe: (reading: DiskComputerSample) => void;
        /** The clock the idle reading repeats on: the rest clock in the app, its own interval unless told. */
        repeat?: Repeat;
      };
      /** Home first, then paired work computers; never control-only devices. */
      computers: () => { computerId: string | null; label: string }[];
      onComputers: (listener: () => void) => () => void;
      /**
       * Task changes. One can start crew work or move a computer's declared
       * runs, never the computers list or a resource reading, so it re-sends
       * only when demand starts or the runs moved (INF-2420).
       */
      onWork?: (listener: () => void) => () => void;
      /** ComputerResources invalidates its receiver before this listener runs. */
      onContact: (listener: (contact: { deviceId: string }) => void) => () => void;
      emit: (view: ComputerResourcesView) => void;
      /** Crew work keeps observations alive even with no screen subscriber. */
      working?: () => boolean;
      load?: (computerId: string | null) => ComputerLoadReading | undefined;
      refreshLoad?: (computerId: string | null) => Promise<unknown>;
      now?: () => number;
      /** Times its rounds and their pushes for the freeze recorder (`PassSteps.run`), tallied. */
      step?: StepRunner;
    },
  ) {
    const changed = () => {
      if (!this.demanded()) return;
      // Publish missing/out-of-reach immediately, never retain an old connection's value.
      this.publish();
      this.refresh();
      if (!this.timer) this.tick();
    };
    const worked = () => {
      if (!this.demanded()) return;
      if (!this.timer) return this.tick();
      if (workKey(this.snapshot()) !== this.published) this.publish();
      this.refresh();
    };
    this.stop = [
      options.onComputers(changed),
      options.onContact(({ deviceId }) => {
        this.started.delete(deviceId);
        changed();
      }),
      ...(options.onWork ? [options.onWork(worked)] : []),
    ];
    if (options.working?.()) this.tick();
    if (options.idleDisk) {
      const { poll, observe, repeat = ownInterval } = options.idleDisk;
      this.stopIdle = repeat(IDLE_DISK_INTERVAL_MS, () => {
        if (this.demanded()) return;
        for (const computer of options.computers()) {
          poll(computer.computerId, (sample) => {
            if (!this.stopped && !this.demanded()) observe({ ...computer, sample });
          });
        }
      });
    }
  }

  /** A catalog read is a bounded lease, renewed while a subscriber is present. */
  read(): ComputerResourcesView {
    if (!this.stopped) {
      this.demandedUntil = this.now() + RESOURCE_DEMAND_LEASE_MS;
      if (!this.timer) this.tick();
    }
    return this.snapshot();
  }

  /** A start needs this shared round's answer, not its initial empty cache. */
  async readCurrent(): Promise<ComputerResourcesView> {
    this.read();
    await Promise.all(this.refreshing.values());
    return this.snapshot();
  }

  /**
   * The next round of each named computer, one that starts after this call.
   * It measures on from the end of the last, on the feed's two-second
   * cadence, so its window is longer than a quiet feed's first quarter second.
   */
  async readNext(computerIds: readonly (string | null)[]): Promise<ComputerResourcesView> {
    this.read();
    if (!this.stopped) {
      await Promise.all(
        computerIds.map(
          (computerId) =>
            new Promise<void>((resolve) => {
              this.awaiting.set(computerId, [...(this.awaiting.get(computerId) ?? []), resolve]);
            }),
        ),
      );
    }
    return this.snapshot();
  }

  /**
   * Runs just before this feed asks for new readings, so whatever a listener
   * notes there happened before every sample those readings carry.
   */
  onSample(listener: () => void): () => void {
    this.sampling.add(listener);
    return () => this.sampling.delete(listener);
  }

  /** When a computer's fresh reading was asked for, on the receiver's clock; undefined unless fresh. */
  sampledAt(computerId: string | null): number | undefined {
    return this.options.resources.sampledAt(computerId);
  }

  /** Current receiver ages, without extending demand or initiating a sample. */
  snapshot(): ComputerResourcesView {
    return {
      computers: this.options.computers().map((computer) => ({
        ...computer,
        reading: this.options.resources.read(computer.computerId),
        ...(this.options.load ? { load: this.options.load(computer.computerId) } : {}),
      })),
    };
  }

  dispose(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.stopIdle?.();
    this.timer = undefined;
    this.started.clear();
    this.sampling.clear();
    for (const computerId of [...this.awaiting.keys()]) this.answerWaiting(computerId);
    for (const stop of this.stop) stop();
  }

  private tick(): void {
    this.timer = undefined;
    if (!this.demanded()) return;
    // Re-publish ages even when a silent peer's request is still held single-flight.
    this.publish();
    this.refresh();
    this.timer = setTimeout(
      () => this.step("resource-feed", () => this.tick(), { tally: true }),
      RESOURCE_REFRESH_MS,
    );
    this.timer.unref();
  }

  private step(name: string, run: () => void, options: { tally: true }): void {
    (this.options.step ?? unstepped)(name, run, options);
  }

  private refresh(): void {
    const computers = this.options.computers();
    const known = new Set(computers.map(({ computerId }) => computerId));
    for (const computerId of this.started.keys()) {
      if (!known.has(computerId)) this.started.delete(computerId);
    }
    // A computer no longer listed has no next round to wait for.
    for (const computerId of [...this.awaiting.keys()]) {
      if (!known.has(computerId)) this.answerWaiting(computerId);
    }
    const now = this.now();
    const due = computers.filter(({ computerId }) => {
      if (this.refreshing.has(computerId)) return false;
      const started = this.started.get(computerId);
      return started === undefined || now < started || now - started >= RESOURCE_REFRESH_MS;
    });
    if (due.length === 0) return;
    for (const listener of this.sampling) listener();
    for (const { computerId } of due) {
      this.started.set(computerId, now);
      const waiting = this.awaiting.get(computerId) ?? [];
      this.awaiting.delete(computerId);
      const reading = Promise.all([
        this.options.resources.refresh(computerId),
        this.options.refreshLoad?.(computerId),
      ])
        .then(() =>
          this.step(
            "resource-feed",
            () => {
              if (this.demanded()) this.publish();
            },
            { tally: true },
          ),
        )
        .finally(() => {
          this.refreshing.delete(computerId);
          for (const answer of waiting) answer();
        });
      this.refreshing.set(computerId, reading);
    }
  }

  private answerWaiting(computerId: string | null): void {
    const waiting = this.awaiting.get(computerId) ?? [];
    this.awaiting.delete(computerId);
    for (const answer of waiting) answer();
  }

  private publish(): void {
    const view = this.snapshot();
    this.published = workKey(view);
    this.options.emit(view);
  }

  private demanded(): boolean {
    return !this.stopped && (this.now() < this.demandedUntil || this.options.working?.() === true);
  }

  private now(): number {
    return (this.options.now ?? (() => performance.now()))();
  }
}

/** What a task change can move in a push: the computers and their declared runs, never a reading's or a run's age. */
function workKey(view: ComputerResourcesView): string {
  return JSON.stringify(
    view.computers.map(({ computerId, label, load }) => [
      computerId,
      label,
      load ? [load.status, loadRunsKey(load.runs)] : null,
    ]),
  );
}
