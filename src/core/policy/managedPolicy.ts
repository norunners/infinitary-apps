import { type FSWatcher, watch } from "node:fs";
import {
  type ManagedPolicy,
  POLICY_KEY_RULES,
  type PolicySource,
  policyOf,
  remoteRefusal,
} from "@shared/managedPolicy";
import { REMOTE_KINDS, type RemoteKind, someRemoteAllowed } from "@shared/remoteAccess";
import { hostPlatform } from "../platform";
import type { StandIns } from "../standIns";
import {
  type AddressFetch,
  POLICY_ADDRESS_TIMEOUT_MS,
  PolicyAddressReader,
  sameConfig,
} from "./policyAddress";
import {
  isFolder,
  type PolicyAddressConfig,
  type PolicyIo,
  type PolicyPlaces,
  policyPlacesFor,
  readLocalPolicy,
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

/** How a policy address is read: where its copy is kept, as whom, and through what. */
export type PolicyAddressOptions = {
  /** The app data folder where each address's last good copy is kept; none keeps nothing. */
  folder?: string;
  /** Starts without keeping copies; a work run can enable writes via `startKeepingAddressCopies`. */
  loadOnly?: boolean;
  /** The User-Agent each read sends: the app and its version. */
  userAgent: string;
  fetch?: AddressFetch;
  now?: () => number;
};

/**
 * This computer's administrator policy (docs/managed-policy.md): read once
 * before anything starts, then kept current - each change applied at once,
 * whichever way it goes. The one owner every computer builds
 * (`createManagedPolicy`), from the home's `createServices` and a computer
 * that runs work's `startHelper` alike (docs/helper.md, "A new feature").
 */
export class ManagedPolicyOwner {
  private policy: ManagedPolicy;
  private local: PolicySource[] = [];
  private readers: PolicyAddressReader[] = [];
  /** One per set of kinds asked for, aborted while the policy leaves none of them open. */
  private readonly remote = new Map<string, { kinds: readonly RemoteKind[]; c: AbortController }>();
  private readonly listeners = new Set<Listener>();
  private readonly watchers = new Map<string, FSWatcher>();
  private poll: NodeJS.Timeout | undefined;
  private settle: NodeJS.Timeout | undefined;
  private reading: Promise<void> | undefined;
  private again = false;
  private stopped = false;
  private keeping: boolean;
  private readonly pendingCopies = new Set<Promise<void>>();

  constructor(
    private readonly places: PolicyPlaces,
    private readonly io: PolicyIo,
    first: ManagedPolicy,
    private readonly addressOptions: PolicyAddressOptions = { userAgent: "Infinitary" },
  ) {
    this.policy = first;
    this.keeping = !addressOptions.loadOnly;
  }

  /**
   * Takes the sources a read found and the addresses they name: an address
   * named as before keeps its reader, and a new one is read before it
   * counts, up to ten seconds - at once from its kept copy where that copy
   * still holds - and unreadable after that until its answer comes.
   */
  async take(sources: PolicySource[], addresses: readonly PolicyAddressConfig[]): Promise<void> {
    this.local = sources;
    const kept: PolicyAddressReader[] = [];
    const opened: PolicyAddressReader[] = [];
    for (const config of addresses) {
      const held = this.readers.find((reader) => sameConfig(reader.config, config));
      if (held) kept.push(held);
      else {
        const reader = new PolicyAddressReader({
          config,
          ...this.addressOptions,
          keepWith: async (write) => {
            if (!this.keeping || this.stopped) return;
            const pending = write();
            this.pendingCopies.add(pending);
            try {
              await pending;
            } finally {
              this.pendingCopies.delete(pending);
            }
          },
          changed: () => this.recompute(),
        });
        opened.push(reader);
      }
    }
    for (const reader of this.readers) if (!kept.includes(reader)) reader.stop();
    this.readers = [...kept, ...opened];
    await Promise.all(opened.map((reader) => openReader(reader)));
  }

  /** The work run may publish only after it takes the worker folder. */
  startKeepingAddressCopies(): void {
    this.keeping = true;
    void this.readAddresses();
  }

  /** Drain any publication that started while the worker still held the folder. */
  async stopKeepingAddressCopies(): Promise<void> {
    this.keeping = false;
    await Promise.all(this.pendingCopies);
  }

  /** Reads every policy address again now, as its refresh would. */
  async readAddresses(): Promise<void> {
    await Promise.all(this.readers.map((reader) => reader.read()));
  }

  /** What the sources and addresses come to now. */
  compose(): ManagedPolicy {
    return policyOf(
      this.local,
      POLICY_KEY_RULES,
      this.readers.map((reader) => reader.source()),
    );
  }

  /** Takes what the sources and addresses come to now, telling the listeners when it moved. */
  recompute(): void {
    if (this.stopped) return;
    this.publish(this.compose());
  }

  private publish(next: ManagedPolicy): void {
    if (JSON.stringify(next) === JSON.stringify(this.policy)) return;
    this.policy = next;
    for (const held of this.remote.values()) {
      const open = someRemoteAllowed(next.effective, held.kinds);
      if (!open) held.c.abort(new Error(remoteRefusal(next.effective)));
      else if (held.c.signal.aborted) held.c = new AbortController();
    }
    for (const listener of [...this.listeners]) listener(next);
  }

  current(): ManagedPolicy {
    return this.policy;
  }

  /**
   * Aborted while the policy leaves none of `kinds` open (src/shared/remoteAccess.ts);
   * a run that started before stays cancelled after the policy lifts, and a
   * later ask gets a fresh signal.
   */
  remoteAccessSignal(kinds: readonly RemoteKind[] = REMOTE_KINDS): AbortSignal {
    const key = [...kinds].sort().join(" ");
    let held = this.remote.get(key);
    if (!held) {
      held = { kinds: [...kinds], c: new AbortController() };
      this.remote.set(key, held);
      if (!someRemoteAllowed(this.policy.effective, kinds))
        held.c.abort(new Error(remoteRefusal(this.policy.effective)));
    }
    return held.c.signal;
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
        const { sources, addresses } = await readLocalPolicy(this.places, this.io);
        if (this.stopped) return;
        await this.take(sources, addresses);
        if (this.stopped) return;
        await this.follow();
        this.publish(this.compose());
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
    for (const reader of this.readers) reader.stop();
    this.readers = [];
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

/**
 * A new address's first read: from its kept copy at once where that copy
 * still holds, with a read in the background; otherwise a read awaited up
 * to ten seconds, which still applies its answer if it comes later.
 */
async function openReader(reader: PolicyAddressReader): Promise<void> {
  await reader.load();
  if (reader.holdsGoodCopy()) return reader.start();
  const first = reader.read();
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    first,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, POLICY_ADDRESS_TIMEOUT_MS);
      timer.unref();
    }),
  ]);
  clearTimeout(timer);
}

