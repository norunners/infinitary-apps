import type { JoinedHome, OwnLook } from "@core/devices/joinedHome";
import {
  presetKeymap,
  readSavedKeymap,
  type SavedKeymap,
  type SavedKeymapRead,
} from "@shared/keymap";
import { NEW_PROFILE_PRESET } from "@shared/keyPresets";
import {
  NO_OWN_LIST,
  type OwnList,
  type OwnListJoined,
  type OwnListRemoval,
  removeFromOwnList,
  renamedPick,
  withoutGonePicks,
} from "@shared/ownList";
import {
  type Appearance,
  DEFAULT_APPEARANCE,
  DEFAULT_LAYOUT,
  foldAmbientPause,
  type Layout,
  type PersonalPanels,
  type ShellPreferences,
} from "@shared/preferences";
import type { PreferenceSource } from "../windowSize";

/** The look with the list's two halves in place of its own, less each pick `withoutGonePicks` drops. */
function withList(look: Appearance, list: OwnList, held?: OwnList): Appearance {
  return {
    ...withoutGonePicks(look, list, held),
    ambientOwnStyles: list.styles,
    ownColorThemes: list.themes,
  };
}

function sameList(a: OwnList | null, b: OwnList): boolean {
  return a !== null && JSON.stringify(a) === JSON.stringify(b);
}

/** No word yet from the first mate on its panels switch: none are drawn. */
const PANELS_UNHEARD: PersonalPanels = { enabled: false, offReason: null };

/**
 * This Mac's own look while it controls Firstmate on another Mac
 * (captain's pick on FI3-681, docs/view.md): size, theme, wash, crew model
 * names and how the panels sit are set here, starting from the other Mac's
 * when it joins, and the other Mac keeps its own. Whether the captain's
 * panels run at all is the first mate's switch, heard from it and never
 * kept here (docs/view.md, "Panels in every window"). The keys a person changes here
 * are this Mac's too (docs/keyboard.md): they start on a new profile's
 * preset, and the other Mac never hears of them. A look kept from a version
 * before presets, which saved no keys, stays on Legacy.
 */
export class ViewLook implements PreferenceSource {
  private look: OwnLook | null;
  /** The first mate's panels switch as last heard; off until it is. */
  private panels: PersonalPanels = PANELS_UNHEARD;
  private readonly listeners = new Set<(value: ShellPreferences) => void>();

  /**
   * `shared` says this computer's own styles and themes joined the one list
   * its home keeps (docs/view.md, "Your own styles and themes"): the look's
   * lists are then only a copy of the home's, which `keepList` alone writes.
   * `listStore` is the shown first mate's own folder, which keeps its list as
   * last heard apart from the look every kept first mate shares.
   */
  constructor(
    private readonly store: JoinedHome,
    private readonly emit: (value: ShellPreferences) => void,
    private readonly shared: () => boolean = () => false,
    private readonly listStore: JoinedHome = store,
  ) {
    this.look = store.look();
  }

  /**
   * Reads the saved look again and tells it: every kept first mate's link
   * holds a copy of this computer's one look, and the link shown last may
   * have changed it since this one read it (docs/view.md, "Several first mates").
   */
  reread(): void {
    this.look = this.store.look();
    this.tell();
  }

  /** Whether this Mac has a look of its own yet; until then it takes the other Mac's once. */
  seeded(): boolean {
    return this.look !== null;
  }

  /** Starts from the other Mac's look, once, with this Mac's keys on a new profile's preset. */
  seed(from: OwnLook): void {
    if (this.look) return;
    this.save({ ...from, keyboard: from.keyboard ?? presetKeymap(NEW_PROFILE_PRESET) });
  }

  get(): ShellPreferences {
    return {
      // A look kept or followed from before the pause retired reads off (docs/ambient-music.md).
      appearance: foldAmbientPause(this.look?.appearance ?? DEFAULT_APPEARANCE),
      layout: this.look?.layout ?? DEFAULT_LAYOUT,
      panels: this.panels,
    };
  }

  /**
   * The first mate's panels switch, which is the first mate's alone
   * (docs/view.md, "Panels in every window"): heard at each welcome and
   * whenever it changes there, never kept, and off until it is heard.
   */
  heardPanels(panels: PersonalPanels | null): void {
    const next = panels ?? PANELS_UNHEARD;
    if (next.enabled === this.panels.enabled && next.offReason === this.panels.offReason) return;
    this.panels = next;
    this.tell();
  }

  /**
   * Takes the first mate's look whole, and its keys when given: the window
   * opened beside a first mate a command started follows that first mate's
   * look and keys, on its computer only (docs/run.md, "The window opened
   * beside it"). The copy kept here is what the window draws with before
   * that first mate answers and while it is down.
   */
  follow(theirs: ShellPreferences, keys?: SavedKeymap): void {
    this.panels = theirs.panels;
    const keyboard = keys ?? this.look?.keyboard;
    this.save({
      appearance: theirs.appearance,
      layout: theirs.layout,
      ...(keyboard === undefined ? {} : { keyboard }),
    });
  }

