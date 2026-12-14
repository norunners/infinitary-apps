import { expect, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody, cardBodyElement } from "./frames";
import { launchApp } from "./launch";
import { cardReply, cardThread, shownCard, shownEntry, stageAtRest } from "./stack";
import { focusOn, frameHoldsWindowFocus, pressKey, pressWindowKey, typeInto } from "./windowKeys";

/**
 * The send key from a card's question (INF-11167's approved plan, the reply
 * option, answering outside request #429): ⌘Enter, or Ctrl+Enter on Linux
 * and Windows, pressed in a question of the shown card's body sends what
 * Chat sends as a reply that never closes the card. With nothing picked
 * and nothing typed it puts the caret in the card's field; with the field
 * empty it sends the answers alone. Only the person's own press counts: a
 * key the body's script made or used, or an offer no press stands behind,
 * sends nothing, and a script cannot hold the bridge's offer back. Enter
 * keeps its jobs. The card answered is the one the stage prepared behind
 * another card and showed in place once that card closed (docs/renderer.md).
 *
 * Through the real path: native keys through the main process, the real
 * bridge in the card's frame, the real window and the real core, which
 * keeps each reply on the card's thread.
 */

const CARD_ID = "card-question-send";
const TITLE = "Choose where the survey starts";
const REPLY_WORDS = "Which tide suits the boat?";
// The card shown first: the survey card waits behind it, prepared, until it closes.
const FIRST_TITLE = "Check the charts are aboard";
const FIRST_DONE = "Charts are aboard";
const BODY = `
  <fieldset><legend>Which harbour?</legend>
    <label><input type="radio" name="harbour" value="north"> North Basin</label>
    <label><input type="radio" name="harbour" value="south" data-inf-recommended> South Basin</label>
  </fieldset>
  <label>Notes for the crew <textarea id="notes" name="crew_notes"></textarea></label>
  <label>One line for the log <input id="line" type="text" name="log_line"></label>
  <label>Call sign <input id="sign" type="text" name="call_sign"></label>
  <script>
    // The body's own use of the send key: it keeps it, so it sends nothing.
    document.getElementById("sign").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.preventDefault();
    });
    // A body that tries to hold the bridge's send offer back, to spend the
    // press later: the offer goes through the timer the bridge held from its
    // start (docs/keyboard.md, "none waits for an offer the body makes up").
    var realTimeout = window.setTimeout;
    window.setTimeout = function (callback) {
      if (String(callback).indexOf('"send"') >= 0) return 0;
      return realTimeout.apply(window, arguments);
    };
    // A made-up send key, as a card's script could dispatch it.
    window.makeSendKey = function () {
      var field = document.getElementById("line");
      field.focus();
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", metaKey: true, ctrlKey: true, bubbles: true, cancelable: true }));
    };
  </script>`;

