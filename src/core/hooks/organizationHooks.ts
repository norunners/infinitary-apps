import { createHash } from "node:crypto";
import {
  HOOK_EVENTS,
  HOOK_TIMEOUT_DEFAULT_SECONDS,
  HOOK_TIMEOUT_MAX_SECONDS,
  type HookRun,
  type OrganizationHookProblem,
  type OrganizationHookRow,
} from "@shared/hooks";
import {
  allSources,
  joinedHooks,
  type ManagedPolicy,
  type PolicyHook,
  type PolicyHooks,
} from "@shared/managedPolicy";
import { organizationCommandProblem } from "./hookCommand";
import { matcherReads } from "./hookWire";

/**
 * An administrator's hooks (docs/hooks.md, "An organization's hooks"): the
 * `hooks` key of the managed policy, in Claude Code's shape. Infinitary runs
 * each `command` hook at `PreToolUse` and `PostToolUse` as written - the
 * administrator installed what it runs, so no copy is kept - ahead of the
 * person's hooks, whether or not Hooks is on. One it cannot run as written
 * stops every call it covers instead of being left out, so a policy written
 * wrong fails closed.
 */

type Flat = { event: string; matcher: string; hook: PolicyHook };

function flat(hooks: PolicyHooks): Flat[] {
  return Object.entries(hooks).flatMap(([event, groups]) =>
    groups.flatMap((group) =>
      group.hooks.map((hook) => ({ event, matcher: group.matcher ?? "", hook })),
    ),
  );
}

/** One id per hook whatever source names it, so a home and a computer agree on it. */
function idOf({ event, matcher, hook }: Flat): string {
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        event,
        matcher,
        hook.type,
        hook.command ?? "",
        hook.timeout ?? null,
        hook.args ?? null,
        hook.if ?? null,
      ]),
    )
    .digest("hex")
    .slice(0, 32);
  return `organization-${digest}`;
}

function timeoutOf(raw: number | undefined): { timeout: number; bad: boolean } {
  if (raw === undefined) return { timeout: HOOK_TIMEOUT_DEFAULT_SECONDS, bad: false };
  if (!Number.isFinite(raw) || raw <= 0 || raw > HOOK_TIMEOUT_MAX_SECONDS)
    return { timeout: HOOK_TIMEOUT_DEFAULT_SECONDS, bad: true };
  return { timeout: Math.ceil(raw), bad: false };
}

function problemOf({ matcher, hook }: Flat, bad: boolean): OrganizationHookProblem | undefined {
  const command = hook.command?.trim() ?? "";
  if (!command) return "no-command";
  const word = organizationCommandProblem(command);
  if (word) return word;
  if (!matcherReads(matcher)) return "matcher";
  if (bad) return "timeout";
  if (hook.args && hook.args.length > 0) return "args";
  return undefined;
}

/** Why an organization's hook stops its calls, in the words the crewmate reads. */
function refusal(problem: OrganizationHookProblem): string {
  // i18n-exempt: served to the crewmate's model, never shown
  const why: Record<OrganizationHookProblem, string> = {
    "no-command": "it names no command",
    "not-absolute": "a program or script it runs is not an absolute path",
    "working-copy": "it runs a file from the project's folder",
    matcher: "its matcher is not a regular expression",
    timeout: "its time limit is not between 1 second and 10 minutes",
    args: "it names arguments apart from its command",
  };
  // i18n-exempt: served to the crewmate's model, never shown
  return `the organization's policy writes it in a way Infinitary cannot run: ${why[problem]}`;
}

function nameOf(command: string): string {
  const cut = command.length > 400 ? `${command.slice(0, 399)}…` : command;
  // i18n-exempt: served to the crewmate model and the first mate with the gate's line.
  return `Organization policy: ${cut}`;
}

/**
 * The organization's hooks that run at the gate, from what a task's policy
 * comes to: each `command` hook at an event Infinitary runs. A matcher that
 * is not a regular expression covers every call, so its refusal stops them.
 */
export function organizationRuns(hooks: PolicyHooks | undefined): HookRun[] {
  if (!hooks) return [];
  const runs: HookRun[] = [];
  for (const each of flat(hooks)) {
    if (!(HOOK_EVENTS as readonly string[]).includes(each.event)) continue;
    if (each.hook.type !== "command") continue;
    const limit = timeoutOf(each.hook.timeout);
    const problem = problemOf(each, limit.bad);
    const command = each.hook.command?.trim() ?? "";
    runs.push({
      id: idOf(each),
      name: nameOf(command),
      organization: true,
      ...(problem ? { refuse: refusal(problem) } : {}),
      event: each.event as HookRun["event"],
      matcher: problem === "matcher" ? "" : each.matcher,
      timeout: limit.timeout,
      parts: command ? [command] : [],
      files: [],
    });
  }
  return runs;
}

/** The organization's hooks as Settings lists them, read-only, with each source that names one. */
export function organizationRows(policy: ManagedPolicy): OrganizationHookRow[] {
  const sources = allSources(policy).filter((source) => source.state === "read");
  const holders = new Map<string, { kind: string; location: string }[]>();
  for (const source of sources)
    for (const each of flat(joinedHooks([source.values.hooks]))) {
      const id = idOf(each);
      const list = holders.get(id) ?? [];
      list.push({ kind: source.kind, location: source.location });
      holders.set(id, list);
    }
  const rank = (event: string) => {
    const at = (HOOK_EVENTS as readonly string[]).indexOf(event);
    return at < 0 ? HOOK_EVENTS.length : at;
  };
  // Before-call hooks list first, as a call meets them; the joined policy sorts by its own key.
  const hooks = flat(policy.effective.hooks ?? {}).sort((a, b) => rank(a.event) - rank(b.event));
  return hooks.map((each) => {
    const limit = timeoutOf(each.hook.timeout);
    const event = (HOOK_EVENTS as readonly string[]).includes(each.event);
    const command = each.hook.type === "command";
    const problem = event && command ? problemOf(each, limit.bad) : undefined;
    return {
      id: idOf(each),
      event: each.event,
      matcher: each.matcher,
      type: each.hook.type,
      command: each.hook.command ?? "",
      timeout: limit.timeout,
      sources: holders.get(idOf(each)) ?? [],
      ...(!event ? { notRun: "event" as const } : !command ? { notRun: "type" as const } : {}),
      ...(problem ? { problem } : {}),
      ...(each.hook.if !== undefined ? { if: each.hook.if } : {}),
    };
  });
}
