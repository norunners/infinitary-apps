import * as m from "@shared/i18n/messages.generated";
import type { PanelCommand, ShellCommandId } from "@shared/keyboard";
import { keymapSnapshot, presetKeymap } from "@shared/keymap";
import { expect } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANNOTATION_TITLE } from "../fixtures/cardAnnotations";
import { type Answers, type FakeBridge, fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody, inShown, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * Picking words in a card by keys, Vim's visual mode (INF-9001's approved
 * plan; docs/keyboard.md, "Selecting words by keys"). The real window shows
 * the saved annotation example in its real sandboxed body and bridge; the
 * command arrives as main sends a resolved key, and every other key is a
 * trusted press into the focused body. Its first paragraph reads "A change
 * the queue sent back showed as a plain failed check."
 */

export const selected = (title = ANNOTATION_TITLE) =>
  inCardBody(title, () => window.getSelection()?.toString() ?? "");
export const caretDrawn = () =>
  inCardBody(ANNOTATION_TITLE, () => document.querySelector("[data-inf-visual-caret]") !== null);
export const cursorDrawn = (title = ANNOTATION_TITLE) =>
  inCardBody(title, () => document.querySelector("[data-inf-cursor]") !== null);
export const cursorChar = (title = ANNOTATION_TITLE) =>
  inCardBody(title, () => document.querySelector("[data-inf-cursor]")?.textContent ?? "");
export const strip = () => document.querySelector("[data-visual-keys]");

/** The seeded home's card titled `title` under the Vim keys; `input` is the seed's (`seededHome`). */
export async function vimWindow(
  title = ANNOTATION_TITLE,
  input?: unknown,
): Promise<{ bridge: FakeBridge; frame: HTMLIFrameElement; home: Answers }> {
  const home = await seededHome(input);
  const bridge = fakeBridge(home);
  const vim = { saved: presetKeymap("vim"), unreadable: false };
  bridge.answer("inf:keyboard:keymap", keymapSnapshot(vim, 1));
  // The window tells main its panels' commands and installs the keys main answers.
  bridge.answer("inf:keyboard:panels", (panels) =>
    keymapSnapshot(vim, 1, panels as PanelCommand[]),
  );
  await openSize();
  await openWindow(bridge);
  const frame = await bodyDrawn(title);
  await stageAtRest();
  return { bridge, frame, home };
}

export const command = (bridge: FakeBridge, id: ShellCommandId) =>
  bridge.push("inf:keyboard:command", { command: id });

/** Find in this card with `words`, Enter leaving the field for the card as Vim's / does. */
export async function findWords(words: string): Promise<void> {
  await userEvent.click(page.getByRole("button", { name: m.uiCardFind(), exact: true }));
  const field = page.getByRole("textbox", { name: m.uiCardFindField(), exact: true });
  await userEvent.fill(field, words);
  await expect.poll(() => inShown("[data-card-find-count]").textContent).not.toBe("");
}

/** Steps the find field's current match to the body's first, from the title's. */
export async function toBodyMatch(title = ANNOTATION_TITLE): Promise<void> {
  await expect
    .poll(() => inCardBody(title, () => CSS.highlights.get("inf-find-current")?.size))
    .toBe(1);
}
