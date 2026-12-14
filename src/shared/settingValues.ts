import { themeOf } from "./colorThemes";
import type { CostLimit } from "./costLimit";
import type { OwnList } from "./ownList";
import {
  type Appearance,
  ambientStyleIn,
  DEFAULT_AMBIENT_VOLUME,
  DEFAULT_APPEARANCE,
  type ShellPreferences,
  type UiSize,
} from "./preferences";

/**
 * The narrow value of a setting line, read from its `current` answer: the
 * first mate's `readValue` (src/shared/actions.ts) and a panel's
 * `settings.current` value (src/shared/panelSettings.ts) share each one, so
 * the two never read a setting differently.
 */
const look = (current: unknown) => current as Appearance;
/** The app's own look sets both, so neither reads as missing. */
const DEFAULT_WASH = DEFAULT_APPEARANCE.washStrength as number;
const DEFAULT_SIZE = DEFAULT_APPEARANCE.size as UiSize;

/** Dark or Light, the base a color theme sits on: what a panel reads, as a frame is told. */
export const themeValue = (c: unknown) => ({ theme: look(c).theme });
/**
 * The window's theme as the first mate names it: a color theme's id, else Dark or Light, with
 * the name a person gave their own theme, which Activity shows as they said it.
 */
export const themeChoiceValue = (c: unknown) => {
  const theme = look(c).colorTheme ?? look(c).theme;
  const own = look(c).ownColorThemes?.find((saved) => saved.id === theme);
  return { theme, ...(own ? { name: own.name } : {}) };
};
/**
 * A person's own color themes by id and name, from the one list every window
 * shows, each with the colors the app moved in it, so the answer to a save
 * names them. Each theme is read whole only on demand (the `theme.own-theme` read).
 */
export const ownColorThemesValue = (c: unknown) => ({
  saved: (c as OwnList).themes.map((own) => {
    const moved = themeOf(own.id, [own])?.moved ?? [];
    return { id: own.id, name: own.name, ...(moved.length > 0 ? { moved } : {}) };
  }),
});
export const fontsValue = (c: unknown) => ({ fonts: look(c).fonts ?? {} });
export const washValue = (c: unknown) => ({ strength: look(c).washStrength ?? DEFAULT_WASH });
export const sizeValue = (c: unknown) => ({ size: look(c).size ?? DEFAULT_SIZE });
export const crewModelNamesValue = (c: unknown) => ({
  visible: look(c).showCrewModelNames ?? true,
});
export const crewGroupingValue = (c: unknown) => ({
  grouping: look(c).crewGrouping ?? ("computer" as const),
});
export const sideBySideValue = (c: unknown) => ({ on: look(c).sideBySideViews ?? true });
export const ambientMusicValue = (c: unknown) => ({
  on: look(c).ambientMusic ?? false,
  volume: look(c).ambientVolume ?? DEFAULT_AMBIENT_VOLUME,
  style: ambientStyleIn(look(c).ambientStyle, look(c).ambientOwnStyles),
});
/**
 * A person's own ambient styles by id and name, from the one list every
 * window shows: each style is read whole only on demand (the
 * `ambient.own-style` read), so however many are saved they cost the first
 * mate's context only their names.
 */
export const ambientOwnStylesValue = (c: unknown) => ({
  saved: (c as OwnList).styles.map(({ id, name }) => ({ id, name })),
});
/**
 * The music's pause, which a panel reads beside the music's own value: always
 * false since the pause retired, kept so panels that read it still work.
 */
export const ambientPausedValue = (c: unknown) => ({ paused: look(c).ambientPaused ?? false });
export const enabledValue = (c: unknown) => ({ enabled: c as boolean });
/** Reads the limit alone from any answer that carries it, the app's cost limit view included. */
export const costLimitValue = (c: unknown) => ({ limit: (c as { limit: CostLimit }).limit });
export const panelsSwitchValue = (c: unknown) => ({
  enabled: (c as Pick<ShellPreferences, "panels">).panels.enabled,
});
