import type { KeyPress } from "./keyboard";
import type { KeySystem } from "./platform";

/**
 * The key that sends a card's reply from one of its questions
 * (docs/keyboard.md, "Moving between a card's questions"): ⌘Enter on a Mac,
 * Ctrl+Enter elsewhere, the key the main message and a card's reply send
 * with. Shift and Alt make it another key, which sends nothing.
 */
export function isQuestionSendKey(press: KeyPress, system: KeySystem): boolean {
  return (
    press.key === "Enter" &&
    !press.alt &&
    !press.shift &&
    (system === "mac" ? press.meta && !press.ctrl : press.ctrl && !press.meta)
  );
}

/** That key as Chat names it beside its own ⏎, the way the main message's hint writes it. */
export function questionSendKeyLabel(system: KeySystem): string {
  // i18n-exempt: key names stay as the keyboard writes them (docs/i18n.md, "What stays English")
  return system === "mac" ? "⌘⏎" : "Ctrl+Enter";
}
