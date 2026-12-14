import { z } from "zod";
import type { AutomationSpec } from "./automation";
import { dateTimeFormat } from "./i18n/format";
import { type Said, said } from "./i18n/said";
import { rigorSchema } from "./rigor";
import { workingBranchSchema } from "./workingBranch";

/**
 * A project repository's own files (docs/project-files.md): a `.infinitary`
 * folder at the repository's root, read as committed on its default branch.
 * `settings.json` holds the repository's settings, and each automation rule
 * is a pair, `rules/<key>.json` for its name and times and `rules/<key>.md`
 * for its prompt; the file name is the rule's key.
 *
 * Every grant stays in the app (INF-8221, the captain's "Approve and build"):
 * a file that names one, or any key its schema does not take, is refused by
 * name, and a refused rule file holds back only its own rule.
 */

export const PROJECT_FOLDER = ".infinitary";
export const PROJECT_SETTINGS_PATH = `${PROJECT_FOLDER}/settings.json`;
export const PROJECT_RULES_FOLDER = `${PROJECT_FOLDER}/rules`;

/** The most one file may hold, so a stray large file never reaches a prompt. */
export const PROJECT_FILE_MAX_BYTES = 64 * 1024;

/** The floor a repeating rule has in the app (`MIN_INTERVAL_MINUTES`). */
const FLOOR_MINUTES = 15;

/** A rule's key, its file name: lowercase words joined by hyphens. */
export const PROJECT_RULE_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const KEY_MAX = 64;

/**
 * What only a person's own app may grant or hold (docs/project-files.md,
 * "What stays in the app"). A file naming one is refused with words saying
 * so, rather than as a key it does not know, since a teammate may have
 * meant it to grant something.
 */
export const PROJECT_FILE_GRANTS = [
  "askBeforeMerging",
  "autonomy",
  "decisionCards",
  "decisions",
  "costLimit",
  "enabled",
  "state",
  "turnedOn",
  "captainRequested",
  "authority",
  "standingStarts",
  "standingAnswers",
  "directions",
  "secrets",
  "alwaysAllow",
  "permissions",
  "runsOn",
  "computer",
  "folder",
  "path",
  "origin",
  "address",
  "delivery",
  "notes",
  "project",
  "projectId",
] as const;

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

/** When a file rule runs: every schedule Setup offers except events. */
export const projectRuleWhenSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("every"), minutes: z.number().int().min(1) }),
  z.strictObject({
    kind: z.literal("daily"),
    times: z.array(clock).min(1),
    timeZone: z.string().min(1).max(64).optional(),
  }),
  z.strictObject({
    kind: z.literal("weekly"),
    days: z.array(z.enum(WEEKDAYS)).min(1).max(7),
    times: z.array(clock).min(1),
    timeZone: z.string().min(1).max(64).optional(),
  }),
  z.strictObject({
    kind: z.literal("once"),
    at: z.iso.datetime({ offset: true }),
  }),
]);
export type ProjectRuleWhen = z.infer<typeof projectRuleWhenSchema>;

export const projectRuleFileSchema = z.strictObject({
  $schema: z.string().optional(),
  name: z.string().trim().min(1).max(80),
  when: projectRuleWhenSchema,
});
export type ProjectRuleFile = z.infer<typeof projectRuleFileSchema>;

/**
 * The settings file: the repository's own scope, standing rigor, Require
 * pull request checks and working branch, each optional
 * (docs/project-files.md, "Settings"), and the commands that take their own
 * place in a computer's load line, which only the load wrapper reads
 * (docs/heavy-runs.md, "A listed command").
 * Tags, delivery and every grant stay in the app, so a file naming one is
 * refused by name.
 */
export const projectSettingsFileSchema = z.strictObject({
  $schema: z.string().optional(),
  scope: z.string().trim().min(1).max(4000).optional(),
  rigor: rigorSchema.optional(),
  requireChecks: z.boolean().optional(),
  workingBranch: workingBranchSchema.optional(),
  ownPlaceCommands: z.array(z.string().trim().min(1)).optional(),
});

/**
 * The commands a settings file's text lists as taking their own place, each
 * as its words joined by one space, the form the load wrapper compares with
 * the leading words of the program it was given; none for a faulty file.
 */
