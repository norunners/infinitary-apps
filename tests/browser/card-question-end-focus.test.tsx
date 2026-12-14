import type { CardAction } from "@shared/cards";
import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { GESTURE_FOCUS_FRAMES } from "../../src/renderer/src/plugins/frames/gestureFocusFrames";
import { fakeBridge } from "./bridge";
import { draftStandIn, seededHome, subscribed } from "./freshHome";
import { messageBoxLocator } from "./prompt";
import { answerStack, bodyDrawn, inCardBody, inShown, shownEntry, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

// Intent: Enter past a card's last question puts focus on its default button only when the
// person pressed it in the card's body. The body's bridge reports that step with a `questioned`
// message that answers no request of the window's, and a card's own script can post the same
// message with its document's id, which it can learn from the host's own messages. The window
// takes it only from a frame that holds focus (docs/live-prototype-security.md, "A script cannot
// take focus from the main message"), so a script cannot move the person's next Enter onto a
// button that merges or discards.
// Fixture: a first mate card asking one question, with a default button.

const CARD_ID = "card-question-end";
const TITLE = "Choose where the survey starts";
const ACTIONS: CardAction[] = [
  { id: "go", label: "Start the survey", default: true },
  { id: "later", label: "Not now" },
];
const BODY = `
  <fieldset><legend>Which harbour?</legend>
    <label><input type="radio" name="harbour" value="north"> <span id="north-words">North Basin</span></label>
    <label><input type="radio" name="harbour" value="south"> South Basin</label>
  </fieldset>`;

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const onDefaultButton = () =>
  document.activeElement instanceof HTMLButtonElement &&
  document.activeElement.hasAttribute("data-card-action-default") &&
  document.activeElement.textContent?.includes("Start the survey") === true;

test("only the person's own Enter past a card's last question moves focus onto its default button", async () => {
  const home = subscribed(
    await seededHome({ cardId: CARD_ID, title: TITLE, body: BODY, actions: ACTIONS }),
  );
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  const saved = home["inf:cards:drafts"];
  bridge.answer("inf:cards:draft", draftStandIn(Array.isArray(saved) ? saved : []).change);
  await openSize();
  await openWindow(bridge);
  const frame = await bodyDrawn(TITLE);
  await stageAtRest();

  // What the body's frame posts to the window: its bridge version and document id, and each
  // `questioned` end the window has heard, read in the same dispatch the window's own handler takes.
  const heard: { fm: unknown; document: string } = { fm: undefined, document: "" };
  let ends = 0;
  const listen = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data as { fm?: unknown; type?: unknown; document?: unknown; end?: unknown };
    if (typeof data?.document !== "string") return;
    heard.fm = data.fm;
    heard.document = data.document;
    if (data?.type === "questioned" && data.end === true) ends += 1;
  };
  window.addEventListener("message", listen);
  try {
    // The person's own Enter on the last question, in the body, goes on to the default button.
    await commands.clickWordsInFrame(`${TITLE} body`, "#north-words", "North Basin");
    await expect.poll(() => document.activeElement === frame).toBe(true);
    await userEvent.keyboard("{Enter}");
    await expect.poll(onDefaultButton).toBe(true);
    expect(ends).toBe(1);
    expect(heard.document).not.toBe("");

    // The same message from the body's script, while focus rests outside its frame, moves nothing.
    const places: [string, () => Promise<HTMLElement>][] = [
      [
        "the main message",
        async () => {
          await userEvent.click(messageBoxLocator());
          return messageBoxLocator().element() as HTMLElement;
        },
      ],
      [
        "the card's reply field",
        async () => {
          const reply = inShown(`[data-card-reply="${CARD_ID}"] textarea`);
          await userEvent.click(page.elementLocator(reply));
          return reply;
        },
      ],
      [
        "the card at rest",
        async () => {
          const entry = shownEntry();
          if (!entry) throw new Error("The stage shows no card");
          entry.focus();
          return entry;
        },
      ],
    ];
    for (const [where, focus] of places) {
      const target = await focus();
      await expect
        .poll(() => document.activeElement, { message: `focus in ${where}` })
        .toBe(target);
      const before = ends;
      await inCardBody(
        TITLE,
        (forged) => window.parent.postMessage({ ...forged, type: "questioned", end: true }, "*"),
        heard,
      );
      await expect.poll(() => ends, { message: where }).toBe(before + 1);
      // The window waits this many frames for a gesture's frame to take focus.
      for (let frames = 0; frames <= GESTURE_FOCUS_FRAMES; frames++) await nextFrame();
      expect(document.activeElement, `${where} after the script's end`).toBe(target);
    }
  } finally {
    window.removeEventListener("message", listen);
  }
});
