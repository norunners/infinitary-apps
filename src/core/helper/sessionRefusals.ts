import type { CrewApproval } from "@shared/approvalMode";
import { type EffectivePolicy, NO_POLICY } from "@shared/managedPolicy";
import type { ServedRunbook } from "@shared/runbooks";
import { contractChange, listsChange } from "../connection/contractChanges";
import { approvalModelRefusal, refuseOpen } from "../policy/sessionPolicy";
import { homeGates } from "./homeActionGate";

/** A home that names the runbooks it serves a session (`session-policy.md`). */
const SESSION_POLICY = contractChange("session-policy");

type HomeChanges = readonly string[] | null | undefined;

/**
 * Throws the refusal for a session this computer's own policy keeps out at
 * its open (docs/managed-policy.md, "A session's own computer"). A home with
 * the change that names no runbooks serves none.
 */
export function refuseSessionOpen(
  spec: { binding: { backend: string }; runbooks?: readonly ServedRunbook[] | undefined },
  approval: CrewApproval | undefined,
  own: EffectivePolicy,
  homeChanges: HomeChanges,
): void {
  const runbooks = spec.runbooks ?? (listsChange(homeChanges, SESSION_POLICY) ? [] : undefined);
  refuseOpen(spec.binding.backend, { approval, runbooks }, own, homeGates(homeChanges));
}

/** Throws the refusal for a prompt to a session whose model this computer's own policy keeps out. */
export function refuseSessionPrompt(
  backend: string | null | undefined,
  own: EffectivePolicy | undefined,
  homeChanges: HomeChanges,
): void {
  const refused =
    backend && approvalModelRefusal(backend, own ?? NO_POLICY, homeGates(homeChanges));
  if (refused) throw refused;
}
