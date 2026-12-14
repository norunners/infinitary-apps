import type { CardAction } from "@shared/cards";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { bodyDrawn, inShown, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * Outside issue #1135: a refused press says why where it was pressed. The
 * card's body is long, so the buttons are pressed with the body scrolled to
 * its end; the refusal's line stands in the strip pinned above the buttons,
 * in view, where the top of the scrolled body is not. One window with the
 * first mate's card, in the dark theme a fresh home opens on; the refusal
 * reaches the window as Electron hands it a handler's rejection.
 */

const TITLE = "Ready to merge the receipt fix";
const MERGE = "Merge";
const ACTIONS: CardAction[] = [
  { id: "merge", label: MERGE },
  { id: "wait", label: "Wait" },
];
const BODY = Array.from(
  { length: 40 },
  (_, line) => `<p>Line ${line + 1} of what the change does for the upload receipt.</p>`,
).join("");
const REFUSAL = "The repository has an untracked file the merge would overwrite.";

test("a refused press shows its words in view beside the buttons with the body scrolled to its end", async () => {
  const bridge = fakeBridge(
    subscribed(await seededHome({ title: TITLE, body: BODY, actions: ACTIONS })),
  );
  bridge.answer("inf:cards:seen-update", { ok: true });
  bridge.answer("inf:cards:act", () =>
    Promise.reject(new Error(`Error invoking remote method 'inf:cards:act': Error: ${REFUSAL}`)),
  );
  await openSize();
  await openWindow(bridge);
  const merge = page
    .getByRole("region", { name: TITLE, exact: true })
    .getByRole("button", { name: MERGE, exact: true });
  await expect.element(merge).toBeVisible();
  await bodyDrawn(TITLE);
  await stageAtRest();
  const body = inShown("[data-card-body]");
  await expect.poll(() => body.scrollHeight > body.clientHeight).toBe(true);
  body.scrollTop = body.scrollHeight;
  await expect.poll(() => body.scrollTop).toBeGreaterThan(0);

  await userEvent.click(merge);
  const alert = page.getByRole("alert");
  await expect.element(alert).toHaveTextContent(REFUSAL);
  const line = alert.element();
  const { x, y, width, height } = line.getBoundingClientRect();
  expect(line.contains(document.elementFromPoint(x + width / 2, y + height / 2))).toBe(true);
  expect(body.contains(line)).toBe(false);
});
