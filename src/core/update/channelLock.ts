import { type ManagedPolicy, NO_POLICY, setBy } from "@shared/managedPolicy";
import type { UpdateChannel, UpdateStatus } from "@shared/update";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";

/**
 * The administrator's policy an installed copy's updates follow
 * (docs/managed-policy.md, "The update channel"): the policy of the
 * computer that updates, read by its core or, for an app open on another
 * computer, by its own main process. `current` is null until the first
 * read; `ready` settles once that read is done, so no update is read on a
 * channel the policy may forbid.
 */
export type ChannelPolicy = {
  current: () => ManagedPolicy | null;
  ready: Promise<void>;
  subscribe: (listener: () => void) => () => void;
};

/** An owner already read whole, as the core's. */
export function channelPolicyOf(
  owner: Pick<ManagedPolicyOwner, "current" | "subscribe">,
): ChannelPolicy {
  return {
    current: () => owner.current(),
    ready: Promise.resolve(),
    subscribe: (listener) => owner.subscribe(() => listener()),
  };
}

/**
 * An owner still being read, as an app open on another computer builds
 * one beside its window. A read that fails as a whole is a policy that
 * could not be read, so the channel locks at Stable, as an unreadable
 * source locks it.
 */
export function laterChannelPolicy(
  owner: Promise<Pick<ManagedPolicyOwner, "current" | "subscribe">>,
): ChannelPolicy {
  let read: Pick<ManagedPolicyOwner, "current" | "subscribe"> | null = null;
  const listeners = new Set<() => void>();
  const ready = owner.then(
    (got) => {
      read = got;
      got.subscribe(() => {
        for (const listener of [...listeners]) listener();
      });
      for (const listener of [...listeners]) listener();
    },
    () => {
      read = {
        current: () => ({ sources: [], effective: { ...NO_POLICY, updateChannel: "stable" } }),
        subscribe: () => () => {},
      };
      for (const listener of [...listeners]) listener();
    },
  );
  return {
    current: () => read?.current() ?? null,
    ready,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The channel a policy locks, and the sources behind it; null when it locks none. */
export function lockedChannel(
  policy: ManagedPolicy | null,
): { channel: UpdateChannel; lock: NonNullable<UpdateStatus["channelLock"]> } | null {
  const channel = policy?.effective.updateChannel ?? null;
  if (!policy || !channel) return null;
  return {
    channel,
    lock: {
      sources: setBy(policy, "updateChannel").map(({ kind, location }) => ({ kind, location })),
    },
  };
}
