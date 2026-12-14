import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type FoundHook,
  HOOK_COMMAND_MAX,
  HOOK_EVENTS,
  HOOK_TIMEOUT_DEFAULT_SECONDS,
  HOOK_TIMEOUT_MAX_SECONDS,
  HOOKS_MAX,
  type HookFile,
  type HookNotRun,
  type HookSource,
  type WrittenHook,
} from "@shared/hooks";
import { type ResolveClaudeSettings, resolveSettings } from "../claude/claudeAccess";
import { hookCommandFiles } from "./hookCommand";
import { matcherReads } from "./hookWire";

/**
 * Where the person's hooks are found (docs/hooks.md, "Where hooks come
 * from"): the `hooks` key of their Claude Code user settings, read through
 * the client library's own reader and its user tier alone; each project's
 * `.claude/settings.json` and `.claude/settings.local.json` in the
 * project's own folder, never a task's working copy; and the hooks written
 * in Settings. Every hook found is listed, and one that does not run says
 * why.
 */

/** A hook found, with the bytes of each file it names as they are now. */
export type FoundHookFiles = FoundHook & { data: Buffer[] };

export type HookProject = { id: string; name: string; path: string };

type Json = Record<string, unknown>;
const record = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/** The same hook keeps its id while its source, project, moment, matcher and place among its matcher's hooks stay. */
export function hookId(
  source: HookSource,
  project: string | undefined,
  event: string,
  matcher: string,
  place: number,
): string {
  return `${source}-${digest(JSON.stringify([source, project ?? "", event, matcher, place])).slice(0, 24)}`;
}

/** What a turned-on hook was approved as: a later change to any of these shows as Changed. */
export function hookFingerprint(
  hook: Pick<
    FoundHook,
    "source" | "project" | "event" | "matcher" | "command" | "timeout" | "files"
  >,
): string {
  return digest(
    JSON.stringify([
      hook.source,
      hook.project?.id ?? "",
      hook.event,
      hook.matcher,
      hook.command,
      hook.timeout,
      hook.files.map((file: HookFile) => [file.path, file.sha256, file.exec]),
    ]),
  );
}

/** A hook's time limit: its own in seconds, the default when it names none. */
function timeoutOf(raw: unknown): { timeout: number; notRun?: HookNotRun } {
  if (raw === undefined || raw === null) return { timeout: HOOK_TIMEOUT_DEFAULT_SECONDS };
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0)
    return { timeout: HOOK_TIMEOUT_DEFAULT_SECONDS, notRun: "timeout" };
  const timeout = Math.ceil(raw);
  return timeout > HOOK_TIMEOUT_MAX_SECONDS
    ? { timeout: HOOK_TIMEOUT_MAX_SECONDS, notRun: "timeout" }
    : { timeout };
}

/**
 * The hooks one settings file's `hooks` key holds, in Claude Code's shape:
 * `{ [event]: [{ matcher, hooks: [{ type, command, timeout }] }] }`.
 */
export function readHooksKey(
  hooks: unknown,
  from: { source: HookSource; project?: HookProject; origin?: string; home: string },
): FoundHookFiles[] {
  const found: FoundHookFiles[] = [];
  const events = record(hooks);
  if (!events) return found;
  for (const [event, groups] of Object.entries(events)) {
    if (!Array.isArray(groups)) continue;
    const places = new Map<string, number>();
    for (const group of groups) {
      const entry = record(group);
      if (!entry) continue;
      const matcher = typeof entry.matcher === "string" ? entry.matcher : "";
      const list = Array.isArray(entry.hooks) ? entry.hooks : [];
      for (const raw of list) {
        const hook = record(raw) ?? {};
        const place = places.get(matcher) ?? 0;
        places.set(matcher, place + 1);
        const type = typeof hook.type === "string" ? hook.type : "";
        const whole = typeof hook.command === "string" ? hook.command : "";
        // Shown cut and never run: a cut command would run something other than what was written.
        const long = whole.length > HOOK_COMMAND_MAX;
        const command = long ? whole.slice(0, HOOK_COMMAND_MAX) : whole;
        const limit = timeoutOf(hook.timeout);
        const read =
          type === "command" && command !== "" && !long
            ? hookCommandFiles(command, {
                home: from.home,
                ...(from.project ? { project: from.project.path } : {}),
              })
            : { files: [], parts: command ? [command] : [], large: false, unkept: false };
        const notRun: HookNotRun | undefined = !(HOOK_EVENTS as readonly string[]).includes(event)
          ? "event"
          : type !== "command"
            ? "type"
            : command === ""
              ? "no-command"
              : long
                ? "long-command"
                : read.large
                  ? "large-file"
                  : read.unkept
                    ? "working-copy-file"
                    : !matcherReads(matcher)
                      ? "matcher"
                      : limit.notRun;
        const shown = {
          source: from.source,
          ...(from.project ? { project: { id: from.project.id, name: from.project.name } } : {}),
          event: event.slice(0, 64),
          matcher: matcher.slice(0, 1024),
          command,
          timeout: limit.timeout,
          files: read.files.map(({ data: _data, ...file }) => file),
        };
        found.push({
          id: hookId(from.source, from.project?.id, event, matcher, place),
          fingerprint: hookFingerprint(shown),
          source: from.source,
          ...(from.project ? { project: { id: from.project.id, name: from.project.name } } : {}),
          ...(from.origin ? { origin: from.origin } : {}),
          event: event.slice(0, 64),
          matcher: matcher.slice(0, 1024),
          type: type.slice(0, 64),
          command,
          timeout: limit.timeout,
          files: read.files.map(({ data: _data, ...file }) => file),
          parts: read.parts,
          data: read.files.map((file) => file.data),
          ...(notRun ? { notRun } : {}),
        });
      }
    }
  }
  return found;
}

function json(path: string): Json | undefined {
  try {
    return record(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return undefined;
  }
}

/**
 * Every hook the person has now. The user settings are read through the
 * client library's reader, its user tier alone and its `hooks` key alone; a
 * reader that fails lists none from there.
 */
export async function findHooks(input: {
  home: string;
  projects: readonly HookProject[];
  written: readonly WrittenHook[];
  resolve?: ResolveClaudeSettings;
}): Promise<FoundHookFiles[]> {
  const found: FoundHookFiles[] = [];
  try {
    const resolved = await (input.resolve ?? resolveSettings)({ settingSources: ["user"] });
    for (const tier of resolved.sources.filter((each) => each.source === "user"))
      found.push(
        ...readHooksKey((tier.settings as Json | undefined)?.hooks, {
          source: "user",
          home: input.home,
          ...(tier.path ? { origin: tier.path } : {}),
        }),
      );
  } catch {
    // Unread settings list no hook: a hook nobody saw never runs.
  }
  for (const project of input.projects)
    for (const [source, file] of [
      ["project", "settings.json"],
      ["project-local", "settings.local.json"],
    ] as const) {
      const origin = join(project.path, ".claude", file);
      found.push(
        ...readHooksKey(json(origin)?.hooks, { source, project, origin, home: input.home }),
      );
    }
  for (const written of input.written) {
    const [hook] = readHooksKey(
      {
        [written.event]: [
          {
            matcher: written.matcher,
            hooks: [{ type: "command", command: written.command, timeout: written.timeout }],
          },
        ],
      },
      { source: "settings", home: input.home },
    );
    if (hook) found.push({ ...hook, id: `settings-${written.id}` });
  }
  return found.map((hook, index) =>
    index >= HOOKS_MAX && !hook.notRun ? { ...hook, notRun: "too-many" } : hook,
  );
}
