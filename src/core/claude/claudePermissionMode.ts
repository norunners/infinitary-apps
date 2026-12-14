import type { CanUseTool, Settings } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeCrewMode } from "@shared/claudeCrewMode";

/**
 * The permission mode a Claude session asks its client for, chosen from the
 * three keys of the client's policy that decide which modes it accepts
 * (docs/harness-policies.md, "Claude Code's policy"). Infinitary is the
 * harness and adopts no vendor's policy, but the Claude client enforces its
 * company's managed tier inside every session, so a session asks only for a
 * mode that tier allows and the crew keeps working inside it.
 */

/** What the client's managed tier says about the modes it accepts; each key read as the client reads it. */
export type ClaudeModePolicy = {
  /** `permissions.disableBypassPermissionsMode: "disable"`. */
  bypassOff: boolean;
  /** `permissions.disableAutoMode: "disable"`, or the same key at the top level. */
  autoOff: boolean;
  /** `allowManagedPermissionRulesOnly: true`: the app's own allow rule is ignored. */
  managedRulesOnly: boolean;
  /**
   * The command hooks the managed tier itself runs in every session, by
   * `clientHookKey`; none when it sets `disableAllHooks`. An organization's
   * hook Infinitary would run as well is left to the client, so it runs once.
   */
  clientHooks?: readonly string[];
};

/** One command hook as the managed tier and an organization's policy both name it. */
export function clientHookKey(event: string, matcher: string, command: string): string {
  return JSON.stringify([event, matcher, command.trim()]);
}

/**
 * The managed tier's command hooks, as the client runs them (read from the
 * 0.3.234 SDK's client): its `disableAllHooks: true` runs none of them, and
 * otherwise each runs in every session whatever the session's own settings
 * say, `disableAllHooks` included. Only one that stops every call its
 * matcher covers counts, so the app never leaves out a hook the client
 * would not stop a call with.
 */
function managedHooks(settings: Record<string, unknown>): string[] {
  if (settings.disableAllHooks === true) return [];
  const hooks = settings.hooks;
  if (!hooks || typeof hooks !== "object") return [];
  const keys: string[] = [];
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!group || typeof group !== "object") continue;
      const { matcher, hooks: list } = group as { matcher?: unknown; hooks?: unknown };
      if (!Array.isArray(list)) continue;
      for (const hook of list) {
        if (!hook || typeof hook !== "object") continue;
        const { type, command, ...rest } = hook as Record<string, unknown>;
        // The client waits on one of these for only some calls, or none: it runs in the
        // background (async, asyncRewake), once, or only on calls its `if` rule names.
        const partial =
          rest.async === true ||
          rest.asyncRewake === true ||
          rest.once === true ||
          rest.if !== undefined;
        if (type === "command" && typeof command === "string" && !partial)
          keys.push(clientHookKey(event, typeof matcher === "string" ? matcher : "", command));
      }
    }
  }
  return keys;
}

export const OPEN_CLAUDE_MODE_POLICY: ClaudeModePolicy = {
  bypassOff: false,
  autoOff: false,
  managedRulesOnly: false,
};

/** The modes a session may ask for; `default` is the client's ask-first mode. */
export type ClaudeRequestedMode = "bypassPermissions" | "auto" | "default";

/**
 * A session with the coding built-ins (a crewmate) runs commands and edits;
 * every other session (the first mate's seat, the question's one-shots)
 * calls only the app's own tools.
 */
export type ClaudeModeRole = "crew" | "app-tools";

/**
 * The keys from the effective managed tier (`resolveSettings` with no
 * filesystem source, so only the policy tier is merged). The client turns a
 * mode off only on the exact value `"disable"` (read from the 0.3.234 SDK's
 * client), so any other value leaves it on, as in the client.
 */
export function claudeModePolicy(effective: Settings | undefined): ClaudeModePolicy {
  const settings = (effective ?? {}) as Record<string, unknown>;
  const permissions = (
    settings.permissions && typeof settings.permissions === "object" ? settings.permissions : {}
  ) as Record<string, unknown>;
  return {
    bypassOff: permissions.disableBypassPermissionsMode === "disable",
    autoOff: permissions.disableAutoMode === "disable" || settings.disableAutoMode === "disable",
    managedRulesOnly: settings.allowManagedPermissionRulesOnly === true,
    clientHooks: managedHooks(settings),
  };
}

