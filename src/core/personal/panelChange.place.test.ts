import type { ActionActor } from "@shared/actions";
import { ACTIONS } from "@shared/actions";
import { englishOf, said } from "@shared/i18n/said";
import { invokeContract } from "@shared/ipc";
import { PANEL_CHANGE_NAMES } from "@shared/panelChanges";
import { isWindowChannel } from "@shared/windowAsks";
import { describe, expect, it, vi } from "vitest";
import type { CoreDispatch } from "../dispatcher";
import { panelChangeLabel } from "../plugins/consentWords";
import { type PanelChangeAsker, panelChange, type WindowOfView } from "./panelChange";

// Each line's value shape is its own; this check is about where a change goes,
// so every line's request is built from any value, as `actionRequest` hands
// the request it built to the line's change.
vi.mock("../pi/appTools", () => ({ actionRequest: async () => [] }));

/**
 * Formal verification, bounded check (the approved plan's rules 1 and 2 for
 * panel setting changes from another computer's window, docs/ui-plugins.md,
 * "Changing settings"):
 *
 * 1. A change runs only a setting the panel's grant names.
 * 2. A change from another device never writes the first mate's computer's
 *    own settings: a setting that stays there is refused before anything is
 *    read or written, a window's own setting goes only to the window of the
 *    computer that asked, and a phone's changes nothing of a window's own.
 *
 * Every setting a panel may be granted (`PANEL_CHANGE_NAMES`), pressed in the
 * window of the first mate's computer, in a computer that controls it, and on
 * a phone, granted and not.
 */

const STUDIO = { deviceId: "studio", name: "Studio" };
const DEVICES: { id: string; asker: PanelChangeAsker; windowOf: WindowOfView }[] = [
  { id: "home window", asker: undefined, windowOf: async () => null },
  {
    id: "controlling computer",
    asker: { view: STUDIO.deviceId, viewChanges: ["panel-settings-from-a-view"] },
    windowOf: async (view) => (view === STUDIO.deviceId ? STUDIO : null),
  },
  {
    id: "phone",
    asker: { view: "phone", viewChanges: ["panel-settings-from-a-view"] },
    windowOf: async () => null,
  },
];

/** A value for each window's own line that says which fields it sets (`ActionLine.sets`). */
const VALUES: Partial<Record<(typeof PANEL_CHANGE_NAMES)[number], Record<string, unknown>>> = {
  panel: { reset: true },
  "ambient-music": { on: true },
  "card-size": { keepMaximized: true },
};

type Call = { channel: string; actor: ActionActor | undefined };

function record() {
  const calls: Call[] = [];
  const dispatch = (async (channel: string, _args: unknown, actor?: ActionActor) => {
    calls.push({ channel, actor });
    return {};
  }) as CoreDispatch;
  const changes = () =>
    calls.filter(
      ({ channel }) =>
        (invokeContract as Record<string, { effect?: string } | undefined>)[channel]?.effect ===
        "change",
    );
  return { dispatch, calls, changes };
}

/** Where a setting's own change request lives, read from the contract, never from `panelChangePlace`. */
function lives(action: (typeof PANEL_CHANGE_NAMES)[number]): "shared" | "window" | "home" {
  const change = ACTIONS[action].change;
  if (!change) return "home";
  if (isWindowChannel(change)) return "window";
  return (invokeContract as Record<string, { reach?: string }>)[change]?.reach === "views"
    ? "shared"
    : "home";
}

describe("a panel's setting change, every grantable setting from every kind of device", () => {
  it("runs nothing the grant does not name, from any device", async () => {
    for (const device of DEVICES)
      for (const action of PANEL_CHANGE_NAMES) {
        const { dispatch, calls } = record();
        const answer = await panelChange(
          dispatch,
          () => null,
          "look",
          action,
          {},
          device.asker,
          device.windowOf,
        );
        expect(answer, `${device.id}: ${action}`).toEqual({
          ok: false,
          text: englishOf(said("panelChangeNotGranted", { setting: action })),
        });
        expect(calls, `${device.id}: ${action}`).toEqual([]);
      }
  });

  it("never writes the first mate's computer's own settings from another device", async () => {
    const reached = { shared: 0, window: 0 };
    for (const device of DEVICES.filter((one) => one.asker))
      for (const action of PANEL_CHANGE_NAMES) {
        const { dispatch, calls, changes } = record();
        const answer = await panelChange(
          dispatch,
          () => "Look",
          "look",
          action,
          VALUES[action] ?? {},
          device.asker,
          device.windowOf,
        );
        const where = lives(action);
        const label = `${device.id}: ${action} (${where})`;
        const setting = englishOf(said(panelChangeLabel(action)));
        if (where === "home") {
          expect(answer, label).toEqual({
            ok: false,
            text: englishOf(said("panelChangeHomeOnly", { setting })),
          });
          expect(calls, label).toEqual([]);
          continue;
        }
        if (where === "window" && device.id === "phone") {
          expect(answer, label).toEqual({
            ok: false,
            text: englishOf(said("panelChangeOwnWindow", { setting })),
          });
          expect(changes(), label).toEqual([]);
          continue;
        }
        for (const { channel, actor } of changes()) {
          expect(actor?.kind, label).toBe("captain");
          const window = actor?.kind === "captain" ? actor.window : undefined;
          if (isWindowChannel(channel)) expect(window?.deviceId, label).toBe(STUDIO.deviceId);
          else {
            expect(
              (invokeContract as Record<string, { reach?: string }>)[channel]?.reach,
              label,
            ).toBe("views");
            expect(window, label).toBeUndefined();
          }
        }
        if (answer.ok) reached[where] += 1;
      }
    // Not vacuous: every shared and window setting reached its change, but
    // for a line that refuses the request itself (`ActionLine.refuses`).
    const counts = { shared: 0, window: 0 };
    for (const action of PANEL_CHANGE_NAMES) {
      const where = lives(action);
      if (where !== "home" && !ACTIONS[action].refuses?.([])) counts[where] += 1;
    }
    expect(reached).toEqual({ shared: counts.shared * 2, window: counts.window });
  });
});
