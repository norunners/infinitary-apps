import { DEFAULT_SAVED_KEYMAP, type SavedKeymap, type SavedKeymapRead } from "@shared/keymap";
import { DEFAULT_SHELL_PREFERENCES, type ShellPreferences } from "@shared/preferences";
import type { PreferenceSource } from "./windowSize";

/** The window's look and keys, from whichever this app is now; a switch tells every follower. */
export class SwitchablePreferences implements PreferenceSource {
  private source: PreferenceSource | null = null;
  private detach: (() => void) | null = null;
  private readonly listeners = new Set<(value: ShellPreferences) => void>();

  use(source: PreferenceSource): void {
    this.detach?.();
    this.source = source;
    this.detach = source.subscribe((value) => this.tell(value));
    this.tell(source.get());
  }

  get(): ShellPreferences {
    return this.source?.get() ?? DEFAULT_SHELL_PREFERENCES;
  }

  subscribe(listener: (value: ShellPreferences) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  keymap(): SavedKeymapRead {
    return this.source?.keymap() ?? { saved: DEFAULT_SAVED_KEYMAP, unreadable: false };
  }

  setKeymap(keymap: SavedKeymap): void {
    if (!this.source) throw new Error("Infinitary has not started yet.");
    this.source.setKeymap(keymap);
  }

  private tell(value: ShellPreferences): void {
    for (const listener of this.listeners) listener(value);
  }
}
