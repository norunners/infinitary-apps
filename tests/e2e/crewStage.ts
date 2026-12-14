import type { Page } from "@playwright/test";

/**
 * The point of the camera's room, on the bare stage, farthest from every
 * crewmate, and the crewmates' places it was chosen from: each crewmate on
 * this stage carries a press target that moves with it.
 */
export function farthestBareStage(page: Page) {
  return page.evaluate(() => {
    const scene = document.querySelector("[data-crew-scene]");
    const inset = (side: string) =>
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(`--crew-outline-${side}`),
      );
    const crew = [...document.querySelectorAll("[data-crew-model-name], [data-crew-mark]")].flatMap(
      (target) => {
        if (target.getClientRects().length === 0) return [];
        const box = target.getBoundingClientRect();
        return [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
      },
    );
    let point: { x: number; y: number; room: number } | null = null;
    for (let y = inset("top") + 4; y < innerHeight - inset("bottom"); y += 8) {
      for (let x = inset("left") + 4; x < innerWidth - inset("right"); x += 8) {
        const at = document.elementFromPoint(x, y);
        if (!scene || !at || !(at.contains(scene) || at.matches("[data-crew-layer]"))) continue;
        const room = Math.min(...crew.map((c) => Math.hypot(c.x - x, c.y - y)));
        if (!point || room > point.room) point = { x, y, room };
      }
    }
    return { point, crew };
  });
}
