import { z } from "zod";
import { headerRuleItemSchema, headerRuleUnread } from "./browserRules";
import { HOOK_COMMAND_MAX } from "./hooks";
import * as m from "./i18n/messages.generated";
import { mcpServerItemSchema, mcpToolsItemSchema, policyEntryText } from "./mcpPolicy";
import {
  type RemoteKind,
  type RemotePolicy,
  remoteKindSchema,
  someRemoteAllowed,
} from "./remoteAccess";
import { runbookIdSchema } from "./runbooks";
import { parseUrlFilter } from "./urlFilters";

/**
 * An administrator's policy for Infinitary on one computer
 * (docs/managed-policy.md): keys a person and a repository cannot loosen,
 * read from places only an administrator writes.
 */

/**
 * What one key holds and how sources that disagree on it come together,
 * so that adding a source can only tighten it:
 * - `switch`: on/off, on once any source turns it on;
 * - `allow`: a list of what is allowed, holding only what every source that
 *   names the key lists, with no limit while no source names it;
 * - `match`: a list of patterns that allow what they match, each source's
 *   list kept apart, so a thing is allowed only where every source that
 *   names the key has a pattern matching it; no limit while none names it,
 *   and an unreadable source adds a list that matches nothing;
 * - `block`: a list of what is blocked, holding what any source lists;
 * - `records`: a list of rules that each add something, such as a header,
 *   holding what any source lists, as a block list does; a source writes
 *   each rule as an object or as its JSON text, and one this version cannot
 *   read makes its source unreadable, since leaving it out would loosen it;
 * - `lists`: named lists of rules a reviewer reads, each holding what any
 *   source lists in it, as a block list does;
 * - `choice`: one of `choices`, strictest first, holding the strictest any
 *   source names, and locked at the first while any source is unreadable;
 * - `locks`: a map of item to on or off, each item locked off once any
 *   source turns it off and locked on while sources only turn it on; an
 *   unreadable source locks no item, since locking one either way could
 *   loosen what its own setting holds.
 * - `hooks`: an organization's hooks in Claude Code's `hooks` shape, holding
 *   every hook any source names, each once, as a block list does; an
 *   unreadable source adds none.
 * `item` is what this version knows a list's or a map's item as; an item it
 * refuses is listed on its source and allows, blocks or locks nothing. A
 * `lists` key's list name this version does not know is listed the same
 * way. A choice this version does not know is listed and counts as the
 * strictest. `entry` is how a list whose items are objects (`match`,
 * `block`) reads each item as one text (`policyEntryText`), so an item
 * written as an object or as its JSON text is one item.
 */
export type PolicyKeyRule =
  | { readonly kind: "switch" }
  | { readonly kind: "allow" | "locks"; readonly item: z.ZodType<string> }
  | {
      readonly kind: "block" | "match";
      readonly item: z.ZodType<string>;
      readonly entry?: (item: unknown) => string | null;
    }
  | {
      readonly kind: "records";
      readonly item: z.ZodType<string>;
      /**
       * A record's parts this version does not read, each listed, and the
       * record without them, or undefined when nothing it names is left.
       */
      readonly unread?: (item: string) => { readonly item?: string; readonly parts: string[] };
    }
  | {
      readonly kind: "lists";
      readonly lists: readonly string[];
      readonly item: z.ZodType<string>;
    }
  | { readonly kind: "choice"; readonly choices: readonly [string, ...string[]] }
  | { readonly kind: "hooks" };
export type PolicyRules = Readonly<Record<string, PolicyKeyRule>>;

/** An address filter this version reads (`urlFilters.ts`); another is listed and matches nothing. */
const urlFilterItem: z.ZodType<string> = z
  .string()
  .refine((entry) => parseUrlFilter(entry) !== undefined);

/**
 * Every key this version applies, with its kind beside it; any other key a
 * source names is listed, never applied. A key is added here only with the
 * part it turns off, so a policy is never half-applied.
 */
