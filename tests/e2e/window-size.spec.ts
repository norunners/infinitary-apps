import { writeFile } from "node:fs/promises";
import { type ElectronApplication, expect, type Locator, type Page, test } from "@playwright/test";
import { Scheduler } from "../../src/core/orchestrator/scheduler";
import { ActivityStore } from "../../src/core/storage/activityStore";
import { openDatabase } from "../../src/core/storage/db";
import { ScheduleStore } from "../../src/core/storage/scheduleStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { ACTIONS } from "../../src/shared/actions";
import { TURN_IMAGE_MAX_BYTES } from "../../src/shared/cards";
import { FILE_WORDS } from "../../src/shared/composer";
import { UI_SIZES, type UiSize } from "../../src/shared/preferences";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import { HAS_APP_MENU } from "./desktop";
import { cardBody, cardBodyElement, panelBody } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { intersects, minimumWindowSize, type Rect, resizeWindow, settled, within } from "./layout";
import { readInMain } from "./mainProcess";
import { APP_CATALOG_PROMPT_MARKER, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { seedHeaderStack, seedPlanUsagePanel, seedRightRailPanels } from "./personalFixtures";
import { pastePictures, promptInput } from "./prompt";
import { feedLineOf, newestFeedLine } from "./rails";
import {
  CARD_WIDTH_PROMPT_MARKER,
  cardWidths,
  WIDTH_CARD_REGULAR_TEXT,
  WIDTH_CARD_TITLES,
} from "./scenarios/cardWidths";
import {
  EMIT_CARDS_PROMPT_MARKER,
  everyCardKind,
  MOCK_CHOICE_CARD_TITLE,
  MOCK_CHOICE_DEFAULT_LABEL,
  MOCK_LONG_ACTION_LABEL,
} from "./scenarios/everyCardKind";
import {
  cardLeave,
  cardReply,
  cardSurface,
  clickInBody,
  pager,
  showCard,
  shownEntry,
} from "./stack";
import { MAC_ONLY_TAG } from "./tags";
import { pressWindowKey } from "./windowKeys";

async function capture(launched: LaunchedApp, name: string) {
  await launched.page.evaluate(async () => {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
  const png = await launched.app.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) throw new Error("App window missing");
    return (await window.webContents.capturePage()).toPNG().toString("base64");
  });
  await writeFile(test.info().outputPath(name), Buffer.from(png, "base64"));
}

/**
 * The sizes whose page can be too small for the main message beside the
 * side panels: a size below 100 only makes the page wider and taller than at
 * 100, so it gives the message more room than 100 already proves.
 */
const ROOM_SIZES = UI_SIZES.filter((size) => size >= 100);

// It only reads, so `readInMain` may ask again when a busy main process loses
// its answer to a garbage collection.
const zoomFactor = (app: ElectronApplication) =>
  readInMain(() =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.webContents.getZoomFactor(),
    ),
  );

for (const size of UI_SIZES) {
  test(`Size ${size}% scales the window and gives a regular card room`, async () => {
    const launched = await launchApp({
      scenarios: [everyCardKind, cardWidths],
      withMockProvider: true,
    });
    try {
      const { page, app } = launched;
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("tab", { name: "Appearance", exact: true }).click();
      await page.getByRole("radio", { name: `${size}%`, exact: true }).check();
      await expect.poll(() => zoomFactor(app)).toBe(size / 100);
      await expect(page.getByRole("radio", { name: `${size}%`, exact: true })).toBeChecked();
      await capture(launched, `appearance-${size}.png`);
      const restore = await resizeWindow(app, page, await minimumWindowSize(app));
      await page.getByRole("radio", { name: `${size}%`, exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByRole("radio", { name: `${size}%`, exact: true })).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await capture(launched, `appearance-minimum-${size}.png`);
      await resizeWindow(app, page, restore);
      // Other appearance writes must not reset the scale.
      await page.getByRole("radio", { name: "Light", exact: true }).check();
      await expect
        .poll(() => page.evaluate(() => window.infinitary.settings.getPreferences()))
        .toMatchObject({ appearance: { size, theme: "light" } });
      await page.keyboard.press("Escape");
      await expect
        .poll(() =>
          page
            .locator("canvas")
            .first()
            .evaluate(
              (node) =>
                (node as HTMLCanvasElement).width -
                Math.round(node.getBoundingClientRect().width * devicePixelRatio),
            ),
        )
        .toBe(0);
      const sharpness = await page
        .locator("canvas")
        .first()
        .evaluate((node) => ({
          actual: (node as HTMLCanvasElement).width,
          expected: Math.round(node.getBoundingClientRect().width * devicePixelRatio),
        }));
      // Collapsed panel headers take no card room, so only expanded docks
      // have room to give back by folding. They expand before any card is
      // up: once one expanded dock folds the rails, the other is out of reach.
      await page.evaluate(() =>
        window.infinitary.settings.setLayout({
          collapsedPanels: { activity: false, now: false },
          hiddenPanels: {},
          placements: {},
        }),
      );
      await expect(page.locator('[data-side-panel="activity"]')).not.toHaveAttribute(
        "data-side-panel-collapsed",
        "",
      );
      const input = promptInput(page);
      await input.fill(`${SPAWN_PROMPT_MARKER} ${CARD_WIDTH_PROMPT_MARKER}`);
      await input.press("Enter");
      await expect(pager(page, 4)).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-side-panel="now"]')).not.toHaveAttribute(
        "data-side-panel-collapsed",
        "",
      );
      await showCard(page, WIDTH_CARD_TITLES.regular);
      await expect(cardBodyElement(page, WIDTH_CARD_TITLES.regular)).toHaveAttribute(
        "data-frame-drawn",
        "",
      );
      await expect(cardBody(page, WIDTH_CARD_TITLES.regular).locator("body")).toContainText(
        WIDTH_CARD_REGULAR_TEXT,
      );
      await capture(launched, `card-${size}.png`);
      await resizeWindow(app, page, await minimumWindowSize(app));
      await expect(input).toBeVisible();
      await expectControlsWhole(page, [cardLeave(page, shownEntry(page)), cardReply(page).field]);
      await capture(launched, `minimum-${size}.png`);
      await writeFile(
        test.info().outputPath(`measurements-${size}.json`),
        JSON.stringify(
          {
            size,
            sharpness,
            preferences: await page.evaluate(() => window.infinitary.settings.getPreferences()),
            layout: await page.locator("[data-card-layer]").boundingBox(),
          },
          null,
          2,
        ),
      );
    } finally {
      await launched.close();
    }
  });
}