export function ownPlaceCommandsOf(text: string): string[] {
  if (jsonFaults(PROJECT_SETTINGS_PATH, text, projectSettingsFileSchema).length > 0) return [];
  const { ownPlaceCommands } = projectSettingsFileSchema.parse(JSON.parse(text));
  return (ownPlaceCommands ?? []).map((command) => command.split(/\s+/).join(" "));
}

/** The settings a file may set, in the order every surface lists them. */
export const PROJECT_FILE_SETTING_KEYS = [
  "scope",
  "rigor",
  "requireChecks",
  "workingBranch",
] as const;
export type ProjectFileSettingKey = (typeof PROJECT_FILE_SETTING_KEYS)[number];

/** What a settings file sets; a key it leaves out keeps the app's own saved value. */
export const projectFileSettingsSchema = z.strictObject({
  scope: z.string().optional(),
  rigor: rigorSchema.optional(),
  requireChecks: z.boolean().optional(),
  workingBranch: z.string().optional(),
});
export type ProjectFileSettings = z.infer<typeof projectFileSettingsSchema>;

/** The keys a settings value names, in `PROJECT_FILE_SETTING_KEYS` order. */
export function settingKeysOf(settings: ProjectFileSettings): ProjectFileSettingKey[] {
  return PROJECT_FILE_SETTING_KEYS.filter((key) => settings[key] !== undefined);
}

/** Whether two settings values set the same keys to the same values. */
export function sameSettings(a: ProjectFileSettings, b: ProjectFileSettings): boolean {
  return PROJECT_FILE_SETTING_KEYS.every((key) => a[key] === b[key]);
}

/**
 * The settings a repository's file applied (docs/project-files.md, "Which
 * settings apply"): the commit whose `settings.json` they came from, when
 * they were applied, and what it set. Saved on the repository's row.
 */
export const appliedFileSettingsSchema = z.strictObject({
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  at: z.number(),
  settings: projectFileSettingsSchema,
});
export type AppliedFileSettings = z.infer<typeof appliedFileSettingsSchema>;

/**
 * What one settings change does to each setting, for the merge card's line
 * and Settings' Before and After: a key set or changed takes its new value,
 * and a key removed returns to the app's own saved value.
 */
export const projectSettingChangeSchema = z.discriminatedUnion("change", [
  z.strictObject({
    key: z.enum(PROJECT_FILE_SETTING_KEYS),
    change: z.literal("set"),
    to: z.union([z.string(), z.boolean()]),
  }),
  z.strictObject({ key: z.enum(PROJECT_FILE_SETTING_KEYS), change: z.literal("remove") }),
]);
export type ProjectSettingChange = z.infer<typeof projectSettingChangeSchema>;

const RIGOR_SAID = {
  quick: { m: "feedCareQuick" },
  standard: { m: "feedCareStandard" },
  reviewed: { m: "feedCareReviewed" },
} as const;

const REMOVED_SAID = {
  scope: "projectFilesMergeScopeRemoved",
  rigor: "projectFilesMergeRigorRemoved",
  requireChecks: "projectFilesMergeChecksRemoved",
  workingBranch: "projectFilesMergeWorkingBranchRemoved",
} as const;

/** The merge card's sentence for one setting a change sets or returns to the app's value. */
export function projectSettingSaid(change: ProjectSettingChange): Said {
  if (change.change === "remove") return said(REMOVED_SAID[change.key]);
  if (change.key === "scope") return said("projectFilesMergeScope");
  if (change.key === "workingBranch")
    return said("projectFilesMergeWorkingBranch", { branch: String(change.to) });
  if (change.key === "requireChecks")
    return said(change.to === true ? "projectFilesMergeChecksOn" : "projectFilesMergeChecksOff");
  const rigor = rigorSchema.safeParse(change.to);
  return rigor.success
    ? said("projectFilesMergeRigor", { rigor: RIGOR_SAID[rigor.data] })
    : said("projectFilesMergeSettings");
}

/**
 * A repository's settings from its own file, as Settings shows them
 * (docs/project-files.md, "In Settings"): what the applied file sets and the
 * commit it came from, the app's own saved values a key the file leaves out
 * keeps, and a change to `settings.json` waiting for the captain's Apply.
 */
export const repoFileSettingsSchema = z.object({
  /** The commit the applied settings came from; absent while none applied yet. */
  commit: z.string().optional(),
  settings: projectFileSettingsSchema,
  saved: z.object({
    scope: z.string().nullable(),
    rigor: rigorSchema.nullable(),
    requireChecks: z.boolean(),
    /** Absent from an older home, which kept no working branch. */
    workingBranch: z.string().nullable().optional(),
  }),
  pending: z.object({ commit: z.string(), settings: projectFileSettingsSchema }).optional(),
});
export type RepoFileSettings = z.infer<typeof repoFileSettingsSchema>;

