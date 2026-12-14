import { z } from "zod";
import type { ActionLine } from "./actions";
import { approvalModeSchema, type CrewActionsView } from "./approvalMode";
import type { HooksView } from "./hooks";

/**
 * The catalog line for the person's Crew actions pick (docs/managed-policy.md,
 * "Approval modes"): the same request Settings → General sends, on the
 * captain's ask. The home refuses a mode the organization's policy does not
 * allow, naming the organization.
 */
export const crewActionsLines = {
  "crew-actions": {
    area: "general",
    tier: "asked",
    change: "inf:settings:crew-actions:set",
    current: "inf:settings:crew-actions:get",
    value: z.strictObject({ pick: approvalModeSchema }),
    line: 'Set Crew actions, how much crewmates do without a yes, when asked: "full" (Full access, every action runs), "auto" (Automatic review, a reviewer decides each command, web request and outside edit) or "ask" (Ask first, each of those waits for the captain\'s yes on a consent card). allowed lists what the organization\'s policy allows; mode is what the crew runs in.',
    toRequest: (v) => [v.pick],
    readValue: (c) => c as CrewActionsView,
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: (v) =>
      v.pick === "full"
        ? "give the crew full access"
        : v.pick === "auto"
          ? "review crew actions automatically"
          : "ask first for crew actions",
  },
  /**
   * The person's own hooks (docs/hooks.md): the first mate reads which are
   * on and says so; only the person's click in Settings turns one on.
   */
  hooks: {
    area: "general",
    tier: "hands",
    handover: "settings",
    change: null,
    current: "inf:settings:hooks:get",
    value: z.strictObject({}),
    // i18n-exempt: served to the first mate, a model, never shown
    line: "The captain's own hooks, commands that run before and after each crewmate call on every model: this line's current value says whether Hooks is on and lists each hook with its command and state (on runs its approved copy, changed runs the approved copy of a source edited since, off and not-run never run), then the organization's hooks from its administrator's policy, which run first whatever the switch says and which no one here can change (on Claude, one Claude Code's own managed settings also hold is run by Claude's client under Claude Code's rules, beside the captain's hooks), and managedOnly when that policy keeps only those. Say which are on when asked. Offer this line when the captain asks to turn one on or off: app_change offers one card whose button opens Settings → General, where only their click turns a hook on.",
    alwaysTrail: true,
    toRequest: () => [],
    readValue: (current) => {
      const view = current as HooksView;
      return {
        enabled: view.enabled,
        hooks: view.rows.map((row) => ({
          source: row.hook.source,
          ...(row.hook.project ? { project: row.hook.project.name } : {}),
          event: row.hook.event,
          matcher: row.hook.matcher,
          command: row.hook.command,
          state: row.hook.notRun ? "not-run" : row.state,
        })),
        ...(view.organization?.length
          ? {
              organization: view.organization.map((row) => ({
                event: row.event,
                matcher: row.matcher,
                command: row.command,
                ...(row.notRun
                  ? { state: "not-run" }
                  : row.problem
                    ? { state: "stops-every-call" }
                    : {}),
              })),
            }
          : {}),
        ...(view.managedOnly ? { managedOnly: true } : {}),
      };
    },
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: () => "offered to open the hooks list",
  },
} as const satisfies Record<string, ActionLine>;
