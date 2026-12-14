import { type FoldedInto16, hasSince16 } from "@shared/contractFeatures";
import { isPhoneSystem } from "@shared/devices";
import {
  AMBIENT_AWAY,
  AMBIENT_MUSIC,
  AMBIENT_OWN_STYLES,
  AMBIENT_OWN_STYLES_UNCAPPED,
  AMBIENT_PAUSE,
  AMBIENT_STYLE,
  ANDROID_SYSTEM,
  CARD_VIEW,
  COLOR_THEME,
  COMPUTER_RESTARTING,
  COMPUTER_TAILNET,
  COMPUTER_UPDATING,
  CREW_GROUPING,
  DEVICE_ADDS_BY_ADDRESS,
  DEVICE_SAVED_NAMES,
  FORGE_COMMIT_IDENTITY,
  HOME_ADDED_ADDRESSES,
  HOME_MOVE_WORK,
  INTEGRATION_RUNS_AT,
  MCP_COMMAND_EDIT,
  OWN_COLOR_THEMES,
  PACKAGE_INSTALL_ORDER,
  PACKAGE_KEPT_COPY,
  PHONE_TAILSCALE,
  REMOTE_ALLOW_LIST,
  SETTINGS_CURRENT,
  SIDE_BY_SIDE_VIEWS,
  SIGN_IN_ATTEMPTS,
  SIZES_BELOW_100,
  SMALLER_SIZES,
  SYSTEM_PACKAGE_HELLO,
  UPDATE_LET_GO_CHANGE,
  USAGE_WRAPPED_CHOICES,
  USAGE_WRAPPED_OPENED,
  WORK_UPDATE_SAVING,
} from "./cardCompatibility";
import { listsChange } from "./contractChanges";
import { DEVICE_ABILITIES_CHANGE } from "./controlOff";

/**
 * The additions major 16 folded in that a home and a view still check of
 * each other by their historical names (`hasSince16`,
 * src/shared/contractFeatures.ts): a view within its floor may be on major
 * 15, and so may the home a view on this major meets.
 */

/** One rule for every view: a home answers it every request whose reach is `views`. */
export const EVERY_VIEW_ASKS = "every-view-asks" satisfies FoldedInto16;

/** A view asks the home's computers, phones and Knowledge. */
export const DEVICES_FROM_A_VIEW = "devices-from-a-view" satisfies FoldedInto16;

/**
 * Any view asks every request of a task's browser, and the home sends its
 * pictures as `live` frames.
 */
export const BROWSER_FROM_ANY_VIEW = "browser-from-any-view" satisfies FoldedInto16;

/** A view draws the captain's panels from the home's own files. */
export const PANELS_IN_EVERY_WINDOW = "panels-in-every-window" satisfies FoldedInto16;

/**
 * Streamed reply pieces and tool starts and ends go to a view as `live`
 * frames, outside the numbering, and to a phone not at all.
 */
export const STREAMED_EVENTS_LIVE = "streamed-events-live" satisfies FoldedInto16;

/**
 * The computers' live processor and memory readings go to a view as `live`
 * frames, outside the numbering, and to a phone not at all.
 */
export const COMPUTER_READINGS_LIVE = "computer-readings-live" satisfies FoldedInto16;

/** What a view's hello says of what it reads: its contract, its system and the changes it lists. */
export type ViewHello = { protocolVersion: string; system?: string; changes?: readonly string[] };

/**
 * Whether a view has an addition major 16 folded in. A computer that speaks
 * that major has every one, and an older one within the floor has what its
 * hello lists by name. A phone has only what its hello lists, whatever it
 * speaks, because it lists what it draws.
 */
export function viewHas(hello: ViewHello, name: FoldedInto16): boolean {
  return isPhoneSystem(hello.system)
    ? (hello.changes?.includes(name) ?? false)
    : hasSince16(hello.protocolVersion, hello.changes, name);
}

/**
 * How a view is sent a push that stays outside the numbering: as a `live`
 * frame, under the newest number for a view from before its change, or not at
 * all, as a phone, which never reads it.
 */
export type Unnumbered = "live" | "numbered" | "none";

export function unnumberedFor(hello: ViewHello, name: FoldedInto16): Unnumbered {
  if (isPhoneSystem(hello.system)) return "none";
  return viewHas(hello, name) ? "live" : "numbered";
}

