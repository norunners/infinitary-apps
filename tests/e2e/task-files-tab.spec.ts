import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { downloadsFolderName } from "../../src/core/files/downloadsSave";
import { CARD_FILE_WORDS } from "../../src/renderer/src/cards/cardFileWords";
import * as m from "../../src/shared/i18n/messages.generated";
import { cardBody } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { recordCard, recordTab } from "./rails";
import { CARD_FILE_LETTER } from "./scenarios/cardFiles";
import {
  TASK_FILES_DEMO_CAPTION,
  TASK_FILES_FIRST_TITLE,
  TASK_FILES_FORM,
  TASK_FILES_GAUGE,
  TASK_FILES_PICTURES,
  TASK_FILES_PLAIN_MARKER,
  TASK_FILES_PLAIN_TITLE,
  TASK_FILES_PROMPT_MARKER,
  TASK_FILES_SECOND_TITLE,
  TASK_FILES_SOUND_CAPTION,
  taskFiles,
} from "./scenarios/taskFiles";
import { noteDone, showCard, shownCard, shownEntry } from "./stack";
import { commandSearch, pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const filesView = (page: Page) => recordCard(page).locator("[data-task-files]");

/** Stand in only for the system's last step: the host still resolves and checks the saved path. */
const recordOpens = (launched: LaunchedApp) =>
  launched.app.evaluate(({ shell }) => {
    const paths: string[] = [];
    Reflect.set(globalThis, "taskFileOpens", paths);
    shell.openPath = async (path) => {
      paths.push(path);
      return "";
    };
  });
const opens = (launched: LaunchedApp) =>
  launched.app.evaluate((): string[] => Reflect.get(globalThis, "taskFileOpens"));

/**
 * INF-9315's plan, part files-place-mac, with the captain's picks: a Files
 * tab placed "Info, Cards, Files, Activity, Crewmate, Browser" lists every
 * file, picture, demo recording and sound clip the task's cards hold now,
 * open and past, newest card first, the same content once, each under a
 * link to its card; files Save, Open and Save all; pictures and the
 * recording open the picture viewer, whose arrows step through every
 * picture; the clip plays; a Show Files command reaches it from a card.
 */
test("a task's Files tab gathers what its cards hold, open and past, and opens, saves and plays it", async () => {
  const launched = await launchApp({ scenarios: [taskFiles], withMockProvider: true });
  try {
    const { app, page, homeDir } = launched;
    await recordOpens(launched);
    const downloads = await app.evaluate(({ app: electron }) => electron.getPath("downloads"));
    expect(downloads.startsWith(homeDir), downloads).toBe(true);
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} ${TASK_FILES_PROMPT_MARKER}`);
    await input.press("Enter");
    await expect(cardBody(page, TASK_FILES_SECOND_TITLE).locator("body")).toBeVisible();

    await test.step("the older card is closed: it becomes a past card", async () => {
      await showCard(page, TASK_FILES_FIRST_TITLE);
      await pressKey(noteDone(page, shownCard(page, TASK_FILES_FIRST_TITLE)), "Enter");
      await expect(shownCard(page, TASK_FILES_FIRST_TITLE)).toHaveCount(0);
    });

    await test.step("Show Files from a card about the task opens its Files tab after Cards", async () => {
      await showCard(page, TASK_FILES_SECOND_TITLE);
      await runFromSearch(app, page, "cards.show-files");
      await expect(recordTab(page, "files")).toHaveAttribute("aria-selected", "true");
      await expect(filesView(page)).toBeVisible();
      const tabs = recordCard(page).locator("[data-task-tab]");
      const kinds = await tabs.evaluateAll((all) =>
        all.map((tab) => tab.getAttribute("data-task-tab")),
      );
      expect(kinds.slice(0, 4)).toEqual(["info", "timeline", "cards", "files"]);
      // Three files, three pictures, one recording and one clip: the letter and a picture once.
      await expect(recordTab(page, "files").locator("[data-task-tab-count]")).toHaveText("8");
      await expect(recordTab(page, "files").locator("[data-task-tab-count]")).toHaveCSS(
        "font-family",
        /mono/i,
      );
    });

    await test.step("the strip's arrows reach the Files tab and Enter shows it", async () => {
      await pressKey(recordTab(page, "files"), "ArrowLeft");
      await expect(recordTab(page, "cards")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(recordTab(page, "cards")).toHaveAttribute("aria-selected", "true");
      await expect(filesView(page)).toHaveCount(0);
      await expect(recordTab(page, "cards")).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(recordTab(page, "files")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(recordTab(page, "files")).toHaveAttribute("aria-selected", "true");
      await expect(filesView(page)).toBeVisible();
    });

    // docs/keyboard.md, "Selecting words by keys": the words commands are
    // refused where the shown entry draws no body, and the Files tab draws none.
    await test.step("on the Files tab, Move a cursor and Select words refuse", async () => {
      const search = commandSearch(page);
      await pressWindowKey(app, "k", ["meta"]);
      for (const id of ["cards.cursor", "cards.select-words"])
        await expect(search.row(id).locator("[data-command-refusal]")).toHaveText(
          m.refuseThisCardHasNoBodyToSelect(),
        );
      await page.keyboard.press("Escape");
      await expect(search.dialog).toHaveCount(0);
    });

    const groups = filesView(page).locator("[data-task-files-card]");
    await test.step("each item once, newest card first, under a link to its card", async () => {
      await expect(groups).toHaveCount(2);
      const newer = groups.nth(0);
      const older = groups.nth(1);
      await expect(newer.locator("[data-task-files-card-link]")).toHaveText(
        TASK_FILES_SECOND_TITLE,
      );
      await expect(newer.locator("[data-task-files-card-link]")).toHaveAttribute(
        "data-task-files-card-link",
        "open",
      );
      await expect(older.locator("[data-task-files-card-link]")).toHaveText(TASK_FILES_FIRST_TITLE);
      await expect(older.locator("[data-task-files-card-link]")).toHaveAttribute(
        "data-task-files-card-link",
        "closed",
      );
      await expect(newer.locator("[data-card-file] [data-card-file-line]")).toContainText([
        CARD_FILE_LETTER.name,
        TASK_FILES_FORM.name,
      ]);
      await expect(newer.locator("[data-card-file]")).toHaveCount(2);
      await expect(newer.locator("[data-task-files-picture]")).toHaveCount(2);
      await expect(newer.locator("[data-task-files-recording]")).toHaveCount(1);
      await expect(newer.locator("[data-task-files-sound]")).toHaveCount(1);
      await expect(newer.locator("[data-task-files-sound]")).toContainText(
        TASK_FILES_SOUND_CAPTION,
      );
      // The past card keeps only what no newer card holds: its own file and picture.
      await expect(older.locator("[data-card-file] [data-card-file-line]")).toContainText([
        TASK_FILES_GAUGE.name,
      ]);
      await expect(older.locator("[data-card-file]")).toHaveCount(1);
      await expect(older.locator("[data-task-files-picture]")).toHaveCount(1);
      await expect(older.locator("[data-task-files-picture]")).toHaveAccessibleName(
        m.taskFilesOpenPicture({ alt: TASK_FILES_PICTURES.first.alt }),
      );
    });

    await test.step("a picture opens the viewer, whose arrows step through every picture", async () => {
      await pressKey(groups.nth(0).locator("[data-task-files-picture]").first(), "Enter");
      const viewer = page.getByRole("dialog", {
        name: m.uiPictureViewerPicturesFrom({ title: TASK_FILES_PROMPT_MARKER }),
      });
      await expect(viewer).toBeVisible();
      const caption = viewer.locator("[data-picture-caption]");
      const count = viewer.locator("[data-picture-count]");
      await expect(caption).toHaveText(TASK_FILES_PICTURES.shared.alt);
      await expect(count).toHaveText("1 / 3");
      await page.keyboard.press("ArrowRight");
      await expect(caption).toHaveText(TASK_FILES_PICTURES.second.alt);
      await page.keyboard.press("ArrowRight");
      await expect(caption).toHaveText(TASK_FILES_PICTURES.first.alt);
      await expect(count).toHaveText("3 / 3");
      await page.keyboard.press("Escape");
      await expect(viewer).toHaveCount(0);
    });

    await test.step("the recording opens in the viewer and plays", async () => {
      await pressKey(groups.nth(0).locator("[data-task-files-recording]"), "Enter");
      const viewer = page.getByRole("dialog", {
        name: m.uiPictureViewerDemoFrom({ title: TASK_FILES_PROMPT_MARKER }),
      });
      await expect(viewer).toBeVisible();
      await expect(viewer.locator("[data-picture-caption]")).toHaveText(TASK_FILES_DEMO_CAPTION);
      const video = viewer.locator("video[data-demo-video]");
      await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0))
        .toBe(true);
      await page.keyboard.press("Escape");
      await expect(viewer).toHaveCount(0);
    });

    await test.step("the clip plays in a strip under its row, which leaving the view stops", async () => {
      const row = groups.nth(0).locator("[data-task-files-sound]");
      await pressKey(row.getByRole("button", { name: m.taskFilesListen() }), "Enter");
      await expect(row.locator("[data-card-sound]")).toHaveAttribute("data-sound-state", "playing");
      await recordTab(page, "cards").click();
      await expect(page.locator("audio[data-card-sound-audio]")).toHaveCount(0);
      await recordTab(page, "files").click();
      await expect(filesView(page)).toBeVisible();
    });

    await test.step("Save, Open, then Save all into one folder named for the task", async () => {
      const letter = filesView(page).locator("[data-card-file]").first();
      expect(existsSync(join(downloads, CARD_FILE_LETTER.name))).toBe(false);
      const save = letter.getByRole("button");
      await pressKey(save, "Enter");
      await expect(letter).toHaveAttribute("data-card-file-state", "saved");
      await expect(save).toHaveText(CARD_FILE_WORDS.open);
      const saved = join(downloads, CARD_FILE_LETTER.name);
      expect(sha256(readFileSync(saved))).toBe(sha256(CARD_FILE_LETTER.bytes));
      await pressKey(save, "Enter");
      await expect.poll(() => opens(launched)).toHaveLength(1);

      const all = filesView(page).locator("[data-task-files-save-all]");
      await pressKey(all.getByRole("button", { name: CARD_FILE_WORDS.saveAll }), "Enter");
      await expect(all.locator("[data-card-files-count]")).toHaveAttribute(
        "data-card-files-save-state",
        "saved",
      );
      const folder = join(downloads, downloadsFolderName(TASK_FILES_PROMPT_MARKER));
      // Files from both cards land in the one folder, and each row reads Open on its own card.
      const every = [CARD_FILE_LETTER, TASK_FILES_FORM, TASK_FILES_GAUGE];
      expect(readdirSync(folder).sort()).toEqual(every.map((file) => file.name).sort());
      for (const file of every)
        expect(sha256(readFileSync(join(folder, file.name))), file.name).toBe(sha256(file.bytes));
      await expect(all.getByRole("button")).toHaveText(CARD_FILE_WORDS.openFolder);
      const gauge = groups.nth(1).locator("[data-card-file]");
      await expect(gauge).toHaveAttribute("data-card-file-state", "saved");
      await expect(gauge.getByRole("button")).toHaveText(CARD_FILE_WORDS.open);
    });

    await test.step("a card link opens its card as a Cards row does", async () => {
      await pressKey(groups.nth(0).locator("[data-task-files-card-link]"), "Enter");
      await expect(shownCard(page, TASK_FILES_SECOND_TITLE)).toBeVisible();
      await runFromSearch(app, page, "cards.show-files");
      await expect(filesView(page)).toBeVisible();
      await pressKey(groups.nth(1).locator("[data-task-files-card-link]"), "Enter");
      await expect(shownEntry(page).locator("[data-past-title]")).toHaveText(
        TASK_FILES_FIRST_TITLE,
      );
    });

    await test.step("a task whose cards carried nothing draws no Files tab, and Show Files refuses", async () => {
      await input.fill(`${SPAWN_PROMPT_MARKER} ${TASK_FILES_PLAIN_MARKER}`);
      await input.press("Enter");
      // The note joins the stack behind the past card the last step opened.
      await expect(async () => {
        await showCard(page, TASK_FILES_PLAIN_TITLE);
        await expect(shownCard(page, TASK_FILES_PLAIN_TITLE)).toBeVisible({ timeout: 500 });
      }).toPass();
      // From the card, Show Files opens the record's Files view, which says
      // nothing is held yet, with no tab reading as shown.
      await runFromSearch(app, page, "cards.show-files");
      await expect(filesView(page)).toHaveText(m.taskFilesNone());
      await expect(recordTab(page, "files")).toHaveCount(0);
      await expect(recordCard(page).locator('[data-task-tab][aria-selected="true"]')).toHaveCount(
        0,
      );
      await runFromSearch(app, page, "cards.show-info");
      await expect(recordTab(page, "info")).toHaveAttribute("aria-selected", "true");
      await expect(filesView(page)).toHaveCount(0);
      const search = commandSearch(page);
      await pressWindowKey(app, "k", ["meta"]);
      await expect(search.row("cards.show-files").locator("[data-command-refusal]")).toHaveText(
        m.refuseThisCardHasNoSuchTab(),
      );
      // Info draws the record's page, a body the words commands reach.
      for (const id of ["cards.cursor", "cards.select-words"])
        await expect(search.row(id).locator("[data-command-refusal]")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(search.dialog).toHaveCount(0);
    });
  } finally {
    await launched.close();
  }
});
