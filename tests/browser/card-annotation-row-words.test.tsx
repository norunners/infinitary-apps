import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import {
  ANNOTATE,
  NOTE_COMMENT_LABEL,
  noteLabel,
  POINT_AT,
  pointedAtLines,
} from "../../src/shared/cardNotes";
import { withNoteWhere } from "../../src/shared/cardNoteWhere";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { bodyDrawn, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

const TITLE = "Rerun the failed browser tests";
const BODY =
  "<h3>Last run</h3>" +
  "<table><thead><tr><th>Check</th><th>Runner</th><th>Result</th></tr></thead>" +
  "<tbody><tr><td>Unit tests</td><td>Mac</td><td>Passed</td></tr>" +
  "<tr><td>Browser tests</td><td>Linux</td><td>Failed</td></tr></tbody></table>";
const ROW_WORDS = "Browser tests · Linux · Failed";
const COMMENT = "Which Linux runner was it";

/**
 * Intent: a note on a whole table row names the row by its cells' words, each
 * cell apart, never run together as the row's own text reads them
 * ("Browser testsLinuxFailed"): in the note editor, in the thread's note row,
 * and in the Pointed at line its author reads, where the host still finds the
 * row's place under its heading from the words the frame sent.
 */
test("a note on a table row names the row's cells apart in the editor, the thread and the author's line", async () => {
  await openSize();
  await openWindow(
    fakeBridge(
      await seededHome({
        title: TITLE,
        body: BODY,
        actions: [
          { id: "rerun", label: "Rerun them", default: true },
          { id: "later", label: "Not now", declines: true },
        ],
      }),
    ),
  );
  await bodyDrawn(TITLE);
  await stageAtRest();
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  const point = page.getByRole("button", { name: POINT_AT, exact: true });
  const comment = page.getByRole("textbox", { name: NOTE_COMMENT_LABEL });

  await userEvent.click(point);
  await commands.clickWordsInFrame(
    `${TITLE} body`,
    "tbody tr:nth-child(2) td:nth-child(2)",
    "Linux",
  );
  const editor = page.getByRole("dialog", { name: `${ANNOTATE} table row`, exact: true });
  await expect.element(editor.getByText(ROW_WORDS, { exact: true })).toBeVisible();
  await userEvent.fill(comment, COMMENT);
  await userEvent.keyboard("{Enter}");
  await expect.element(comment).not.toBeInTheDocument();

  const anchor = page.getByRole("button", {
    name: noteLabel({ kind: "table row", excerpt: ROW_WORDS }),
    exact: true,
  });
  await expect.element(anchor).toBeVisible();

  const queued = Object.values(useShellStore.getState().replyNotes).flat();
  expect(queued.map((note) => note.excerpt)).toEqual([ROW_WORDS]);
  expect(pointedAtLines(withNoteWhere({ body: BODY, author: "firstmate" }, queued))).toEqual([
    "Pointed at:",
    `- table row "${ROW_WORDS}", body line 1, under heading "Last run", the captain wrote: "${COMMENT}"`,
  ]);
});
