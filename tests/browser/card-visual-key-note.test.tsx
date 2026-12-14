import { NOTE_COMMENT_LABEL } from "@shared/cardNotes";
import type { TaskBoard } from "@shared/tasks";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { command, findWords, selected, toBodyMatch, vimWindow } from "./cardVisual";
import { inCardBody } from "./stack";

const TITLE = "Status: the conversation view";

/**
 * The captain's report: with the task key a status note names selected by
 * keys, Enter opened no note and nothing happened. The body links a known
 * key as two links, and the frame refused every selection inside a link,
 * so neither the Annotate offer nor Enter had words to note.
 */
test("Enter opens the note popover on a selected task key the body links", async () => {
  const { bridge, frame, home } = await vimWindow(TITLE, { title: TITLE });
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  const key = (home["inf:tasks:board"] as TaskBoard).tasks[0]?.key;
  if (!key) throw new Error("The seeded home's board lists no task");
  await expect
    .poll(() => inCardBody(TITLE, () => document.querySelector("[data-inf-key]")?.textContent))
    .toBe(key);

  await findWords(key);
  await toBodyMatch(TITLE);
  frame.focus();
  command(bridge, "cards.select-words");
  await expect.poll(() => selected(TITLE)).toBe(key);
  // The Copy and Annotate offer follows the selection.
  await expect.poll(() => useShellStore.getState().annotationOffer?.note.excerpt).toBe(key);

  await userEvent.keyboard("{Enter}");
  const comment = page.getByRole("textbox", { name: NOTE_COMMENT_LABEL });
  await expect.poll(() => document.activeElement === comment.element()).toBe(true);
  expect(useShellStore.getState().annotationPick).toMatchObject({
    keys: true,
    note: { kind: "text", excerpt: key },
  });
});