/** The feed line one size change Firstmate makes leaves. */
function firstmateSizeLine(page: Page, size: UiSize) {
  return feedLineOf(page, {
    type: "personalized",
    actor: "firstmate",
    text: ACTIONS["window-size"].done({ size }),
  });
}

/**
 * The one line a run of the captain's size steps leaves, ending at `size`
 * from wherever the run began (docs/orchestrator-contract.md, "Settled runs").
 */
function captainSizeLine(page: Page, size: UiSize): Locator {
  return UI_SIZES.filter((from) => from !== size)
    .map((from) =>
      feedLineOf(page, {
        type: "personalized",
        actor: "captain",
        text: ACTIONS["window-size"].settled?.({ size: from }, { size }) ?? "",
      }),
    )
    .reduce((either, line) => either.or(line));
}

test("shortcuts, menu, picker and restart share the saved size", {
  tag: MAC_ONLY_TAG,
}, async () => {
  let launched = await launchApp();
  const userDataDir = launched.userDataDir;
  try {
    const { page, app } = launched;
    await pressWindowKey(app, "+", ["meta"]);
    await expect
      .poll(() => page.evaluate(() => window.infinitary.settings.getPreferences()))
      .toMatchObject({ appearance: { size: 110 } });
    // Each step is the catalog's window-size change, so its run's line says where it went.
    await expect(captainSizeLine(page, 110)).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator("canvas")
          .first()
          .evaluate(
            (node) =>
              (node as HTMLCanvasElement).width -
              Math.round(node.getBoundingClientRect().width * devicePixelRatio),
          ),
      )
      .toBe(0);
    if (HAS_APP_MENU) {
      // Menu clicks use the same steps, not Chromium's independent zoom levels.
      await app.evaluate(({ Menu, BrowserWindow }) => {
        const item = Menu.getApplicationMenu()?.getMenuItemById("appearance-size-in");
        if (!item) throw new Error("Size menu action missing");
        item.click(item, BrowserWindow.getAllWindows()[0], { triggeredByAccelerator: false });
      });
    } else {
      // A desktop whose window draws its own controls has no app menu: its
      // key takes the next step.
      await pressWindowKey(app, "+", ["meta"]);
    }
    await expect
      .poll(() => page.evaluate(() => window.infinitary.settings.getPreferences()))
      .toMatchObject({ appearance: { size: 125 } });
    await expect(captainSizeLine(page, 125)).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator("canvas")
          .first()
          .evaluate(
            (node) =>
              (node as HTMLCanvasElement).width -
              Math.round(node.getBoundingClientRect().width * devicePixelRatio),
          ),
      )
      .toBe(0);
    await capture(launched, "character-live-125.png");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Appearance", exact: true }).click();
    await expect(page.getByRole("radio", { name: "125%", exact: true })).toBeChecked();
    await page.getByRole("radio", { name: "150%", exact: true }).check();
    await expect.poll(() => zoomFactor(app)).toBe(1.5);
    await page.keyboard.press("Escape");
    await expect(captainSizeLine(page, 150)).toBeVisible();
  } finally {
    await launched.close();
  }
  launched = await launchApp({ userDataDir });
  try {
    const { app, page } = launched;
    expect(await zoomFactor(app)).toBe(1.5);
    await pressWindowKey(app, "-", ["meta"]);
    await expect
      .poll(() => page.evaluate(() => window.infinitary.settings.getPreferences()))
      .toMatchObject({ appearance: { size: 125 } });
    await pressWindowKey(app, "0", ["meta"]);
    await expect.poll(() => zoomFactor(app)).toBe(1);
    await expect(captainSizeLine(page, 100)).toBeVisible();
    await writeFile(
      test.info().outputPath("restart-shortcuts.json"),
      JSON.stringify(
        await page.evaluate(() => window.infinitary.settings.getPreferences()),
        null,
        2,
      ),
    );
  } finally {
    await launched.close();
  }
});

test("Firstmate changes the saved size when asked, with one trail and no card", async () => {
  const launched = await launchApp({
    scenarios: [everyCardKind, cardWidths],
    withMockProvider: true,
  });
  try {
    const { page, app } = launched;
    const input = promptInput(page);
    await input.fill(
      `${APP_CATALOG_PROMPT_MARKER}${JSON.stringify({ action: "window-size", value: { size: 125 } })}`,
    );
    await input.press("Enter");
    await expect.poll(() => zoomFactor(app)).toBe(1.25);
    await expect(firstmateSizeLine(page, 125)).toBeVisible();
    await waitForFirstmateIdle(page);
    await capture(launched, "firstmate-125.png");
    await expect(page.locator("[data-card-layer]")).toHaveCount(0);
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    expect(
      board.tasks.filter(
        (task) =>
          task.kind === "operation" && task.title === ACTIONS["window-size"].done({ size: 125 }),
      ),
    ).toHaveLength(1);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Appearance", exact: true }).click();
    await expect(page.getByRole("radio", { name: "125%", exact: true })).toBeChecked();
  } finally {
    await launched.close();
  }
});

async function chooseSize(page: Page, size: UiSize) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Appearance", exact: true }).click();
  await page.getByRole("radio", { name: `${size}%`, exact: true }).check();
  await page.keyboard.press("Escape");
}

/** The card-kinds crewmate's decision. */
const DECISION_TITLE = MOCK_CHOICE_CARD_TITLE;

/**
 * The shown card's controls, each whole inside the card, inside the window
 * and under nothing else (a trial click lands on it), with the card itself
 * clear of the top bar above it and the input below it.
 */
async function expectControlsWhole(page: Page, controls: Locator[]) {
  const card = cardSurface(page);
  for (const control of controls) await control.click({ trial: true });
  const boxes = await settled(page, async () => ({
    card: await card.boundingBox(),
    topbar: await page.locator("[data-topbar]").boundingBox(),
    input: await page.locator("[data-prompt-dock]").boundingBox(),
    window: await page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight })),
    controls: await Promise.all(controls.map((control) => control.boundingBox())),
  }));
  if (!boxes.card || !boxes.topbar || !boxes.input) throw new Error("The stage is not laid out");
  for (const [i, box] of boxes.controls.entries()) {
    if (!box) throw new Error(`${controls[i]} has no box`);
    expect(within(box, boxes.card), `${controls[i]} is cut off by the card`).toEqual([]);
    expect(within(box, boxes.window as Rect), `${controls[i]} is out of the window`).toEqual([]);
  }
  expect(boxes.card.y).toBeGreaterThanOrEqual(boxes.topbar.y + boxes.topbar.height);
  expect(boxes.card.y + boxes.card.height).toBeLessThanOrEqual(boxes.input.y);
}