export const POLICY_KEY_RULES = {
  disableBrowser: { kind: "switch" },
  disableRemoteAccess: { kind: "switch" },
  requireLocalApproval: { kind: "switch" },
  restrictLoopbackMcp: { kind: "switch" },
  disableDiagnostics: { kind: "switch" },
  disableUsageConnection: { kind: "switch" },
  disablePersonalResources: { kind: "switch" },
  disableClaudePluginSkills: { kind: "switch" },
  disableRepositorySkills: { kind: "switch" },
  disableBuiltInBrowserEngine: { kind: "switch" },
  disableBrowserDownloads: { kind: "switch" },
  disableBrowserHttpOverride: { kind: "switch" },
  allowedApprovalModes: { kind: "allow", item: z.enum(["full", "auto", "ask"]) },
  allowRemoteAccess: { kind: "allow", item: remoteKindSchema },
  browserAllowedUrls: { kind: "allow", item: urlFilterItem },
  browserBlockedUrls: { kind: "block", item: urlFilterItem },
  browserRequestHeaders: { kind: "records", item: headerRuleItemSchema, unread: headerRuleUnread },
  autoReview: {
    kind: "lists",
    lists: ["environment", "allow", "soft_deny", "hard_deny"],
    item: z.string().trim().min(1),
  },
  updateChannel: { kind: "choice", choices: ["stable", "alpha"] },
  runbooks: { kind: "locks", item: runbookIdSchema },
  hooks: { kind: "hooks" },
  allowManagedHooksOnly: { kind: "switch" },
  allowedMcpServers: { kind: "match", item: mcpServerItemSchema, entry: policyEntryText },
  deniedMcpTools: { kind: "block", item: mcpToolsItemSchema, entry: policyEntryText },
} as const satisfies PolicyRules;
export type ManagedPolicyKey = keyof typeof POLICY_KEY_RULES;

export const MANAGED_POLICY_KEYS = Object.keys(POLICY_KEY_RULES) as ManagedPolicyKey[];

/** The most unknown keys one source lists, and the longest one kept. */
export const POLICY_UNKNOWN_KEYS_MAX = 64;
export const POLICY_KEY_LENGTH_MAX = 256;
/** The most unknown list items one source lists; each is cut to `POLICY_KEY_LENGTH_MAX`. */
export const POLICY_UNKNOWN_VALUES_MAX = 64;
/** The most sources one computer reports: its fixed places plus a drop-in folder's files. */
export const POLICY_SOURCES_MAX = 128;
/**
 * The longest list and item one source may set. A list past either is not
 * cut, since a shorter block list would loosen it: the source is unreadable.
 */
export const POLICY_LIST_ITEMS_MAX = 256;
export const POLICY_LIST_ITEM_LENGTH_MAX = 2048;

/** An item locked on (true) or off (false), as a `locks` key holds them. */
export type PolicyLocks = Record<string, boolean>;

/**
 * The most hooks one source may name, and the longest event name, matcher
 * and argument it may hold. A source past them is unreadable, since cutting
 * a hook out would loosen what it holds.
 */
export const POLICY_HOOKS_MAX = 256;
export const POLICY_HOOK_EVENT_MAX = 64;
export const POLICY_HOOK_MATCHER_MAX = 1024;

/**
 * One hook as Claude Code's settings write it: its type, its command for
 * a `command` hook, its time limit in seconds, and the arguments Claude
 * Code adds to the command, which Infinitary does not run (docs/hooks.md,
 * "An organization's hooks").
 */
export const policyHookSchema = z.object({
  type: z.string().max(POLICY_HOOK_EVENT_MAX),
  command: z.string().max(HOOK_COMMAND_MAX).optional(),
  timeout: z.number().optional(),
  args: z.array(z.string().max(HOOK_COMMAND_MAX)).max(POLICY_HOOKS_MAX).optional(),
  /** Claude Code's permission-rule filter, kept to be shown: Infinitary does not read it. */
  if: z.string().max(HOOK_COMMAND_MAX).optional(),
});
export type PolicyHook = z.infer<typeof policyHookSchema>;
/** One matcher's hooks, as Claude Code's settings write them. */
export type PolicyHookGroup = { matcher?: string; hooks: PolicyHook[] };
/** An organization's hooks by event, in Claude Code's `hooks` shape. */
export type PolicyHooks = Record<string, PolicyHookGroup[]>;

/**
 * Hooks as a report carries them: one source's within its caps, or what
 * every source comes to, which may hold each source's.
 */
const policyHooksSchemaOf = (max: number) =>
  z
    .record(
      z.string().max(POLICY_HOOK_EVENT_MAX),
      z
        .array(
          z.object({
            matcher: z.string().max(POLICY_HOOK_MATCHER_MAX).optional(),
            hooks: z.array(policyHookSchema).max(max),
          }),
        )
        .max(max),
    )
    .refine((hooks) => Object.keys(hooks).length <= max);

type ListsOf<R> = R extends { kind: "lists"; lists: readonly (infer N extends string)[] }
  ? N
  : never;
type ValueOf<R extends PolicyKeyRule> = R extends { kind: "switch" }
  ? boolean
  : R extends { kind: "hooks" }
    ? PolicyHooks
    : R extends { kind: "lists" }
      ? { [N in ListsOf<R>]?: string[] }
      : R extends { kind: "choice"; choices: readonly (infer C)[] }
        ? C
        : R extends { kind: "locks" }
          ? PolicyLocks
          : string[];
