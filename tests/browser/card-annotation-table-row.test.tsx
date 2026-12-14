import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { NOTE_COMMENT_LABEL, POINT_AT } from "../../src/shared/cardNotes";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

const TITLE = "Rerun the failed browser tests";
const BODY =
  "<p>The browser tests failed on one runner and passed on the other.</p>" +
  "<table><thead><tr><th>Check</th><th>Runner</th><th>Result</th></tr></thead>" +
  "<tbody><tr><td>Unit tests</td><td>Mac</td><td>Passed</td></tr>" +
  "<tr><td>Browser tests</td><td>Linux</td><td>Failed</td></tr></tbody></table>" +
  "<ul><li>Rerun the browser tests on the Linux runner</li><li>Keep the unit tests as they are</li></ul>";

/** Where each row and each of its cells is drawn, and the bar a waiting note puts on the row. */
const readTable = () =>
  inCardBody(TITLE, () =>
    [...document.querySelectorAll("tr")].map((row) => {
      const first = row.firstElementChild;
      const bar = first && getComputedStyle(first, "::before");
      return {
        waiting: row.hasAttribute("data-inf-point-queued"),
        left: row.getBoundingClientRect().left,
        cells: [...row.children].map((cell) => {
          const { left, right } = cell.getBoundingClientRect();
          return { text: cell.textContent, left, right };
        }),
        bar:
          first && bar && bar.content !== "none"
            ? {
                left: first.getBoundingClientRect().left + Number.parseFloat(bar.left),
                width: Number.parseFloat(bar.width),
              }
            : null,
      };
    }),
  );

/**
 * Intent: issue #1099. A note waiting on a table row moved that row's cells one
 * column to the right, its first cell left empty and its last outside the table.
 * The row's cells stay in their columns, every other row's too, and the note's
 * 2 px bar draws in the body's 4 px inset where the row starts, as a waiting
 * paragraph's does where its line starts (docs/ios.md).
 */
test("a note waiting on a table row keeps every cell in its column and draws its bar where the row starts", async () => {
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
  const before = await readTable();
  expect(before.map((row) => row.cells.map((cell) => cell.text))).toEqual([
    ["Check", "Runner", "Result"],
    ["Unit tests", "Mac", "Passed"],
    ["Browser tests", "Linux", "Failed"],
  ]);
  expect(before.every((row) => !row.waiting && row.bar === null)).toBe(true);

  const point = page.getByRole("button", { name: POINT_AT, exact: true });
  const comment = page.getByRole("textbox", { name: NOTE_COMMENT_LABEL });
  await userEvent.click(point);
  await expect.element(point).toHaveAttribute("aria-pressed", "true");
  await commands.clickWordsInFrame(
    `${TITLE} body`,
    "tbody tr:nth-child(2) td:nth-child(2)",
    "Linux",
  );
  await expect.element(comment).toBeVisible();
  await userEvent.fill(comment, "Which Linux runner was it");
  await userEvent.keyboard("{Enter}");
  await expect.element(comment).not.toBeInTheDocument();
  await expect.poll(async () => (await readTable())[2]?.waiting).toBe(true);

  const after = await readTable();
  expect(after.map((row) => row.cells)).toEqual(before.map((row) => row.cells));
  const noted = after[2];
  if (!noted) throw new Error("the noted row is not drawn");
  expect(noted.bar).toEqual({ left: noted.left - 4, width: 2 });
  expect(after.filter((row) => row.bar !== null)).toHaveLength(1);
});