const cardRoom = (page: Page) =>
  settled(page, async () => (await cardSurface(page).boundingBox())?.height ?? 0);

/** The shown card's title, whole inside the scroller it shares with the body. */
async function expectTitleWhole(page: Page) {
  // The scroller holding the title; the card may also hold another one.
  const middle = cardSurface(page).locator("[data-card-middle]", {
    has: page.locator("[data-card-title]"),
  });
  const title = middle.locator("[data-card-title]");
  const boxes = await settled(page, async () => ({
    title: await title.boundingBox(),
    middle: await middle.boundingBox(),
  }));
  if (!boxes.title || !boxes.middle) throw new Error("The card's title is not laid out");
  expect(within(boxes.title, boxes.middle), "the title is cut off").toEqual([]);
}

/** The page's own height, which a larger size makes shorter than the window. */
const pageHeight = (page: Page) => page.evaluate(() => innerHeight);

test("a card in a short window keeps its reading room and every control", async () => {
  const launched = await launchApp({
    scenarios: [everyCardKind, cardWidths],
    withMockProvider: true,
  });
  try {
    const { page, app } = launched;
    await page.emulateMedia({ reducedMotion: "reduce" });
    const card = shownEntry(page);
    const bodyFrame = cardBodyElement(card, DECISION_TITLE);
    const controls = [
      cardLeave(page, card),
      card.getByRole("button", { name: MOCK_LONG_ACTION_LABEL, exact: true }),
      card.getByRole("button", { name: MOCK_CHOICE_DEFAULT_LABEL, exact: true }),
      cardReply(page).field,
    ];
    const roomAt = async (size: { width: number; height: number }) => {
      await resizeWindow(app, page, size);
      await showCard(page, DECISION_TITLE);
      await expect(bodyFrame).toHaveAttribute("data-frame-drawn", "");
      const room = await cardRoom(page);
      await expectControlsWhole(page, controls);
      return { room, page: await pageHeight(page) };
    };

    // At 150% the smallest window leaves no room for the body beside the
    // card's title: the two share the space between the head and the
    // buttons, which stay whole, and the body is in sight, so a card that
    // first arrives here draws.
    await chooseSize(page, 150);
    await resizeWindow(app, page, await minimumWindowSize(app));
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} ${EMIT_CARDS_PROMPT_MARKER}`);
    await input.press("Enter");
    await expect(pager(page, 3)).toBeVisible({ timeout: 30_000 });
    await showCard(page, DECISION_TITLE);
    await expect(bodyFrame).toHaveAttribute("data-frame-drawn", "");
    await expectControlsWhole(page, controls);
    await capture(launched, "smallest-150.png");

    // A 1280 by 720 screen, common on small laptops and remote desktops: the
    // stage's air gives way as the window comes down from 864 tall, so a 720
    // tall window keeps the card the room it has at 864. Settings
    // takes the home screen away, so the card's body draws again on the way
    // back, and its room is measured only once it has.
    await chooseSize(page, 100);
    const tall = await roomAt({ width: 1280, height: 864 });
    const laptop = await roomAt({ width: 1280, height: 720 });
    expect(laptop.room).toBeGreaterThanOrEqual(tall.room - 1);
    await capture(launched, "laptop-100.png");

    // What that screen leaves the window, about 650 tall: once the air is
    // spent the card gives way only as much as the page does, and its title
    // stays whole.
    const screen = await roomAt({ width: 1280, height: 650 });
    expect(screen.room).toBeGreaterThanOrEqual(laptop.room - (laptop.page - screen.page) - 1);
    await expectTitleWhole(page);
    await capture(launched, "screen-100.png");

    // At 150% a 1200 × 800 window is shorter still to the page; the card
    // gives way only by that difference.
    await chooseSize(page, 150);
    const larger = await roomAt({ width: 1200, height: 800 });
    expect(larger.room).toBeGreaterThanOrEqual(screen.room - (screen.page - larger.page) - 1);
    await capture(launched, "short-150.png");

    // A notice under the input stays whole on screen, and the card yields
    // to it rather than run under the input.
    await pastePictures(input, [{ name: "huge.png", bytes: TURN_IMAGE_MAX_BYTES + 1 }]);
    const notice = page.locator('[data-composer-notice="picture-too-big"]');
    const dismiss = notice.getByRole("button");
    await dismiss.click({ trial: true });
    const noticed = await settled(page, async () => ({
      notice: await notice.boundingBox(),
      window: await page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight })),
    }));
    if (!noticed.notice) throw new Error("The notice has no box");
    expect(within(noticed.notice, noticed.window as Rect)).toEqual([]);
    await expectControlsWhole(page, controls);
    await capture(launched, "short-150-notice.png");
    await dismiss.click();
    await expect(notice).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

/**
 * The collapsed Activity and Tasks headers at the rails' feet, each drawn
 * clear of the main message's box once the layout holds still. With no card
 * up both are drawn; while a card is up a header may step aside instead,
 * and then it is not drawn at all.
 */
async function expectHeadersClearOfInput(page: Page, { cardUp }: { cardUp: boolean }) {
  const headers = (["activity", "now"] as const).map((dock) =>
    page.locator(`[data-side-panel="${dock}"]`),
  );
  for (const header of headers) {
    await expect(header).toHaveAttribute("data-side-panel-collapsed", "");
  }
  const boxes = await settled(page, async () => ({
    input: await page.locator("[data-prompt-dock]").boundingBox(),
    headers: await Promise.all(
      headers.map(async (header) => ({
        drawn: await header.isVisible(),
        box: await header.boundingBox(),
      })),
    ),
  }));
  if (!boxes.input) throw new Error("The main message has no box");
  for (const [i, header] of boxes.headers.entries()) {
    if (!cardUp) expect(header.drawn, `${headers[i]} is drawn`).toBe(true);
    if (!header.drawn) continue;
    if (!header.box) throw new Error(`${headers[i]} has no box`);
    expect(intersects(header.box, boxes.input), `${headers[i]} is under the main message`).toBe(
      false,
    );
  }
}

for (const size of ROOM_SIZES) {
  test(`Size ${size}% keeps the collapsed panel headers clear of the main message`, async () => {
    const launched = await launchApp({
      scenarios: [everyCardKind, cardWidths],
      withMockProvider: true,
    });
    try {
      const { page, app } = launched;
      await page.emulateMedia({ reducedMotion: "reduce" });
      await chooseSize(page, size);
      const roomy = { width: 1200, height: 800 };
      const windows = [roomy, await minimumWindowSize(app)];
      // A task docks Tasks, collapsed on the right as Activity is on the left.
      const input = promptInput(page);
      await input.fill(`${SPAWN_PROMPT_MARKER} keep the headers clear`);
      await input.press("Enter");
      await expect(page.locator('[data-side-panel="now"]')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("[data-card-layer]")).toHaveCount(0);
      for (const window of windows) {
        await resizeWindow(app, page, window);
        await expectHeadersClearOfInput(page, { cardUp: false });
      }

      // With a card up, the card stays clear of the main message as well.
      await resizeWindow(app, page, roomy);
      await input.fill(`${SPAWN_PROMPT_MARKER} ${CARD_WIDTH_PROMPT_MARKER}`);
      await input.press("Enter");
      await expect(pager(page, 4)).toBeVisible({ timeout: 30_000 });
      await showCard(page, WIDTH_CARD_TITLES.regular);
      for (const window of windows) {
        await resizeWindow(app, page, window);
        await expectHeadersClearOfInput(page, { cardUp: true });
        await expectControlsWhole(page, [cardLeave(page, shownEntry(page)), cardReply(page).field]);
      }
      await capture(launched, `headers-card-${size}.png`);
    } finally {
      await launched.close();
    }
  });
}

/**
 * The main message as a person meets it with Activity and Tasks both
 * expanded: inside the window, its Add files button whole inside it, the
 * hint its empty field shows set on that field's one line, and no side
 * panel drawn under it, once the layout holds still.
 */
async function expectMainMessageUsable(page: Page) {
  const dock = page.locator("[data-prompt-dock]");
  const addFiles = dock.getByRole("button", { name: FILE_WORDS.add, exact: true });
  await addFiles.click({ trial: true });
  const panels = (["activity", "now"] as const).map((id) =>
    page.locator(`[data-side-panel="${id}"]`),
  );
  const boxes = await settled(page, async () => ({
    input: await dock.boundingBox(),
    addFiles: await addFiles.boundingBox(),
    window: await page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight })),
    // The hint as the field sets it, in its own font, beside the room its
    // one line has inside the field's padding.
    hint: await promptInput(page).evaluate((field: HTMLTextAreaElement) => {
      const style = getComputedStyle(field);
      const context = document.createElement("canvas").getContext("2d");
      if (!context) throw new Error("No canvas to measure the hint with");
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return {
        words: field.placeholder,
        width: context.measureText(field.placeholder).width,
        room:
          field.clientWidth -
          Number.parseFloat(style.paddingLeft) -
          Number.parseFloat(style.paddingRight),
      };
    }),
    panels: await Promise.all(
      panels.map(async (panel) => ({
        drawn: await panel.isVisible(),
        box: await panel.boundingBox(),
      })),
    ),
  }));
  if (!boxes.input || !boxes.addFiles) throw new Error("The main message is not laid out");
  expect(
    within(boxes.input, boxes.window as Rect),
    "the main message is out of the window",
  ).toEqual([]);
  expect(within(boxes.addFiles, boxes.input), "Add files is cut off").toEqual([]);
  expect(boxes.hint.words).not.toBe("");
  expect(boxes.hint.width, `"${boxes.hint.words}" runs past its line`).toBeLessThanOrEqual(
    boxes.hint.room,
  );
  for (const [i, panel] of boxes.panels.entries()) {
    if (!panel.drawn) continue;
    if (!panel.box) throw new Error(`${panels[i]} has no box`);
    expect(intersects(panel.box, boxes.input), `${panels[i]} is under the main message`).toBe(
      false,
    );
  }
}

for (const size of ROOM_SIZES) {
  test(`Size ${size}% keeps the main message usable between two expanded side panels`, async () => {
    const launched = await launchApp({
      scenarios: [everyCardKind, cardWidths],
      withMockProvider: true,
    });
    try {
      const { page, app } = launched;
      await page.emulateMedia({ reducedMotion: "reduce" });
      await chooseSize(page, size);
      // A task docks Tasks on the right, as Activity is on the left; then both expand.
      const input = promptInput(page);
      await input.fill(`${SPAWN_PROMPT_MARKER} keep the main message usable`);
      await input.press("Enter");
      await expect(page.locator('[data-side-panel="now"]')).toBeAttached({ timeout: 30_000 });
      await page.evaluate(() =>
        window.infinitary.settings.setLayout({
          collapsedPanels: { activity: false, now: false },
          hiddenPanels: {},
          placements: {},
        }),
      );
      for (const dock of ["activity", "now"]) {
        await expect(page.locator(`[data-side-panel="${dock}"]`)).not.toHaveAttribute(
          "data-side-panel-collapsed",
          "",
        );
      }
      await expect(page.locator("[data-card-layer]")).toHaveCount(0);
      for (const window of [
        await minimumWindowSize(app),
        { width: 1080, height: 720 },
        { width: 1200, height: 800 },
      ]) {
        await resizeWindow(app, page, window);
        await expectMainMessageUsable(page);
      }
      await capture(launched, `both-panels-${size}.png`);
    } finally {
      await launched.close();
    }
  });
}

type Dock = "activity" | "now";

/**
 * One expanded side panel alone beside the main message, once the layout
 * holds still: drawn, it shares no area with the input, the last turn
 * above it or the notices under it, and Activity's newest line lies whole
 * inside its panel's view.
 */
async function expectLonePanelClear(page: Page, dock: Dock) {
  const panel = page.locator(`[data-side-panel="${dock}"]`);
  const around = {
    "main message": page.locator("[data-prompt-dock]"),
    "last turn": page.locator("[data-last-turn-slot]"),
    notices: page.locator("[data-prompt-notices]"),
  };
  const boxes = await settled(page, async () => ({
    drawn: await panel.isVisible(),
    panel: await panel.boundingBox(),
    around: await Promise.all(
      Object.entries(around).map(async ([name, part]) => ({ name, box: await part.boundingBox() })),
    ),
  }));
  // Folded away for the input's room, it is drawn under nothing.
  if (!boxes.drawn) return;
  if (!boxes.panel) throw new Error(`${dock} has no box`);
  for (const { name, box } of boxes.around) {
    if (!box) throw new Error(`The ${name} has no box`);
    expect(intersects(boxes.panel, box), `${dock} is under the ${name}`).toBe(false);
  }
  if (dock !== "activity") return;
  const view = panel.locator("[data-side-panel-body]");
  const newest = newestFeedLine(page);
  await expect
    .poll(
      async () => {
        const [line, body] = [await newest.boundingBox(), await view.boundingBox()];
        return line && body ? within(line, body) : ["not laid out"];
      },
      { message: "Activity's newest line is out of view" },
    )
    .toEqual([]);
}

for (const size of ROOM_SIZES) {
  test(`Size ${size}% keeps a lone expanded side panel clear of the main message`, async () => {
    // A feed long enough to fill Activity's list, as a used app's is, so a
    // panel that gets shorter has lines to lose.
    const userDataDir = scratchDir("infinitary-lone-panel-");
    const db = openDatabase(userDataDir);
    const feed = new ActivityStore(db);
    for (let line = 1; line <= 20; line += 1) {
      feed.record({ kind: "info", text: `Earlier ${line}` });
    }
    db.close();
    const launched = await launchApp({
      scenarios: [everyCardKind, cardWidths],
      withMockProvider: true,
      userDataDir,
    });
    try {
      const { page, app } = launched;
      await page.emulateMedia({ reducedMotion: "reduce" });
      await chooseSize(page, size);
      // A task docks Tasks on the right, as Activity is on the left, and its
      // turn leaves the last turn above the input.
      const input = promptInput(page);
      await input.fill(`${SPAWN_PROMPT_MARKER} keep a lone panel clear`);
      await input.press("Enter");
      await expect(page.locator('[data-side-panel="now"]')).toBeAttached({ timeout: 30_000 });
      await expect(page.locator("[data-card-layer]")).toHaveCount(0);
      const windows = [
        await minimumWindowSize(app),
        { width: 1080, height: 720 },
        { width: 1200, height: 800 },
        { width: 1440, height: 900 },
      ];
      for (const dock of ["activity", "now"] as const) {
        // Only this one expanded: the input is centred on the window, so it
        // reaches across into a lone panel's rail on a narrow page.
        await page.evaluate(
          (open) =>
            window.infinitary.settings.setLayout({
              collapsedPanels: { activity: open !== "activity", now: open !== "now" },
              hiddenPanels: {},
              placements: {},
            }),
          dock,
        );
        await expect(page.locator(`[data-side-panel="${dock}"]`)).not.toHaveAttribute(
          "data-side-panel-collapsed",
          "",
        );
        for (const window of windows) {
          await resizeWindow(app, page, window);
          await expectLonePanelClear(page, dock);
        }
        await capture(launched, `lone-${dock}-${size}.png`);
      }
    } finally {
      await launched.close();
    }
  });
}

/**
 * A Tasks board with a backlog, and a right rail as full as the one that
 * started fighting itself: a person's own clock panel above the Tasks panel,
 * and Automation and two more collapsed panels at the rail's foot.
 */
function seedFullRightRail(userDataDir: string): void {
  seedRightRailPanels(userDataDir);
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  for (let i = 1; i <= 12; i += 1) {
    seedTask(tasks, {
      id: `t${i}`,
      title: `Backlog item number ${i}`,
      status: "queued",
      startPolicy: "on-request",
    });
  }
  // A scheduled prompt docks Automation.
  new Scheduler({
    store: new ScheduleStore(db),
    notify: () => null,
    broadcastEvent: () => {},
  }).create(
    { kind: "once", at: Date.now() + 28 * 24 * 60 * 60_000 },
    "Audit the dependencies.",
    true,
    "Weekly audit",
  );
  db.close();
}

/**
 * How often, over a second of frames, the right rail's lift or a panel's
 * fold changed or the main message's box moved. Two layout rules undoing
 * each other do so every one to three frames, so any change in a window
 * left alone is that loop.
 */
function layoutChanges(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const dock = document.querySelector("[data-prompt-dock]");
    if (!dock) throw new Error("no main message");
    const box = () => {
      const { x, y, width, height } = dock.getBoundingClientRect();
      return [x, y, width, height].map(Math.round).join();
    };
    let changes = 0;
    const observer = new MutationObserver((records) => {
      changes += records.length;
    });
    observer.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: [
        "data-rail-lifted",
        "data-rail-headers-only",
        "data-side-panel-folded",
        "data-side-panel-collapsed",
      ],
    });
    let last = box();
    for (let frame = 0; frame < 60; frame += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const next = box();
      if (next !== last) changes += 1;
      last = next;
    }
    observer.disconnect();
    return changes;
  });
}

/** The right rail's drawn headers that share area with the main message. */
function headersUnderInput(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const input = document.querySelector("[data-prompt-dock]")?.getBoundingClientRect();
    if (!input) throw new Error("no main message");
    return [...document.querySelectorAll('[data-rail="right"] > [data-side-panel] > header')]
      .filter((header) => {
        const box = header.getBoundingClientRect();
        return (
          box.height > 0 &&
          box.left < input.right &&
          box.right > input.left &&
          box.top < input.bottom &&
          box.bottom > input.top
        );
      })
      .map((header) => header.textContent ?? "");
  });
}

test("a short window's full right rail settles with Tasks folded beside the main message", async () => {
  // The report: "There is some screen size where layout reflow is fighting".
  const userDataDir = scratchDir("infinitary-full-rail-");
  seedFullRightRail(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    for (const id of ["now", "clock", "automation", "notes", "links"]) {
      await expect(page.locator(`[data-side-panel="${id}"]`)).toBeAttached({ timeout: 30_000 });
    }
    const setTasksCollapsed = (now: boolean) =>
      page.evaluate(
        (now) =>
          window.infinitary.settings.setLayout({
            collapsedPanels: {
              activity: true,
              now,
              automation: true,
              clock: true,
              notes: true,
              links: true,
            },
            hiddenPanels: {},
            placements: {},
          }),
        now,
      );
    await chooseSize(page, 125);
    await resizeWindow(app, page, { width: 1200, height: 1000 });
    await setTasksCollapsed(false);
    await clickInBody(panelBody(page, "now").getByText("Backlog", { exact: false }).first());
    await expect(panelBody(page, "now").getByText("Backlog item number 12")).toBeVisible();
    const rail = page.locator('[data-rail="right"]');
    const tasks = page.locator('[data-side-panel="now"]');
    const input = promptInput(page);
    // Polled: a resize may fold and lift once on its way, a loop never stops.
    const expectStill = () => expect.poll(() => layoutChanges(page)).toBe(0);
    const expectFoldedAndStill = async () => {
      await expectStill();
      await expect(tasks).toHaveAttribute("data-side-panel-folded", "");
      await expect(rail).toHaveAttribute("data-rail-lifted", "");
      expect(await headersUnderInput(page)).toEqual([]);
    };

    // The lift takes the room Tasks needs.
    await resizeWindow(app, page, { width: 1200, height: 790 });
    await expectFoldedAndStill();
    await capture(launched, "full-rail-recording-size.png");

    // The input's width, and so its lines, follow what the rails ask for.
    await resizeWindow(app, page, { width: 1000, height: 980 });
    await input.fill(
      "A longer message for the first mate that wraps onto a second line and then a third line, as a person types a fuller request into the message box.",
    );
    await expectFoldedAndStill();
    await capture(launched, "full-rail-long-message.png");
    await input.fill("");

    // Given the room, Tasks is drawn again.
    await resizeWindow(app, page, { width: 1200, height: 1000 });
    await expect(tasks).not.toHaveAttribute("data-side-panel-folded", "");
    await expect(panelBody(page, "now").getByText("Backlog item number 1").first()).toBeVisible();
    await expectStill();

    // Collapsed by the person, nothing on the rail asks to end above the input.
    await resizeWindow(app, page, { width: 1200, height: 790 });
    await expect(tasks).toHaveAttribute("data-side-panel-folded", "");
    await setTasksCollapsed(true);
    await expect(tasks).not.toHaveAttribute("data-side-panel-folded", "");
    await expect(rail).not.toHaveAttribute("data-rail-lifted", "");
    await expectStill();

    // Too short for Tasks even down to the window's bottom: it asks for
    // neither the lift nor the card's clearance, so its rail keeps its room.
    await setTasksCollapsed(false);
    await chooseSize(page, 150);
    // The ladder reads a panel's height while it draws it, so Tasks draws whole first.
    await resizeWindow(app, page, { width: 1200, height: 1050 });
    // A new Size draws the panels afresh, with the Backlog group closed.
    await clickInBody(panelBody(page, "now").getByText("Backlog", { exact: false }).first());
    await expect(panelBody(page, "now").getByText("Backlog item number 12")).toBeVisible();
    await expectStill();
    await resizeWindow(app, page, { width: 1200, height: 660 });
    await expectStill();
    await expect(tasks).toHaveAttribute("data-side-panel-folded", "");
    await expect(rail).not.toHaveAttribute("data-rail-lifted", "");
    const clearanceAsked = () =>
      page.evaluate(() =>
        Number.parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue("--rail-docked-right"),
        ),
      );
    await expect.poll(clearanceAsked).toBe(0);
  } finally {
    await launched.close();
  }
});

test("the Activity panel stays still while the main message grows in a 1200 × 800 window", async () => {
  // Issue #420: "the main window flashes as soon as the message box on the
  // home view grows taller. The Activity list flashes on and off".
  const userDataDir = scratchDir("infinitary-growing-message-");
  seedPlanUsagePanel(userDataDir);
  const db = openDatabase(userDataDir);
  const feed = new ActivityStore(db);
  for (let line = 1; line <= 20; line += 1) feed.record({ kind: "info", text: `Earlier ${line}` });
  db.close();
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    await expect(page.locator('[data-side-panel="usage"]')).toBeAttached({ timeout: 30_000 });
    await chooseSize(page, 150);
    // 801 pt, not 800: a whole number of CSS px at this Size.
    await resizeWindow(app, page, { width: 1200, height: 801 });
    await page.evaluate(() =>
      window.infinitary.settings.setLayout({
        collapsedPanels: { activity: false, usage: true },
        hiddenPanels: {},
        placements: {},
      }),
    );
    const activity = page.locator('[data-side-panel="activity"]');
    await expect(activity).not.toHaveAttribute("data-side-panel-collapsed", "");
    const body = activity.locator("[data-side-panel-body]");
    await expect(body).toBeVisible();
    const dockHeight = async () =>
      (await page.locator("[data-prompt-dock]").boundingBox())?.height ?? 0;
    const empty = await dockHeight();
    // A slash command's hint, then a message past one line.
    for (const [name, words] of [
      ["slash", "/feedback "],
      ["two-lines", "A longer message for the first mate that wraps onto a second line."],
    ] as const) {
      await promptInput(page).fill(words);
      if (name === "slash")
        await expect(page.locator('[data-voice-input-hint="command"]')).toBeVisible();
      await expect.poll(dockHeight).toBeGreaterThan(empty);
      await expect.poll(() => layoutChanges(page)).toBe(0);
      await expect(page.locator("[data-prompt-dock]")).toHaveCount(1);
      await capture(launched, `growing-message-${name}.png`);
      await promptInput(page).fill("");
      await expect(body).toBeVisible();
      await expect.poll(() => layoutChanges(page)).toBe(0);
    }
  } finally {
    await launched.close();
  }
});

test("two tall header stacks leave the right rail's headers on the rail", async () => {
  // Stopping the side panels' fold-and-reopen loop must not send away headers
  // that fit a rail reaching the window's bottom.
  const userDataDir = scratchDir("infinitary-header-stacks-");
  seedHeaderStack(userDataDir, "left", 8);
  seedHeaderStack(userDataDir, "right", 7);
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  // A board long enough that Tasks asks for its full folded-ladder body.
  for (let i = 1; i <= 12; i += 1) {
    seedTask(tasks, {
      id: `t${i}`,
      title: `Backlog item number ${i}`,
      status: "queued",
      startPolicy: "on-request",
    });
  }
  db.close();
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    await expect(page.locator('[data-side-panel="right7"]')).toBeAttached({ timeout: 30_000 });
    await chooseSize(page, 150);
    await resizeWindow(app, page, { width: 1350, height: 750 });
    await page.evaluate(() => {
      const collapsed: Record<string, boolean> = { now: false, left8: true };
      for (let i = 1; i <= 7; i += 1) {
        collapsed[`left${i}`] = true;
        collapsed[`right${i}`] = true;
      }
      return window.infinitary.settings.setLayout({
        collapsedPanels: collapsed,
        hiddenPanels: {},
        placements: {},
      });
    });
    const rail = page.locator('[data-rail="right"]');
    await expect(page.locator('[data-side-panel="now"]')).toHaveAttribute(
      "data-side-panel-folded",
      "",
    );
    await expect.poll(() => layoutChanges(page)).toBe(0);
    await expect(rail).not.toHaveAttribute("data-rail-lifted", "");
    await expect(rail.locator("[data-rail-more]")).toHaveCount(0);
    for (const id of ["now", "right1", "right7"])
      await expect(page.locator(`[data-side-panel="${id}"]`)).toBeVisible();
    await capture(launched, "header-stacks.png");
  } finally {
    await launched.close();
  }
});

test("a rail with no room for headers above the main message keeps them, without a loop", async () => {
  // The header-only fallback (docs/renderer.md): a rail with no room above the
  // message keeps its full height, shows every panel's header and settles there.
  const userDataDir = scratchDir("infinitary-headers-only-");
  seedHeaderStack(userDataDir, "left", 8);
  seedHeaderStack(userDataDir, "right", 4);
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  for (let i = 1; i <= 12; i += 1) {
    seedTask(tasks, {
      id: `t${i}`,
      title: `Backlog item number ${i}`,
      status: "queued",
      startPolicy: "on-request",
    });
  }
  db.close();
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    await expect(page.locator('[data-side-panel="right4"]')).toBeAttached({ timeout: 30_000 });
    await chooseSize(page, 150);
    await resizeWindow(app, page, { width: 1350, height: 750 });
    await page.evaluate(() => {
      const collapsed: Record<string, boolean> = { now: false, activity: true };
      for (let i = 1; i <= 8; i += 1) collapsed[`left${i}`] = true;
      for (let i = 1; i <= 4; i += 1) collapsed[`right${i}`] = true;
      return window.infinitary.settings.setLayout({
        collapsedPanels: collapsed,
        hiddenPanels: {},
        placements: {},
      });
    });
    const rail = page.locator('[data-rail="right"]');
    const ids = ["now", "right1", "right2", "right3", "right4"];
    const expectEveryHeader = async () => {
      await expect.poll(() => layoutChanges(page)).toBe(0);
      await expect(rail.locator("[data-rail-more]")).toHaveCount(0);
      const dock = await page.locator("[data-prompt-dock]").boundingBox();
      if (!dock) throw new Error("no main message");
      for (const id of ids) {
        const header = page.locator(`[data-side-panel="${id}"] > header`);
        await expect(header).toBeVisible();
        const box = await header.boundingBox();
        expect(box && !intersects(box, dock), `${id}'s header clear of the message`).toBe(true);
      }
    };
    await expect(rail).toHaveAttribute("data-rail-headers-only", "");
    await expect(rail).not.toHaveAttribute("data-rail-lifted", "");
    await expectEveryHeader();
    await capture(launched, "headers-only.png");

    // A longer message, then the heights either side of the one where the
    // room above it first holds all five headers, and back.
    await promptInput(page).fill("line\n".repeat(6));
    await expectEveryHeader();
    await promptInput(page).fill("");
    for (const height of [1380, 1440, 1380, 750]) {
      await resizeWindow(app, page, { width: 1350, height });
      if (height === 1440) await expect(rail).toHaveAttribute("data-rail-lifted", "");
      else await expect(rail).toHaveAttribute("data-rail-headers-only", "");
      await expectEveryHeader();
    }
  } finally {
    await launched.close();
  }
});