  subscribe(listener: (value: ShellPreferences) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * The controlling window's own save, kept only here: a failed write
   * throws and leaves the saved look in place, so Settings says why and
   * shows the saved look again. While the list is shared, a save carrying
   * an older copy of it keeps the copy this computer holds, and every pick
   * it carries: one from another first mate's list is still the person's.
   */
  setAppearance(appearance: Appearance): Appearance {
    const folded = foldAmbientPause(appearance);
    const look = this.shared() ? withList(folded, this.ownList(), NO_OWN_LIST) : folded;
    this.keep({ ...this.own(), appearance: look });
    return look;
  }

  /** The own styles and themes this look holds: its own, or its copy of the home's list. */
  ownList(): OwnList {
    const { ambientOwnStyles, ownColorThemes } = this.get().appearance;
    return { styles: ambientOwnStyles ?? [], themes: ownColorThemes ?? [] };
  }

  /**
   * The shown first mate's list as last heard, kept as this computer's copy
   * for when it is out of reach. What this computer plays and wears gives way
   * only when that first mate's own copy held it and its list now lacks it,
   * so a switch to a first mate whose list lacks it keeps it for the switch
   * back (docs/view.md, "Your own styles and themes").
   */
  keepList(list: OwnList): void {
    // Before each first mate kept its own copy, the look's lists were the copy of the one a computer kept.
    const held = this.listStore.ownListCopy() ?? this.ownList();
    this.takeList(this.get().appearance, list, held);
  }

  /** The list this computer's own joined, with what it plays and wears following each rename. */
  joinedList(list: OwnList, renamed: OwnListJoined["renamed"]): void {
    const { ambientStyle, colorTheme, ...rest } = this.get().appearance;
    const style = renamedPick(ambientStyle, renamed.styles);
    const theme = renamedPick(colorTheme, renamed.themes);
    // The join drops nothing this computer sent, and a pick from another first mate's list stays the person's.
    this.takeList(
      {
        ...rest,
        ...(style === undefined ? {} : { ambientStyle: style }),
        ...(theme === undefined ? {} : { colorTheme: theme }),
      },
      list,
      NO_OWN_LIST,
    );
  }

  /**
   * Shows `list` with `appearance`'s picks, less each one `held` had and the
   * list lacks, then keeps the list as the shown first mate's copy. The copy
   * goes after the look: kept first, a stop between the two writes would
   * leave a pick that list dropped with no copy left that held it.
   */
  private takeList(appearance: Appearance, list: OwnList, held: OwnList): void {
    const now = this.get().appearance;
    const next = withList(appearance, list, held);
    const same =
      next.colorTheme === now.colorTheme &&
      next.ambientStyle === now.ambientStyle &&
      sameList(this.ownList(), list);
    if (!same && !this.save({ ...this.own(), appearance: next })) return;
    if (sameList(this.listStore.ownListCopy(), list)) return;
    try {
      this.listStore.keepOwnListCopy(list);
    } catch {
      // The next word from that first mate keeps it again.
    }
  }

  /**
   * Remove in Settings while this computer keeps its own list, facing a home
   * from before the shared list: gone from this look alone, and one it played
   * or wore gives way to the default or the theme's base, as before.
   */
  removeOwn(removal: OwnListRemoval): OwnList {
    const list = removeFromOwnList(this.ownList(), removal);
    this.keep({ ...this.own(), appearance: withList(this.get().appearance, list) });
    return list;
  }

  setLayout(layout: Layout): Layout {
    const kept = this.withSavedProjects(layout);
    this.keep({ ...this.own(), layout: kept });
    return kept;
  }

  /** The beside window's copy of a look its first mate just kept, which a failed write leaves in place. */
  followAppearance(appearance: Appearance): Appearance {
    const folded = foldAmbientPause(appearance);
    this.save({ ...this.own(), appearance: folded });
    return folded;
  }

  followLayout(layout: Layout): Layout {
    const kept = this.withSavedProjects(layout);
    this.save({ ...this.own(), layout: kept });
    return kept;
  }

  /** A layout without each panel's projects keeps the saved ones, as the home's own store does. */
  private withSavedProjects(layout: Layout): Layout {
    const saved = this.get().layout.panelProjects;
    return layout.panelProjects === undefined && saved
      ? { ...layout, panelProjects: saved }
      : layout;
  }

  /** The keys a person changed on this Mac while it controls another. */
  keymap(): SavedKeymapRead {
    // A look saved before presets kept no keys: Legacy, as every key was then.
    return readSavedKeymap(this.look?.keyboard, this.look ? "legacy" : NEW_PROFILE_PRESET);
  }

  /**
   * Kept with the look, but not pushed as it: the keys are not part of what
   * the window's look shows, and the window's installed map reads them
   * again itself after its own write (./keyboard.ts).
   */
  setKeymap(keymap: SavedKeymap): void {
    const look: OwnLook = { ...this.own(), keyboard: keymap };
    this.store.setLook(look);
    this.look = look;
  }

  private own(): OwnLook {
    const { appearance, layout } = this.get();
    return this.look?.keyboard === undefined
      ? { appearance, layout }
      : { appearance, layout, keyboard: this.look.keyboard };
  }

  private keep(look: OwnLook): void {
    this.store.setLook(look);
    this.look = look;
    this.tell();
  }

  /** Whether the look was written; unwritten, it is kept for this run alone. */
  private save(look: OwnLook): boolean {
    this.look = look;
    let written = true;
    try {
      this.store.setLook(look);
    } catch {
      // Kept for this run; the next one starts from the other Mac's again.
      written = false;
    }
    this.tell();
    return written;
  }

  private tell(): void {
    const value = this.get();
    this.emit(value);
    for (const listener of this.listeners) listener(value);
  }
}
