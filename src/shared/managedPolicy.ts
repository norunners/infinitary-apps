import { z } from "zod";

/**
 * An administrator's policy for Infinitary on one computer
 * (docs/managed-policy.md): switches a person and a repository cannot
 * loosen, read from places only an administrator writes.
 */

/** Every key this version applies; any other key a source names is listed, never applied. */
export const MANAGED_POLICY_KEYS = ["disableBrowser", "disableRemoteAccess"] as const;
export type ManagedPolicyKey = (typeof MANAGED_POLICY_KEYS)[number];

export function isManagedPolicyKey(key: string): key is ManagedPolicyKey {
  return (MANAGED_POLICY_KEYS as readonly string[]).includes(key);
}

/** The most unknown keys one source lists, and the longest one kept. */
export const POLICY_UNKNOWN_KEYS_MAX = 64;
export const POLICY_KEY_LENGTH_MAX = 256;
/** The most sources one computer reports: its fixed places plus a drop-in folder's files. */
export const POLICY_SOURCES_MAX = 128;

/** A key's value as a source sets it; a key a source leaves out is absent. */
export const managedPolicyValuesSchema = z.object({
  disableBrowser: z.boolean().optional(),
  disableRemoteAccess: z.boolean().optional(),
});
export type ManagedPolicyValues = z.infer<typeof managedPolicyValuesSchema>;

/** What a key comes to once every source is read: true turns the thing off. */
export const effectivePolicySchema = z.object({
  disableBrowser: z.boolean(),
  disableRemoteAccess: z.boolean(),
});
export type EffectivePolicy = z.infer<typeof effectivePolicySchema>;

export const NO_POLICY: EffectivePolicy = { disableBrowser: false, disableRemoteAccess: false };

/**
 * Where a source lives: a Mac configuration profile for the whole computer
 * or for this account, the Windows policy key for the computer or this
 * account, the policy file, or one file of its drop-in folder.
 */
export const policySourceKindSchema = z.enum([
  "mac-profile",
  "mac-profile-user",
  "windows-machine",
  "windows-user",
  "file",
  "drop-in",
]);
export type PolicySourceKind = z.infer<typeof policySourceKindSchema>;

/**
 * One source that is present. `unreadable` is a source that is there but
 * could not be read whole - not its format, or a known key of the wrong
 * type - and it turns every switch on (the captain's answer "unreadable",
 * fail closed), naming itself so Settings can say which.
 */
export const policySourceSchema = z.object({
  kind: policySourceKindSchema,
  /** A path or a registry key, as an administrator would find it. */
  location: z.string().min(1).max(4096),
  state: z.enum(["read", "unreadable"]),
  values: managedPolicyValuesSchema,
  unknownKeys: z.array(z.string().max(POLICY_KEY_LENGTH_MAX)).max(POLICY_UNKNOWN_KEYS_MAX),
});
export type PolicySource = z.infer<typeof policySourceSchema>;

/**
 * One computer's policy in the one shape every computer reports it in
 * (docs/helper.md, "A new feature"): each source present, and what they
 * come to. No source at all is a computer nobody manages.
 */
export const managedPolicySchema = z.object({
  sources: z.array(policySourceSchema).max(POLICY_SOURCES_MAX),
  effective: effectivePolicySchema,
});
export type ManagedPolicy = z.infer<typeof managedPolicySchema>;

/**
 * The strictest value of every source: a key is on once any source turns it
 * on or any source is unreadable, so no source - and no order of sources -
 * can loosen what another set.
 */
export function strictestOf(sources: readonly PolicySource[]): EffectivePolicy {
  const effective = { ...NO_POLICY };
  for (const source of sources)
    for (const key of MANAGED_POLICY_KEYS)
      if (source.state === "unreadable" || source.values[key] === true) effective[key] = true;
  return effective;
}

/** The strictest of several computers' policies, as a task on one reads its home's and its own. */
export function strictestPolicy(...policies: readonly (EffectivePolicy | null)[]): EffectivePolicy {
  const effective = { ...NO_POLICY };
  for (const policy of policies)
    for (const key of MANAGED_POLICY_KEYS) if (policy?.[key]) effective[key] = true;
  return effective;
}

/**
 * A computer's report of its sources. What they come to is worked out from
 * every source, before the list is cut to what a report carries, so a
 * folder of many files can never push one that tightens out of the count.
 */
export function policyOf(sources: readonly PolicySource[]): ManagedPolicy {
  return { sources: sources.slice(0, POLICY_SOURCES_MAX), effective: strictestOf(sources) };
}

export const UNMANAGED: ManagedPolicy = { sources: [], effective: NO_POLICY };

/** The sources that turned a key on: the unreadable ones and those that set it. */
export function setBy(policy: ManagedPolicy, key: ManagedPolicyKey): PolicySource[] {
  return policy.sources.filter(
    (source) => source.state === "unreadable" || source.values[key] === true,
  );
}