test("a header-only rail stacks its top headers clear of the main message", async () => {
  // The header-only fallback (docs/renderer.md) stacks a rail's top group at
  // its foot with the rest, so no header sits under the main message.
  const userDataDir = scratchDir("infinitary-mixed-placements-");
  seedHeaderStack(userDataDir, "left", 5, "top");
  seedHeaderStack(userDataDir, "right", 7);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    await expect(page.locator('[data-side-panel="right7"]')).toBeAttached({ timeout: 30_000 });
    await chooseSize(page, 150);
    await resizeWindow(app, page, { width: 1350, height: 750 });
    await page.evaluate(() => {
      const collapsed: Record<string, boolean> = { activity: true, lefttop1: false };
      for (let i = 2; i <= 5; i += 1) collapsed[`lefttop${i}`] = true;
      for (let i = 1; i <= 7; i += 1) collapsed[`right${i}`] = true;
      return window.infinitary.settings.setLayout({
        collapsedPanels: collapsed,
        hiddenPanels: { activity: true },
        placements: {},
      });
    });
    const rail = page.locator('[data-rail="left"]');
    await expect(rail).toHaveAttribute("data-rail-headers-only", "");
    await expect.poll(() => layoutChanges(page)).toBe(0);
    const dock = await page.locator("[data-prompt-dock]").boundingBox();
    if (!dock) throw new Error("no main message");
    for (let i = 1; i <= 5; i += 1) {
      const header = page.locator(`[data-side-panel="lefttop${i}"] > header`);
      const box = await header.boundingBox();
      expect(box && !intersects(box, dock), `lefttop${i}'s header clear of the message`).toBe(true);
    }
    await capture(launched, "headers-only-top.png");
  } finally {
    await launched.close();
  }
});

