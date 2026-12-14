import type { Settings } from "@anthropic-ai/claude-agent-sdk";
import type { HookRun } from "@shared/hooks";
import { describe, expect, it } from "vitest";
import { organizationRuns } from "../hooks/organizationHooks";
import { clientRunsOnce } from "./claudeOrganizationHooks";
import { claudeModePolicy } from "./claudePermissionMode";

/**
 * INF-11292's approved plan, part organization-hooks: on Claude, "do not
 * run the same command twice there (no double gates)". The client's managed
 * tier runs its command hooks in every session unless that tier sets
 * `disableAllHooks` (read from the 0.3.234 SDK's client), so the app runs
 * only the organization's hooks that tier does not.
 */
describe("an organization's hook the client's managed tier also runs", () => {
  const GUARD = "/opt/company/guard.sh";
  const tier = (extra: object = {}) =>
    ({
      hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: GUARD }] }] },
      ...extra,
    }) as Settings;
  const PERSON: HookRun = {
    id: "user-guard",
    name: "Claude Code user settings: guard",
    event: "PreToolUse",
    matcher: "Bash",
    timeout: 60,
    parts: [GUARD],
    files: [],
  };
  const runs = (hooks: object) => [...organizationRuns(hooks as never), PERSON];

  it("is left to the client, and the person's hook with the same command still runs", () => {
    const { clientHooks } = claudeModePolicy(tier());
    const left = clientRunsOnce(() => runs(tier().hooks as object), clientHooks)();
    expect(left).toEqual([PERSON]);
  });

  it("runs at the app's gate when the tier turns all its hooks off", () => {
    const { clientHooks } = claudeModePolicy(tier({ disableAllHooks: true }));
    const all = runs(tier().hooks as object);
    expect(clientRunsOnce(() => all, clientHooks)()).toEqual(all);
  });

  it("runs at the app's gate under another matcher, since the client gates other calls with it", () => {
    const { clientHooks } = claudeModePolicy(tier());
    const other = {
      PreToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: GUARD }] }],
    };
    const all = runs(other);
    expect(clientRunsOnce(() => all, clientHooks)()).toEqual(all);
  });

  it.each([
    ["runs in the background", { async: true }],
    ["runs in the background and wakes the model after", { asyncRewake: true }],
    ["runs once", { once: true }],
    ["runs only on calls its if rule names", { if: "Bash(git push *)" }],
  ])(
    "runs at the app's gate when the tier's copy %s, since the client stops no call or only some with it",
    (_case, extra) => {
      const held = {
        hooks: {
          PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: GUARD, ...extra }] }],
        },
      } as Settings;
      const { clientHooks } = claudeModePolicy(held);
      const all = runs(tier().hooks as object);
      expect(clientRunsOnce(() => all, clientHooks)()).toEqual(all);
    },
  );

  it("keeps a hook the policy wrote wrong, since its refusal is the stop", () => {
    const bad = {
      PreToolUse: [
        { matcher: "Bash", hooks: [{ type: "command", command: GUARD, timeout: 9_999 }] },
      ],
    };
    const { clientHooks } = claudeModePolicy({ hooks: bad } as Settings);
    const all = runs(bad);
    expect(all[0]?.refuse).toBeDefined();
    expect(clientRunsOnce(() => all, clientHooks)()).toEqual(all);
  });
});