export type ManagedPolicyOptions = {
  /** The run's stand-ins: a journey's policy folder, which a packaged app never reads. */
  standIns: Pick<StandIns, "policyDir">;
  /** How a policy address a source names is read; a test stands in its own fetch. */
  address?: PolicyAddressOptions;
  /** The system's readers; a test stands in for `reg.exe` here. */
  io?: PolicyIo;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
};

/**
 * Builds this computer's policy owner and reads it whole before answering,
 * so whoever awaits it starts no browser and no listener before the policy
 * is known; a policy address with no good copy holds the answer up to ten
 * seconds. The watches start with it.
 */
function readers(options: ManagedPolicyOptions) {
  const places = policyPlacesFor(
    options.platform ?? hostPlatform(),
    options.env ?? process.env,
    options.standIns.policyDir,
  );
  return { places, io: options.io ?? systemPolicyIo() };
}

export async function readManagedPolicy(options: ManagedPolicyOptions): Promise<ManagedPolicy> {
  const owner = await createManagedPolicy(options);
  const policy = owner.current();
  owner.stop();
  return policy;
}

export async function createManagedPolicy(
  options: ManagedPolicyOptions,
): Promise<ManagedPolicyOwner> {
  const { places, io } = readers(options);
  const { sources, addresses } = await readLocalPolicy(places, io);
  const owner = new ManagedPolicyOwner(places, io, policyOf(sources), options.address);
  await owner.take(sources, addresses);
  owner.recompute();
  owner.start();
  return owner;
}

/**
 * Whether this computer's policy, the policy addresses its sources name
 * included, locks the update channel at Stable, read once and let go: for a
 * command that lives only as long as one update. It loads the last good
 * copies the long-running reader keeps in `folder` and never writes them, so
 * that reader stays their one writer; an address with no answer applies its
 * kept copy until it expires, as that reader's does, and with none reads as
 * unreadable, which locks Stable.
 */
export async function keepsStableNow(
  options: Omit<ManagedPolicyOptions, "address"> & { userAgent: string; folder?: string },
): Promise<boolean> {
  const { userAgent, folder, ...rest } = options;
  const owner = await createManagedPolicy({
    ...rest,
    address: { userAgent, ...(folder ? { folder } : {}), loadOnly: true },
  });
  try {
    return owner.current().effective.updateChannel === "stable";
  } finally {
    owner.stop();
  }
}
