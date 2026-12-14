import { type FSWatcher, watch } from "node:fs";
import { type ManagedPolicy, policyOf } from "@shared/managedPolicy";
import { hostPlatform } from "../platform";
import type { StandIns } from "../standIns";
import {
  isFolder,
  type PolicyIo,
  type PolicyPlaces,
  policyPlacesFor,
  readPolicySources,
  systemPolicyIo,
  watchedFolders,
} from "./readPolicy";

/**
 * How often the places are read again whatever a watch said: the registry
 * has no watch Node can set, and a folder made after the start is only
 * watched once a read finds it.
 */
export const POLICY_POLL_MS = 30_000;
/** A burst of file events, such as a profile's install, is read once. */
const SETTLE_MS = 200;

type Listener = (policy: ManagedPolicy) => void;

/**
 * This computer's administrator policy (docs/managed-policy.md): read once
 * before anything starts, then kept current - each change applied at once,
 * whichever way it goes. The one owner every computer builds
 * (`createManagedPolicy`), from the home's `createServices` and a computer
 * that runs work's `startHelper` alike (docs/helper.md, "A new feature").
 */
export class ManagedPolicyOwner {
  private policy: ManagedPolicy;
  private readonly listeners = new Set<Listener>();
  private readonly watchers = new Map<string, FSWatcher>();
  private poll: NodeJS.Timeout | undefined;
  private settle: NodeJS.Timeout | undefined;
  private reading: Promise<void> | undefined;
  private again = false;
  private stopped = false;

  constructor(
    private readonly places: PolicyPlaces,
    private readonly io: PolicyIo,
    first: ManagedPolicy,
  ) {
    this.policy = first;
  }

  current(): ManagedPolicy {
    return this.policy;
  }

  /** Told each time the policy comes to something new, never for a read that found it as it was. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Reads every place again now. Reads never overlap: one asked while
   * another runs runs once more after it, so the last read is never older
   * than the last ask.
   */
  refresh(): Promise<void> {
    if (this.reading) {
      this.again = true;
      return this.reading;
    }
    this.reading = (async () => {
      do {
        this.again = false;
        const next = policyOf(await readPolicySources(this.places, this.io));
        if (this.stopped) return;
        await this.follow();
        if (JSON.stringify(next) === JSON.stringify(this.policy)) continue;
        this.policy = next;
        for (const listener of [...this.listeners]) listener(next);
      } while (this.again && !this.stopped);
    })().finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }

  /** Starts the watches and the poll. */
  start(pollMs = POLICY_POLL_MS): void {
    void this.follow();
    this.poll = setInterval(() => void this.refresh(), pollMs);
    this.poll.unref();
  }

  stop(): void {
    this.stopped = true;
    if (this.poll) clearInterval(this.poll);
    if (this.settle) clearTimeout(this.settle);
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
    this.listeners.clear();
  }

  /** Watches each place's folder that is there now, and lets go of one that went. */
  private async follow(): Promise<void> {
    for (const folder of watchedFolders(this.places)) {
      const there = await isFolder(folder);
      if (this.stopped) return;
      const held = this.watchers.get(folder);
      if (there && !held) {
        try {
          const watcher = watch(folder, { persistent: false }, () => this.changed());
          watcher.on("error", () => {
            watcher.close();
            this.watchers.delete(folder);
            this.changed();
          });
          this.watchers.set(folder, watcher);
        } catch {
          // The poll still reads it.
        }
      } else if (!there && held) {
        held.close();
        this.watchers.delete(folder);
      }
    }
  }

  private changed(): void {
    if (this.stopped) return;
    if (this.settle) clearTimeout(this.settle);
    this.settle = setTimeout(() => void this.refresh(), SETTLE_MS);
    this.settle.unref();
  }
}

export type ManagedPolicyOptions = {
  /** The run's stand-ins: a journey's policy folder, which a packaged app never reads. */
  standIns: Pick<StandIns, "policyDir">;
  /** The system's readers; a test stands in for `reg.exe` here. */
  io?: PolicyIo;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
};

/**
 * Builds this computer's policy owner and reads it whole before answering,
 * so whoever awaits it starts no browser and no listener before the policy
 * is known. The watches start with it.
 */
export async function createManagedPolicy(
  options: ManagedPolicyOptions,
): Promise<ManagedPolicyOwner> {
  const places = policyPlacesFor(
    options.platform ?? hostPlatform(),
    options.env ?? process.env,
    options.standIns.policyDir,
  );
  const io = options.io ?? systemPolicyIo();
  const owner = new ManagedPolicyOwner(places, io, policyOf(await readPolicySources(places, io)));
  owner.start();
  return owner;
}