test("a rail keeps its body open when the other rail's headers partly gather into More", async () => {
  // Stopping the side panels' fold-and-reopen loop must not take away a body
  // that still fits above the main message.
  const userDataDir = scratchDir("infinitary-gathered-foot-");
  // The app holds at most 16 panel frames, and a panel reopening over that
  // cap shows its refusal instead of its body.
  seedHeaderStack(userDataDir, "left", 5, "top");
  seedHeaderStack(userDataDir, "left", 7);
  seedHeaderStack(userDataDir, "right", 1);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    await expect(page.locator('[data-side-panel="right1"]')).toBeAttached({ timeout: 30_000 });
    await chooseSize(page, 150);
    await resizeWindow(app, page, { width: 1350, height: 1035 });
    await page.evaluate(() => {
      const collapsed: Record<string, boolean> = { activity: true, right1: false };
      for (let i = 1; i <= 7; i += 1) collapsed[`left${i}`] = true;
      for (let i = 1; i <= 5; i += 1) collapsed[`lefttop${i}`] = true;
      return window.infinitary.settings.setLayout({
        collapsedPanels: collapsed,
        hiddenPanels: {},
        placements: {},
      });
    });
    await expect(page.locator('[data-rail="left"] [data-rail-more]')).toBeVisible();
    await expect(page.locator('[data-rail="right"]')).toHaveAttribute("data-rail-lifted", "");
    await expect.poll(() => layoutChanges(page)).toBe(0);
    // The panel's own words, in its frame: the body also holds a frame's refusal.
    const frame = panelBody(page, "right1");
    await expect(frame.getByText("right1")).toBeVisible();
    await capture(launched, "gathered-foot.png");
  } finally {
    await launched.close();
  }
});

