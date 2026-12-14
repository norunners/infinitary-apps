import { type ApprovalMode, type CrewApproval, crewApproval } from "@shared/approvalMode";
import type { ManagedPolicy } from "@shared/managedPolicy";
import { taskPolicy } from "./computerPolicies";

/**
 * The crew's approval mode on each computer (docs/managed-policy.md,
 * "Approval modes"): the person's Crew actions pick within the strictest of
 * the home's policy and the policy of the computer the crewmate runs on, so
 * a computer whose policy allows less keeps its own crew to it.
 */
export function crewApprovals({
  homePolicy,
  saidPolicy,
  pick,
}: {
  homePolicy: () => ManagedPolicy;
  /**
   * What a computer that runs work last said of its policy, by its id; null
   * before it said any, and for the home's own id, which says none.
   */
  saidPolicy: (deviceId: string) => ManagedPolicy | null;
  pick: () => ApprovalMode;
}): (machineId: string) => CrewApproval {
  return (machineId) => {
    const policy = taskPolicy(
      {
        at: (device) => ({
          policy: () => (device === null ? homePolicy() : saidPolicy(device)),
        }),
      },
      machineId,
    );
    return crewApproval(policy, pick());
  };
}
