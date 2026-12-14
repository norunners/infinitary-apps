import type { FoundHook, HookNotRun, HookState, OrganizationHookProblem } from "@shared/hooks";
import * as m from "@shared/i18n/messages.generated";

/** Settings → General's Hooks words (`HooksRow.tsx`, docs/hooks.md). */

/** The moment a hook runs at, as a person reads it. */
export function hookWhenWords(event: string): string {
  if (event === "PreToolUse") return m.settingsHooksBefore();
  if (event === "PostToolUse") return m.settingsHooksAfter();
  return event;
}

/** Claude Code's tool names, as the calls they are on every model (`hookWire.ts` maps each runtime's calls to them). */
function callWords(name: string): string {
  switch (name) {
    case "Bash":
      return m.settingsHooksCallsShell();
    case "Read":
      return m.settingsHooksCallsRead();
    case "Write":
      return m.settingsHooksCallsWrite();
    case "Edit":
    case "MultiEdit":
      return m.settingsHooksCallsEdit();
    case "Grep":
    case "Glob":
    case "LS":
      return m.settingsHooksCallsSearch();
    case "WebFetch":
    case "WebSearch":
      return m.settingsHooksCallsWeb();
    default:
      return name.startsWith("mcp__infinitary__") ? m.settingsHooksCallsApp() : name;
  }
}

/**
 * Which calls a hook's matcher covers, on every model, read as Claude Code
 * reads a matcher: empty or `*` for every call, plain names joined by `|`,
 * anything else a pattern on the call's name.
 */
export function hookCallsWords(matcher: string): string {
  if (matcher === "" || matcher === "*") return m.settingsHooksCallsEvery();
  if (!/^[A-Za-z0-9_|]+$/.test(matcher)) return m.settingsHooksCallsPattern({ pattern: matcher });
  const words: string[] = [];
  for (const name of matcher.split("|").filter((each) => each !== "")) {
    const word = callWords(name);
    if (!words.includes(word)) words.push(word);
  }
  return words.join(", ");
}

/** Where a hook was found, as a person reads it. */
export function hookSourceWords(hook: Pick<FoundHook, "source" | "project">): string {
  switch (hook.source) {
    case "user":
      return m.settingsHooksSourceUser();
    case "project":
      return m.settingsHooksSourceProject({ project: hook.project?.name ?? "" });
    case "project-local":
      return m.settingsHooksSourceProjectLocal({ project: hook.project?.name ?? "" });
    case "settings":
      return m.settingsHooksSourceSettings();
  }
}

/** A hook's state in the list. */
export function hookStateWords(state: HookState): string {
  switch (state) {
    case "on":
      return m.settingsHooksStateOn();
    case "off":
      return m.settingsHooksStateOff();
    case "changed":
      return m.settingsHooksStateChanged();
    case "removed":
      return m.settingsHooksStateRemoved();
  }
}

/** Why a hook found does not run. */
export function hookNotRunWords(why: HookNotRun): string {
  switch (why) {
    case "event":
      return m.settingsHooksNotRunEvent();
    case "type":
      return m.settingsHooksNotRunType();
    case "matcher":
      return m.settingsHooksNotRunMatcher();
    case "no-command":
      return m.settingsHooksNotRunNoCommand();
    case "long-command":
      return m.settingsHooksNotRunLongCommand();
    case "large-file":
      return m.settingsHooksNotRunLargeFile();
    case "working-copy-file":
      return m.settingsHooksNotRunWorkingCopyFile();
    case "timeout":
      return m.settingsHooksNotRunTimeout();
    case "too-many":
      return m.settingsHooksNotRunTooMany();
  }
}

/** Why an organization's hook stops every call it covers. */
export function organizationProblemWords(problem: OrganizationHookProblem): string {
  switch (problem) {
    case "no-command":
      return m.settingsHooksProblemNoCommand();
    case "not-absolute":
      return m.settingsHooksProblemNotAbsolute();
    case "working-copy":
      return m.settingsHooksProblemWorkingCopy();
    case "matcher":
      return m.settingsHooksProblemMatcher();
    case "timeout":
      return m.settingsHooksProblemTimeout();
    case "args":
      return m.settingsHooksProblemArgs();
  }
}
