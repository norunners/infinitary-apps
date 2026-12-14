import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { appPathsFor } from "../../src/core/paths";
import * as m from "../../src/shared/i18n/messages.generated";
import { MOVING_BOX_MP4 } from "../helpers/mp4Fixture";
import { scratchDir } from "../helpers/scratchDirs";
import { panelBody } from "./frames";
import { launchApp } from "./launch";
import { atRest, resizeWindow } from "./layout";
import { panelHeaderButton, shownPanelCardBody } from "./panelCards";
import { seedPersonalWorkspace } from "./personalFixtures";
import { heroShot, regionShot, windowShot } from "./pictures";
import { focusOn, pressKey } from "./windowKeys";

const PANEL = "reports";
const FIXTURE = join(process.cwd(), "tests", "fixtures", "panel-files", PANEL);
const REPORT = resolve("tests/fixtures/pdf/boiler-service-report.pdf");
const REPORT_PAGES = 3;
/** Words in a file named .pdf: its own bytes say no kind the viewer shows. */
const NOTE = resolve("tests/fixtures/panel-files/outside/note.pdf");

const viewer = (page: Page) => page.locator("[data-file-viewer]");
const meta = (page: Page) => viewer(page).locator("[data-file-viewer-meta]");

/** The viewer wholly faded in, so a picture of the window holds nothing behind it half drawn. */
async function settled(page: Page) {
  await expect(viewer(page)).toHaveCSS("opacity", "1");
  await atRest(viewer(page));
}

/** The panel's server keeps the file at `path` through the app, as its own action does. */
function keep(page: Page, path: string, name?: string) {
  return page.evaluate(([panel, input]) => window.infinitary.plugins.invoke(panel, "keep", input), [
    PANEL,
    { path, ...(name === undefined ? {} : { name }) },
  ] as const);
}

/**
 * Outside issue #623's plan, part 2: a panel's `server.ts` keeps a PDF or a
 * video with `context.files.keep(path, { name })`, and its rail page and its
 * cards show one with `props.files.show(id)` in the app's own viewer, only
 * on the captain's own press while the panel's frame holds focus. The host
 * refuses a kind the viewer does not show by the file's own bytes, and the
 * copies go when the panel is removed.
 */
test("a panel shows the PDF and video its server kept in the app's viewer, only on the captain's press", async () => {
  const userDataDir = scratchDir("infinitary-e2e-panel-kept-files-");
  seedPersonalWorkspace(userDataDir, FIXTURE, PANEL);
  const kept = join(appPathsFor(userDataDir).panelFilesDir, PANEL);
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  const launched = await launchApp({ userDataDir });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1600, height: 900 });
    const body = panelBody(page, PANEL);
    await expect(body.locator("[data-fixture]")).toBeVisible({ timeout: 30_000 });

    // Section: keep answers what shows each file, and refuses a kind the viewer does not show by its bytes.
    const report = await keep(page, REPORT, "Boiler service.pdf");
    const walk = await keep(page, MOVING_BOX_MP4, "Walkthrough.mp4");
    expect(report).toMatchObject({ ok: true, result: { name: "Boiler service.pdf", kind: "pdf" } });
    expect(walk).toMatchObject({ ok: true, result: { name: "Walkthrough.mp4", kind: "video" } });
    const refused = await keep(page, NOTE);
    expect(refused).toMatchObject({ ok: false });
    expect(refused.ok ? "" : refused.error).toContain("not a kind the app's viewer shows");
    expect(readdirSync(kept).filter((name) => name.endsWith(".file"))).toHaveLength(2);

    // Section: Show on the rail page opens the PDF on its first page, and Esc gives focus back.
    const show = (name: string) => body.locator(`[data-fixture-show="${name}"]`);
    await pressKey(show("Boiler service.pdf"), "Enter");
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page).locator("[data-file-viewer-name]")).toHaveText("Boiler service.pdf");
    await expect(meta(page)).toContainText(`1 / ${REPORT_PAGES} · `);
    await expect(viewer(page).locator("[data-file-viewer-page]")).toHaveText(
      m.uiFileViewerPage({ page: "1", pages: String(REPORT_PAGES) }),
    );
    if (evidence) {
      // The viewer fades in: the picture waits for it to settle.
      await settled(page);
      await windowShot(page, join(evidence, "panel-shows-pdf-after.png"));
      await heroShot(app, page, { region: viewer(page), name: "panel-kept-files" });
    }
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);
    await expect(show("Boiler service.pdf")).toBeFocused();

    // Section: the video waits for the captain's Space.
    await pressKey(show("Walkthrough.mp4"), "Enter");
    const player = viewer(page).locator("[data-file-viewer-player]");
    await expect(player).toHaveAttribute("data-file-viewer-player", "paused");
    if (evidence) {
      await settled(page);
      await windowShot(page, join(evidence, "panel-shows-video-after.png"));
    }
    await page.keyboard.press(" ");
    await expect(player).toHaveAttribute("data-file-viewer-player", /playing|ended/);
    await page.keyboard.press("Escape");
    await expect(show("Walkthrough.mp4")).toBeFocused();

    // Section: a show the page asks on its own once focus left its frame opens nothing.
    const later = body.locator("[data-fixture-later]");
    await pressKey(body.locator('[data-fixture-show-later="Boiler service.pdf"]'), "Enter");
    await focusOn(
      page
        .locator(`[data-side-panel="${PANEL}"]`)
        .getByRole("button", { name: "Collapse Reports" }),
    );
    await expect(later).toHaveAttribute("data-fixture-later", "false");
    await expect(viewer(page)).toHaveCount(0);

    // Section: a file the panel never kept opens nothing, even on a press.
    const foreign = body.locator("[data-fixture-show-foreign]");
    await pressKey(foreign, "Enter");
    await expect(later).toHaveAttribute("data-fixture-later", "never kept: false");
    await expect(viewer(page)).toHaveCount(0);

    // Section: the panel's own card shows the same file.
    await panelHeaderButton(page, PANEL, "shelf").click();
    const shelf = shownPanelCardBody(page, PANEL, "shelf");
    await pressKey(shelf.locator('[data-fixture-shelf-show="Walkthrough.mp4"]'), "Enter");
    await expect(viewer(page).locator("[data-file-viewer-name]")).toHaveText("Walkthrough.mp4");
    await expect(player).toHaveAttribute("data-file-viewer-player", "paused");
    if (evidence)
      await regionShot(viewer(page), join(evidence, "panel-card-shows-video-after.png"));
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);

    // Section: removing the panel lets its copies go.
    const removed = await page.evaluate(
      (panel) => window.infinitary.plugins.personal.remove(panel),
      PANEL,
    );
    expect(removed).toMatchObject({ removed: true });
    expect(existsSync(kept)).toBe(false);
  } finally {
    await launched.close();
  }
});