test("a rail counts the other rail's lone More row under the main message", async () => {
  // The header-only fallback (docs/renderer.md) judges its room against what
  // the other rail leaves under the main message, a lone More row included.
  const userDataDir = scratchDir("infinitary-lone-more-");
  seedHeaderStack(userDataDir, "left", 12, "top");
  seedHeaderStack(userDataDir, "right", 5);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    await expect(page.locator('[data-side-panel="right5"]')).toBeAttached({ timeout: 30_000 });
    await chooseSize(page, 150);
    await resizeWindow(app, page, { width: 1350, height: 795 });
    await page.evaluate(() => {
      const collapsed: Record<string, boolean> = { right1: false };
      for (let i = 1; i <= 12; i += 1) collapsed[`lefttop${i}`] = true;
      for (let i = 2; i <= 5; i += 1) collapsed[`right${i}`] = true;
      return window.infinitary.settings.setLayout({
        collapsedPanels: collapsed,
        hiddenPanels: { activity: true },
        placements: {},
      });
    });
    const rail = page.locator('[data-rail="right"]');
    await expect(page.locator('[data-rail="left"] [data-rail-more]')).toBeVisible();
    await expect(rail).toHaveAttribute("data-rail-headers-only", "");
    await expect(rail.locator("[data-rail-more]")).toHaveCount(0);
    await expect.poll(() => layoutChanges(page)).toBe(0);
    for (let i = 1; i <= 5; i += 1) {
      await expect(page.locator(`[data-side-panel="right${i}"] > header`)).toBeVisible();
    }
    await expect.poll(() => headersUnderInput(page)).toEqual([]);
    await capture(launched, "lone-more.png");
  } finally {
    await launched.close();
  }
});