/** The look's later choices and panel reads a view does not have, which it cannot read (`lookFor`). */
export function unreadLook(hello: ViewHello): string[] {
  return [
    ...(listsChange(hello.changes, FORGE_COMMIT_IDENTITY) ? [] : ["commitIdentity"]),
    ...(viewHas(hello, "language-choice") ? [] : ["language"]),
    ...(viewHas(hello, "font-choice") ? [] : ["fonts"]),
    ...(listsChange(hello.changes, AMBIENT_MUSIC) ? [] : ["ambientMusic", "ambientVolume"]),
    ...(listsChange(hello.changes, AMBIENT_PAUSE) ? [] : ["ambientPaused"]),
    ...(listsChange(hello.changes, AMBIENT_STYLE) ? [] : ["ambientStyle"]),
    ...(listsChange(hello.changes, AMBIENT_AWAY) ? [] : ["ambientPlaysWhenAway"]),
    ...(listsChange(hello.changes, CREW_GROUPING) ? [] : ["crewGrouping"]),
    ...(listsChange(hello.changes, CARD_VIEW) ? [] : ["cardView"]),
    ...(listsChange(hello.changes, SIDE_BY_SIDE_VIEWS) ? [] : ["sideBySideViews"]),
    ...(listsChange(hello.changes, SMALLER_SIZES) ? [] : [SIZES_BELOW_100]),
    ...(listsChange(hello.changes, COLOR_THEME) ? [] : ["colorTheme"]),
    ...(listsChange(hello.changes, OWN_COLOR_THEMES) ? [] : ["ownColorThemes"]),
    ...(listsChange(hello.changes, USAGE_WRAPPED_CHOICES) ? [] : ["usageWrapped"]),
    ...(listsChange(hello.changes, USAGE_WRAPPED_OPENED) ? [] : ["usageWrappedOpened"]),
    ...(listsChange(hello.changes, SETTINGS_CURRENT) ? [] : ["settings.current"]),
    ...(listsChange(hello.changes, AMBIENT_OWN_STYLES) &&
    listsChange(hello.changes, AMBIENT_OWN_STYLES_UNCAPPED)
      ? []
      : ["ambientOwnStyles"]),
    // Not the look, but read as strictly: where devices find a Windows home.
    ...(listsChange(hello.changes, DEVICE_ADDS_BY_ADDRESS) ? [] : ["addsByAddress"]),
    // The addresses a window gave a home, read as strictly.
    ...(listsChange(hello.changes, HOME_ADDED_ADDRESSES) ? [] : ["added"]),
    // A computer's work saved before its update, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, WORK_UPDATE_SAVING) ? [] : ["updateWork"]),
    // A computer's update its save's limit let go, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, UPDATE_LET_GO_CHANGE) ? [] : ["updateLetGo"]),
    // A device's update, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, COMPUTER_UPDATING) ? [] : ["updating"]),
    // A device's restart, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, COMPUTER_RESTARTING) ? [] : ["restarting"]),
    ...(listsChange(hello.changes, HOME_MOVE_WORK) ? [] : ["homeWork"]),
    // A device's own name under the one the person chose, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, DEVICE_SAVED_NAMES) ? [] : ["ownName"]),
    ...(listsChange(hello.changes, COMPUTER_TAILNET) ? [] : ["tailscaleCaller"]),
    // A phone's own Tailscale, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, PHONE_TAILSCALE) ? [] : ["phoneTailscale"]),
    ...(listsChange(hello.changes, PACKAGE_KEPT_COPY) ? [] : ["keepsOwnCopy"]),
    // A computer's switches, which an older view's strict device list cannot read; it reads the narrower kind instead.
    ...(listsChange(hello.changes, DEVICE_ABILITIES_CHANGE) ? [] : ["abilities"]),
    // A computer on its system package, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, SYSTEM_PACKAGE_HELLO) ? [] : ["systemPackage"]),
    // A computer's package install order and its line, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, PACKAGE_INSTALL_ORDER) ? [] : ["packageOrder", "packageLine"]),
    ...(listsChange(hello.changes, MCP_COMMAND_EDIT) ? [] : ["runsRevision"]),
    // Where an MCP server's row runs, which an older view's strict integrations view cannot read.
    ...(listsChange(hello.changes, INTEGRATION_RUNS_AT) ? [] : ["runsAt"]),
    // A browser sign-in's attempt, which an older view's strict integrations view cannot read.
    ...(listsChange(hello.changes, SIGN_IN_ATTEMPTS) ? [] : ["signInAttempt"]),
    // An Android phone's system word, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, ANDROID_SYSTEM) ? [] : ["androidSystem"]),
    // A switch's policy reason, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, REMOTE_ALLOW_LIST) ? [] : ["abilityFixedPolicy"]),
  ];
}
