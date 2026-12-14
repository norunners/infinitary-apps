import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import type { CoreServices } from "../coreServices";

type LocalYesHandlers = {
  [C in Extract<
    CoreInvokeChannel,
    "inf:local-yes:get" | "inf:local-yes:answer" | "inf:local-yes:end"
  >]: (...args: InvokeRequest<C>) => InvokeResponse<C>;
};

/**
 * The yes at this computer (docs/managed-policy.md, "A yes on this
 * computer"), read by this computer's window and answered by the person
 * here alone: the connection refuses an answer or an end from a program the
 * crew started (`PERSON_HERE_CHANNELS`).
 */
export function localYesHandlers(services: Pick<CoreServices, "localYes">): LocalYesHandlers {
  const { localYes } = services;
  return {
    "inf:local-yes:get": () => localYes.state(),
    "inf:local-yes:answer": (ask, answer) => {
      localYes.answer({ ask }, answer);
      return localYes.state();
    },
    "inf:local-yes:end": (device) => {
      localYes.end(device);
      return localYes.state();
    },
  };
}
