import type { ThisMac } from "@shared/devices";
import { currentLanguage, inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { searchWords } from "@shared/keyboardCommands";
import { SETTINGS_PLACES, type SettingsPlace } from "@shared/settingsPlaces";
import { SETTINGS_SECTION_NAMES } from "@shared/showActions";
import { isView } from "../devices/viewWords";
import { commandMatches } from "./commandRows";

/** A Settings row in command search: its title, and its section on a second line. */
export type SettingSearchRow = {
  setting: { section: string; item: string };
  label: string;
  context: string;
  refusal: null;
};

/** What decides which rows this window draws and what their sections are called. */
export type SettingSearchFacts = {
  thisMac: ThisMac | null;
  /** This desktop has a Dock (`thisDesktop().dock`). */
  dock: boolean;
  /** This desktop's window can be the system's translucent material (`thisDesktop().material`). */
  material: boolean;
  /** The installed keys are the tmux preset's. */
  tmux: boolean;
  /** The project pill shows, or crew grouping by project is on. */
  projects: boolean;
  /** This computer watches whether you are away (`usePresence().watched`). */
  presence: boolean;
  /**
   * A section's name in the window's language when this window shows it,
   * else undefined: its rows are then not listed.
   */
  sectionLabel: (section: string) => string | undefined;
};

/** Whether this kind of window draws the row (`SettingsPlace.drawnOn`). */
export function drawsPlace(place: SettingsPlace, facts: SettingSearchFacts): boolean {
  const { thisMac } = facts;
  const home = !isView(thisMac);
  switch (place.drawnOn) {
    case undefined:
      return true;
    case "home":
      return home;
    case "dock":
      return home && facts.dock;
    case "command":
      return thisMac?.role === "home" && thisMac.byCommand === true && !thisMac.command;
    case "resets":
      return home || thisMac?.homeResets === true;
    case "material":
      return facts.material;
    case "tmux":
      return facts.tmux;
    case "projects":
      return facts.projects;
    case "presence":
      return facts.presence;
    case "state":
      return false;
  }
}

/**
 * The words a row is found by beyond its title: its section's name and its
 * own other words, and in another language the English ones too, so a
 * person who knows a setting's English name still finds it, as a command's
 * English name finds the command (docs/keyboard.md, "Command search").
 */
function placeWords(place: SettingsPlace, section: string): string[] {
  const own = [section, ...searchWords(place.words?.() ?? "")];
  if (currentLanguage() === SOURCE_LANGUAGE) return own;
  const english = inLanguage(SOURCE_LANGUAGE, () => [
    place.title(),
    SETTINGS_SECTION_NAMES[place.section],
    ...searchWords(place.words?.() ?? ""),
  ]);
  return [...own, ...english];
}

/**
 * The Settings rows command search lists for `query`, in Settings' own
 * order: every row the shared list names (`src/shared/settingsPlaces.ts`)
 * that this window draws, in a section it shows, whose words hold every
 * typed word. Choosing one lands on it as a card's Settings button does.
 */
export function settingSearchRows(query: string, facts: SettingSearchFacts): SettingSearchRow[] {
  return SETTINGS_PLACES.flatMap((place) => {
    const section = facts.sectionLabel(place.section);
    if (section === undefined || !drawsPlace(place, facts)) return [];
    const label = place.title();
    if (!commandMatches(label, query, placeWords(place, section))) return [];
    return [
      {
        setting: { section: place.section, item: place.item },
        label,
        context: section,
        refusal: null,
      },
    ];
  });
}
