import type { Settings } from "@anthropic-ai/claude-agent-sdk";
import { expect, it } from "vitest";
import {
  type ClaudeModeRole,
  claudeModePolicy,
  claudeModeVerdict,
  claudeModeWorks,
  claudeRequestedMode,
} from "./claudePermissionMode";

/**
 * Bounded check of INF-10461's approved part claude-policy-unblock: "Ask for
 * bypassPermissions when allowed, else permissionMode auto, else today's
 * stop and note", and its test "the requested mode is never one the client's
 * policy forbids". Every managed tier over the four places the three keys
 * live, each absent or set to one of five values a policy file can hold, for
 * both roles: 6 x 6 x 6 x 6 x 2 cases.
 *
 * Fixture: the value set is what a managed-settings file or profile can
 * carry for a key (left out, the documented "disable", another string, a
 * boolean, a number, null). Which value forbids a mode is the client's own
 * reading (`=== "disable"`, `=== true`), typed here from the 0.3.234 SDK's
 * client rather than from the code under test.
 */

const VALUES = [undefined, "disable", "enable", true, 1, null] as const;

function tier(bypass: unknown, autoUnder: unknown, autoTop: unknown, rulesOnly: unknown): Settings {
  const permissions: Record<string, unknown> = {};
  if (bypass !== undefined) permissions.disableBypassPermissionsMode = bypass;
  if (autoUnder !== undefined) permissions.disableAutoMode = autoUnder;
  const settings: Record<string, unknown> = {};
  if (Object.keys(permissions).length > 0) settings.permissions = permissions;
  if (autoTop !== undefined) settings.disableAutoMode = autoTop;
  if (rulesOnly !== undefined) settings.allowManagedPermissionRulesOnly = rulesOnly;
  return settings as Settings;
}

it("never asks the client for a mode its policy forbids, and asks for the one the plan sets for its role", () => {
  let cases = 0;
  for (const bypass of VALUES)
    for (const autoUnder of VALUES)
      for (const autoTop of VALUES)
        for (const rulesOnly of VALUES)
          for (const role of ["crew", "app-tools"] as ClaudeModeRole[]) {
            const policy = claudeModePolicy(tier(bypass, autoUnder, autoTop, rulesOnly));
            const requested = claudeRequestedMode(policy, role);
            const bypassForbidden = bypass === "disable";
            const autoForbidden = autoUnder === "disable" || autoTop === "disable";
            const ownRuleIgnored = rulesOnly === true;
            const where = JSON.stringify({ bypass, autoUnder, autoTop, rulesOnly, role });
            // The rule itself: no forbidden mode is ever asked for.
            if (bypassForbidden) expect(requested, where).not.toBe("bypassPermissions");
            if (autoForbidden) expect(requested, where).not.toBe("auto");
            // The order the plan names: bypass, then auto for a crewmate, then ask-first.
            const expected = !bypassForbidden
              ? "bypassPermissions"
              : autoForbidden
                ? "default"
                : role === "crew" || ownRuleIgnored
                  ? "auto"
                  : "default";
            expect(requested, where).toBe(expected);
            // A session whose client confirms the mode asked for works; in ask-first mode a
            // crewmate's prompts go to the action gate (INF-10838), and the app's tools run
            // only while their allow rule counts.
            expect(claudeModeWorks(requested, requested, role, policy), where).toBe(
              requested !== "default" || role === "crew" || !ownRuleIgnored,
            );
            cases += 1;
          }
  expect(cases).toBe(6 ** 4 * 2);
});

it("counts a client that reports a mode other than the one asked for as not working", () => {
  const open = claudeModePolicy(undefined);
  // A crewmate a policy left in ask-first mode works where the action gate answers its
  // prompts, which a client asked for bypass is not handed (INF-12340's reproduction of
  // #877: such a client refused the crewmate's command).
  for (const reported of ["default", "acceptEdits", "plan", "dontAsk"])
    for (const requested of ["bypassPermissions", "auto"] as const)
      for (const role of ["crew", "app-tools"] as ClaudeModeRole[])
        expect(claudeModeWorks(reported, requested, role, open), reported).toBe(
          role === "crew" && reported === "default" && requested === "auto",
        );
});

/**
 * Bounded check of INF-12340's "What a fix needs to cover" for #877: a
 * session that asked for bypass and whose client runs in another mode met a
 * policy the read before its start did not hold, and asks again for what
 * such a policy allows, never running on without a prompt answerer and
 * never stopping as if auto mode had been refused; one that asked for auto
 * or ask-first mode stops only where its client's mode lets none of its
 * tools run. Every mode the client can report, against every mode asked
 * for, role and managed tier above: 7 x 3 x 2 x 6^4 cases.
 */
const REPORTED = [
  "bypassPermissions",
  "auto",
  "default",
  "acceptEdits",
  "plan",
  "dontAsk",
  "anything else",
] as const;

it("asks again where the client turned bypass off, and stops only after auto or ask-first was asked for", () => {
  let cases = 0;
  for (const bypass of VALUES)
    for (const autoUnder of VALUES)
      for (const autoTop of VALUES)
        for (const rulesOnly of VALUES)
          for (const role of ["crew", "app-tools"] as ClaudeModeRole[])
            for (const requested of ["bypassPermissions", "auto", "default"] as const)
              for (const reported of REPORTED) {
                const policy = claudeModePolicy(tier(bypass, autoUnder, autoTop, rulesOnly));
                const where = JSON.stringify({
                  bypass,
                  autoUnder,
                  autoTop,
                  rulesOnly,
                  role,
                  requested,
                  reported,
                });
                const verdict = claudeModeVerdict(reported, requested, role, policy);
                // Bypass and auto mode run every tool without a yes.
                const promptFree = reported === "bypassPermissions" || reported === "auto";
                // In ask-first mode a crewmate's prompts reach the action gate unless it
                // asked for bypass; the app's tools run under their allow rule only where
                // ask-first was asked for and the policy keeps that rule.
                const askFirstWorks =
                  reported === "default" &&
                  (role === "crew"
                    ? requested !== "bypassPermissions"
                    : requested === "default" && rulesOnly !== true);
                const expected =
                  promptFree || askFirstWorks
                    ? "works"
                    : requested === "bypassPermissions"
                      ? "bypass-turned-off"
                      : "stopped";
                expect(verdict, where).toBe(expected);
                cases += 1;
              }
  expect(cases).toBe(REPORTED.length * 3 * 2 * 6 ** 4);
});