export function projectSettingChanges(
  before: ProjectFileSettings,
  after: ProjectFileSettings,
): ProjectSettingChange[] {
  return PROJECT_FILE_SETTING_KEYS.flatMap((key): ProjectSettingChange[] => {
    const to = after[key];
    if (to === before[key]) return [];
    return to === undefined ? [{ key, change: "remove" }] : [{ key, change: "set", to }];
  });
}

/** Why one file is held back or named, as typed facts every surface words for itself. */
export const projectFileFaultSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("too-large"), path: z.string(), limit: z.number().int() }),
  z.strictObject({ kind: z.literal("not-text"), path: z.string() }),
  z.strictObject({ kind: z.literal("not-json"), path: z.string() }),
  z.strictObject({ kind: z.literal("grant"), path: z.string(), key: z.string() }),
  z.strictObject({ kind: z.literal("unknown-key"), path: z.string(), key: z.string() }),
  z.strictObject({ kind: z.literal("invalid"), path: z.string(), field: z.string() }),
  z.strictObject({ kind: z.literal("too-often"), path: z.string(), minutes: z.number().int() }),
  z.strictObject({ kind: z.literal("times-apart"), path: z.string(), minutes: z.number().int() }),
  z.strictObject({ kind: z.literal("time-zone"), path: z.string(), zone: z.string() }),
  z.strictObject({ kind: z.literal("passed"), path: z.string() }),
  z.strictObject({ kind: z.literal("empty-prompt"), path: z.string() }),
  z.strictObject({ kind: z.literal("unpaired"), path: z.string(), missing: z.string() }),
  z.strictObject({ kind: z.literal("bad-key"), path: z.string() }),
  z.strictObject({ kind: z.literal("unknown-file"), path: z.string() }),
]);
export type ProjectFileFault = z.infer<typeof projectFileFaultSchema>;

/** One file's committed bytes as the reader found them, or why it could not take them. */
export type ProjectFileBlob = { text: string } | { tooLarge: true } | { notText: true };

/** A file rule as its pair says it, ready for the Scheduler. */
export type ProjectRule = {
  key: string;
  name: string;
  spec: AutomationSpec;
  prompt: string;
  /** The pair's paths, the JSON first: what a change must touch to change the rule. */
  paths: [string, string];
};

export type ProjectFolder = {
  /** Each rule's key with the rule, or the faults holding it back. */
  rules: Map<string, { rule: ProjectRule } | { faults: ProjectFileFault[] }>;
  /**
   * What `settings.json` sets, `{}` when the folder has none, or undefined
   * while a fault in it holds the settings back.
   */
  settings: ProjectFileSettings | undefined;
  /** Faults that hold back the settings, or name a file the folder does not take. */
  faults: ProjectFileFault[];
};

export function rulePaths(key: string): [string, string] {
  return [`${PROJECT_RULES_FOLDER}/${key}.json`, `${PROJECT_RULES_FOLDER}/${key}.md`];
}

/** Which rule a path is part of, or undefined for any other path. */
export function ruleKeyOf(path: string): string | undefined {
  const match = /^\.infinitary\/rules\/([^/]+)\.(json|md)$/.exec(path);
  const key = match?.[1];
  return key && key.length <= KEY_MAX && PROJECT_RULE_KEY.test(key) ? key : undefined;
}

function isGrant(key: string): boolean {
  return (PROJECT_FILE_GRANTS as readonly string[]).includes(key);
}

/** Every key at any depth of a JSON value, so a grant nested inside `when` is named too. */
function keysOf(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(keysOf);
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

/** A JSON file's faults against its schema, grants first, each named by its key or field. */
function jsonFaults(path: string, text: string, schema: z.ZodType): ProjectFileFault[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [{ kind: "not-json", path }];
  }
  const grants = [...new Set(keysOf(value).filter(isGrant))];
  if (grants.length > 0) return grants.map((key) => ({ kind: "grant", path, key }));
  const parsed = schema.safeParse(value);
  if (parsed.success) return [];
  return parsed.error.issues.flatMap((issue): ProjectFileFault[] =>
    issue.code === "unrecognized_keys"
      ? issue.keys.map((key) => ({ kind: "unknown-key", path, key }))
      : [{ kind: "invalid", path, field: issue.path.join(".") || "(file)" }],
  );
}

