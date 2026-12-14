import type { ManagedPolicy } from "@shared/managedPolicy";
import type { ManagedPolicyOwner } from "./managedPolicy";

/** The connection to its home a computer that runs work says its policy over. */
export type PolicyLink = {
  /** Asks the home; a refusal or a drop is left for the next reach. */
  say: (policy: ManagedPolicy) => Promise<unknown>;
  /** Whether the home is in reach now and lists the change that reads it. */
  heard: () => boolean;
};

/**
 * A computer that runs work tells its home its policy (`inf:work:policy`):
 * whole each time it reaches the home, since the home keeps it only in
 * memory, and at once on each change, whichever way it goes.
 */
export function reportPolicy(
  owner: Pick<ManagedPolicyOwner, "current" | "subscribe">,
  link: PolicyLink,
): { reached: () => void; stop: () => void } {
  const say = (policy: ManagedPolicy) => {
    if (link.heard()) void link.say(policy).catch(() => undefined);
  };
  const stop = owner.subscribe(say);
  return { reached: () => say(owner.current()), stop };
}
