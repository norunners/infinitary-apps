import type { SavedKeymap, SavedKeymapRead } from "@shared/keymap";
import type { ShellPreferences } from "@shared/preferences";
import type { PreferenceSource } from "./windowSize";

/**
 * One look for every first mate (docs/view.md, "Several first mates"): while
 * the window shows another first mate, its size, theme, own styles and themes
 * and keys stay this computer's own first mate's, and only whether the
 * captain's panels run is the shown one's, as that is its own switch.
 */
export class OwnLookOver implements PreferenceSource {
  constructor(
    private readonly own: PreferenceSource,
    private readonly shown: PreferenceSource,
  ) {}

  get(): ShellPreferences {
    return { ...this.own.get(), panels: this.shown.get().panels };
  }

  subscribe(listener: (value: ShellPreferences) => void): () => void {
    const tell = () => listener(this.get());
    const stopOwn = this.own.subscribe(tell);
    const stopShown = this.shown.subscribe(tell);
    return () => {
      stopOwn();
      stopShown();
    };
  }

  keymap(): SavedKeymapRead {
    return this.own.keymap();
  }

  setKeymap(keymap: SavedKeymap): void {
    this.own.setKeymap(keymap);
  }
}
