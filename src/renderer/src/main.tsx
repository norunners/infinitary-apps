import React from "react";
import { createRoot } from "react-dom/client";
import { followAmbientMusic } from "./ambient/ambient";
import { followCaretBlink } from "./app/caretBlink";
import { followColorTheme } from "./app/colorTheme";
import { followFonts } from "./app/fonts";
import { LanguageRoot } from "./app/LanguageRoot";
import { documentLanguage, followLanguage } from "./app/language";
import { hydratePreferences } from "./app/preferences";
import { countPresses } from "./app/presses";
import { useShellStore } from "./app/store";
import { followUnsentWords } from "./app/unsentWords";
import { registerDesignFixtures } from "./design/fixtures";
import { OverlayRoot } from "./overlay/OverlayRoot";
import { isCardOverlayPage } from "./overlay/overlayPage";
import { startPersonalPlugins } from "./personal/personalPlugins";
import { registerBuiltinPlugin, startGatedPanels } from "./plugins/builtin";
import { pluginHost } from "./plugins/host";
import { startPanelCommands } from "./plugins/panelCommands";
import { startPanelMounts } from "./plugins/panelMounts";
import "./design/styles.css";

const container = document.getElementById("root");
if (!container) throw new Error("Renderer root element missing");

// The captain's presses are counted before anything else listens, so a
// card pointed at knows whether a press began since (app/presses.ts).
countPresses();
// The text cursor blinks only for a while after the last key or press (app/caretBlink.ts).
followCaretBlink();

// The app's own UI is the first plugin (docs/ui-plugins.md); it registers
// before the first render so every registry is populated when read.
registerBuiltinPlugin(pluginHost);
// The card overlay's page draws the stack and the first mate's message box
// (docs/card-overlay.md): no panel, no music, nothing else of the window's own.
const overlay = isCardOverlayPage();
if (!overlay) startWindow();

function startWindow(): void {
  // The core's snapshot mounts the captain's own panels and the ones he
  // added through the same host, each drawn in a frame of its own.
  // The app's own panels that wait on a gate - Knowledge, in an alpha or
  // development build with knowledge to show (docs/knowledge.md) - take a
  // rail's place after the captain's own panels have theirs.
  startPersonalPlugins(pluginHost, undefined, () => startGatedPanels(pluginHost));
  // Every panel's commands join the window's keys and command search
  // (docs/keyboard.md, "A panel's commands"), as the panels come and go.
  startPanelCommands(pluginHost);
  // What the window did with each panel, for the core (docs/personal-panels.md, "Placed on the rail").
  startPanelMounts(pluginHost);
  // Off unless this window's own localStorage asks for it (design/fixtures):
  // the library gallery for the coherence check. No product path writes that key.
  registerDesignFixtures(pluginHost);
}

// The persisted theme and layout are read before the first paint, so the
// window opens the way the captain left it rather than correcting itself a
// frame later. A failed read has already fallen back to the defaults.
// The window's language is the one the captain chose, or the computer's own
// its preload marked on the document, read before anything is worded and
// followed after (docs/i18n.md, "The language choice"); only that language's
// words load (docs/i18n.md, "The catalog").
void Promise.all([hydratePreferences(), documentLanguage()]).then(async ([, computer]) => {
  // A language other than English loads its words before the first render.
  await followLanguage(
    computer,
    () => useShellStore.getState().language,
    (listener) =>
      useShellStore.subscribe((state, previous) => {
        if (state.language !== previous.language) void listener();
      }),
  );
  // The chosen fonts, set on the document before the first paint and
  // followed after (docs/fonts.md).
  followFonts(
    () => useShellStore.getState().fonts,
    (listener) =>
      useShellStore.subscribe((state, previous) => {
        if (state.fonts !== previous.fonts) listener();
      }),
  );
  // The chosen color theme over the base, laid on before the first paint
  // and followed after (docs/themes.md).
  followColorTheme(
    () => {
      const { theme, colorTheme, ownColorThemes } = useShellStore.getState();
      return { theme, colorTheme, own: ownColorThemes };
    },
    (listener) =>
      useShellStore.subscribe((state, previous) => {
        if (
          state.theme !== previous.theme ||
          state.colorTheme !== previous.colorTheme ||
          state.ownColorThemes !== previous.ownColorThemes
        )
          listener();
      }),
  );
  if (overlay) {
    createRoot(container).render(
      <React.StrictMode>
        <OverlayRoot />
      </React.StrictMode>,
    );
    return;
  }
  // The ambient music, while its switch is on (docs/ambient-music.md).
  followAmbientMusic();
  // Words not yet sent hold an app's restart onto its home's version (docs/view.md).
  followUnsentWords();
  createRoot(container).render(
    <React.StrictMode>
      <LanguageRoot />
    </React.StrictMode>,
  );
});