type EffectiveValueOf<R extends PolicyKeyRule> = R extends { kind: "switch" }
  ? boolean
  : R extends { kind: "hooks" }
    ? PolicyHooks
    : R extends { kind: "allow" }
      ? string[] | null
      : R extends { kind: "match" }
        ? string[][] | null
        : R extends { kind: "lists" }
          ? { [N in ListsOf<R>]: string[] }
          : R extends { kind: "choice"; choices: readonly (infer C)[] }
            ? C | null
            : R extends { kind: "locks" }
              ? PolicyLocks
              : string[];

/** A key's value as one source sets it; a key a source leaves out is absent. */
export type PolicyValuesOf<T extends PolicyRules> = { -readonly [K in keyof T]?: ValueOf<T[K]> };
/**
 * What each key comes to: a switch on, an allow list (null: no limit), each
 * source's list of patterns (null: no limit), a block list, a choice (null:
 * none made) or the items locked on or off.
 */
export type EffectiveOf<T extends PolicyRules> = {
  -readonly [K in keyof T]: EffectiveValueOf<T[K]>;
};

// i18n-exempt: refusal for command output and the first mate; Settings uses the catalog.
export const REMOTE_ACCESS_DISABLED =
  "Your organization turned off remote access on this computer.";
// i18n-exempt: refusal for command output and the first mate; Settings uses the catalog.
export const REMOTE_KIND_NOT_ALLOWED =
  "Your organization does not allow this kind of remote connection on this computer.";

/** The refusal for a remote path the policy keeps closed: every kind, or only this one. */
export function remoteRefusal(policy: RemotePolicy): string {
  return someRemoteAllowed(policy) ? REMOTE_KIND_NOT_ALLOWED : REMOTE_ACCESS_DISABLED;
}

/** The refusal for a step that needs one of these kinds, or null while one is allowed. */
export function refusalUnless(policy: RemotePolicy, kinds: readonly RemoteKind[]): string | null {
  return someRemoteAllowed(policy, kinds) ? null : remoteRefusal(policy);
}

export function refuseUnless(policy: RemotePolicy, kinds: readonly RemoteKind[]): void {
  const refused = refusalUnless(policy, kinds);
  if (refused) throw new Error(refused);
}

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

/** A list item a source set that this version does not know: listed, never applied. */
export const policyUnknownValueSchema = z.object({
  key: z.string().max(POLICY_KEY_LENGTH_MAX),
  value: z.string().max(POLICY_KEY_LENGTH_MAX),
});
export type PolicyUnknownValue = z.infer<typeof policyUnknownValueSchema>;

/**
 * One source that is present. `unreadable` is a source that is there but
 * could not be read whole - not its format, a known key of the wrong type or
 * a list past its caps - and it turns every switch on, empties every allow
 * list and locks the update channel at Stable (the captain's answer
 * "unreadable", fail closed), naming itself
 * so Settings can say which.
 */
export type PolicySourceOf<T extends PolicyRules> = {
  kind: PolicySourceKind;
  /** A path or a registry key, as an administrator would find it. */
  location: string;
  state: "read" | "unreadable";
  values: PolicyValuesOf<T>;
  unknownKeys: string[];
  unknownValues: PolicyUnknownValue[];
};

/**
 * The keys only a source on the computer itself names, never a policy
 * address's answer (docs/managed-policy.md, "A policy address"): the HTTPS
 * address an administrator serves a signed policy from, the Ed25519 public
 * keys that may sign it, and how often it is read again.
 */
export const POLICY_ADDRESS_KEY = "policyAddress";
export const POLICY_SIGNING_KEYS_KEY = "policyKeys";
export const POLICY_REFRESH_KEY = "policyRefreshMinutes";
export const POLICY_LOCAL_KEYS: readonly string[] = [
  POLICY_ADDRESS_KEY,
  POLICY_SIGNING_KEYS_KEY,
  POLICY_REFRESH_KEY,
];
export const POLICY_SIGNING_KEYS_MAX = 4;
export const POLICY_REFRESH_MINUTES_MIN = 15;
export const POLICY_REFRESH_MINUTES_MAX = 1440;
export const POLICY_REFRESH_MINUTES_DEFAULT = 60;
export const POLICY_ADDRESS_LENGTH_MAX = 2048;
/** The most policy addresses one computer reports; what they come to counts every one. */
export const POLICY_ADDRESSES_MAX = 16;

/**
 * Why a policy address is unreadable, so Settings can tell its
 * administrator what to fix: no good copy yet, an answer no pinned key
 * signed, a serial below the last one accepted, a copy past its `expires`,
 * a redirect, or an answer that is not a signed policy at all.
 */
export const policyAddressProblemSchema = z.enum([
  "no-copy",
  "signature",
  "older-serial",
  "expired",
  "redirect",
  "not-policy",
]);
export type PolicyAddressProblem = z.infer<typeof policyAddressProblemSchema>;

