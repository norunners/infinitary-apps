import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import type { CoreServices } from "../coreServices";
import type { AuthInteractionBridge } from "../pi/piAuth";

type SignInActionChannel = Extract<
  CoreInvokeChannel,
  | "inf:accounts:custom:profiles"
  | "inf:accounts:custom:review"
  | "inf:accounts:custom:address"
  | "inf:accounts:custom:connect"
  | "inf:accounts:custom:check"
  | "inf:accounts:custom:discover"
  | "inf:accounts:custom:cancel"
  | "inf:accounts:custom:save"
  | "inf:accounts:custom:recheck"
  | "inf:accounts:add"
  | "inf:accounts:sign-in"
  | "inf:accounts:use-saved-reset"
  | "inf:accounts:use-saved-resets"
  | "inf:forges:sign-in"
  | "inf:forges:sign-in-browser"
  | "inf:forges:sign-in-key"
  | "inf:forges:sign-in-cli"
  | "inf:forges:cancel"
  | "inf:forges:commit-identity"
  | "inf:forges:sign-out"
>;

export type SignInActionHandlers = {
  [C in SignInActionChannel]: (
    ...args: InvokeRequest<C>
  ) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

export type SignInActionHelpers = {
  stoppable: <T>(run: (bridge: AuthInteractionBridge) => Promise<T>) => Promise<T>;
  reapplyCustomFile: () => void;
};

/**
 * Unified sign-in, forge, and custom API handlers routed through the computer
 * port (`computerPort.at(deviceId ?? null)`). Each channel takes an optional
 * computer id; absent, it acts on the home adapter.
 */
export function signInActionHandlers(
  services: CoreServices,
  helpers: SignInActionHelpers,
): SignInActionHandlers {
  const at = (deviceId: string | undefined) => services.computerPort.at(deviceId ?? null).signIns;
  const bridge = {
    stoppable: helpers.stoppable,
    claudeSignInEnded: (accountId: string) => services.claudeSignInEnded(accountId),
  };

  return {
    "inf:accounts:custom:profiles": (deviceId) => at(deviceId).custom.profiles(),
    "inf:accounts:custom:review": (baseUrl, mode, pem, deviceId) =>
      at(deviceId).custom.review(baseUrl, mode, pem ?? undefined),
    "inf:accounts:custom:address": (baseUrl, deviceId) => at(deviceId).custom.address(baseUrl),
    "inf:accounts:custom:connect": (input, deviceId) => at(deviceId).custom.connect(input),
    "inf:accounts:custom:check": (draftId, modelId, deviceId) =>
      at(deviceId).custom.check(draftId, modelId),
    "inf:accounts:custom:discover": (draftId, deviceId) => at(deviceId).custom.discover(draftId),
    "inf:accounts:custom:cancel": (draftId, deviceId) => at(deviceId).custom.cancel(draftId),
    "inf:accounts:custom:save": (draftId, paused, deviceId) =>
      at(deviceId).custom.save(draftId, paused, { reapplyCustomFile: helpers.reapplyCustomFile }),
    "inf:accounts:custom:recheck": (accountId, deviceId) => at(deviceId).custom.recheck(accountId),

    "inf:accounts:add": async (providerId, type, options) =>
      at(options?.deviceId).add(
        providerId,
        type,
        {
          enterpriseHost: options?.enterpriseHost,
          ...(options?.deviceId
            ? {
                connectedAtHome: (await services.vault.views()).some(
                  (account) => account.connected,
                ),
              }
            : {}),
        },
        bridge,
      ),
    "inf:accounts:sign-in": (accountId, options) =>
      at(options?.deviceId).signIn(accountId, { another: options?.another }, bridge),

    "inf:accounts:use-saved-reset": (accountId, options) => {
      const where = { deviceId: options?.deviceId };
      return options?.signIn
        ? helpers.stoppable((authBridge) =>
            services.redeemSavedReset(accountId, { ...where, bridge: authBridge }),
          )
        : services.redeemSavedReset(accountId, where);
    },
    "inf:accounts:use-saved-resets": async (accountId, on, options) => {
      const where = { deviceId: options?.deviceId };
      if (on && options?.signIn)
        await helpers.stoppable((authBridge) =>
          services.setUseSavedResets(accountId, on, { ...where, bridge: authBridge }),
        );
      else await services.setUseSavedResets(accountId, on, where);
      return { ok: true as const };
    },

    "inf:forges:sign-in": (host, deviceId) => at(deviceId).forges.signIn(host),
    "inf:forges:sign-in-browser": (input, deviceId) => at(deviceId).forges.signInBrowser(input),
    "inf:forges:sign-in-key": (input, deviceId) => at(deviceId).forges.signInKey(input),
    "inf:forges:sign-in-cli": (address, deviceId) => at(deviceId).forges.signInCli(address),
    "inf:forges:cancel": async (deviceId) => {
      await at(deviceId).forges.cancel();
      return services.forges.view();
    },
    "inf:forges:commit-identity": async (host, identity, revision, deviceId) => {
      await at(deviceId).forges.setCommitIdentity(host, identity, revision);
      return services.forges.view();
    },
    "inf:forges:sign-out": async (host, deviceId) => {
      await at(deviceId).forges.signOut(host);
      return services.forges.view();
    },
  };
}