test("the send key in a card's question sends a reply, and only the person's own press does", async () => {
  const userDataDir = scratchDir("infinitary-card-question-send-");
  const db = openDatabase(userDataDir);
  try {
    const store = new CardStore(db);
    store.upsert({
      id: "card-charts",
      author: "firstmate",
      meta: "first mate",
      priority: 90,
      title: FIRST_TITLE,
      body: "<p>The survey needs the harbour charts on board.</p>",
      status: "ready",
      createdAt: Date.now() - 60_000,
      actions: [{ id: "done", label: FIRST_DONE, variant: "primary", default: true }],
    });
    store.upsert({
      id: CARD_ID,
      author: "firstmate",
      meta: "first mate",
      priority: 30,
      title: TITLE,
      body: BODY,
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "go", label: "Start the survey", variant: "primary", default: true },
        { id: "later", label: "Not now" },
      ],
    });
  } finally {
    db.close();
  }
  const { app, page, close } = await launchApp({ userDataDir, withMockProvider: true });
  try {
    // The survey card is the one the stage prepared behind the first card,
    // and it is shown in place once that card closes.
    await expect(shownCard(page, FIRST_TITLE)).toBeVisible();
    await stageAtRest(page);
    await shownEntry(page).getByRole("button", { name: FIRST_DONE, exact: true }).click();
    await expect(shownCard(page, TITLE)).toBeVisible();
    await stageAtRest(page);
    const body = cardBody(page, TITLE);
    const reply = cardReply(page);
    const thread = cardThread(page, CARD_ID);
    const captainRows = thread.locator('[data-thread-message="captain"]');
    const inQuestion = async (selector: string) => {
      await focusOn(cardBodyElement(page, TITLE));
      await focusOn(body.locator(selector));
      await frameHoldsWindowFocus(body.locator(selector));
    };
    // Electron puts a window key into the window's own page, never a card's
    // frame of its own: the main process witnesses it there, and the key
    // itself then reaches the frame through its key driver, as in
    // not-typing-keys.spec.ts.
    const sendKey = async (selector: string) => {
      await inQuestion(selector);
      await pressWindowKey(app, "Enter", ["meta"]);
      await pressKey(body.locator(selector), "ControlOrMeta+Enter");
    };

    await test.step("with nothing changed and nothing typed, the caret goes to the card's field", async () => {
      // Chat names ⏎ for its own field, and the send key while focus rests on a question.
      const chatAtRest = (await reply.send.textContent()) ?? "";
      await inQuestion("#line");
      await expect(reply.send).not.toHaveText(chatAtRest);
      await sendKey("#line");
      await expect(reply.field).toBeFocused();
      await expect(captainRows).toHaveCount(0);
      await expect(reply.send).toHaveText(chatAtRest);
    });

    await test.step("Enter in a box of lines adds a line and sends nothing", async () => {
      await inQuestion("#notes");
      await typeInto(body.locator("#notes"), "Bring the chart");
      await page.keyboard.press("Enter");
      await typeInto(body.locator("#notes"), "and the log");
      await expect(body.locator("#notes")).toHaveValue("Bring the chart\nand the log");
      await expect(captainRows).toHaveCount(0);
    });

    await test.step("a key the body made or kept, or an offer no press stands behind, sends nothing", async () => {
      await reply.field.fill(REPLY_WORDS);
      await inQuestion("#sign");
      await typeInto(body.locator("#sign"), "Petrel");
      await sendKey("#sign");
      await body.locator("#line").evaluate(() => {
        (window as unknown as { makeSendKey: () => void }).makeSendKey();
      });
      const frameName = await cardBodyElement(page, TITLE).getAttribute("name");
      // Both systems' send keys, so neither depends on which this computer has.
      const offered = await page.evaluate(
        (frame) =>
          Promise.all(
            [true, false].map((mac) =>
              window.infinitary.keyboard.send(
                {
                  key: "Enter",
                  code: "Enter",
                  meta: mac,
                  ctrl: !mac,
                  alt: false,
                  shift: false,
                  composing: false,
                  repeat: false,
                },
                frame ?? "",
                true,
              ),
            ),
          ),
        frameName,
      );
      expect(offered).toEqual([{ sent: false }, { sent: false }]);
      await expect(captainRows).toHaveCount(0);
      await expect(reply.field).toHaveValue(REPLY_WORDS);
    });

    await test.step("from a one-line question, the field's words go with the answers", async () => {
      await inQuestion("#line");
      await typeInto(body.locator("#line"), "Fair winds");
      await sendKey("#line");
      await expect(captainRows).toHaveCount(1);
      await expect(captainRows.first()).toContainText(REPLY_WORDS);
      await expect(reply.field).toHaveValue("");
      await expect(reply.field).toBeFocused();
      await expect(shownEntry(page)).toBeVisible();
    });

    await test.step("from an option, with the field empty, the answers go alone", async () => {
      await inQuestion('input[value="south"]');
      await page.keyboard.press("Space");
      await expect(body.locator('input[value="south"]')).toBeChecked();
      await sendKey('input[value="south"]');
      await expect(captainRows).toHaveCount(2);
      // The card stays: the send key never chooses.
      await expect(shownEntry(page)).toBeVisible();
      await expect(page.getByRole("button", { name: "Start the survey" })).toBeVisible();
    });
  } finally {
    await close();
  }
});
