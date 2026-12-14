import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Frame, type Page, test } from "@playwright/test";
import { CARD_FILE_WORDS, cardFileSavedWords } from "../../src/renderer/src/cards/cardFileWords";
import * as m from "../../src/shared/i18n/messages.generated";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { recordCard, recordTab } from "./rails";
import {
  CARD_FILES_VIEW,
  CARD_FILES_VIEW_PROMPT_MARKER,
  CARD_FILES_VIEW_TITLE,
  cardFilesView,
} from "./scenarios/cardFilesView";
import { shownCard } from "./stack";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const viewer = (page: Page) => page.locator("[data-file-viewer]");
const meta = (page: Page) => viewer(page).locator("[data-file-viewer-meta]");
const zoomOf = async (page: Page) =>
  Number(/(\d+)%/.exec((await meta(page).textContent()) ?? "")?.[1]);

/** The viewer's own frame, by its own host under the frame scheme. */
async function viewFrame(page: Page): Promise<Frame> {
  let found: Frame | undefined;
  await expect
    .poll(() => {
      found = page.frames().find((frame) => frame.url().startsWith("app-frame://view-"));
      return found?.url() ?? "";
    })
    .toMatch(/^app-frame:\/\/view-[0-9a-f]{32}\/$/);
  return found as Frame;
}

/**
 * Outside issue #623, built from its approved plan: a card's PDF, recording,
 * picture or sound opens in the app's own viewer from a View beside its
 * Save, shown only when the file's own bytes say a kind the viewer draws.
 * The viewer covers the window with the file's name, its page or time, zoom
 * for a PDF, Save to Downloads and Close; every control works by keys, Esc
 * hands focus back to the row, a recording plays only on the captain's own
 * press, and one that will not play says so and keeps Save. The file draws
 * in a frame of its own that reaches its one file and nothing else.
 */
