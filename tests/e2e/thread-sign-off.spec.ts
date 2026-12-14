import { expect, test } from "@playwright/test";
import { DECLINE_LABEL } from "../../src/shared/cardLeave";
import type { TaskDetail } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { heroShot } from "./pictures";
import { promptInput } from "./prompt";
import {
  SETTLED_CAPTAIN_LINE,
  SETTLED_CARD_TITLE,
  SETTLED_CHOICES,
  SETTLED_CREWMATE_LINE,
  SETTLED_PROMPT_MARKER,
  SETTLED_REASON,
  threadSettled,
} from "./scenarios/threadSettled";
import {
  SIGN_OFF_CAPTAIN_LINE,
  SIGN_OFF_CARD_TITLE,
  SIGN_OFF_CREWMATE_LINE,
  SIGN_OFF_PROMPT_MARKER,
  threadSignOff,
} from "./scenarios/threadSignOff";
import {
  cardReply,
  closeEndedCard,
  endedLine,
  expectCardSeen,
  expectEndedCard,
  shownCard,
  shownEntry,
} from "./stack";

/**
 * Saying you are done under an answer closes it (INF-2845, the captain's
 * direction A: "the crewmate marks a reply that says you are done, in any
 * words, as closing"), and the card stays in front of the captain, ended,
 * until they close it (INF-5561: "even if it's considered a sign-off, the
 * card should not just disappear in front of me. it should show me the close
 * card button"). The test launches its own app, so it owns every
 * prerequisite. The real first mate turn, crewmate session, card thread and
 * window run; the mock provider supplies only the two models' words.
 */

async function askAndShow(launched: LaunchedApp, title: string) {
  const { page } = launched;
  await promptInput(page).fill(`${SIGN_OFF_PROMPT_MARKER} ${title}`);
  await promptInput(page).press("Enter");
  await expect(shownCard(page, SIGN_OFF_CARD_TITLE)).toBeVisible({ timeout: 30_000 });
  const card = (await page.evaluate(() => window.infinitary.cards.list())).find(
    (entry) => entry.title === SIGN_OFF_CARD_TITLE,
  );
  if (!card?.taskId) throw new Error("the answering card never reached the stack");
  // The card stays up, ended, only for a captain who had seen it; on a slow
  // Mac the crewmate's sign-off can land before the window records the
  // sighting.
  await expectCardSeen(page, SIGN_OFF_CARD_TITLE);
  const taskId = card.taskId;
  const detail = (): Promise<TaskDetail> =>
    page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
  return { card, taskId, detail };
}

test("a crewmate's signed-off line under its answer ends the card in front of the captain and closes the task as answered", async () => {
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [threadSignOff],
    userDataDir: scratchDir("infinitary-thread-sign-off-"),
  });
  const { page } = launched;
  try {
    const { card, detail } = await askAndShow(launched, "which plans stay clear");
    await page.screenshot({ path: test.info().outputPath("sign-off-before.png") });

    const box = cardReply(page).field;
    await box.click();
    await box.fill(SIGN_OFF_CAPTAIN_LINE);
    await cardReply(page).send.click();

    // The crewmate's mark ends the answer: the task closes answered, and the
    // card the captain was reading stays, ended, with one Close.
    await expect.poll(detail, { timeout: 30_000 }).toMatchObject({
      status: "done",
      closedReason: "answered",
    });
    await expectEndedCard(page, SIGN_OFF_CARD_TITLE);
    await page.screenshot({ path: test.info().outputPath("sign-off-after.png") });

    // The mark on the crewmate's interim line first was refused and wrote
    // nothing; only its signed-off line stands under the captain's.
    const thread = await page.evaluate((id) => window.infinitary.cards.thread(id), card.id);
    expect(thread.messages.map((line) => [line.who, line.text])).toEqual([
      ["captain", SIGN_OFF_CAPTAIN_LINE],
      ["crewmate", SIGN_OFF_CREWMATE_LINE],
    ]);
    await test.info().attach("signed-off-task", {
      body: JSON.stringify({ task: await detail(), thread: thread.messages }, null, 2),
      contentType: "application/json",
    });

    await closeEndedCard(page, SIGN_OFF_CARD_TITLE);
  } finally {
    await launched.close();
  }
});

