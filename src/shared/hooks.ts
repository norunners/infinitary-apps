import { z } from "zod";

/**
 * A person's own hooks for crew work (docs/hooks.md): commands written for
 * Claude Code's hooks that Infinitary runs itself at the action gate, before
 * and after each crewmate call on every model. Off until the person turns
 * Hooks on in Settings, General, and only a kept copy of what they approved
 * there runs.
 */

/** The moments a hook runs at: before a call, which it may stop, and after one, whose result it may fail. */
export const HOOK_EVENTS = ["PreToolUse", "PostToolUse"] as const;
export const hookEventSchema = z.enum(HOOK_EVENTS);
export type HookEvent = z.infer<typeof hookEventSchema>;

/**
 * Where a hook was found: the person's Claude Code user settings, a
 * project's own `.claude/settings.json` or `.claude/settings.local.json`,
 * or written in Settings.
 */
export const HOOK_SOURCES = ["user", "project", "project-local", "settings"] as const;
export const hookSourceSchema = z.enum(HOOK_SOURCES);
export type HookSource = z.infer<typeof hookSourceSchema>;

/** Where the personal set a computer keeps holds hook copies, beside the person's instructions and skills: `<root>/<sha256>/<name>`. */
export const HOOK_SET_ROOT = ".infinitary-hooks";

/** A hook's time limit when it names none, and the most it may name, in seconds. */
export const HOOK_TIMEOUT_DEFAULT_SECONDS = 60;
export const HOOK_TIMEOUT_MAX_SECONDS = 600;

/** The most hooks the list reads, and the most bytes of one file a hook names that is kept. */
export const HOOKS_MAX = 64;
export const HOOK_FILE_MAX_BYTES = 1024 * 1024;

/** The longest command line a hook may have, in characters. */
export const HOOK_COMMAND_MAX = 8192;

