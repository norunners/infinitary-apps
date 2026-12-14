import type { AccountSelector } from "../routing/accountRouter";
import { poolGateReads, type QuotaGateReads, quotaGateCleared } from "../routing/quotaGate";
import type { RoutingPool } from "../routing/router";

/**
 * Whether a task's quota-reset gate clears on the computer it runs on, null
 * for the home (INF-8661 part 3; INF-11366's plan, part 2; docs/quota.md
 * "Which account serves"): the one rule (`quotaGateCleared`) over what that
 * computer serves the task and read of its allowance - the home's own reads,
 * or a computer's pool built for the task, as routing builds it - with only
 * the accounts whose Use on serves the task's project counted, on every
 * computer alike. A computer whose pool cannot be read keeps the gate.
 */
export function quotaGateWhere(options: {
  /** The home's routing pool: every model one of its sign-ins serves now. */
  availableModels: QuotaGateReads["availableModels"];
  slotsOf: QuotaGateReads["slotsOf"];
  /** The home's own readings and catalog. */
  quota: QuotaGateReads["quota"];
  /** Every computer's account selector (`AccountSelectors.at`). */
  selectors: {
    at(deviceId: string | null): Pick<AccountSelector, "servesProject" | "projectOf" | "allows">;
  };
  /** A computer's pool for the task (`CrewMachines.served`), its Use on applied. */
  pool: (
    deviceId: string,
    taskId: string | undefined,
  ) => Promise<Pick<RoutingPool, "available" | "catalog" | "readings">>;
}): (ref: string, deviceId: string | null, taskId?: string) => Promise<boolean> {
  const allows = (deviceId: string | null, taskId: string | undefined) => {
    const selector = options.selectors.at(deviceId);
    const project = selector.projectOf(taskId);
    return (accountId: string) => selector.allows(accountId, project);
  };
  return async (ref, deviceId, taskId) => {
    if (deviceId === null) {
      const home = options.selectors.at(null);
      return quotaGateCleared(ref, {
        availableModels: () =>
          options
            .availableModels()
            .filter((model) => home.servesProject(model.provider, taskId, model.id)),
        slotsOf: options.slotsOf,
        quota: options.quota,
        allows: allows(null, taskId),
      });
    }
    const pool = await options.pool(deviceId, taskId).catch(() => undefined);
    return pool
      ? quotaGateCleared(ref, poolGateReads(pool, options.slotsOf, allows(deviceId, taskId)))
      : false;
  };
}
