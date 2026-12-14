import { expect, test } from "vitest";
import { commands, page } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { bodyDrawn, inCardBody, inShown, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * Issue #482: a decision card's draft starter, reopened as a past card, still
 * looked pressable but neither filled the message box nor said why. A past
 * card's starter starts the captain's message as a live card's does, since
 * talking to the first mate is how a person acts on a past card (design
 * skill, "Past card"), and a body button the past card disables reads as its
 * disabled footer buttons do.
 */

const ID = "past-draft-starter";
const TITLE = "Answered card with a feedback starter";
const WORDS = "Feedback on this plan:";
const BODY = `<p>Which plan should the crew build?</p>
<p><button type="button" data-inf-action="approve">Approve and build</button></p>
<p><button type="button" data-inf-draft="${WORDS}">Write feedback</button></p>`;

test("a past card's draft starter fills the message box and its disabled buttons look disabled", async () => {
  const home = subscribed(await seededHome({ id: ID, title: TITLE, body: BODY }));
  await openSize();
  await openWindow(fakeBridge(home));
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openPastCard(ID);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  await stageAtRest();
  await bodyDrawn(TITLE);

  // The body's action button is disabled on a past card and dims as the
  // footer's unchosen button does.
  const footer = getComputedStyle(inShown('[data-past-action="later"]'));
  await expect
    .poll(() =>
      inCardBody(TITLE, () => {
        const button = document.querySelector<HTMLButtonElement>("button[data-inf-action]");
        if (!button) throw new Error("The body drew no action button");
        const style = getComputedStyle(button);
        return {
          disabled: button.disabled,
          color: style.color,
          border: style.borderTopColor,
          cursor: style.cursor,
        };
      }),
    )
    .toEqual({
      disabled: true,
      color: footer.color,
      border: footer.borderTopColor,
      cursor: "default",
    });

  // The captain's own click on the starter puts its words in the message box.
  expect(messageBox()?.value).toBe("");
  await commands.clickWordsInFrame(`${TITLE} body`, "button[data-inf-draft]", "Write feedback");
  await expect.poll(() => messageBox()?.value).toBe(WORDS);
});