/**
 * Bypass when the policy allows it, whatever the crew's approval mode:
 * Infinitary's own action gate decides each crewmate call in every client
 * mode (docs/action-gate.md, "Claude"). Otherwise a crewmate asks for the
 * client's auto mode, where the client's own reviewer decides each action
 * under the company's rules and Infinitary's reviewer stands aside, and
 * ask-first mode only when auto mode is off too; there the gate answers
 * each of the client's prompts. A session that calls only the app's tools
 * stays in ask-first mode with the app's allow rule, unless the policy
 * ignores that rule: then auto mode, so the client's reviewer can let the
 * app's tools run.
 */
export function claudeRequestedMode(
  policy: ClaudeModePolicy,
  role: ClaudeModeRole,
): ClaudeRequestedMode {
  if (!policy.bypassOff) return "bypassPermissions";
  if (policy.autoOff) return "default";
  if (role === "crew") return "auto";
  return policy.managedRulesOnly ? "auto" : "default";
}

/**
 * Whether a session whose client reports `reported` still works: one in
 * which its tools run without a yes nobody can give. A crewmate's
 * ask-first prompts are answered by the action gate, which a client gets as
 * its prompt answerer only when it was asked for auto or ask-first mode
 * (`claudeSessionOptions.ts`, "permissionOptions"), so a crewmate works
 * there unless it asked for bypass; a session of the app's own tools works
 * there only when it asked for that mode and the app's allow rule counts.
 */
export function claudeModeWorks(
  reported: string,
  requested: ClaudeRequestedMode,
  role: ClaudeModeRole,
  policy: ClaudeModePolicy,
): boolean {
  if (reported === "bypassPermissions" || reported === "auto") return true;
  if (reported !== "default") return false;
  if (role === "crew") return requested !== "bypassPermissions";
  return requested === "default" && !policy.managedRulesOnly;
}

/**
 * What a session does with the mode its client reports, at start or when
 * the client moves (`ClaudeRollingSession.notePermissionMode`): it goes on
 * where that mode works. A session that asked for bypass and runs in
 * another mode met a policy its read before the start did not hold, such
 * as a server-managed one the client fetched as it started, which turned
 * bypass off: it asks for what such a policy allows instead
 * (`bypass-turned-off`). Otherwise the policy left it in no mode that
 * works, after it asked for auto or ask-first mode, and it stops.
 */
export type ClaudeModeVerdict = "works" | "bypass-turned-off" | "stopped";

export function claudeModeVerdict(
  reported: string,
  requested: ClaudeRequestedMode,
  role: ClaudeModeRole,
  policy: ClaudeModePolicy,
): ClaudeModeVerdict {
  if (claudeModeWorks(reported, requested, role, policy)) return "works";
  return requested === "bypassPermissions" ? "bypass-turned-off" : "stopped";
}

/**
 * What a tool call of a session of the app's own tools is answered with
 * when the client's auto mode holds it for a person's yes: such a session
 * has no card of its own to ask on. A crewmate's held calls go to the
 * action gate instead (`claudeActionGate`).
 */
export const CLAUDE_AUTO_ASK_REFUSED_APP_TEXT =
  // i18n-exempt: served to the model, never shown.
  "A Claude Code policy on this computer runs this session in Claude Code's auto mode, and the client held this tool call for a person's yes, which no one can give here. It did not run. Say what you were trying to do in your answer instead";

/**
 * The answer to every permission prompt of an app-tools session in auto
 * mode (`canUseTool`): a refusal that never interrupts the turn, so the
 * model reads why and goes on.
 */
export function claudeAutoAskRefusal(): CanUseTool {
  return async () => ({ behavior: "deny", message: CLAUDE_AUTO_ASK_REFUSED_APP_TEXT });
}

/**
 * What the policy comes to for the crew and the first mate, as Settings
 * shows it: the mode each asks for, or stopped where that mode lets none of
 * its tools run.
 */
export function claudeCrewMode(policy: ClaudeModePolicy): ClaudeCrewMode {
  const crew = claudeRequestedMode(policy, "crew");
  const seat = claudeRequestedMode(policy, "app-tools");
  return {
    crew: crew === "bypassPermissions" ? "bypass" : crew === "auto" ? "auto" : "stopped",
    firstMate:
      seat === "bypassPermissions"
        ? "bypass"
        : claudeModeWorks(seat, seat, "app-tools", policy)
          ? seat
          : "stopped",
  };
}
