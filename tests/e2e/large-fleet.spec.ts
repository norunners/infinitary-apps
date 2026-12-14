import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { HOME_COMPUTER } from "../../src/renderer/src/character/crew/computers";
import staged from "../fixtures/crew-orbits/large-fleet-settings.json" with { type: "json" };
import { scratchDir } from "../helpers/scratchDirs";
import { clusterFixture } from "./clusterFixture";
import { waitForFirstmateIdle } from "./crew";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { DISCARD_PROMPT_MARKER, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { taskKey } from "./rails";
import { noteDone } from "./stack";

/**
 * INF-10492, the captain's pick C, "Galaxy: the orbits unwind into two spiral
 * arms", as a reward for a large fleet: past 48 crew each formation becomes a
 * galaxy on its own count, and at 48 or fewer it glides back to its orbits.
 * Home starts at 48 beside one computer's cluster of 49 and another's of 48,
 * so only the first cluster takes the galaxy; the first mate then commissions
 * a 49th crewmate at home, which takes the galaxy too, and drops it, which
 * brings home's orbits back. The near layer publishes settled galaxies in
 * `data-large-fleet` and unfinished transitions in `data-gliding-fleets`;
 * it needs only the hermetic launcher and shares nothing with another test.
 */

function initGitRepo(): string {
  const dir = scratchDir("infinitary-repo-");
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args]);
  git("init", "--initial-branch=main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@localhost");
  writeFileSync(join(dir, "README.md"), "# Test repo\n");
  git("add", "-A");
  git("commit", "-m", "init");
  return dir;
}

const galaxies = async (page: Page) =>
  ((await page.locator('canvas[data-crew-layer="near"]').getAttribute("data-large-fleet")) ?? "")
    .split(" ")
    .filter(Boolean)
    .sort();

test("each formation becomes a galaxy past 48 crew on its own count, and home glides back at 48", async () => {
  test.setTimeout(4 * 60_000);
  const limit = staged.large_fleet.threshold;
  const app = await launchApp({
    userDataDir: clusterFixture([limit, limit + 1, limit]),
    withMockProvider: true,
  });
  try {
    const { page } = app;
    await resizeWindow(app.app, page, { width: 1280, height: 800 });
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const computerOf = (id: string) =>
      board.tasks.find((task) => task.id === id)?.executionDeviceId ?? "";
    const large = computerOf("sample-1-0");
    expect(large).not.toBe("");
    expect(computerOf("sample-2-0")).not.toBe(large);

    await test.step("only the cluster of 49 takes the galaxy", async () => {
      await expect.poll(() => galaxies(page), { timeout: 60_000 }).toEqual([large]);
    });

    const repo = initGitRepo();
    await page.evaluate((path) => window.infinitary.repos.setup({ kind: "adopt", path }), repo);
    const title = `survey in ${basename(repo)}`;
    const input = promptInput(page);

    await test.step("a 49th crewmate at home brings home into the galaxy", async () => {
      await waitForFirstmateIdle(page);
      await input.click();
      await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await input.press("Enter");
      await taskKey(page, title);
      await expect
        .poll(() => galaxies(page), { timeout: 60_000 })
        .toEqual([HOME_COMPUTER, large].sort());
    });

    await test.step("dropping it brings home's orbits back", async () => {
      await waitForFirstmateIdle(page, 30_000);
      await input.click();
      await input.fill(`${DISCARD_PROMPT_MARKER}${title}`);
      await input.press("Enter");
      // The drop note covers the stage and pauses its frame loop until the note closes.
      await noteDone(page).click();
      await expect.poll(() => galaxies(page), { timeout: 60_000 }).toEqual([large]);
      await expect(page.locator('canvas[data-crew-layer="near"]')).toHaveAttribute(
        "data-gliding-fleets",
        "",
        { timeout: 60_000 },
      );
    });
  } finally {
    await app.close();
  }
});