/**
 * A policy address as one more source: its keys are those of the last copy
 * accepted from it, while that copy holds, and it is unreadable - every
 * switch on, every allow list empty, the update channel locked at Stable -
 * with no copy, or when its answer or its
 * copy is refused. `serial` is the last accepted copy's, which an unreadable address still names, `answeredAt` when the
 * address last answered at all (ISO time), each null before either.
 */
export type PolicyAddressSourceOf<T extends PolicyRules> = Omit<PolicySourceOf<T>, "kind"> & {
  kind: "address";
  serial: number | null;
  answeredAt: string | null;
  problem?: PolicyAddressProblem;
};

/**
 * One computer's policy: each source present, and what they come to.
 * `addresses` are the policy addresses its sources name, beside `sources`
 * so a side that reads only the six kinds of `sources` still reads the
 * report (`policy-address.md`); `effective` counts them either way.
 */
export type ManagedPolicyOf<T extends PolicyRules> = {
  sources: PolicySourceOf<T>[];
  addresses?: PolicyAddressSourceOf<T>[];
  effective: EffectiveOf<T>;
};

const listItem = z.string().max(POLICY_LIST_ITEM_LENGTH_MAX);
const lockMap = z
  .record(listItem, z.boolean())
  .refine((locks) => Object.keys(locks).length <= POLICY_LIST_ITEMS_MAX);

/**
 * The shapes a key table reads and reports in. List items are plain strings
 * here, never the table's own item, so a home reads a newer computer's item
 * it does not know. A key a report leaves out, as an older computer's does
 * for a key added after it (`restrictLoopbackMcp`, `restrict-loopback-mcp.md`),
 * reads as off, no limit, nothing blocked, no choice and nothing locked:
 * that computer applies none. A choice is a plain string here for the same
 * reason, and the merge counts one it does not know as the strictest.
 */
export function policySchemasFor<T extends PolicyRules>(rules: T) {
  const values: Record<string, z.ZodType> = {};
  const effective: Record<string, z.ZodType> = {};
  for (const [key, rule] of Object.entries(rules)) {
    if (rule.kind === "switch") {
      values[key] = z.boolean().optional();
      effective[key] = z.boolean().default(false);
    } else if (rule.kind === "hooks") {
      values[key] = policyHooksSchemaOf(POLICY_HOOKS_MAX).optional();
      effective[key] = policyHooksSchemaOf(POLICY_HOOKS_MAX * POLICY_SOURCES_MAX).default({});
    } else if (rule.kind === "lists") {
      // A list name a newer side knows and this one does not is left out.
      const list = z.array(listItem).max(POLICY_LIST_ITEMS_MAX);
      values[key] = z
        .object(Object.fromEntries(rule.lists.map((name) => [name, list.optional()])))
        .optional();
      const empty = Object.fromEntries(rule.lists.map((name) => [name, [] as string[]]));
      effective[key] = z
        .object(Object.fromEntries(rule.lists.map((name) => [name, z.array(listItem).default([])])))
        .default(empty as never);
    } else if (rule.kind === "choice") {
      values[key] = listItem.optional();
      effective[key] = listItem.nullable().default(null);
    } else if (rule.kind === "locks") {
      values[key] = lockMap.optional();
      effective[key] = lockMap.default({});
    } else if (rule.kind === "match") {
      values[key] = z.array(listItem).max(POLICY_LIST_ITEMS_MAX).optional();
      // Each source's list, and an unreadable source's empty one, kept apart.
      effective[key] = z
        .array(z.array(listItem).max(POLICY_LIST_ITEMS_MAX))
        .max(POLICY_SOURCES_MAX + POLICY_ADDRESSES_MAX)
        .nullable()
        .default(null);
    } else {
      values[key] = z.array(listItem).max(POLICY_LIST_ITEMS_MAX).optional();
      effective[key] =
        rule.kind === "allow"
          ? z.array(listItem).nullable().default(null)
          : z.array(listItem).default([]);
    }
  }
  const valuesSchema = z.object(values) as unknown as z.ZodType<PolicyValuesOf<T>>;
  const effectiveSchema = z.object(effective) as unknown as z.ZodType<EffectiveOf<T>>;
  const sourceSchema = z.object({
    kind: policySourceKindSchema,
    location: z.string().min(1).max(4096),
    state: z.enum(["read", "unreadable"]),
    values: valuesSchema,
    unknownKeys: z.array(z.string().max(POLICY_KEY_LENGTH_MAX)).max(POLICY_UNKNOWN_KEYS_MAX),
    // An older computer's source lists none.
    unknownValues: z.array(policyUnknownValueSchema).max(POLICY_UNKNOWN_VALUES_MAX).default([]),
  }) as unknown as z.ZodType<PolicySourceOf<T>>;
  const addressSchema = z.object({
    kind: z.literal("address"),
    location: z.string().min(1).max(POLICY_ADDRESS_LENGTH_MAX),
    state: z.enum(["read", "unreadable"]),
    values: valuesSchema,
    unknownKeys: z.array(z.string().max(POLICY_KEY_LENGTH_MAX)).max(POLICY_UNKNOWN_KEYS_MAX),
    unknownValues: z.array(policyUnknownValueSchema).max(POLICY_UNKNOWN_VALUES_MAX).default([]),
    serial: z.number().int().nullable(),
    answeredAt: z.string().max(64).nullable(),
    problem: policyAddressProblemSchema.optional(),
  }) as unknown as z.ZodType<PolicyAddressSourceOf<T>>;
  const policySchema = z.object({
    sources: z.array(sourceSchema).max(POLICY_SOURCES_MAX),
    // An older computer's report names none.
    addresses: z.array(addressSchema).max(POLICY_ADDRESSES_MAX).optional(),
    effective: effectiveSchema,
  }) as unknown as z.ZodType<ManagedPolicyOf<T>>;
  return {
    values: valuesSchema,
    effective: effectiveSchema,
    source: sourceSchema,
    address: addressSchema,
    policy: policySchema,
  };
}