function isTimeZone(zone: string): boolean {
  try {
    dateTimeFormat({ timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function minutesOf(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/**
 * The schedule a rule file's `when` names, or its faults: the same floor,
 * spacing and zones a save in Setup checks. A daily or weekly rule without
 * a zone takes `zone`, the zone of the computer that reads it.
 */
export function specOfWhen(
  path: string,
  when: ProjectRuleWhen,
  zone: string,
): { spec: AutomationSpec } | { faults: ProjectFileFault[] } {
  if (when.kind === "every")
    return when.minutes < FLOOR_MINUTES
      ? { faults: [{ kind: "too-often", path, minutes: FLOOR_MINUTES }] }
      : { spec: { kind: "every", minutes: when.minutes } };
  if (when.kind === "once") return { spec: { kind: "once", at: Date.parse(when.at) } };
  const timeZone = when.timeZone ?? zone;
  if (!isTimeZone(timeZone)) return { faults: [{ kind: "time-zone", path, zone: timeZone }] };
  const minutes = [...new Set(when.times.map(minutesOf))].sort((a, b) => a - b);
  const close =
    minutes.length !== when.times.length ||
    minutes.some(
      (at, index) =>
        minutes.length > 1 &&
        (minutes[index + 1] ?? (minutes[0] ?? 0) + 24 * 60) - at < FLOOR_MINUTES,
    );
  if (close) return { faults: [{ kind: "times-apart", path, minutes: FLOOR_MINUTES }] };
  const [first, ...rest] = when.times.map((time) => ({
    hour: Number(time.slice(0, 2)),
    minute: Number(time.slice(3, 5)),
  }));
  const times = {
    hour: first?.hour ?? 0,
    minute: first?.minute ?? 0,
    ...(rest.length > 0 ? { alsoAt: rest } : {}),
    timeZone,
  };
  return when.kind === "daily"
    ? { spec: { kind: "daily", ...times } }
    : {
        spec: {
          kind: "weekly",
          days: [...new Set(when.days.map((day) => WEEKDAYS.indexOf(day)))].sort((a, b) => a - b),
          ...times,
        },
      };
}

function blobFault(path: string, blob: ProjectFileBlob): ProjectFileFault | undefined {
  if ("tooLarge" in blob) return { kind: "too-large", path, limit: PROJECT_FILE_MAX_BYTES };
  if ("notText" in blob) return { kind: "not-text", path };
  return undefined;
}

/**
 * The folder as committed at one version, from its files' paths and bytes
 * (`readProjectFolder`). Each rule is judged from its own two files alone,
 * so a broken, unpaired or stray file never changes another rule. A
 * one-time rule whose moment passed is the reader's to refuse, since that
 * depends on the clock, not on the files.
 */
export function parseProjectFolder(
  files: ReadonlyMap<string, ProjectFileBlob>,
  context: { zone: string },
): ProjectFolder {
  const faults: ProjectFileFault[] = [];
  const keys = new Set<string>();
  for (const path of files.keys()) {
    if (path === PROJECT_SETTINGS_PATH) continue;
    const key = ruleKeyOf(path);
    if (key) keys.add(key);
    else if (path.startsWith(`${PROJECT_RULES_FOLDER}/`) && /\.(json|md)$/.test(path))
      faults.push({ kind: "bad-key", path });
    else faults.push({ kind: "unknown-file", path });
  }
  const rules: ProjectFolder["rules"] = new Map();
  for (const key of [...keys].sort()) rules.set(key, ruleOf(key, files, context));
  const read = settingsOf(files.get(PROJECT_SETTINGS_PATH));
  if ("faults" in read) faults.push(...read.faults);
  return { rules, settings: "settings" in read ? read.settings : undefined, faults };
}

/** What a settings file at one version sets, `{}` for no file, or its faults. */
export function settingsOf(
  blob: ProjectFileBlob | undefined,
): { settings: ProjectFileSettings } | { faults: ProjectFileFault[] } {
  if (!blob) return { settings: {} };
  const fault = blobFault(PROJECT_SETTINGS_PATH, blob);
  if (fault || !("text" in blob)) return { faults: fault ? [fault] : [] };
  const faults = jsonFaults(PROJECT_SETTINGS_PATH, blob.text, projectSettingsFileSchema);
  if (faults.length > 0) return { faults };
  // The listed commands are no setting the app lays over its own: only the load wrapper reads them.
  const {
    $schema: _link,
    ownPlaceCommands: _own,
    ...settings
  } = projectSettingsFileSchema.parse(JSON.parse(blob.text));
  return { settings };
}

function ruleOf(
  key: string,
  files: ReadonlyMap<string, ProjectFileBlob>,
  context: { zone: string },
): { rule: ProjectRule } | { faults: ProjectFileFault[] } {
  const paths = rulePaths(key);
  const [jsonPath, mdPath] = paths;
  const json = files.get(jsonPath);
  const md = files.get(mdPath);
  if (!json) return { faults: [{ kind: "unpaired", path: mdPath, missing: jsonPath }] };
  if (!md) return { faults: [{ kind: "unpaired", path: jsonPath, missing: mdPath }] };
  const faults = [blobFault(jsonPath, json), blobFault(mdPath, md)].filter(
    (fault): fault is ProjectFileFault => fault !== undefined,
  );
  if (faults.length > 0 || !("text" in json) || !("text" in md)) return { faults };
  const jsonWrong = jsonFaults(jsonPath, json.text, projectRuleFileSchema);
  const prompt = md.text.trim();
  if (!prompt) jsonWrong.push({ kind: "empty-prompt", path: mdPath });
  if (jsonWrong.length > 0) return { faults: jsonWrong };
  const file = projectRuleFileSchema.parse(JSON.parse(json.text));
  const when = specOfWhen(jsonPath, file.when, context.zone);
  if ("faults" in when) return when;
  return { rule: { key, name: file.name, spec: when.spec, prompt, paths } };
}

/** The JSON Schemas editors read for the two kinds of file (docs/project-files.md). */
export function projectFileJsonSchemas(): Record<"rule" | "settings", unknown> {
  return {
    rule: z.toJSONSchema(projectRuleFileSchema, { target: "draft-2020-12", io: "input" }),
    settings: z.toJSONSchema(projectSettingsFileSchema, { target: "draft-2020-12", io: "input" }),
  };
}

/** One path a change adds, edits or removes, as `git diff --name-status` says it. */
export const projectFileChangeSchema = z.strictObject({
  path: z.string().min(1).max(512),
  change: z.enum(["add", "edit", "remove"]),
});
export type ProjectFileChange = z.infer<typeof projectFileChangeSchema>;

/** The most changed paths a change's reading keeps for its merge card's line. */
export const PROJECT_FILE_CHANGES_KEPT = 50;

/**
 * What a change does to the project's files, for the merge card's line
 * (docs/project-files.md, "On a merge card"): each rule it reaches, with
 * which of its files and how, and whether it changes the settings or a
 * file the app does not read. Paths outside the folder reach nothing.
 */
export type ProjectFileReach =
  | {
      kind: "rule";
      key: string;
      change: "add" | "remove" | "edit";
      part: "prompt" | "times" | "both";
    }
  | { kind: "settings" }
  | { kind: "other"; path: string };

export function projectFileReach(changes: readonly ProjectFileChange[]): ProjectFileReach[] {
  const rules = new Map<
    string,
    { json?: ProjectFileChange["change"]; md?: ProjectFileChange["change"] }
  >();
  const reach: ProjectFileReach[] = [];
  for (const { path, change } of changes) {
    if (!path.startsWith(`${PROJECT_FOLDER}/`)) continue;
    const key = ruleKeyOf(path);
    if (key) {
      const pair = rules.get(key) ?? {};
      pair[path.endsWith(".json") ? "json" : "md"] = change;
      rules.set(key, pair);
    } else if (path === PROJECT_SETTINGS_PATH) {
      if (!reach.some((each) => each.kind === "settings")) reach.push({ kind: "settings" });
    } else reach.push({ kind: "other", path });
  }
  const ruled = [...rules.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, { json, md }]): ProjectFileReach => {
      const both = json !== undefined && md !== undefined;
      const change =
        json === "add" || md === "add"
          ? "add"
          : json === "remove" || md === "remove"
            ? "remove"
            : "edit";
      return {
        kind: "rule",
        key,
        change,
        part: both ? "both" : md !== undefined ? "prompt" : "times",
      };
    });
  return [...ruled, ...reach];
}
