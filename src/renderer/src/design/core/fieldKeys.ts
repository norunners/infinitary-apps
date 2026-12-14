import type { KeyPress } from "@shared/keyboard";
import type React from "react";
import { keyPress } from "./composing";

/**
 * Which field heard the key: a one-line `Input` or a many-line `TextArea`
 * (docs/personal-panels.md, "Fields that send").
 */
export type SendField = "line" | "lines";

/**
 * What a keydown does in a field that sends:
 * - `send` calls the field's `onSend` and keeps the key from the field;
 * - `swallow` keeps the key from the field and sends nothing;
 * - `pass` leaves the key to the field and the page.
 *
 * ⌘Enter and Ctrl+Enter send from either field, on every system, as they do
 * from the message box (`enterAction` in `composerKeys.ts`); a one-line field
 * also sends on Enter with neither Shift nor Option held. An input method's
 * Enter confirms its candidate and is left to it. A held key sends once: its
 * repeats send nothing and are kept from the field, so a held ⌘Enter never
 * sends again into the field that a send emptied.
 */
export function sendKeyAction(press: KeyPress, field: SendField): "send" | "swallow" | "pass" {
  if (press.key !== "Enter" || press.composing) return "pass";
  const sends = press.meta || press.ctrl || (field === "line" && !press.shift && !press.alt);
  if (!sends) return "pass";
  return press.repeat ? "swallow" : "send";
}

/**
 * The keydown handler both fields share: the caller's own `onKeyDown` runs
 * first, and a key it prevented is its own.
 */
export function sendOnKey<T extends HTMLElement>(
  field: SendField,
  onSend: (() => void) | undefined,
  onKeyDown: React.KeyboardEventHandler<T> | undefined,
): React.KeyboardEventHandler<T> | undefined {
  if (!onSend) return onKeyDown;
  return (event) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    const action = sendKeyAction(keyPress(event), field);
    if (action === "pass") return;
    event.preventDefault();
    if (action === "send") onSend();
  };
}