const SCHEMAS = policySchemasFor(POLICY_KEY_RULES);

export const managedPolicyValuesSchema = SCHEMAS.values;
export type ManagedPolicyValues = PolicyValuesOf<typeof POLICY_KEY_RULES>;

/** What a key comes to once every source is read: a switch's true turns the thing off. */
export const effectivePolicySchema = SCHEMAS.effective;
export type EffectivePolicy = EffectiveOf<typeof POLICY_KEY_RULES>;

export const policySourceSchema = SCHEMAS.source;
export type PolicySource = PolicySourceOf<typeof POLICY_KEY_RULES>;

export const policyAddressSourceSchema = SCHEMAS.address;
export type PolicyAddressSource = PolicyAddressSourceOf<typeof POLICY_KEY_RULES>;

/**
 * One computer's policy in the one shape every computer reports it in
 * (docs/helper.md, "A new feature"): each source present, and what they
 * come to. No source at all is a computer nobody manages.
 */
export const managedPolicySchema = SCHEMAS.policy;
export type ManagedPolicy = ManagedPolicyOf<typeof POLICY_KEY_RULES>;

/** Each key with nothing set: switches off, no allow limit, nothing blocked, chosen or locked. */
export function noPolicyFor<T extends PolicyRules>(rules: T): EffectiveOf<T> {
  const effective: Record<string, Value> = {};
  for (const [key, rule] of Object.entries(rules))
    effective[key] =
      rule.kind === "switch"
        ? false
        : rule.kind === "allow" || rule.kind === "choice" || rule.kind === "match"
          ? null
          : rule.kind === "lists"
            ? Object.fromEntries(rule.lists.map((name) => [name, []]))
            : rule.kind === "locks" || rule.kind === "hooks"
              ? {}
              : [];
  return effective as EffectiveOf<T>;
}

/** Any key's value, as a source sets it or as the merge gives it. */
type Value =
  | boolean
  | string
  | string[]
  | string[][]
  | PolicyLocks
  | Record<string, string[]>
  | PolicyHooks
  | null;

export const NO_POLICY: EffectivePolicy = noPolicyFor(POLICY_KEY_RULES);

/** A list as the merge gives it: each item once, in one order whatever order sources came in. */
const settled = (items: Iterable<string>) => [...new Set(items)].sort();

/** A source that could not be read, apart from every value a key may hold, a choice's text included. */
const UNREADABLE = Symbol("unreadable");

/** An allow or block key's list of texts, never a match key's list of lists. */
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isLocks = (value: unknown): value is PolicyLocks =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Every hook of several values joined, each once: one group per hook in
 * one order whatever order the values came in, so no source - and no
 * order of sources - drops a hook another named.
 */
export function joinedHooks(values: readonly unknown[]): PolicyHooks {
  const seen = new Map<string, [string, string, PolicyHook]>();
  for (const value of values) {
    if (!isLocks(value)) continue;
    for (const [event, groups] of Object.entries(value as Record<string, unknown>)) {
      if (!Array.isArray(groups)) continue;
      for (const group of groups as PolicyHookGroup[])
        for (const hook of group?.hooks ?? []) {
          const matcher = group.matcher ?? "";
          const kept: PolicyHook = {
            type: hook.type,
            ...(hook.command !== undefined ? { command: hook.command } : {}),
            ...(hook.timeout !== undefined ? { timeout: hook.timeout } : {}),
            ...(hook.args !== undefined ? { args: [...hook.args] } : {}),
            ...(hook.if !== undefined ? { if: hook.if } : {}),
          };
          seen.set(JSON.stringify([event, matcher, kept]), [event, matcher, kept]);
        }
    }
  }
  const joined: PolicyHooks = {};
  for (const key of [...seen.keys()].sort()) {
    const [event, matcher, hook] = seen.get(key) as [string, string, PolicyHook];
    const groups = joined[event] ?? [];
    groups.push({ matcher, hooks: [hook] });
    joined[event] = groups;
  }
  return joined;
}

