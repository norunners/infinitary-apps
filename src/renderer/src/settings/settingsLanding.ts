import { type SettingsPlace, settingsPlaceOf } from "@shared/settingsPlaces";
import { type RefObject, useEffect, useState } from "react";
import { useShellStore } from "../app/store";
import { focusWithRing } from "../design/focus";
import { motionToken } from "../design/motion";

/**
 * Landing on one Settings row (docs/card-authoring.md, "Actions and effects";
 * primitives/app-actions.md, "Pointing"): a card's button, the first mate's
 * `show-settings` or a panel's `point.openSettings` names a section and a row
 * the shared list holds (`src/shared/settingsPlaces.ts`), and Settings opens
 * that section, scrolls the row into view, rings its control and marks the
 * row. Pressing the control stays the person's own act.
 */

/**
 * The `settingsLanding` a section and item set: the row when the shared list
 * names it, otherwise none, so an earlier landing never lands later. Any
 * other item is the section's own (a project's id, an MCP server's form),
 * read from `settingsItem`.
 */
export function landingOf(
  section: string,
  item: string | undefined,
): { settingsLanding: { section: string; item: string } | null } {
  const place = settingsPlaceOf(section, item);
  return { settingsLanding: place ? { section: place.section, item: place.item } : null };
}

/**
 * How long a section's drawing stays still, with no row of that id in it,
 * before the screen says this computer has no such setting. A section draws
 * what it reads as its reads answer, so a still second means it is drawn;
 * a row that comes later still lands, and the line goes.
 */
export const LANDING_SETTLE_MS = 1000;

const CONTROL =
  'button:not([disabled]), [role="switch"]:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/**
 * Lands on a drawn row: in view, its first enabled control focused with the
 * ring, and the row marked until focus or a press leaves it. A row drawn
 * before its read answers holds its control disabled, so the row is watched
 * until a control enables, and that control takes focus then unless focus
 * left the row meanwhile (as `AccountGroup`'s own landing waits).
 * Focus already inside the row, as a section's own arrival may put it, stays.
 * `controls` narrows which control takes it, for a row whose control is still
 * to come, such as a sign-in's code a round trip after the landing.
 */
export function landOn(row: HTMLElement, controls: string = CONTROL): void {
  const doc = row.ownerDocument;
  row.scrollIntoView?.({ block: "nearest" });
  row.setAttribute("data-setting-landed", "on");
  // Focus moving out of the row is the person moving on: `leave` stops the watch.
  const ring = (): boolean => {
    if (row.contains(doc.activeElement)) return true;
    const control = row.querySelector<HTMLElement>(controls);
    if (!control) return false;
    focusWithRing(control);
    return true;
  };
  const enabling = new MutationObserver(() => {
    if (ring()) enabling.disconnect();
  });
  if (!ring())
    enabling.observe(row, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "tabindex"],
    });
  const leave = (event: Event) => {
    if (event.target instanceof Node && row.contains(event.target)) return;
    enabling.disconnect();
    doc.removeEventListener("focusin", leave, true);
    doc.removeEventListener("pointerdown", leave, true);
    // The mark fades over --dur-quick, which reduced motion reads as 0: a cut.
    const fade = motionToken(row, "--dur-quick");
    if (fade <= 0) {
      row.removeAttribute("data-setting-landed");
      return;
    }
    row.setAttribute("data-setting-landed", "leaving");
    doc.defaultView?.setTimeout(() => {
      if (row.getAttribute("data-setting-landed") === "leaving")
        row.removeAttribute("data-setting-landed");
    }, fade);
  };
  doc.addEventListener("focusin", leave, true);
  doc.addEventListener("pointerdown", leave, true);
}

/**
 * The landing the shown section takes: once `section` is the one the
 * landing names, it waits for the row to be drawn in `region` and lands on
 * it. Answers the place this window does not draw, once the section has
 * settled without it, for the screen's one line; null otherwise.
 */
export function useSettingsLanding(
  section: string | undefined,
  region: RefObject<HTMLElement | null>,
): SettingsPlace | null {
  const landing = useShellStore((s) => s.settingsLanding);
  // A new object for each landing, so landing on the same row again lands again.
  const [active, setActive] = useState<{ place: SettingsPlace } | null>(null);
  const [missing, setMissing] = useState<SettingsPlace | null>(null);
  // A landing on a section this window never showed does not wait for the next visit.
  useEffect(() => () => useShellStore.getState().clearSettingsLanding(), []);
  useEffect(() => {
    if (!landing || landing.section !== section) return;
    useShellStore.getState().clearSettingsLanding();
    const place = settingsPlaceOf(landing.section, landing.item);
    setActive(place ? { place } : null);
  }, [landing, section]);
  useEffect(() => {
    setMissing(null);
    const root = region.current;
    if (!active || !root) return;
    // A landing lands once: leaving its section, or landing, ends it, so a
    // later visit to the section in the same Settings leaves focus where it is.
    if (active.place.section !== section) {
      setActive(null);
      return;
    }
    const selector = `[data-setting="${CSS.escape(active.place.item)}"]`;
    const drawn = root.querySelector<HTMLElement>(selector);
    if (drawn) {
      landOn(drawn);
      setActive(null);
      return;
    }
    const view = root.ownerDocument.defaultView ?? window;
    let settle = view.setTimeout(() => setMissing(active.place), LANDING_SETTLE_MS);
    const observer = new MutationObserver(() => {
      const row = root.querySelector<HTMLElement>(selector);
      if (row) {
        observer.disconnect();
        view.clearTimeout(settle);
        landOn(row);
        setActive(null);
        return;
      }
      view.clearTimeout(settle);
      settle = view.setTimeout(() => setMissing(active.place), LANDING_SETTLE_MS);
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      view.clearTimeout(settle);
    };
  }, [active, section, region]);
  return missing;
}
