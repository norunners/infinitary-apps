import { landOn } from "./settingsLanding";

/** What takes the focus on a landed sign-in: its code's first button or its form's field once drawn, else its row's own button. */
const SIGN_IN_CONTROLS =
  ".fm-sign-in-step :is(button, input):not([disabled]), [data-forge-key-form] input:not([disabled]), .fm-forges-action button:not([disabled])";

/**
 * A card's sign-in landing in Settings -> Integrations (docs/integrations.md,
 * "Settings -> Integrations"): the computer's group named by `deviceId`, or
 * the first mate's computer's without one, scrolls its host's row into view
 * and marks it as a landed Settings row is marked, with the sign-in started
 * under it; a host with no row yet marks the group's foot, where its form
 * opens. Read after the drawing the landing started has been committed.
 */
export function landOnForge(at: { host: string; deviceId?: string }): void {
  requestAnimationFrame(() => {
    const group = document.querySelector(
      `[data-forge-group="${CSS.escape(at.deviceId ?? "home")}"]`,
    );
    if (!group) return;
    const host = CSS.escape(at.host);
    const row = group.querySelector(
      at.deviceId
        ? `[data-device-forge-row][data-forge-host="${host}"]`
        : `[data-forge-row="${host}"]`,
    );
    const block =
      row?.closest("[data-forge-block]") ?? group.querySelector("[data-forge-group-foot]");
    if (block instanceof HTMLElement) landOn(block, SIGN_IN_CONTROLS);
  });
}