/** A choice's place among its rule's, strictest first; one this version does not know is the strictest. */
const choiceRank = (choices: readonly string[], value: string) =>
  Math.max(0, choices.indexOf(value));

/**
 * Several values of one key brought together by its rule: `UNREADABLE` is
 * a value that could not be read, which turns a switch on, allows nothing,
 * blocks nothing more, makes the strictest choice and locks nothing;
 * `undefined` is a value left unset.
 */
function strictestValue(
  rule: PolicyKeyRule,
  values: readonly (Value | undefined | typeof UNREADABLE)[],
  merging: "sources" | "policies",
): Value {
  if (rule.kind === "match") {
    // A source's value is one list; a policy's is its sources' lists already.
    const lists: string[][] = [];
    for (const value of values) {
      if (value === UNREADABLE) lists.push([]);
      else if (Array.isArray(value))
        if (merging === "sources") lists.push(settled(value as string[]));
        else for (const list of value) if (Array.isArray(list)) lists.push(settled(list));
    }
    if (lists.length === 0) return null;
    const once = new Map(lists.map((list) => [JSON.stringify(list), list]));
    return [...once.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, l]) => l);
  }
  if (rule.kind === "lists")
    return Object.fromEntries(
      rule.lists.map((name) => [
        name,
        settled(
          values.flatMap((value) =>
            typeof value === "object" && value !== null && !Array.isArray(value)
              ? ((value as Record<string, string[] | undefined>)[name] ?? [])
              : [],
          ),
        ),
      ]),
    );
  if (rule.kind === "switch") return values.some((value) => value === UNREADABLE || value === true);
  if (rule.kind === "hooks") return joinedHooks(values);
  if (rule.kind === "choice") {
    if (values.includes(UNREADABLE)) return rule.choices[0];
    const named = values.filter((value): value is string => typeof value === "string");
    if (named.length === 0) return null;
    return rule.choices[Math.min(...named.map((value) => choiceRank(rule.choices, value)))] ?? null;
  }
  if (rule.kind === "locks") {
    const locks: PolicyLocks = {};
    for (const value of values) {
      if (!isLocks(value)) continue;
      for (const [item, on] of Object.entries(value)) locks[item] = (locks[item] ?? true) && on;
    }
    return Object.fromEntries(Object.entries(locks).sort(([a], [b]) => (a < b ? -1 : 1)));
  }
  if (rule.kind === "block" || rule.kind === "records")
    return settled(values.flatMap((value) => (isTextList(value) ? value : [])));
  if (values.includes(UNREADABLE)) return [];
  let allowed: string[] | null = null;
  for (const value of values) {
    if (!isTextList(value)) continue;
    allowed = allowed === null ? [...value] : allowed.filter((item) => value.includes(item));
  }
  return allowed === null ? null : settled(allowed);
}

/**
 * The strictest value of every source, key by key by its rule, so no source
 * - and no order of sources - can loosen what another set. Here and in
 * strictestPolicy and policyOf the key table comes from `rules` alone: read
 * from a source written in place it would widen to any table, dropping keys.
 */
export function strictestOf<T extends PolicyRules = typeof POLICY_KEY_RULES>(
  sources: readonly Pick<PolicySourceOf<NoInfer<T>>, "state" | "values">[],
  rules: T = POLICY_KEY_RULES as unknown as T,
): EffectiveOf<T> {
  const effective: Record<string, Value> = {};
  for (const [key, rule] of Object.entries(rules))
    effective[key] = strictestValue(
      rule,
      sources.map((source) =>
        source.state === "unreadable"
          ? UNREADABLE
          : (source.values as Record<string, Value | undefined>)[key],
      ),
      "sources",
    );
  return effective as EffectiveOf<T>;
}

/**
 * The strictest of several computers' policies, as a task on one reads its
 * home's and its own; null is a computer that said none, which adds nothing.
 */
export function strictestPolicy<T extends PolicyRules = typeof POLICY_KEY_RULES>(
  policies: readonly (EffectiveOf<NoInfer<T>> | null)[],
  rules: T = POLICY_KEY_RULES as unknown as T,
): EffectiveOf<T> {
  const effective: Record<string, Value> = {};
  for (const [key, rule] of Object.entries(rules))
    effective[key] = strictestValue(
      rule,
      policies.map((policy) => (policy as Record<string, Value> | null)?.[key] ?? undefined),
      "policies",
    );
  return effective as EffectiveOf<T>;
}

/**
 * A computer's report of its sources and policy addresses. What they come
 * to is worked out from every one, before each list is cut to what a report
 * carries, so a folder of many files can never push one that tightens out
 * of the count. A report with no address leaves `addresses` out, in the
 * shape a computer with none always said.
 */
