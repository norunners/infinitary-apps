import { type ManagedPolicy, policyForOlderHome } from "@shared/managedPolicy";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { ManagedPolicyOwner } from "./managedPolicy";

/** A home that reads a computer's policy lists (`managed-policy-lists.md`). */
const MANAGED_POLICY_LISTS = contractChange("managed-policy-lists");

/**
 * The report a home with these changes reads: whole where it lists policy
 * lists, and otherwise the switches alone, in the shape it knows.
 */
export function policyForHome(
  homeChanges: readonly string[] | null | undefined,
  policy: ManagedPolicy,
): ManagedPolicy {
  return listsChange(homeChanges, MANAGED_POLICY_LISTS) ? policy : policyForOlderHome(policy);
}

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
