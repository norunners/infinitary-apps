// The person's own ambient styles and own color themes as one list, kept by
// the first mate's computer and shown by every window (docs/themes.md, "Your
// own themes"; docs/ambient-music.md, "Your own styles"). Each computer's own
// look keeps only which one it plays and wears, by id.

import { z } from "zod";
import { isOwnStyleId, ownStyleId, ownStylesSchema, type SavedOwnStyle } from "./ambientOwn";
import { ownColorThemesSchema, type SavedOwnTheme, savedOwnThemeSchema } from "./ownColorThemes";
import { type Appearance, DEFAULT_AMBIENT_STYLE } from "./preferences";

export const ownListSchema = z.strictObject({
  styles: ownStylesSchema,
  themes: ownColorThemesSchema,
});
export type OwnList = z.infer<typeof ownListSchema>;

export const NO_OWN_LIST: OwnList = { styles: [], themes: [] };

/** A whole replacement of either half, as the first mate's own-style and own-theme lines save it. */
export const ownListChangeSchema = z.strictObject({
  styles: ownStylesSchema.optional(),
  themes: ownColorThemesSchema.optional(),
});
export type OwnListChange = z.infer<typeof ownListChangeSchema>;

export const ownListRemovalSchema = z.strictObject({
  kind: z.enum(["style", "theme"]),
  id: z.string().min(1).max(64),
});
export type OwnListRemoval = z.infer<typeof ownListRemovalSchema>;

/** Each joined id that took a new name, by the id it had on the joining computer. */
const renamesSchema = z.record(z.string(), z.string());
export const ownListJoinedSchema = z.strictObject({
  list: ownListSchema,
  renamed: z.strictObject({ styles: renamesSchema, themes: renamesSchema }),
});
export type OwnListJoined = z.infer<typeof ownListJoinedSchema>;

type Saved = { id: string; name: string };

/** Key order never counts: a style read back from the store and one sent over the connection compare equal. */
function sameContent(a: object, b: object): boolean {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([key]) => key !== "id")
              .sort(([x], [y]) => (x < y ? -1 : 1))
              .map(([key, inner]) => [key, canonical(inner)]),
          )
        : value;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/** The longest name both halves' schemas take, so a new name always saves. */
const LONGEST_NAME = Math.min(
  ownStylesSchema.element.shape.name.maxLength ?? Number.POSITIVE_INFINITY,
  savedOwnThemeSchema.shape.name.maxLength ?? Number.POSITIVE_INFINITY,
);

/**
 * The numbered forms of a name, in the order a rename tries them: its name and
 * each number from 2, the name shortened where an id would cut the number off
 * (an id keeps 30 characters of its name). Each number ends in an id that
 * keeps it, so the count plus one numbers tried give that many ids, one of
 * which `count` taken ids always leave free.
 */
function* numberedForms(name: string, count: number): Generator<{ name: string; id: string }> {
  for (let n = 2; n <= count + 2; n += 1) {
    const suffix = ` ${n}`;
    for (let keep = Math.min(name.length, LONGEST_NAME - suffix.length); keep >= 1; keep -= 1) {
      const candidate = `${name.slice(0, keep).trimEnd()}${suffix}`;
      const id = ownStyleId(candidate);
      yield { name: candidate, id };
      // Shorter only while the id cut the number off; an id that keeps it takes the next number instead.
      if (id.endsWith(`-${n}`)) break;
    }
  }
}

/**
 * A name for an item whose name another item already holds: the first
 * numbered form with a free id. The id is the new name's own, so asking the
 * first mate again under it changes that item.
 */
function freeName(name: string, taken: ReadonlySet<string>): { name: string; id: string } {
  for (const form of numberedForms(name, taken.size)) if (!taken.has(form.id)) return form;
  throw new Error(`No free name for ${name}.`);
}

/**
 * The item a join already kept under a numbered form of this one's name, with
 * its content: a join home answered that the joining computer never heard is
 * asked again, and must find each renamed item where the first one put it.
 */
function keptRenamed<T extends Saved>(items: readonly T[], item: T): T | undefined {
  for (const form of numberedForms(item.name, items.length)) {
    const held = items.find((one) => one.id === form.id);
    if (held && held.name === form.name && sameContent(held, { ...item, name: form.name }))
      return held;
  }
  return undefined;
}

function joinHalf<T extends Saved>(
  kept: readonly T[],
  joining: readonly T[],
): { items: T[]; renamed: Record<string, string> } {
  const items = [...kept];
  const renamed: Record<string, string> = {};
  for (const item of joining) {
    const holder = items.find((one) => one.id === item.id);
    if (!holder) {
      items.push(item);
      continue;
    }
    if (sameContent(holder, item)) continue;
    const already = keptRenamed(items, item);
    if (already) {
      renamed[item.id] = already.id;
      continue;
    }
    const free = freeName(item.name, new Set(items.map((one) => one.id)));
    items.push({ ...item, ...free });
    renamed[item.id] = free.id;
  }
  return { items, renamed };
}

/**
 * A computer's own list joining the one kept here, once, on its first connect
 * after the update: each item kept here stays as it is; each joining item is
 * kept once, under its own name where that name is free or holds the same
 * item, else under a new name; nothing is dropped. Joining the same list
 * again keeps what the first join kept and names the same renames.
 */
export function joinOwnList(kept: OwnList, joining: OwnList): OwnListJoined {
  const styles = joinHalf<SavedOwnStyle>(kept.styles, joining.styles);
  const themes = joinHalf<SavedOwnTheme>(kept.themes, joining.themes);
  return {
    list: { styles: styles.items, themes: themes.items },
    renamed: { styles: styles.renamed, themes: themes.renamed },
  };
}

/** The list without one item; removing one already gone changes nothing. */
export function removeFromOwnList(list: OwnList, removal: OwnListRemoval): OwnList {
  return removal.kind === "style"
    ? { ...list, styles: list.styles.filter((own) => own.id !== removal.id) }
    : { ...list, themes: list.themes.filter((own) => own.id !== removal.id) };
}

/**
 * A computer's look once the list no longer holds the own style it played or
 * the own theme it wore: it plays the default and wears that theme's base,
 * which the look already names. Anything else it picks stays, a newer
 * build's shipped style among them. Given `held`, the same first mate's list
 * as last heard, only a pick that list held is gone: one from another first
 * mate's list stays (docs/view.md, "Your own styles and themes").
 */
export function withoutGonePicks(look: Appearance, list: OwnList, held?: OwnList): Appearance {
  const has = (half: readonly Saved[], pick: string) => half.some((own) => own.id === pick);
  const gone = (pick: string | undefined, half: "styles" | "themes") =>
    // An own theme's id is an own style's kind of id (`ownThemeId`).
    pick !== undefined &&
    isOwnStyleId(pick) &&
    !has(list[half], pick) &&
    (held === undefined || has(held[half], pick));
  const { colorTheme, ...rest } = look;
  return {
    ...rest,
    ...(colorTheme === undefined || gone(colorTheme, "themes") ? {} : { colorTheme }),
    ...(gone(look.ambientStyle, "styles") ? { ambientStyle: DEFAULT_AMBIENT_STYLE } : {}),
  };
}

/** A computer's pick after its list joined: one renamed is picked by its new id. */
export function renamedPick(
  pick: string | undefined,
  renamed: Record<string, string>,
): string | undefined {
  return pick === undefined ? undefined : (renamed[pick] ?? pick);
}