export function policyOf<T extends PolicyRules = typeof POLICY_KEY_RULES>(
  sources: readonly PolicySourceOf<NoInfer<T>>[],
  rules: T = POLICY_KEY_RULES as unknown as T,
  addresses: readonly PolicyAddressSourceOf<NoInfer<T>>[] = [],
): ManagedPolicyOf<T> {
  return {
    sources: sources.slice(0, POLICY_SOURCES_MAX),
    ...(addresses.length > 0 ? { addresses: addresses.slice(0, POLICY_ADDRESSES_MAX) } : {}),
    effective: strictestOf([...sources, ...addresses], rules),
  };
}

/** Every source a report names: those on the computer, then its policy addresses. */
export function allSources<T extends PolicyRules>(
  policy: ManagedPolicyOf<T>,
): (PolicySourceOf<T> | PolicyAddressSourceOf<T>)[] {
  return [...policy.sources, ...(policy.addresses ?? [])];
}

export const UNMANAGED: ManagedPolicy = { sources: [], effective: NO_POLICY };

/**
 * The keys that limit the crew's browser, which a home answers a computer
 * that runs its work (`inf:work:browser-policy`, `home-browser-rules.md`),
 * each by its own rule.
 */
const BROWSER_RULE_KEYS = {
  browserBlockedUrls: POLICY_KEY_RULES.browserBlockedUrls,
  browserAllowedUrls: POLICY_KEY_RULES.browserAllowedUrls,
  browserRequestHeaders: POLICY_KEY_RULES.browserRequestHeaders,
  disableBrowserDownloads: POLICY_KEY_RULES.disableBrowserDownloads,
  disableBrowserHttpOverride: POLICY_KEY_RULES.disableBrowserHttpOverride,
} as const satisfies PolicyRules;
export type BrowserRuleValues = EffectiveOf<typeof BROWSER_RULE_KEYS>;
export const browserRuleValuesSchema = policySchemasFor(BROWSER_RULE_KEYS).effective;

/**
 * The home's answer to `inf:work:browser-policy`: its own
 * disableBuiltInBrowserEngine, and from a home that lists
 * `home-browser-rules` its five browser keys, which the computer that runs
 * work joins with its own, the strictest winning (docs/managed-policy.md,
 * "The crew's browser").
 */
export const browserPolicyAnswerSchema = z.object({
  installedOnly: z.boolean(),
  rules: browserRuleValuesSchema.optional(),
});

/** A policy's five browser keys, as a home answers them. */
export function browserRuleValues(policy: EffectivePolicy): BrowserRuleValues {
  return {
    browserBlockedUrls: policy.browserBlockedUrls,
    browserAllowedUrls: policy.browserAllowedUrls,
    browserRequestHeaders: policy.browserRequestHeaders,
    disableBrowserDownloads: policy.disableBrowserDownloads,
    disableBrowserHttpOverride: policy.disableBrowserHttpOverride,
  };
}

/**
 * The browser keys of a home whose answer is not known yet: every address
 * refused, downloads off and Open over http locked, as an unreadable source
 * reads, so work there never runs looser than the home's policy.
 */
export const UNKNOWN_HOME_BROWSER_RULES: BrowserRuleValues = {
  browserBlockedUrls: ["*"],
  browserAllowedUrls: [],
  browserRequestHeaders: [],
  disableBrowserDownloads: true,
  disableBrowserHttpOverride: true,
};

/**
 * The browser keys a task on a computer that runs work follows: the
 * strictest of that computer's own and its home's, key by key by the same
 * rules as every other key (`taskPolicy`); null is a home with none.
 */
export function strictestBrowserRules(
  own: BrowserRuleValues,
  home: BrowserRuleValues | null,
): BrowserRuleValues {
  return strictestPolicy([own, home], BROWSER_RULE_KEYS);
}

/**
 * The sources behind what a key comes to: every unreadable one, since it
 * turns a switch on, empties an allow list and makes the strictest choice,
 * and each that sets the key - a switch only where it sets it on, a choice
 * only where it names the choice that won (one it does not know counts as
 * the strictest), any other kind wherever it names it. An unreadable source
 * is behind no block list and no lock, since it adds to neither.
 */
export function setBy<T extends PolicyRules = typeof POLICY_KEY_RULES>(
  policy: ManagedPolicyOf<T>,
  key: keyof T & string,
  rules: T = POLICY_KEY_RULES as unknown as T,
): (PolicySourceOf<T> | PolicyAddressSourceOf<T>)[] {
  const rule = rules[key];
  const won = (policy.effective as Record<string, Value>)[key];
  return allSources(policy).filter((source) => {
    const value = (source.values as Record<string, Value | undefined>)[key];
    // An unreadable source empties an allow list, makes the strictest choice
    // and adds nothing to a list that blocks or reviews, or to a lock.
    if (source.state === "unreadable")
      return (
        rule?.kind === "switch" ||
        rule?.kind === "allow" ||
        rule?.kind === "match" ||
        rule?.kind === "choice"
      );
    if (rule?.kind === "choice")
      return typeof value === "string" && rule.choices[choiceRank(rule.choices, value)] === won;
    return rule?.kind === "switch" ? value === true : value !== undefined;
  });
}