test("a card's PDF, recording, picture and sound open in the app's own viewer by keys, and nothing else does", async () => {
  const launched = await launchApp({ scenarios: [cardFilesView], withMockProvider: true });
  try {
    const { app, page } = launched;
    const downloads = await app.evaluate(({ app: electron }) => electron.getPath("downloads"));
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} ${CARD_FILES_VIEW_PROMPT_MARKER}`);
    await input.press("Enter");
    await expect(cardBody(page, CARD_FILES_VIEW_TITLE).locator("body")).toBeVisible();
    const card = shownCard(page, CARD_FILES_VIEW_TITLE);
    await pressKey(card.getByRole("button", { name: CARD_FILE_WORDS.showAll }), "Enter");
    const rows = card.locator("[data-card-file]");
    await expect(rows).toHaveCount(Object.keys(CARD_FILES_VIEW).length);
    const row = (name: string) => rows.filter({ hasText: name });
    const view = (name: string) => row(name).getByRole("button", { name: CARD_FILE_WORDS.view });

    // Section: View sits beside Save only where the bytes say a kind the viewer draws.
    for (const file of Object.values(CARD_FILES_VIEW))
      await expect(view(file.name), file.name).toHaveCount(file === CARD_FILES_VIEW.note ? 0 : 1);

    // Section: the PDF opens on its first page, fitted, and pages and zooms by keys.
    const report = CARD_FILES_VIEW.report;
    await pressKey(view(report.name), "Enter");
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page).locator("[data-file-viewer-name]")).toHaveText(report.name);
    await expect(meta(page)).toContainText(`1 / ${report.pages} · `);
    await expect(viewer(page).locator("[data-file-viewer-page]")).toHaveText(
      m.uiFileViewerPage({ page: "1", pages: String(report.pages) }),
    );
    const frame = await viewFrame(page);
    await expect
      .poll(() => frame.evaluate(() => document.querySelectorAll("[data-view-page]").length))
      .toBe(1);
    await page.keyboard.press("ArrowRight");
    await expect(meta(page)).toContainText(`2 / ${report.pages} · `);
    await page.keyboard.press("End");
    await expect(meta(page)).toContainText(`${report.pages} / ${report.pages} · `);
    await page.keyboard.press("Home");
    await expect(meta(page)).toContainText(`1 / ${report.pages} · `);
    const fitted = await zoomOf(page);
    await page.keyboard.press("+");
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(fitted);
    await page.keyboard.press("-");
    await page.keyboard.press("-");
    await expect.poll(() => zoomOf(page)).toBeLessThan(fitted);

    // Section: the frame runs in an opaque origin and reaches nothing past its one file.
    expect(await frame.evaluate(() => window.origin)).toBe("null");
    const reached = await frame.evaluate(async () => {
      const tries = [
        "app-frame://lib/boot.mjs",
        `${location.href}file`,
        "https://example.com/",
        "app-model://reach/",
      ];
      return Promise.all(
        tries.map((url) =>
          fetch(url).then(
            () => `${url} answered`,
            () => "refused",
          ),
        ),
      );
    });
    expect(reached).toEqual(["refused", "refused", "refused", "refused"]);

    // Section: Save in the viewer is the row's own Save, into this computer's Downloads.
    await focusOn(viewer(page).locator("[data-file-viewer-save]"));
    await page.keyboard.press("Enter");
    await expect(viewer(page).locator("[data-file-viewer-saved]")).toHaveText(
      cardFileSavedWords(report.name),
    );
    expect(sha256(readFileSync(join(downloads, report.name)))).toBe(sha256(report.bytes));

    // Section: Esc leaves the viewer and hands focus back to the row's View.
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);
    await expect(view(report.name)).toBeFocused();
    await expect(row(report.name).getByRole("button").last()).toHaveText(CARD_FILE_WORDS.open);

    // Section: the recording waits for the captain's Space, plays one pass and pauses on Space again.
    await pressKey(view(CARD_FILES_VIEW.walkthrough.name), "Enter");
    const player = viewer(page).locator("[data-file-viewer-player]");
    await expect(player).toHaveAttribute("data-file-viewer-player", "paused");
    await expect(meta(page)).toHaveText("0:03");
    await page.keyboard.press(" ");
    await expect(player).toHaveAttribute("data-file-viewer-player", "playing");
    await page.keyboard.press(" ");
    await expect(player).toHaveAttribute("data-file-viewer-player", "paused");
    expect(
      await (await viewFrame(page)).evaluate(
        () => document.querySelector<HTMLMediaElement>("[data-view-media]")?.loop,
      ),
    ).toBe(false);
    await page.keyboard.press("Escape");
    await expect(view(CARD_FILES_VIEW.walkthrough.name)).toBeFocused();

    // Section: the picture shows its own size; the sound plays on Space.
    // Esc fades the viewer out and only then hands focus back to the View
    // that opened it, taking focus from a View focused during the fade, whose
    // Enter then opens the same file again: the next View waits for the
    // viewer to be gone.
    await pressKey(view(CARD_FILES_VIEW.picture.name), "Enter");
    await expect(meta(page)).toHaveText("480 × 270");
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);
    await pressKey(view(CARD_FILES_VIEW.voicemail.name), "Enter");
    await expect(player).toHaveAttribute("data-file-viewer-player", "paused");
    await page.keyboard.press(" ");
    await expect(player).toHaveAttribute("data-file-viewer-player", /playing|ended/);
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);

    // Section: a recording cut off mid-copy says it will not play and keeps Save.
    await pressKey(view(CARD_FILES_VIEW.cutOff.name), "Enter");
    await expect(viewer(page).locator("[data-file-viewer-problem]")).toHaveText(
      m.uiPictureViewerUnplayable(),
    );
    await expect(viewer(page).locator("[data-file-viewer-save]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(view(CARD_FILES_VIEW.cutOff.name)).toBeFocused();

    // Section: the task's Files tab offers the same View.
    await runFromSearch(app, page, "cards.show-files");
    await expect(recordTab(page, "files")).toHaveAttribute("aria-selected", "true");
    const tabRow = recordCard(page)
      .locator("[data-task-files] [data-card-file]")
      .filter({ hasText: report.name });
    await pressKey(tabRow.getByRole("button", { name: CARD_FILE_WORDS.view }), "Enter");
    await expect(meta(page)).toContainText(`1 / ${report.pages} · `);
    await page.keyboard.press("Escape");
    await expect(tabRow.getByRole("button", { name: CARD_FILE_WORDS.view })).toBeFocused();
  } finally {
    await launched.close();
  }
});