test("headers only beside the main message leave the other rail's body open", async () => {
  // Stopping the side panels' fold-and-reopen loop must not take away a body
  // that still fits above the main message.
  const userDataDir = scratchDir("infinitary-side-margin-");
  seedHeaderStack(userDataDir, "left", 8);
  seedHeaderStack(userDataDir, "right", 1);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    await expect(page.locator('[data-side-panel="right1"]')).toBeAttached({ timeout: 30_000 });
    // The 560 px message starts 5 px past the left rail: in its air, not on it.
    await resizeWindow(app, page, { width: 1170, height: 650 });
    await page.evaluate(() => {
      const collapsed: Record<string, boolean> = { activity: true, right1: false };
      for (let i = 1; i <= 8; i += 1) collapsed[`left${i}`] = true;
      return window.infinitary.settings.setLayout({
        collapsedPanels: collapsed,
        hiddenPanels: {},
        placements: {},
      });
    });
    await expect(page.locator('[data-rail="right"]')).toHaveAttribute("data-rail-lifted", "");
    await expect.poll(() => layoutChanges(page)).toBe(0);
    // The panel's own words, in its frame: the body also holds a frame's refusal.
    const frame = panelBody(page, "right1");
    await expect(frame.getByText("right1")).toBeVisible();
    await capture(launched, "side-margin.png");
  } finally {
    await launched.close();
  }
});

