import { ACTIONS } from "@shared/actions";
import { isControllingComputer } from "@shared/devices";
import { englishOf, said } from "@shared/i18n/said";
import { panelChangePlace } from "@shared/panelChangePlace";
import { isPanelChange } from "@shared/panelChanges";
import { parseWithZodRefusal } from "@shared/zodRefusal";
import type { CoreDispatch } from "../dispatcher";
import { actionRequest } from "../pi/appTools";
import { panelChangeLabel } from "../plugins/consentWords";
import { errorText } from "./errorText";

type CoreChannel = Parameters<CoreDispatch>[0];

/** The project fields that say where its code lives or goes, never a panel's to change. */
const PLACE_FIELDS = ["origin", "path", "contributionDestination"] as const;

/** The value fields of an allowed line that delete something of the captain's, never a panel's to send. */
const DELETING_FIELDS: Partial<Record<string, readonly string[]>> = {
  "ambient-own-style": ["remove"],
};

/** What a panel's settings change answers (`inf:plugins:settings:change`). */
export type PanelChangeAnswer = { ok: true } | { ok: false; text: string };

/**
 * The paired view that asked the change, in a captain actor's fields, or
 * undefined for the window of the first mate's own computer.
 */
export type PanelChangeAsker =
  | { view?: string; viewVersion?: string; viewChanges?: readonly string[] }
  | undefined;

/**
 * The window of the computer a paired view is, by its device id: a computer
 * that controls this one (`isControllingComputer`); null for a phone, which
 * is a `view` device too, or a device this computer does not list.
 */
export type WindowOfView = (view: string) => Promise<{ deviceId: string; name: string } | null>;

/** `WindowOfView` from this computer's list of devices, by id alone. */
export function windowOfDevice(dispatch: CoreDispatch): WindowOfView {
  return async (view) => {
    const device = (await dispatch("inf:devices:list", [])).find(
      (listed) => listed.id === view && isControllingComputer(listed),
    );
    return device ? { deviceId: device.id, name: device.name } : null;
  };
}

/**
 * A panel's change of one setting (docs/ui-plugins.md, "Changing settings"):
 * the window already held it to the captain's focus in the panel, so here
 * the core reads the panel's grant again, builds the request the first mate's
 * own would be built from, and runs it as the captain, the panel named on the
 * feed. A refusal is an answer, never a thrown error, so the panel shows it.
 */
export async function panelChange(
  dispatch: CoreDispatch,
  grantOf: (extensionId: string, action: string) => string | null,
  extensionId: string,
  action: string,
  value: Record<string, unknown>,
  asker: PanelChangeAsker = undefined,
  windowOfView: WindowOfView = async () => null,
): Promise<PanelChangeAnswer> {
  const refused = (text: string): PanelChangeAnswer => ({ ok: false, text });
  // The grant is read again on every change: one turned off since the frame
  // drew, or a name the host never allows, changes nothing.
  const panel = isPanelChange(action) ? grantOf(extensionId, action) : null;
  if (!isPanelChange(action) || panel === null)
    return refused(englishOf(said("panelChangeNotGranted", { setting: action })));
  // Where a project's code lives and where it is pushed stay on the app's
  // exact-change card: its folder, its git address, and whether new work goes
  // to the original project or a fork.
  if (action === "project-settings") {
    const changes = (value as { changes?: unknown }).changes;
    if (changes && typeof changes === "object" && PLACE_FIELDS.some((field) => field in changes))
      return refused(englishOf(said("panelChangeOrigin")));
  }
  // A panel never deletes: a line that saves and removes keeps only its save.
  if (DELETING_FIELDS[action]?.some((field) => field in value))
    return refused(englishOf(said("panelChangeNoDelete")));
  if (
    action === "integration-settings" &&
    value.changes &&
    typeof value.changes === "object" &&
    "runs" in value.changes
  )
    return refused(englishOf(said("panelChangeNotGranted", { setting: action })));
  // From another device (docs/ui-plugins.md, "Changing settings"): a shared
  // setting runs as the captain there, a window's own goes to the window of
  // the computer pressed in, and one that stays with the first mate's
  // computer, or a window's own pressed on a phone, changes nothing.
  const place = panelChangePlace(action);
  const setting = englishOf(said(panelChangeLabel(action)));
  if (asker && place === "home")
    return refused(englishOf(said("panelChangeHomeOnly", { setting })));
  const line = ACTIONS[action];
  try {
    const window =
      asker && place === "window" && asker.view ? await windowOfView(asker.view) : null;
    if (asker && place === "window" && !window)
      return refused(englishOf(said("panelChangeOwnWindow", { setting })));
    const actor = { kind: "captain", panel, ...asker } as const;
    const asked: CoreDispatch = (channel, rawArgs) => dispatch(channel, rawArgs, actor);
    // A window's request is built from one reading of its value there, asked
    // of that window, which the change carries so the window sets only what
    // this line sets.
    const there = window ? { ...actor, window: { ...window, action } } : actor;
    const read =
      window && line.current ? await dispatch(line.current as CoreChannel, [], there) : undefined;
    const windowActor = window
      ? {
          ...actor,
          window: {
            ...window,
            action,
            read,
            ...(line.sets
              ? {
                  sets: line.sets(
                    parseWithZodRefusal(line.value, value, { prefix: "value" }) as Record<
                      string,
                      unknown
                    >,
                  ),
                }
              : {}),
          },
        }
      : actor;
    const reading: CoreDispatch = window
      ? (((channel: CoreChannel, rawArgs: unknown) =>
          channel === line.current
            ? Promise.resolve(read)
            : dispatch(channel, rawArgs, windowActor)) as CoreDispatch)
      : asked;
    const args = await actionRequest(reading, action, value);
    const refusal = line.refuses?.(args) ?? null;
    if (refusal) return refused(refusal);
    if (!line.change) return refused(englishOf(said("panelChangeNotGranted", { setting: action })));
    await dispatch(line.change as CoreChannel, args, windowActor);
    return { ok: true };
  } catch (error) {
    return refused(errorText(error));
  }
}