/** The sources behind one item a `locks` key locks: each that locks it the way it is locked. */
export function lockSetBy<T extends PolicyRules = typeof POLICY_KEY_RULES>(
  policy: ManagedPolicyOf<T>,
  key: keyof T & string,
  item: string,
): (PolicySourceOf<T> | PolicyAddressSourceOf<T>)[] {
  const won = (policy.effective as Record<string, Value>)[key];
  const locked = isLocks(won) && Object.hasOwn(won, item) ? won[item] : undefined;
  if (locked === undefined) return [];
  return allSources(policy).filter((source) => {
    const value = (source.values as Record<string, Value | undefined>)[key];
    return (
      source.state === "read" &&
      isLocks(value) &&
      Object.hasOwn(value, item) &&
      value[item] === locked
    );
  });
}

/**
 * The report for a home that does not list the `managed-policy-lists`
 * change: the switches alone, in the shape that home reads, so the keys it
 * would not know are left out rather than left to how it parses them. Its
 * policy addresses are left out too, while what the switches come to still
 * counts them.
 */
export function policyForOlderHome({ addresses: _, ...policy }: ManagedPolicy): ManagedPolicy {
  const switches = (values: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(values).filter(
        ([key]) => (POLICY_KEY_RULES as PolicyRules)[key]?.kind === "switch",
      ),
    );
  return {
    sources: policy.sources.map(({ unknownValues: _, ...source }) => ({
      ...source,
      values: switches(source.values),
    })) as ManagedPolicy["sources"],
    effective: switches(policy.effective) as EffectivePolicy,
  };
}

/** A key's name as Settings shows it, and as a refusal names it. */
export function policyKeyTitle(key: ManagedPolicyKey): string {
  switch (key) {
    case "disableBrowser":
      return m.settingsPolicyBrowser();
    case "disableRemoteAccess":
      return m.settingsPolicyRemote();
    case "requireLocalApproval":
      return m.settingsPolicyLocalApproval();
    case "restrictLoopbackMcp":
      return m.settingsPolicyLoopbackMcp();
    case "disableDiagnostics":
      return m.settingsPolicyDiagnostics();
    case "disableUsageConnection":
      return m.settingsPolicyUsageConnection();
    case "disablePersonalResources":
      return m.settingsPolicyPersonal();
    case "disableClaudePluginSkills":
      return m.settingsPolicyPluginSkills();
    case "disableRepositorySkills":
      return m.settingsPolicyRepositorySkills();
    case "disableBuiltInBrowserEngine":
      return m.settingsPolicyBrowserEngine();
    case "disableBrowserDownloads":
      return m.settingsPolicyBrowserDownloads();
    case "disableBrowserHttpOverride":
      return m.settingsPolicyBrowserHttp();
    case "browserBlockedUrls":
      return m.settingsPolicyBrowserBlocked();
    case "browserAllowedUrls":
      return m.settingsPolicyBrowserAllowed();
    case "browserRequestHeaders":
      return m.settingsPolicyBrowserHeaders();
    case "allowedApprovalModes":
      return m.settingsCrewActions();
    case "allowRemoteAccess":
      return m.settingsPolicyRemoteAllow();
    case "autoReview":
      return m.settingsPolicyAutoReview();
    case "updateChannel":
      return m.settingsPolicyUpdateChannel();
    case "runbooks":
      return m.settingsPolicyRunbooks();
    case "hooks":
      return m.settingsPolicyHooks();
    case "allowManagedHooksOnly":
      return m.settingsPolicyManagedHooksOnly();
    case "allowedMcpServers":
      return m.settingsPolicyMcpServers();
    case "deniedMcpTools":
      return m.settingsPolicyMcpTools();
  }
}

/**
 * A change refused because the computer's administrator policy turns its
 * part off or locks it (docs/managed-policy.md, "A refused change"): every
 * writer of a part a key turns off or locks throws this, so a window, the
 * first mate and the person read the same reason, naming the organization
 * and the setting. `message` replaces the general reason where the refusal
 * says more, such as what still runs or which one runbook it locks.
 */
export class PolicyLocked extends Error {
  constructor(
    readonly key: ManagedPolicyKey,
    message: string = m.settingsPolicyRefused({ setting: policyKeyTitle(key) }),
  ) {
    super(message);
    this.name = "PolicyLocked";
  }
}

export const REMOTE_ACCESS_DISABLED_REASON = "remote-access-disabled";
