import { expect, test } from "@playwright/test";
import { clusterFixture } from "./clusterFixture";
import { crewInspecting, crewSummary, nextFrame } from "./crew";
import { farthestBareStage } from "./crewStage";
import { launchApp } from "./launch";
import { resizeWindow, settled } from "./layout";
import { expandDock, hideRecord, recordCard } from "./rails";
import { pressWindowKey } from "./windowKeys";

test("the approved crew camera pans, zooms at the pointer and returns to fit", async () => {
  const app = await launchApp({ userDataDir: clusterFixture([12, 8]), withMockProvider: true });
  try {
    const { page } = app;
    await resizeWindow(app.app, page, { width: 960, height: 640 });
    await expandDock(page, "activity");
    await expandDock(page, "now");
    const scene = page.locator("[data-crew-scene]");
    const browsing = page.locator("html[data-crew-browsing]");
    const formation = page.locator("[data-crew-formation]");
    const center = () =>
      formation.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return {
          x: (box.left + box.right) / 2,
          scale: box.width / (element as HTMLElement).offsetWidth,
        };
      });
    await expect.poll(async () => (await center()).scale < 1).toBe(true);
    await expect
      .poll(() =>
        scene.evaluate(
          (element) =>
            !element.getAnimations().some((animation) => animation.playState === "running"),
        ),
      )
      .toBe(true);
    const rest = await center();
    const pointer = Math.round(rest.x + 40);
    await page.mouse.move(pointer, 300);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -150);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await center()).scale).toBe(1);
    const zoom = await center();
    expect((pointer - zoom.x) / zoom.scale).toBeCloseTo((pointer - rest.x) / rest.scale, 0);
    await page.mouse.wheel(85, 0);
    await expect.poll(async () => (await center()).x).toBeLessThan(zoom.x);
    const panned = await center();
    await page.mouse.move(500, 340);
    await page.mouse.down();
    await page.mouse.move(550, 340, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => (await center()).x).toBeGreaterThan(panned.x);
    // A crewmate passing under the double-click takes its first click and
    // opens its record, and crowded planes keep every point of their path
    // only briefly bare. So the stage stands still, as reduced motion holds
    // it, from choosing the point until the press lands.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { point: bare } = await settled(page, () => farthestBareStage(page));
    if (!bare) throw new Error("The camera's room shows no bare stage");
    await page.mouse.move(bare.x, bare.y);
    await nextFrame(page);
    expect(await crewInspecting(page), "The chosen bare stage is on a crewmate").toBeNull();
    await page.mouse.dblclick(bare.x, bare.y);
    await expect.poll(async () => (await center()).scale).toBeCloseTo(rest.scale);
    await page.emulateMedia({ reducedMotion: null });

    await pressWindowKey(app.app, "C", ["meta", "shift"]);
    await expect(browsing).toHaveCount(1);
    await expect(scene).toBeFocused();
    await page.mouse.move(pointer, 300);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -150);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await center()).scale).toBe(1);
    const beforeKey = await center();
    await pressWindowKey(app.app, "Right");
    await expect.poll(async () => (await center()).x).toBeLessThan(beforeKey.x);
    await pressWindowKey(app.app, "Tab");
    await expect(page.locator("[data-crew-model-name]:focus")).toHaveCount(1);
    await pressWindowKey(app.app, "0");
    await expect.poll(async () => (await center()).scale).toBeCloseTo(rest.scale);
    await pressWindowKey(app.app, "Escape");
    await expect(browsing).toHaveCount(0);
    await expect(page.locator("[data-crew-model-name]:focus, [data-crew-mark]:focus")).toHaveCount(
      0,
    );

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.mouse.move(pointer, 300);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -150);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await center()).scale).toBe(1);

    // The approved still press must also work on painted glyphs with no DOM hit target.
    const targets = page.locator("[data-crew-model-name]:visible");
    const glyph = await targets.evaluateAll((buttons) => {
      const left = document.querySelector('[data-rail="left"]')?.getBoundingClientRect().right ?? 0;
      const right =
        document.querySelector('[data-rail="right"]')?.getBoundingClientRect().left ?? innerWidth;
      return buttons
        .map((button) => {
          const box = button.getBoundingClientRect();
          return {
            id: button.getAttribute("data-crew-model-name"),
            x: box.x + box.width / 2,
            y: box.y + box.height / 2,
          };
        })
        .find(
          ({ x, y }) => x > left && x < right && y > innerHeight / 5 && y < (innerHeight * 4) / 5,
        );
    });
    if (!glyph?.id) throw new Error("No painted crewmate is in the zoomed room");
    const mask = await page.addStyleTag({
      content: "[data-crew-model-name] { pointer-events: none !important; }",
    });
    await page.mouse.move(glyph.x, glyph.y);
    await expect(crewSummary(page)).toHaveAttribute("data-crew-summary", glyph.id);
    await pressWindowKey(app.app, "Escape");
    await expect(crewSummary(page)).toHaveCount(0);
    await page.mouse.down();
    await page.mouse.up();
    await expect(recordCard(page)).toHaveAttribute("data-task-record", glyph.id);
    await mask.evaluate((node) => {
      node.parentNode?.removeChild(node);
    });
    await hideRecord(page).click();
    const crewmate = page.locator('[data-crew-model-name="sample-0-0"]');
    await crewmate.click();
    await expect(recordCard(page)).toHaveAttribute("data-task-record", "sample-0-0");
  } finally {
    await app.close();
  }
});
