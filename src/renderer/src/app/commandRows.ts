import { currentLanguage, inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import {
  allCommandIds,
  type Bindings,
  COMMAND_IDS,
  type CommandId,
  type CommandSections,
  isBrowserCommand,
  isCatalogCommand,
  isWindowCommand,
  KEYBOARD_COMMANDS,
  type KeyboardCommand,
  keyHint,
  type PanelCommand,
  type PanelCommandId,
  panelCommandEntry,
  type WindowCommandId,
} from "@shared/keyboard";
import type { KeySystem } from "@shared/platform";

/**
 * Command search's list (docs/keyboard.md): the window's commands by name,
 * in the catalog's order, each with its key and, when it cannot run now,
 * why. Search itself is not on its own list.
 */
export const SEARCHED_COMMANDS: readonly WindowCommandId[] = COMMAND_IDS.filter(
  (id): id is WindowCommandId => isWindowCommand(id) && id !== "commands.search",
);

export type CommandRow = {
  id: WindowCommandId | PanelCommandId;
  label: string;
  /**
   * A panel's command: the title of the panel it is listed under
   * (docs/keyboard.md); none for the window's own, the app's own panels'
   * among them.
   */
  panel?: string;
  /** Its first key as a hint shows it, or none for a command chosen only by name. */
  keys: string | undefined;
  refusal: string | null;
};

/**
 * Whether a command's words hold every word typed, in any order and case:
 * its label's and the other words it is found by (`searchWords`).
 */
export function commandMatches(
  label: string,
  query: string,
  searchWords: readonly string[] = [],
): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = [label, ...searchWords].join(" ").toLowerCase();
  return words.every((word) => text.includes(word));
}

/**
 * The words a catalog command is found by beyond its label: its own search
 * words, and in another language its English label and search words too, so
 * a person who knows a command's English name still finds it (docs/keyboard.md).
 */
function catalogSearchWords(command: KeyboardCommand): readonly string[] {
  const own = command.searchWords ?? [];
  if (currentLanguage() === SOURCE_LANGUAGE) return own;
  const english = inLanguage(SOURCE_LANGUAGE, () => [
    command.label,
    ...(command.searchWords ?? []),
  ]);
  return [...own, ...english];
}

/**
 * Whether this build offers a command where it acts: one whose Settings
 * section this build does not show - Devices, behind the multi-machine
 * gate, or Secrets without protected storage - is never listed
 * (docs/keyboard.md, "A command").
 */
export function commandOffered(id: CommandId, sections: CommandSections): boolean {
  if (sections.browserDisabled && isBrowserCommand(id)) return false;
  const { section } = KEYBOARD_COMMANDS[id] as KeyboardCommand;
  return section === undefined || sections[section] === true;
}

/**
 * The rows for what is typed, each read against the window as it is now and
 * its key from the installed keys; a command this build does not offer is
 * never among them. The window's commands come first, in the catalog's
 * order with the app's own panels' among them, in the catalog's words and
 * found by their English as a catalog command is; then each other panel's,
 * under its title, found by it and by the other words its manifest names.
 */
export function commandRows(
  query: string,
  refusal: (id: WindowCommandId | PanelCommandId) => string | null,
  bindings: Bindings,
  sections: CommandSections = {},
  panels: readonly PanelCommand[] = [],
  /** Whose words a key is drawn in (docs/keyboard.md, "Keys on each system"). */
  system: KeySystem = "mac",
  /** A catalog command's label as the window stands, in place of its catalog label. */
  labels: Partial<Record<WindowCommandId, string>> = {},
): CommandRow[] {
  const searched = new Set<string>(SEARCHED_COMMANDS);
  return allCommandIds(panels).flatMap((id): CommandRow[] => {
    if (isCatalogCommand(id)) {
      const command: KeyboardCommand = KEYBOARD_COMMANDS[id];
      if (!searched.has(id) || !commandOffered(id, sections)) return [];
      const windowId = id as WindowCommandId;
      const label = labels[windowId] ?? command.label;
      if (!commandMatches(label, query, catalogSearchWords(command))) return [];
      return [
        {
          id: windowId,
          label,
          keys: keyHint(id, bindings, system),
          refusal: refusal(windowId),
        },
      ];
    }
    const command = panels.find((candidate) => candidate.id === id);
    if (!command) return [];
    const entry = panelCommandEntry(command, system);
    const words = command.own
      ? catalogSearchWords(entry)
      : [command.panel, ...(entry.searchWords ?? [])];
    if (!commandMatches(entry.label, query, words)) return [];
    return [
      {
        id: command.id,
        label: entry.label,
        ...(command.own ? {} : { panel: command.panel }),
        keys: keyHint(command.id, bindings, system),
        refusal: refusal(command.id),
      },
    ];
  });
}

/** The row an arrow moves to, wrapping at either end; -1 when there are none. */
export function stepSelection(count: number, selected: number, step: 1 | -1): number {
  if (count === 0) return -1;
  if (selected < 0) return step === 1 ? 0 : count - 1;
  return (selected + step + count) % count;
}

/** A removed selection must not let Enter activate the row that took its place. */
export function selectedSearchIndex(ids: readonly string[], selected: string | null): number {
  return selected === null ? (ids.length === 0 ? -1 : 0) : ids.indexOf(selected);
}
