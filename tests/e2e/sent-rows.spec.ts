import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { attachmentPath, initAttachmentsDir } from "../../src/core/attachments";
import { attachmentsOf } from "../../src/core/storage/cardThreadRows";
import { openDatabase } from "../../src/core/storage/db";
import { PICTURE_ONLY_WORDS } from "../../src/renderer/src/app/lastTurnWords";
import * as m from "../../src/shared/i18n/messages.generated";
import { crewmateView, sentBy } from "./crewmateTab";
import {
  askFirstmate,
  bubbleWords,
  conversation,
  conversationYou,
  mateBubble,
  yourBubble,
} from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { type Scenario, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { encodePng } from "./pictureFixtures";
import { regionShot } from "./pictures";
import { PASTE_PICTURE_PNG_BASE64, pastePictures, promptInput } from "./prompt";
import { taskKey } from "./rails";
import {
  BACKLOG_ASK,
  BACKLOG_CARD_TITLE,
  conversationRounds,
} from "./scenarios/conversationRounds";
import { cardReply, cardThread, noteDone, shownCard, shownEntry } from "./stack";
import { runFromSearch } from "./windowKeys";

/**
 * What the captain sent, drawn where they sent it (INF-7521's approved plan,
 * parts 2 and 3; docs/composer.md, "Pictures you sent" and "Files you
 * sent"): each picture small and opened in the viewer, a long paste as a
 * row with its size, never the preview the first mate reads (the captain:
 * "there's no need to show the user what we told first mate behind the
 * scenes"). Each test drives the real message box or card field and reads
 * the real conversation, thread and past card; pictures of each land in
 * INFINITARY_SENT_ROWS_EVIDENCE when it is set.
 */

const evidence = process.env.INFINITARY_SENT_ROWS_EVIDENCE;
const shoot = async (region: Locator, name: string) =>
  regionShot(region, evidence ? join(evidence, name) : test.info().outputPath(name));

/** A build log as a person pastes one: 160 lines, about 11 KB. */
const LOG = Array.from(
  { length: 160 },
  (_, i) =>
    `2026-11-30T12:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z ` +
    `[build] step ${i + 1}/160 compiling src/renderer/module-${i}.tsx ok`,
).join("\n");
const LOG_LINE = "[build] step 1/160 compiling src/renderer/module-0.tsx ok";

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

async function pasteText(field: Locator, text: string): Promise<void> {
  await field.evaluate((input, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    input.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, text);
}

function viewer(page: Page): Locator {
  return page.getByRole("dialog", { name: m.sentPicturesViewerTitle() });
}

/** A sent row's picture, read in full from its kept copy. */
async function expectDrawn(picture: Locator, name: string): Promise<void> {
  await expect(picture).toHaveAccessibleName(name);
  await expect(picture.locator("img")).toHaveAttribute("src", /^data:image\/png;base64,/);
}

function providerHeard(app: LaunchedApp, words: string): number {
  return (app.mockProvider?.requestBodies() ?? []).filter((body) => body.includes(words)).length;
}

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("the conversation draws a sent picture small, a picture alone without the strip's cue, and a paste as a row", async ({}) => {
  launched = await launchApp({ withMockProvider: true });
  const { app, page } = launched;
  // The conversation adds a time row wherever the minute changes, and the three
  // sends below sometimes cross one; the launcher cannot pin the clock. At 900 px
  // that row pushes the conversation past the card's body, so this height leaves
  // room for it and the whole-conversation picture fits either way.
  await resizeWindow(app, page, { width: 1280, height: 1000 });
  const input = promptInput(page);
  await expect(input).toBeEnabled({ timeout: 30_000 });

  const withWords = "the header overlaps the tabs, see this";
  await pastePictures(input, [{ name: "header.png" }]);
  await askFirstmate(page, withWords);

  await test.step("a picture sent alone keeps the strip's cue", async () => {
    await pastePictures(input, [{ name: "only.png" }]);
    await askFirstmate(page, "");
    await expect(bubbleWords(yourBubble(page))).toHaveText(PICTURE_ONLY_WORDS);
    await shoot(page.locator("[data-last-turn]"), "mac-strip-picture-only.png");
  });

  const question = "why does the build stop here?";
  await test.step("a long paste shows on the strip as the typed words alone", async () => {
    await input.fill(question);
    await pasteText(input, LOG);
    await expect(page.locator("[data-voice-input-paste]")).toHaveCount(1);
    await askFirstmate(page, question);
    await expect(bubbleWords(yourBubble(page))).toHaveText(question);
    await expect(page.locator("[data-last-turn]")).not.toContainText(LOG_LINE);
    // The first mate still reads the paste's preview.
    expect(providerHeard(launched as LaunchedApp, LOG_LINE)).toBeGreaterThan(0);
    await shoot(page.locator("[data-last-turn]"), "mac-strip-paste.png");
  });

  await test.step("the conversation draws each message's rows", async () => {
    await mateBubble(page).click();
    await expect(conversation(page)).toBeVisible();
    const yours = conversationYou(page);
    await expect(yours).toHaveCount(3);
    await expect(yours.nth(0)).toContainText(withWords);
    await expectDrawn(yours.nth(0).locator('[data-sent-picture="1"]'), "header.png");
    await expect(yours.nth(0)).not.toContainText("attached");
    // A picture alone: its row and nothing else.
    await expectDrawn(yours.nth(1).locator('[data-sent-picture="1"]'), "only.png");
    await expect(yours.nth(1)).not.toContainText(PICTURE_ONLY_WORDS);
    await expect(yours.nth(2)).toContainText(question);
    await expect(yours.nth(2).locator('[data-sent-file="1"]')).toBeVisible();
    await expect(yours.nth(2)).not.toContainText(LOG_LINE);
    await expect(conversation(page)).not.toContainText(LOG_LINE);
    await shoot(conversation(page), "mac-conversation-rows.png");
  });

  await test.step("a press opens the picture in the viewer, and Esc returns to it", async () => {
    const picture = conversationYou(page).nth(0).locator('[data-sent-picture="1"]');
    await picture.click();
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page).locator("[data-picture-image]")).toHaveAttribute(
      "src",
      /^data:image\/png;base64,/,
    );
    await shoot(viewer(page), "mac-conversation-viewer.png");
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);
    await expect(picture).toBeFocused();
  });
});

