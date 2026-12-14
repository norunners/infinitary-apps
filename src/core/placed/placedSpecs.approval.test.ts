import type { CrewApproval } from "@shared/approvalMode";
import type { HookRun } from "@shared/hooks";
import { NO_POLICY } from "@shared/managedPolicy";
import { describe, expect, it } from "vitest";
import { homeCrewHooks } from "../helper/homeActionGate";
import { organizationRuns } from "../hooks/organizationHooks";
import {
  ACTION_GATE,
  approvalRefusal,
  CREW_APPROVAL,
  hooksRefusal,
  ORGANIZATION_HOOKS,
  PERSONAL_HOOKS,
} from "./placedSpecs";

/**
 * Review INF-11094's R3 on the approval-modes-policy part of INF-10461's
 * plan: a computer that cannot ask the home's action gate (`action-gate.md`)
 * is refused a crewmate outside Full access or under review rules, and the
 * refusal holds only while that is still so, so its task goes on once the
 * mode returns to Full access.
 */
describe("a computer that cannot take the crew's approval", () => {
  const RULES = {
    environment: [],
    allow: [],
    soft_deny: ["Never push to a repository outside example-org"],
    hard_deny: [],
  };

  it("is refused while the crew runs outside Full access, until the mode returns to it", () => {
    let now: CrewApproval = { mode: "auto", autoReview: RULES };
    const refusal = approvalRefusal({ approval: () => now }, "work-mac", () => false);
    expect(refusal?.change).toBe(ACTION_GATE);
    expect(refusal?.deviceId).toBe("work-mac");
    expect(refusal?.stillRequired?.()).toBe(true);
    now = { mode: "full", autoReview: RULES };
    expect(refusal?.stillRequired?.()).toBe(true);
    now = { mode: "full" };
    expect(refusal?.stillRequired?.()).toBe(false);
  });

  // Its task's wait ends once the computer lists the change the refusal
  // names, so a named change it already lists would retry the turn at once.
  it("names a change the computer lacks", () => {
    const refusedListing = (listed: string) =>
      approvalRefusal(
        { approval: () => ({ mode: "ask" }) },
        "work-mac",
        (change) => change === listed,
      )?.change;
    expect(refusedListing(ACTION_GATE)).toBe(CREW_APPROVAL);
    expect(refusedListing(CREW_APPROVAL)).toBe(ACTION_GATE);
  });

  it("is not refused at Full access with no rules, or once it lists the change", () => {
    expect(approvalRefusal({ approval: () => ({ mode: "full" }) }, "work-mac", () => false)).toBe(
      undefined,
    );
    expect(approvalRefusal({ approval: () => ({ mode: "ask" }) }, "work-mac", () => true)).toBe(
      undefined,
    );
  });
});

/**
 * INF-11292's plan, part personal-hooks: hooks run on the computer that runs
 * the crewmate, so a computer that cannot run them is sent no message while
 * the task has a hook turned on, and the hold ends once none is.
 */
describe("a computer that cannot run the person's hooks", () => {
  const GUARD: HookRun = {
    id: "user-guard",
    name: "Claude Code user settings: guard",
    event: "PreToolUse",
    matcher: "Bash",
    timeout: 60,
    parts: ["exit 0"],
    files: [],
  };

  it("is refused while a hook is turned on for the task, until none is", () => {
    let on: HookRun[] = [GUARD];
    const spec = { hooks: { runs: () => on, context: { copies: undefined, owner: "t" } } };
    const refusal = hooksRefusal(spec, "work-mac", () => false);
    expect(refusal?.change).toBe(PERSONAL_HOOKS);
    expect(refusal?.stillRequired?.()).toBe(true);
    on = [];
    expect(refusal?.stillRequired?.()).toBe(false);
  });

  it("is not refused with no hook on, or once it lists the change", () => {
    const spec = { hooks: { runs: () => [GUARD], context: { copies: undefined, owner: "t" } } };
    expect(hooksRefusal({}, "work-mac", () => false)).toBe(undefined);
    expect(hooksRefusal(spec, "work-mac", (change) => change === PERSONAL_HOOKS)).toBe(undefined);
  });
});

/**
 * INF-11292's plan, part organization-hooks: an administrator's hooks run
 * ahead of the person's on every computer that runs a crewmate, and
 * `allowManagedHooksOnly` leaves only those. A computer that runs the
 * person's hooks but not the organization's refusals would run a hook the
 * policy wrote wrong instead of stopping its calls, so it waits too.
 */
describe("a computer and an organization's hooks", () => {
  const PERSON: HookRun = {
    id: "user-guard",
    name: "Claude Code user settings: guard",
    event: "PreToolUse",
    matcher: "Bash",
    timeout: 60,
    parts: ["exit 0"],
    files: [],
  };
  const pre = (command: string) => ({
    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command" as const, command }] }],
  });
  const [HOME_ORG] = organizationRuns(pre("/opt/company/home-guard.sh"));
  const [OWN_ORG] = organizationRuns(pre("/opt/company/own-guard.sh"));
  const BOTH = [...(HOME_ORG ? [HOME_ORG] : []), PERSON];

  it("is refused with the organization's words when it lacks the change, until no organization hook is left", () => {
    let runs: HookRun[] = BOTH;
    const spec = { hooks: { runs: () => runs, context: { copies: undefined, owner: "t" } } };
    const behind = hooksRefusal(spec, "work-mac", () => false);
    expect(behind?.change).toBe(ORGANIZATION_HOOKS);
    expect(behind?.message).toContain("organization's policy sets hooks");
    const personalOnly = hooksRefusal(spec, "work-mac", (change) => change === PERSONAL_HOOKS);
    expect(personalOnly?.change).toBe(ORGANIZATION_HOOKS);
    runs = [PERSON];
    expect(personalOnly?.stillRequired?.()).toBe(false);
    expect(hooksRefusal(spec, "work-mac", (change) => change === PERSONAL_HOOKS)).toBe(undefined);
  });

  it("runs the home's organization hooks and its own ahead of the person's, each once", () => {
    const own = { ...NO_POLICY, hooks: pre("/opt/company/own-guard.sh") };
    const sent = {
      hooks: [PERSON, ...(HOME_ORG ? [HOME_ORG] : []), ...(OWN_ORG ? [OWN_ORG] : [])],
      task: "t",
    };
    const { hooks } = homeCrewHooks([PERSONAL_HOOKS], sent, undefined, () => own);
    expect(hooks?.runs().map((hook) => hook.id)).toEqual([HOME_ORG?.id, OWN_ORG?.id, PERSON.id]);
  });

  it("runs its own organization's hooks even when the home sends none", () => {
    const own = { ...NO_POLICY, hooks: pre("/opt/company/own-guard.sh") };
    const { hooks } = homeCrewHooks(null, { hooks: [PERSON], task: "t" }, undefined, () => own);
    expect(hooks?.runs().map((hook) => hook.id)).toEqual([OWN_ORG?.id]);
  });

  it("leaves only the organization's hooks when its own policy sets allowManagedHooksOnly", () => {
    const own = { ...NO_POLICY, allowManagedHooksOnly: true };
    const { hooks } = homeCrewHooks(
      [PERSONAL_HOOKS],
      { hooks: BOTH, task: "t" },
      undefined,
      () => own,
    );
    expect(hooks?.runs().map((hook) => hook.id)).toEqual([HOME_ORG?.id]);
  });
});