test("a header-only rail keeps the create-panel invitation at its top, in reach", async () => {
  // The header-only fallback (docs/renderer.md) keeps the create-panel
  // invitation above the rail's headers, clear of the main message.
  const userDataDir = scratchDir("infinitary-invitation-");
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  // Three finished tasks bring the slot (docs/first-launch.md); the backlog
  // item and the scheduled prompt dock Tasks and Automation on the right.
  for (let n = 1; n <= 3; n += 1) {
    seedTask(tasks, { id: `done${n}`, title: `Finished work ${n}`, status: "completed" });
    tasks.close(`done${n}`, { status: "done", reason: "merged", actor: "captain" });
  }
  seedTask(tasks, { id: "t1", title: "Backlog item", status: "queued", startPolicy: "on-request" });
  new Scheduler({
    store: new ScheduleStore(db),
    notify: () => null,
    broadcastEvent: () => {},
  }).create(
    { kind: "once", at: Date.now() + 28 * 24 * 60 * 60_000 },
    "Audit the dependencies.",
    true,
    "Weekly audit",
  );
  db.close();
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    await expect(page.locator("[data-create-panel-slot]")).toBeVisible({ timeout: 30_000 });
    await chooseSize(page, 150);
    await resizeWindow(app, page, { width: 1350, height: 660 });
    await page.evaluate(() =>
      window.infinitary.settings.setLayout({
        collapsedPanels: { activity: false, now: true, automation: true },
        hiddenPanels: {},
        placements: {},
      }),
    );
    const rail = page.locator('[data-rail="left"]');
    await expect(rail).toHaveAttribute("data-rail-headers-only", "");
    await expect.poll(() => layoutChanges(page)).toBe(0);
    await capture(launched, "invitation.png");
    // A trial click fails on a control drawn under the message.
    await page.locator("[data-create-panel-slot-ask]").click({ trial: true });
    await page.locator("[data-create-panel-slot-hide]").click({ trial: true });
    const slot = await page.locator("[data-create-panel-slot]").boundingBox();
    const header = await page.locator('[data-side-panel="activity"] > header').boundingBox();
    const dock = await page.locator("[data-prompt-dock]").boundingBox();
    if (!slot || !header || !dock) throw new Error("not drawn");
    expect(intersects(slot, dock), "invitation clear of the message").toBe(false);
    expect(slot.y + slot.height, "invitation above the headers").toBeLessThan(header.y);
  } finally {
    await launched.close();
  }
});