/** A file a hook's command names, as its source names it, with the fingerprint of its bytes. */
export const hookFileSchema = z.object({
  /** The file's absolute path where it was found. */
  path: z.string().min(1).max(4096),
  /** The SHA-256 of its bytes, in hex. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().nonnegative(),
  exec: z.boolean(),
});
export type HookFile = z.infer<typeof hookFileSchema>;

/**
 * A hook's command line as it runs: its text, with each file it names
 * replaced by that file's kept copy (`{ file }` is an index into the
 * hook's files).
 */
export const hookPartSchema = z.union([
  z.string().max(HOOK_COMMAND_MAX),
  z.object({ file: z.number().int().nonnegative() }),
]);
export type HookPart = z.infer<typeof hookPartSchema>;

/** Why a hook found in a source does not run. */
export const HOOK_NOT_RUN = [
  "event",
  "type",
  "matcher",
  "no-command",
  "long-command",
  "large-file",
  "working-copy-file",
  "timeout",
  "too-many",
] as const;
export const hookNotRunSchema = z.enum(HOOK_NOT_RUN);
export type HookNotRun = z.infer<typeof hookNotRunSchema>;

/** One hook as a source holds it now. */
export const foundHookSchema = z.object({
  /** Stable while the hook keeps its source, project, moment, matcher and place among its matcher's hooks. */
  id: z.string().min(1).max(128),
  source: hookSourceSchema,
  /** The project whose tasks it applies to, for a project's hook. */
  project: z.object({ id: z.string(), name: z.string() }).optional(),
  /** The settings file it was read from; absent for one written in Settings. */
  origin: z.string().optional(),
  event: z.string().max(64),
  matcher: z.string().max(1024),
  type: z.string().max(64),
  command: z.string().max(HOOK_COMMAND_MAX),
  /** Its time limit in seconds, its own or the default. */
  timeout: z.number().int().positive(),
  files: z.array(hookFileSchema),
  parts: z.array(hookPartSchema),
  /** Absent when it runs; otherwise why it does not. */
  notRun: hookNotRunSchema.optional(),
  /** What it holds now, which Turn on names, so the home refuses one that changed since it was shown. */
  fingerprint: z.string().min(1).max(128),
});
export type FoundHook = z.infer<typeof foundHookSchema>;

/** A hook the person turned on: the copy that runs, as they saw it. */
export const approvedHookSchema = foundHookSchema
  .omit({ notRun: true })
  .extend({ event: hookEventSchema, approvedAt: z.number() });
export type ApprovedHook = z.infer<typeof approvedHookSchema>;

/** A hook written in Settings. */
export const writtenHookSchema = z.object({
  id: z.string().min(1).max(64),
  event: hookEventSchema,
  matcher: z.string().max(1024),
  command: z.string().min(1).max(HOOK_COMMAND_MAX),
  timeout: z.number().int().positive().max(HOOK_TIMEOUT_MAX_SECONDS).optional(),
});
export type WrittenHook = z.infer<typeof writtenHookSchema>;

/**
 * One hook as it runs at a crewmate's gate: what to run and when, with
 * the kept copies it names by their fingerprints. The home sends these with
 * each prompt to a computer that runs work, which finds the copies in the
 * personal set it keeps.
 */
export const hookRunSchema = z.object({
  id: z.string().min(1).max(128),
  /** How the crewmate's words and the record name it: its source and command. */
  name: z.string().max(512),
  /**
   * An organization's hook from the administrator's policy, which runs
   * ahead of the person's, whether or not Hooks is on, as written: the
   * administrator installed what it runs (`organization-hooks.md`).
   */
  organization: z.literal(true).optional(),
  /**
   * Why an organization's hook cannot run as written: it stops every call
   * it covers before a call, and fails every result after one, with these
   * words, as a hook that cannot start does.
   */
  refuse: z.string().max(512).optional(),
  event: hookEventSchema,
  matcher: z.string().max(1024),
  timeout: z.number().int().positive().max(HOOK_TIMEOUT_MAX_SECONDS),
  parts: z.array(hookPartSchema),
  files: z.array(
    z.object({
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      name: z.string().min(1).max(255),
      exec: z.boolean(),
    }),
  ),
});
export type HookRun = z.infer<typeof hookRunSchema>;

/**
 * Why an organization's hook that Infinitary runs cannot run as written, so
 * it stops every call it covers: a program or script that is not an
 * absolute path, a file from the project's folder, a matcher that is not a
 * regular expression (it then covers every call), a time limit outside 1
 * second to 10 minutes, or arguments, which Infinitary does not add.
 */
export const ORGANIZATION_HOOK_PROBLEMS = [
  "no-command",
  "not-absolute",
  "working-copy",
  "matcher",
  "timeout",
  "args",
] as const;
export const organizationHookProblemSchema = z.enum(ORGANIZATION_HOOK_PROBLEMS);
export type OrganizationHookProblem = z.infer<typeof organizationHookProblemSchema>;

/** One hook of the administrator's policy, as Settings lists it read-only. */
export const organizationHookRowSchema = z.object({
  id: z.string().min(1).max(128),
  event: z.string().max(64),
  matcher: z.string().max(1024),
  type: z.string().max(64),
  command: z.string().max(HOOK_COMMAND_MAX),
  timeout: z.number().int().positive(),
  /** Each policy source that names it, as Settings names a source. */
  sources: z.array(z.object({ kind: z.string().max(64), location: z.string().max(4096) })),
  /** Another event or hook type, which Infinitary does not run. */
  notRun: z.enum(["event", "type"]).optional(),
  /** Why it stops every call it covers. */
  problem: organizationHookProblemSchema.optional(),
  /** Claude Code's `if` rule as the policy writes it, which Infinitary does not read. */
  if: z.string().max(HOOK_COMMAND_MAX).optional(),
});
export type OrganizationHookRow = z.infer<typeof organizationHookRowSchema>;

/** A row's state in the list: off, on (its approved copy runs), or on with a source that changed since. */
export const HOOK_STATES = ["off", "on", "changed", "removed"] as const;
export type HookState = (typeof HOOK_STATES)[number];

export const hookRowSchema = z.object({
  hook: foundHookSchema,
  state: z.enum(HOOK_STATES),
  /** The copy that runs, when it differs from what the source holds now. */
  approved: approvedHookSchema.optional(),
});
export type HookRow = z.infer<typeof hookRowSchema>;

/** Settings, General's Hooks row. */
export const hooksViewSchema = z.object({
  enabled: z.boolean(),
  rows: z.array(hookRowSchema),
  /** Hooks written in Settings, as written. */
  written: z.array(writtenHookSchema),
  /**
   * The administrator's hooks on the home, which run ahead of the person's
   * whatever the switch says; an older home lists none.
   */
  organization: z.array(organizationHookRowSchema).default([]),
  /**
   * The sources of the administrator's `allowManagedHooksOnly` when it
   * holds: the person's and projects' hooks run nowhere and the row cannot
   * change them. Absent when it does not hold.
   */
  managedOnly: z
    .array(z.object({ kind: z.string().max(64), location: z.string().max(4096) }))
    .optional(),
});
export type HooksView = z.infer<typeof hooksViewSchema>;

/**
 * A file a listed hook names, read for the person in Settings: as the
 * source holds it at that fingerprint, or as its kept copy; null when
 * neither holds those bytes now.
 */
export const hookFileTextSchema = z
  .object({ text: z.string().max(HOOK_FILE_MAX_BYTES), binary: z.boolean() })
  .nullable();
export type HookFileText = z.infer<typeof hookFileTextSchema>;

/** What the person asks of the list: each answers the list as it stands after. */
export const hooksChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("enabled"), enabled: z.boolean() }),
  /** Turn on the hook as the person saw it: refused when its source changed since (`fingerprint`). */
  z.object({ kind: z.literal("on"), id: z.string().min(1), fingerprint: z.string().min(1) }),
  z.object({ kind: z.literal("off"), id: z.string().min(1) }),
  z.object({ kind: z.literal("write"), hook: writtenHookSchema.omit({ id: true }) }),
  z.object({ kind: z.literal("unwrite"), id: z.string().min(1) }),
]);
export type HooksChange = z.infer<typeof hooksChangeSchema>;

/**
 * What the home keeps of the Hooks row: the switch, the copy of each hook
 * turned on as it was approved, and the hooks written in Settings. An
 * approved hook absent from a newer build's shape is dropped, never run.
 */
export const savedHooksSchema = z.object({
  enabled: z.boolean(),
  approved: z.array(z.unknown()),
  written: z.array(z.unknown()),
});
export type SavedHooks = { enabled: boolean; approved: ApprovedHook[]; written: WrittenHook[] };
