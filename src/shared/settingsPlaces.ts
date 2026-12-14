import { FONT_SLOTS } from "./fonts";
import * as m from "./i18n/messages.generated.ts";
import { INBOX_WORDS } from "./integrations";
import { SETTINGS_SECTION_NAMES } from "./showActions";
import { UPDATE_WORDS } from "./updateWords";

/**
 * One place in Settings a card's button, the first mate's `show-settings` or
 * a panel's `point.openSettings` can land on (docs/card-authoring.md,
 * "Actions and effects"; primitives/app-actions.md, "Pointing"): a built-in
 * section's id, the row's own id - the `data-setting` its `SettingRow`
 * draws, or the box that holds the setting - and the title Settings shows
 * it under, in the window's language.
 */
export type SettingsPlace = {
  section: keyof typeof SETTINGS_SECTION_NAMES;
  item: string;
  title: () => string;
  /**
   * Other words command search finds the row by, comma separated in the
   * window's language, where its title lacks the words a person would type
   * for it (docs/keyboard.md, "Command search"): inbox for Infinitary command.
   */
  words?: () => string;
  /**
   * The kind of window that draws the row, where not every one does: `home`
   * only where the first mate lives, not on a computer that controls it;
   * `dock` there only on a desktop with a Dock; `command` there only beside
   * a command that runs it (`ThisMac.byCommand`); `resets` where the first
   * mate lives or on a computer that may reset it (`homeResets`); `material`
   * on a desktop whose window can be the system's translucent material;
   * `tmux` only under the tmux preset; `projects` only where the project
   * pill shows or crew grouping is on; `presence` only where this computer
   * watches whether you are away; `state` only while something Settings
   * reads holds, such as the inbox being on, which no window knows before
   * Settings draws. Command search lists a row only where its window draws
   * it, so never a `state` row.
   */
  drawnOn?:
    | "home"
    | "dock"
    | "command"
    | "resets"
    | "material"
    | "tmux"
    | "projects"
    | "presence"
    | "state";
};

const FONT_ROW_PREFIX = "font-";

// A null family has no individually named places; the section owns any arrivals.
export const SETTINGS_ROW_FAMILIES: Readonly<Record<string, readonly string[] | null>> = {
  [FONT_ROW_PREFIX]: FONT_SLOTS,
  "image-generation-": null,
  "policy-": null,
  "runbook-": null,
  "web-search-": null,
};

// These hooks do not accept a generic arrival: the section owns it or the row only reports state.
export const SETTINGS_ROWS_WITHOUT_PLACES = [
  "delete-outside-data",
  "device-address",
  "home-update",
  "policy-address",
  "policy-local-yes",
  "policy-reporting",
  "policy-unknown",
  "policy-unknown-choices",
  "policy-unknown-values",
  "policy-unreadable",
  "project-accounts",
] as const;

const FONT_TITLES = {
  app: m.settingsFontApp,
  reading: m.settingsFontReading,
  code: m.settingsFontCode,
} satisfies Record<(typeof FONT_SLOTS)[number], () => string>;

/**
 * Every Settings row a place can name, in each section's order. A row that
 * only reports a state (an unreadable policy, a computer's pending update),
 * one per project or computer, and a row whose title depends on what is
 * kept are left out: those are opened by the section's own item, such as a
 * project's id, or not at all.
 */