/**
 * A decision the captain's reply settled ends its choices (#454: on 0.8.14
 * the author answered a decision card with a reply in its thread, and its
 * choices stayed pressable afterwards; the captain's pick on INF-11646:
 * "Marked settled by your reply, your words kept as its answer").
 */
test("a decision the captain's reply settled loses its choices, stays ended with the settled line, and closes its answer task", async () => {
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [threadSettled],
    userDataDir: scratchDir("infinitary-thread-settled-"),
  });
  const { page } = launched;
  try {
    await promptInput(page).fill(`${SETTLED_PROMPT_MARKER} the report's export format`);
    await promptInput(page).press("Enter");
    await expect(shownCard(page, SETTLED_CARD_TITLE)).toBeVisible({ timeout: 30_000 });
    const card = (await page.evaluate(() => window.infinitary.cards.list())).find(
      (entry) => entry.title === SETTLED_CARD_TITLE,
    );
    if (!card?.taskId) throw new Error("the decision never reached the stack");
    const taskId = card.taskId;
    const detail = (): Promise<TaskDetail> =>
      page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
    const thread = () => page.evaluate((id) => window.infinitary.cards.thread(id), card.id);
    const choice = (label: string) =>
      shownCard(page, SETTLED_CARD_TITLE).getByRole("button", { name: label, exact: true });
    for (const label of [...SETTLED_CHOICES, DECLINE_LABEL])
      await expect(choice(label)).toBeVisible();
    await expectCardSeen(page, SETTLED_CARD_TITLE);

    const box = cardReply(page).field;
    await box.click();
    await box.fill(SETTLED_CAPTAIN_LINE);
    await cardReply(page).send.click();

    await expect
      .poll(
        async () => (await thread()).messages.some((line) => line.text === SETTLED_CREWMATE_LINE),
        {
          timeout: 30_000,
        },
      )
      .toBe(true);
    // The mark ends the card in front of the captain: no choice is left to
    // press, one Close stays, and the thread's app line says their reply
    // settled it, with the reason the crewmate gave.
    await expectEndedCard(page, SETTLED_CARD_TITLE);
    await expect(endedLine(page)).toContainText(SETTLED_REASON);
    await page.screenshot({ path: test.info().outputPath("evidence", "settled-after-answer.png") });
    const ended = (await page.evaluate(() => window.infinitary.cards.list())).find(
      (entry) => entry.id === card.id,
    );
    expect(ended?.actions).toEqual([]);
    for (const label of [...SETTLED_CHOICES, DECLINE_LABEL])
      await expect(choice(label)).toHaveCount(0);
    // The card did not continue, so its answer task closes as answered.
    await expect.poll(detail, { timeout: 30_000 }).toMatchObject({
      status: "done",
      closedReason: "answered",
    });
    // The mark on the interim line was refused and wrote nothing.
    expect((await thread()).messages.map((line) => [line.who, line.text])).toEqual([
      ["captain", SETTLED_CAPTAIN_LINE],
      ["crewmate", SETTLED_CREWMATE_LINE],
    ]);
    // The release note's hero pair, taken from this After view; copied into
    // release-notes/pictures from the run's output.
    if (test.info().repeatEachIndex === 0) {
      await heroShot(launched.app, page, {
        region: shownEntry(page),
        name: "reply-settles-a-decision",
        dir: test.info().outputPath("evidence"),
      });
    }
    await test.info().attach("settled-task", {
      body: JSON.stringify(
        { task: await detail(), card: ended, thread: (await thread()).messages },
        null,
        2,
      ),
      contentType: "application/json",
    });

    await closeEndedCard(page, SETTLED_CARD_TITLE);
  } finally {
    await launched.close();
  }
});
