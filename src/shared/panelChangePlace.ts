import { ACTIONS } from "./actions";
import type { ChannelDeclaration } from "./channels/common";
import { invokeContract } from "./ipc";
import { isPanelChange } from "./panelChanges";
import { isWindowChannel } from "./windowAsks";

/**
 * Where a setting a panel may be granted lives, read from its catalog line's
 * own change request (docs/ui-plugins.md, "Changing settings"): `shared`
 * lives with the first mate and every device may change it (`reach:
 * "views"`); `window` is each computer's own window's (`WINDOW_CHANNELS`),
 * changed in the window of the computer the press came from; `home` stays
 * with the first mate's computer, refused from every other device. A name
 * no panel may be granted, or a line with no change, is `home`, so nothing
 * reaches it from elsewhere.
 */
export type PanelChangePlace = "shared" | "window" | "home";

export function panelChangePlace(action: string): PanelChangePlace {
  if (!isPanelChange(action)) return "home";
  const change = ACTIONS[action].change;
  if (!change) return "home";
  if (isWindowChannel(change)) return "window";
  const declared = (invokeContract as Record<string, ChannelDeclaration | undefined>)[change];
  return declared?.reach === "views" ? "shared" : "home";
}
