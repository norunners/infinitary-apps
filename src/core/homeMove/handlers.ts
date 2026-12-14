import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import type { OutgoingHomeMove } from "./outgoing";

type HomeMoveHandlers = {
  [C in Extract<CoreInvokeChannel, `inf:home-move:${string}`>]: (
    ...args: InvokeRequest<C>
  ) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/** A core started without a move of its own (a test's) refuses one in plain words. */
const NO_MOVE = "This first mate cannot move to another computer.";

/** Settings -> Devices' requests about moving the first mate (docs/devices.md, "Moving the first mate"). */
export function homeMoveHandlers(
  move: OutgoingHomeMove | undefined,
  /** The organization's refusal while it keeps another computer's work closed, or null. */
  remoteRefused: () => string | null,
): HomeMoveHandlers {
  const mayMove = () => {
    const refused = remoteRefused();
    if (refused) throw new Error(refused);
  };
  return {
    "inf:home-move:ready": (deviceId, leave, address) => {
      mayMove();
      if (!move) throw new Error(NO_MOVE);
      return move.ready(deviceId, leave, address, { devices: true });
    },
    "inf:home-move:start": (deviceId, leave, address) => {
      mayMove();
      return move ? move.start(deviceId, leave, address) : { ok: false, text: NO_MOVE };
    },
    "inf:home-move:now": () => move?.now() ?? null,
    "inf:home-move:cancel": () => (move ? move.cancel() : { ok: false, text: NO_MOVE }),
    "inf:home-move:start-here": () => (move ? move.startHere() : { ok: false, text: NO_MOVE }),
    "inf:home-move:look-for-space": (deviceId, line) => {
      mayMove();
      return move ? move.lookForSpace(deviceId, line) : { ok: false, text: NO_MOVE };
    },
  };
}
