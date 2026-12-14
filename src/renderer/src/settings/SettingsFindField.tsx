import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { openCommandSearch } from "../app/shellCommands";
import { useShellStore } from "../app/store";
import { Input } from "../design";

/**
 * Opens the search with `words`, or, when it is open already and its own
 * field has not taken focus yet, adds them to the words it holds, so no key
 * typed between the first and the search's field is lost.
 */
function typeIntoSearch(words: string): void {
  const s = useShellStore.getState();
  if (!s.commandSearchOpen) openCommandSearch("settings", words);
  else if (s.commandSearchOnly === "settings")
    useShellStore.setState({ commandSearchWords: s.commandSearchWords + words });
}

/**
 * The search field over Settings' section list (docs/keyboard.md, "Lists and
 * Settings"): a door to command search on Settings' rows alone, as Find a
 * setting opens it. It is a Tab stop of its own before the list, and
 * reaching it opens nothing; typing opens the search with the words typed so
 * far, and a click, Enter or ↓ opens it empty. Escape there gives focus back
 * to this field.
 */
export function SettingsFindField() {
  // Only words an input method is still composing wait here; any other word opens the search.
  const [composing, setComposing] = useState("");
  const label = m.commandSettingsFind();
  return (
    <Input
      type="search"
      aria-label={label}
      placeholder={label}
      autoComplete="off"
      spellCheck={false}
      data-settings-find=""
      value={composing}
      onChange={(event) => {
        const words = event.currentTarget.value;
        if ((event.nativeEvent as InputEvent).isComposing) setComposing(words);
        else if (words !== "") typeIntoSearch(words);
      }}
      onCompositionEnd={(event) => {
        const words = event.currentTarget.value;
        setComposing("");
        if (words !== "") typeIntoSearch(words);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key !== "Enter" && event.key !== "ArrowDown") return;
        event.preventDefault();
        openCommandSearch("settings");
      }}
      onClick={() => openCommandSearch("settings")}
    />
  );
}
