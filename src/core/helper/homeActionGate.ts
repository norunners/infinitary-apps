import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { type GateAction, gateVerdictSchema } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import { HOOK_SET_ROOT, type HookRun } from "@shared/hooks";
import type { WorkInvokeChannel } from "@shared/ipc";
import { type EffectivePolicy, NO_POLICY } from "@shared/managedPolicy";
import { contractChange, listsChange } from "../connection/contractChanges";
import { organizationRuns } from "../hooks/organizationHooks";
import type { SessionSpec } from "../session/session";

/** A home that decides crewmate calls through its action gate (`action-gate.md`). */
const ACTION_GATE = contractChange("action-gate");
/** A home that sends the person's hooks with each crewmate's prompts (`personal-hooks.md`). */
const PERSONAL_HOOKS = contractChange("personal-hooks");
/** How long a call waits for the home's gate, its reviewer included; past it the call does not run. */
const ACTION_GATE_ASK_MS = 60_000;

/** Whether the home decides this computer's crewmate calls through its action gate. */
export function homeGates(homeChanges: readonly string[] | null | undefined): boolean {
  return listsChange(homeChanges, ACTION_GATE);
}

/**
 * The spec's `actionGate` on a computer that runs work: each call the gate
 * reads is decided by the home (docs/action-gate.md). A home without the gate
 * is never asked, so such a call does not run.
 */
export function homeActionGate(
  homeChanges: readonly string[] | null | undefined,
  call: (channel: WorkInvokeChannel, fields: object, signal: AbortSignal) => Promise<unknown>,
): Pick<SessionSpec, "actionGate"> {
  if (!homeGates(homeChanges)) return {};
  return {
    actionGate: async (action: GateAction, signal?: AbortSignal, approval?: CrewApproval) =>
      gateVerdictSchema.parse(
        await call(
          "inf:work:action-gate",
          { callId: randomUUID(), action, ...(approval ? { approval } : {}) },
          AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(ACTION_GATE_ASK_MS)]),
        ),
      ),
  };
}

/**
 * The spec's `hooks` on a computer that runs work: the person's hooks run
 * here from the copies the set kept here holds, and one whose copy is
 * missing stops its call (docs/hooks.md, "On another computer"). This
 * computer's own administrator's hooks join the organization's hooks the
 * home sent, and its own `allowManagedHooksOnly` leaves only those, so an
 * older home, which sends none, still runs them.
 */
export function homeCrewHooks(
  homeChanges: readonly string[] | null | undefined,
  held: { hooks?: HookRun[] | undefined; task: string },
  personalRoot: string | undefined,
  ownPolicy: () => EffectivePolicy = () => NO_POLICY,
): Pick<SessionSpec, "hooks"> {
  const fromHome = listsChange(homeChanges, PERSONAL_HOOKS);
  const copies = personalRoot ? join(personalRoot, HOOK_SET_ROOT) : undefined;
  const runs = () => {
    const own = ownPolicy();
    const sent = fromHome ? (held.hooks ?? []) : [];
    const organization = sent.filter((hook) => hook.organization);
    const ids = new Set(organization.map((hook) => hook.id));
    for (const hook of organizationRuns(own.hooks)) if (!ids.has(hook.id)) organization.push(hook);
    if (own.allowManagedHooksOnly) return organization;
    return [...organization, ...sent.filter((hook) => !hook.organization)];
  };
  return { hooks: { runs, context: { copies, owner: held.task } } };
}