/** Two pictures unlike each other, so the viewer's page shows which one it is on. */
const RED = encodePng(24, 16, () => [210, 60, 50]);
const BLUE = encodePng(16, 24, () => [40, 90, 210]);

async function pasteTwo(field: Locator): Promise<void> {
  await field.evaluate(
    (input, { red, blue }) => {
      const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([bytes(red)], "red.png", { type: "image/png" }));
      clipboardData.items.add(new File([bytes(blue)], "blue.png", { type: "image/png" }));
      input.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    },
    { red: RED.toString("base64"), blue: BLUE.toString("base64") },
  );
}

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("a reply under a card shows its pictures small, opens and pages them by keys, and a gone copy draws dashed", async ({}) => {
  launched = await launchApp({ withMockProvider: true, scenarios: [conversationRounds] });
  const { app, page, userDataDir, homeDir } = launched;
  await resizeWindow(app, page, { width: 1280, height: 900 });
  await expect(promptInput(page)).toBeEnabled({ timeout: 30_000 });
  await askFirstmate(page, BACKLOG_ASK);
  await expect(shownCard(page, BACKLOG_CARD_TITLE)).toBeVisible({ timeout: 30_000 });
  const cardId = (await page.evaluate(() => window.infinitary.cards.list())).find(
    (card) => card.title === BACKLOG_CARD_TITLE,
  )?.id as string;
  const words = "make the bars these two colors";
  const reply = cardReply(page);
  await reply.field.fill(words);
  await pasteTwo(reply.field);
  await expect(reply.pictures).toHaveCount(2);
  await reply.send.click();

  const line = () => cardThread(page, cardId).locator('[data-thread-message="captain"]').last();
  await test.step("the thread line shows the words and two thumbnails, not a picture line", async () => {
    await expect(line()).toContainText(words);
    await expect(line()).not.toContainText("attached");
    await expectDrawn(line().locator('[data-sent-picture="1"]'), "red.png");
    await expectDrawn(line().locator('[data-sent-picture="2"]'), "blue.png");
    await shoot(line(), "mac-thread-rows.png");
  });

  await test.step("a press opens the first, Right shows the second, Esc returns; Tab and Enter open it too", async () => {
    const first = line().locator('[data-sent-picture="1"]');
    await first.click();
    const shown = viewer(page).locator("[data-picture-image]");
    await expect(shown).toHaveAttribute("src", `data:image/png;base64,${RED.toString("base64")}`);
    await page.keyboard.press("ArrowRight");
    await expect(shown).toHaveAttribute("src", `data:image/png;base64,${BLUE.toString("base64")}`);
    await shoot(viewer(page), "mac-thread-viewer-second.png");
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);
    await expect(first).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(line().locator('[data-sent-picture="2"]')).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(shown).toHaveAttribute("src", `data:image/png;base64,${BLUE.toString("base64")}`);
    await page.keyboard.press("Escape");
  });

  await launched.close();
  launched = undefined;
  // The second picture's kept copy goes, as a person clearing the app's folder would remove it.
  initAttachmentsDir(join(userDataDir, "attachments"));
  const db = openDatabase(userDataDir);
  try {
    const row = db
      .prepare(
        "SELECT attachments_json FROM card_messages WHERE card_id = ? AND who = 'captain' ORDER BY id DESC LIMIT 1",
      )
      .get(cardId) as { attachments_json: string | null };
    const second = attachmentsOf({ attachments_json: row.attachments_json })[1];
    if (!second) throw new Error("The reply kept no second picture");
    rmSync(attachmentPath(second));
  } finally {
    db.close();
  }

  launched = await launchApp({
    withMockProvider: true,
    scenarios: [conversationRounds],
    userDataDir,
    homeDir,
  });
  const again = launched.page;
  await resizeWindow(launched.app, again, { width: 1280, height: 900 });
  await expect(shownCard(again, BACKLOG_CARD_TITLE)).toBeVisible({ timeout: 30_000 });
  await test.step("the first still draws, the second as a dashed tile saying its copy is gone", async () => {
    const reopened = cardThread(again, cardId).locator('[data-thread-message="captain"]').last();
    await expectDrawn(reopened.locator('[data-sent-picture="1"]'), "red.png");
    const gone = reopened.locator("[data-sent-picture-gone]");
    await expect(gone).toHaveCount(1);
    await expect(gone).toContainText("blue.png");
    await expect(gone).toContainText(m.sentPictureGone());
    await shoot(reopened, "mac-thread-gone.png");
  });
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("a picture and a paste sent with Got it on a note show on its past card and in the conversation", async ({}) => {
  launched = await launchApp({ withMockProvider: true, scenarios: [conversationRounds] });
  const { app, page } = launched;
  await resizeWindow(app, page, { width: 1280, height: 900 });
  await expect(promptInput(page)).toBeEnabled({ timeout: 30_000 });
  await askFirstmate(page, BACKLOG_ASK);
  await expect(shownCard(page, BACKLOG_CARD_TITLE)).toBeVisible({ timeout: 30_000 });
  const card = (await page.evaluate(() => window.infinitary.cards.list())).find(
    (each) => each.title === BACKLOG_CARD_TITLE,
  );
  const reply = cardReply(page);
  await pastePictures(reply.field, [{ name: "chart.png" }]);
  await pasteText(reply.field, LOG);
  await expect(reply.pictures).toHaveCount(1);
  await noteDone(page).click();
  await expect(shownCard(page, BACKLOG_CARD_TITLE)).toHaveCount(0);

  await page.evaluate((id) => window.infinitary.cards.showPast(id), card?.id as string);
  const past = shownEntry(page).locator(`[data-past-card="${card?.id}"]`);
  await test.step("the past card draws the picture small and the paste as a sized row", async () => {
    await expect(past).toBeVisible();
    await expectDrawn(shownEntry(page).locator('[data-sent-picture="1"]'), "chart.png");
    await expect(shownEntry(page).locator('[data-sent-file="1"]')).toBeVisible();
    await expect(shownEntry(page)).not.toContainText(LOG_LINE);
    await expect(shownEntry(page)).not.toContainText(
      m.cardPastPictures({ count: 1, names: "chart.png" }),
    );
    await shoot(shownEntry(page), "mac-past-card.png");
    await shownEntry(page).locator('[data-sent-picture="1"]').click();
    await expect(viewer(page)).toBeVisible();
    await page.keyboard.press("Escape");
  });

  await test.step("the conversation draws the picture and the paste row under the card", async () => {
    await mateBubble(page).click();
    // Got it on a note sends the field's contents as a line under the card, apart from the choice.
    const line = conversation(page).locator('[data-conversation-round][data-kind="reply"]').last();
    await expectDrawn(line.locator('[data-sent-picture="1"]'), "chart.png");
    await expect(line.locator('[data-sent-file="1"]')).toBeVisible();
    await expect(conversation(page)).not.toContainText(LOG_LINE);
    await shoot(conversation(page), "mac-conversation-card-line.png");
  });
});

/** A crewmate's card the captain replies under, for the Crewmate tab's sent line. */
const CREW_ASK = "tidy the release notes for the sent rows journey";
const CREW_CARD_TITLE = "The release notes are tidied";
const crewCard: Scenario = () => (request) => {
  if (request.isFirstmate || !request.wantsStream || !request.body.includes(CREW_ASK))
    return undefined;
  if (request.hasToolResults) return { text: "done" };
  return {
    calls: [
      {
        name: "emit_card",
        args: {
          title: CREW_CARD_TITLE,
          body: "<p>I grouped the notes by area and cut two repeats.</p>",
          actions: [
            { id: "keep", label: "Keep it", default: true },
            { id: "undo", label: "Undo it" },
          ],
        },
      },
    ],
  };
};

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("a reply under a crewmate's card shows its words, picture and paste row in the thread and the Crewmate tab", async ({}) => {
  launched = await launchApp({ withMockProvider: true, scenarios: [crewCard] });
  const { app, page } = launched;
  await resizeWindow(app, page, { width: 1280, height: 900 });
  await expect(promptInput(page)).toBeEnabled({ timeout: 30_000 });
  await promptInput(page).fill(`${SPAWN_PROMPT_MARKER} ${CREW_ASK}`);
  await promptInput(page).press("Enter");
  await expect(shownCard(page, CREW_CARD_TITLE)).toBeVisible({ timeout: 60_000 });
  const card = (await page.evaluate(() => window.infinitary.cards.list())).find(
    (each) => each.title === CREW_CARD_TITLE,
  );
  const words = "keep the security notes first";
  const reply = cardReply(page);
  await reply.field.fill(words);
  await pastePictures(reply.field, [{ name: "order.png" }]);
  await pasteText(reply.field, LOG);
  await reply.send.click();

  await test.step("the thread line shows the words, the picture and the paste row", async () => {
    const line = cardThread(page, card?.id as string)
      .locator('[data-thread-message="captain"]')
      .last();
    await expect(line).toContainText(words);
    await expectDrawn(line.locator('[data-sent-picture="1"]'), "order.png");
    await expect(line.locator('[data-sent-file="1"]')).toBeVisible();
    await expect(line).not.toContainText(LOG_LINE);
    await shoot(line, "mac-crew-thread-line.png");
  });

  await test.step("the Crewmate tab's sent line shows the same, and its picture opens the viewer", async () => {
    const key = await taskKey(page, CREW_ASK);
    const id = await page.evaluate(
      async (wanted) =>
        (await window.infinitary.tasks.board()).tasks.find((t) => t.key === wanted)?.id,
      key,
    );
    await expect(shownCard(page, CREW_CARD_TITLE)).toBeVisible();
    await runFromSearch(app, page, "cards.show-crewmate");
    const view = crewmateView(page, id as string);
    const sent = sentBy(view, "captain").last();
    await expect(sent).toContainText(words, { timeout: 30_000 });
    await expectDrawn(sent.locator('[data-sent-picture="1"]'), "order.png");
    await expect(sent.locator('[data-sent-file="1"]')).toBeVisible();
    await expect(view).not.toContainText(LOG_LINE);
    await shoot(sent, "mac-crew-tab-line.png");
    await sent.locator('[data-sent-picture="1"]').click();
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page).locator("[data-picture-image]")).toHaveAttribute(
      "src",
      `data:image/png;base64,${PASTE_PICTURE_PNG_BASE64}`,
    );
    await page.keyboard.press("Escape");
  });
});
