import { type EffectivePolicy, type ManagedPolicy, strictestPolicy } from "@shared/managedPolicy";

/**
 * What each computer that runs work last said of its administrator's policy
 * (`inf:work:policy`, docs/managed-policy.md "On every computer"), kept in
 * memory at the home: a computer says it whole each time it reaches the
 * home and each time it changes there, so nothing here is saved.
 */
export class SaidPolicies {
  private readonly said = new Map<string, ManagedPolicy>();
  private readonly currentContact = new Set<string>();
  private readonly listeners = new Set<(deviceId: string) => void>();

  /** A computer said its policy; its listeners hear only a change. */
  heard(deviceId: string, policy: ManagedPolicy): void {
    const before = this.said.get(deviceId);
    this.said.set(deviceId, policy);
    const alreadyReported = this.currentContact.has(deviceId);
    this.currentContact.add(deviceId);
    if (alreadyReported && before && JSON.stringify(before) === JSON.stringify(policy)) return;
    for (const listener of [...this.listeners]) listener(deviceId);
  }

  /** What that computer last said, or null while it has said nothing since the home started. */
  of(deviceId: string): ManagedPolicy | null {
    return this.said.get(deviceId) ?? null;
  }

  reportedInContact(deviceId: string): boolean {
    return this.currentContact.has(deviceId);
  }

  disconnected(deviceId: string): void {
    if (!this.currentContact.delete(deviceId)) return;
    for (const listener of [...this.listeners]) listener(deviceId);
  }

  subscribe(listener: (deviceId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** What a rule asks of the computer port to read a task's policy. */
export type PolicyPort = {
  at: (deviceId: string | null) => { policy: () => ManagedPolicy | null };
};

/**
 * A task's effective policy: the strictest of its home's and the computer it
 * runs on, key by key by its rule, where null names the home. A computer that has said nothing - an
 * older one, or one not yet heard from since the home started - adds
 * nothing to the home's; the rules that act on the policy there handle that
 * computer's own refusals.
 */
export function taskPolicy(port: PolicyPort, deviceId: string | null): EffectivePolicy {
  return strictestPolicy([
    port.at(null).policy()?.effective ?? null,
    port.at(deviceId).policy()?.effective ?? null,
  ]);
}

/**
 * `taskPolicy` read straight from the home's own policy and what each
 * computer said, for owners built before the computer port exists.
 */
export function policyOnComputer(
  home: { current: () => ManagedPolicy },
  said: SaidPolicies,
): (deviceId: string | null) => EffectivePolicy {
  const port: PolicyPort = {
    at: (id) => ({ policy: () => (id === null ? home.current() : said.of(id)) }),
  };
  return (deviceId) => taskPolicy(port, deviceId);
}