export const SETTINGS_PLACES: readonly SettingsPlace[] = [
  {
    section: "general",
    item: "stop-command",
    title: m.settingsCommandStopTitle,
    words: m.settingsPlaceWordsStopCommand,
    drawnOn: "command",
  },
  {
    section: "general",
    item: "start-at-login",
    title: m.settingsGeneralStartAtLogin,
    words: m.settingsPlaceWordsStartAtLogin,
    drawnOn: "home",
  },
  { section: "general", item: "show-in-dock", title: m.settingsGeneralShowInDock, drawnOn: "dock" },
  {
    section: "general",
    item: "notifications",
    title: m.settingsGeneralNotify,
    words: m.settingsPlaceWordsNotifications,
  },
  { section: "general", item: "crew-actions", title: m.settingsCrewActions },
  { section: "general", item: "hooks", title: m.settingsHooks },
  {
    section: "general",
    item: "dictation",
    title: m.settingsGeneralDictation,
    words: m.settingsPlaceWordsDictation,
    drawnOn: "home",
  },
  { section: "general", item: "your-panels", title: m.settingsGeneralYourPanels, drawnOn: "home" },
  { section: "general", item: "kept-working-files", title: m.settingsGeneralKeptFiles },
  {
    section: "general",
    item: "purge-task-data",
    title: m.settingsGeneralPurge,
    words: m.settingsPlaceWordsPurge,
  },
  {
    section: "general",
    item: "reset-infinitary",
    title: m.settingsGeneralReset,
    words: m.settingsPlaceWordsReset,
    drawnOn: "resets",
  },
  // Drawn only while an organization's policy limits Claude.
  {
    section: "general",
    item: "claude-policy-crew",
    title: m.settingsClaudePolicyCrew,
    drawnOn: "state",
  },
  {
    section: "general",
    item: "claude-policy-first-mate",
    title: m.settingsClaudePolicyFirstMate,
    drawnOn: "state",
  },
  {
    section: "general",
    item: "diagnostics",
    title: m.settingsSharingDiagnostics,
    words: m.settingsPlaceWordsDiagnostics,
  },
  // Drawn only once contribution terms are published.
  {
    section: "general",
    item: "contribution",
    title: m.settingsSharingContribution,
    drawnOn: "state",
  },
  // Drawn only where a local seat is available, which is a development checkout.
  { section: "general", item: "local-seat", title: m.settingsLocalSeatRun, drawnOn: "state" },
  {
    section: "general",
    item: "local-seat-url",
    title: m.settingsLocalSeatEndpoint,
    drawnOn: "state",
  },
  {
    section: "general",
    item: "local-seat-model",
    title: m.settingsLocalSeatModel,
    drawnOn: "state",
  },
  { section: "general", item: "version", title: m.settingsVersionTitle },
  {
    section: "general",
    item: "update-channel",
    title: () => UPDATE_WORDS.channel,
    words: m.settingsPlaceWordsUpdateChannel,
    // Drawn only where the update status offers a channel choice.
    drawnOn: "state",
  },
  { section: "appearance", item: "language", title: m.settingsLanguage },
  {
    section: "appearance",
    item: "size",
    title: m.settingsAppearanceSize,
    words: m.settingsPlaceWordsSize,
  },
  { section: "appearance", item: "default-card-size", title: m.settingsAppearanceCardSize },
  {
    section: "appearance",
    item: "keep-cards-maximized",
    title: m.settingsAppearanceKeepMaximized,
  },
  { section: "appearance", item: "side-by-side-views", title: m.settingsAppearanceSideBySide },
  { section: "appearance", item: "crew-model-names", title: m.settingsAppearanceCrewModelNames },
  {
    section: "appearance",
    item: "crew-grouping",
    title: m.settingsAppearanceCrewGrouping,
    drawnOn: "projects",
  },
  {
    section: "appearance",
    item: "window-wash",
    title: m.settingsAppearanceWash,
    drawnOn: "material",
  },
  {
    section: "appearance",
    item: "theme",
    title: m.settingsAppearanceTheme,
    words: m.settingsPlaceWordsTheme,
  },
  ...FONT_SLOTS.map((slot) => ({
    section: "appearance" as const,
    item: `${FONT_ROW_PREFIX}${slot}`,
    title: FONT_TITLES[slot],
  })),
  {
    section: "appearance",
    item: "ambient-music",
    title: m.settingsSoundAmbientMusic,
    words: m.settingsPlaceWordsSound,
  },
  { section: "appearance", item: "ambient-style", title: m.settingsSoundStyle },
  { section: "appearance", item: "ambient-own", title: m.settingsSoundOwn },
  {
    section: "appearance",
    item: "ambient-volume",
    title: m.settingsSoundVolume,
    words: m.settingsPlaceWordsSound,
  },
  {
    section: "appearance",
    item: "ambient-away",
    title: m.settingsSoundPauseWhenAway,
    drawnOn: "presence",
  },
  {
    section: "keyboard",
    item: "keyboard-preset",
    title: m.settingsKeyboardPreset,
    words: m.settingsPlaceWordsKeyboardPreset,
  },
  {
    section: "keyboard",
    item: "keyboard-prefix",
    title: m.settingsKeyboardPrefix,
    drawnOn: "tmux",
  },
  { section: "keyboard", item: "keyboard-reminders", title: m.settingsKeyboardReminders },
  { section: "keyboard", item: "keyboard-typing-mark", title: m.settingsKeyboardTypingMark },
  // Drawn only where this computer supports the cards overlay, which Keyboard reads.
  {
    section: "keyboard",
    item: "keyboard-card-overlay",
    title: m.settingsKeyboardCardOverlay,
    drawnOn: "state",
  },
  // Intelligence draws it, beside the models the crew uses.
  { section: "subscriptions", item: "firstmate-model", title: m.settingsGeneralFirstMateModel },
  {
    section: "subscriptions",
    item: "personal-resources",
    title: m.settingsSubscriptionsPersonalResourcesTitle,
  },
  {
    section: "subscriptions",
    item: "cost-limit",
    title: m.settingsCostLimitTitle,
    words: m.settingsPlaceWordsCostLimit,
  },
  { section: "subscriptions", item: "usage-connection", title: m.settingsUsageConnectionTitle },
  { section: "subscriptions", item: "summary-point", title: m.settingsSummaryPointTitle },
  { section: "runbooks", item: "runbooks-folder", title: m.settingsRunbooksFolder },
  // The Infinitary command's box, which Settings titles so and the served words call the inbox.
  {
    section: "integrations",
    item: "inbox",
    title: () => INBOX_WORDS.title,
    words: m.settingsPlaceWordsInbox,
  },
  // Drawn only once the Infinitary command has been turned on.
  {
    section: "integrations",
    item: "delete-inbox-notes",
    title: () => INBOX_WORDS.deleteTitle,
    drawnOn: "state",
  },
];

/** The place a section and row name, if the list holds it. */
export function settingsPlaceOf(
  section: string | undefined,
  item: string | undefined,
): SettingsPlace | undefined {
  if (!section || !item) return undefined;
  return SETTINGS_PLACES.find((place) => place.section === section && place.item === item);
}

/**
 * Why a card's open effect names no place, in the served words a model
 * reads (English, docs/i18n.md "What stays English"), or null when the
 * section and row are a place: an unknown section names the sections, an
 * unknown row names that section's rows.
 */
export function settingsPlaceRefusal(section: string, item: string | undefined): string | null {
  if (!Object.hasOwn(SETTINGS_SECTION_NAMES, section))
    // i18n-exempt: a refusal served to the model, never shown to a person
    return `section "${section}" names no Settings section: give one of ${Object.keys(SETTINGS_SECTION_NAMES).join(", ")}.`;
  if (item === undefined || settingsPlaceOf(section, item)) return null;
  const rows = SETTINGS_PLACES.filter((place) => place.section === section).map(
    (place) => place.item,
  );
  // i18n-exempt: refusals served to the model, never shown to a person
  return rows.length === 0
    ? `item "${item}" names no row in ${section}: that section has no row to name, so leave item out.`
    : `item "${item}" names no row in ${section}: give one of ${rows.join(", ")}.`;
}
