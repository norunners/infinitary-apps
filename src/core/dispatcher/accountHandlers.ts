import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import { isOneActiveProvider } from "@shared/providers";
import { activateOneActiveAndMoveTasks } from "../accounts/oneActiveSwitch";
import type { CoreServices } from "../coreServices";
import { accountKeyOn } from "../placed/placedAccounts";

type AccountHandlers = {
  [C in Extract<
    CoreInvokeChannel,
    | "inf:accounts:remove"
    | "inf:accounts:rename"
    | "inf:accounts:set-enabled"
    | "inf:accounts:keep-going"
    | "inf:accounts:use-on"
    | "inf:accounts:pin"
    | "inf:accounts:allowance-reader"
    | "inf:accounts:allowance-reader-check"
    | "inf:accounts:budget"
    | "inf:accounts:allowance-reader-offers"
    | "inf:accounts:allowance-reader-offer"
    | "inf:spent-starts"
    | "inf:spent-starts:answer"
  >]: (...args: InvokeRequest<C>) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/**
 * Where each account or project sign-in change names the computer that runs
 * work it is for (`computer-account-settings`), by its request's index:
 * the dispatcher reads that computer's own accounts or sign-ins for its trail.
 */
export const CHANGES_THERE: Partial<Record<string, number>> = {
  "inf:accounts:keep-going": 2,
  "inf:accounts:allowance-reader": 2,
  "inf:accounts:use-on": 2,
  "inf:accounts:use-saved-resets": 2,
  "inf:accounts:rename": 2,
  "inf:accounts:set-enabled": 2,
  "inf:accounts:pin": 2,
  "inf:accounts:remove": 1,
  "inf:forges:commit-identity": 3,
  "inf:forges:sign-out": 1,
};

/**
 * An account's own settings and its disconnect, on the computer that holds
 * it: this Mac's own, or a computer that runs work's own (docs/helper.md,
 * "Its own sign-ins"), each through the computer port. The core dispatcher
 * validates requests and authority before these calls.
 */
export function accountHandlers(services: CoreServices): AccountHandlers {
  const at = (deviceId: string | undefined) => services.computerPort.at(deviceId ?? null).signIns;
  return {
    "inf:accounts:remove": async (accountId, deviceId) => {
      await at(deviceId).set({ kind: "remove", accountId });
      return { ok: true as const };
    },
    "inf:accounts:rename": async (accountId, label, deviceId) => {
      await at(deviceId).set({ kind: "rename", accountId, label });
      return { ok: true as const };
    },
    "inf:accounts:set-enabled": async (accountId, enabled, deviceId) => {
      await at(deviceId).set({ kind: "set-enabled", accountId, enabled });
      return { ok: true as const };
    },
    "inf:accounts:keep-going": async (accountId, on, deviceId) => {
      await services.setKeepGoingOnCredits(accountId, on, deviceId);
      return { ok: true as const };
    },
    "inf:accounts:allowance-reader": async (accountId, command, deviceId) => {
      await at(deviceId).set({ kind: "allowance-reader", accountId, command });
      return { ok: true as const };
    },
    "inf:accounts:allowance-reader-check": (command, deviceId) => at(deviceId).checkReader(command),
    "inf:accounts:budget": async (accountId, budget) => {
      await services.setBudget(accountId, budget);
      return { ok: true as const };
    },
    "inf:accounts:use-on": async (accountId, projects, deviceId) => {
      await at(deviceId).set({ kind: "use-on", accountId, projects });
      return { ok: true as const };
    },
    "inf:accounts:allowance-reader-offers": () => services.settings.allowanceReaderOffers(),
    "inf:spent-starts": () => services.supervisor.starts.spent.cardsUp(),
    "inf:spent-starts:answer": (deviceId, level, choice) => {
      services.supervisor.starts.spent.answerFromWords(deviceId, level, choice);
      return { ok: true as const };
    },
    "inf:accounts:allowance-reader-offer": (accountId, state) => {
      services.settings.setAllowanceReaderOffer(accountId, state, Date.now());
      return { ok: true as const };
    },
    "inf:accounts:pin": async (providerId, accountId, deviceId) => {
      if (accountId !== null && isOneActiveProvider(providerId)) {
        const computer = deviceId ?? null;
        await activateOneActiveAndMoveTasks({
          toAccountKey: accountKeyOn(computer, accountId),
          providerId,
          port: services.computerPort,
          settings: services.settings,
          firstmate: services.firstmate,
          tasks: services.tasks,
          boundAccount: (taskId) => services.supervisor.boundAccount(taskId),
          switchAccount: (taskId, toKey, opts) =>
            services.supervisor.moves.switchAccount(taskId, toKey, opts),
          broadcastEvent: services.broadcastEvent,
        });
        return { ok: true as const };
      }
      await at(deviceId).set({ kind: "pin", providerId, accountId });
      return { ok: true as const };
    },
  };
}
