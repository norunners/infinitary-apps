import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { seedMockModelCatalog } from "./accountFixtures";
import { endCommands, run, runEnv } from "./commandRun";
import { MOCK_PANEL_ID, MOCK_PANEL_REPORT, MOCK_PANEL_TITLE } from "./crewScripts";
import { launchApp } from "./launch";
import { mockModelsJson } from "./mockModels";
import { type MockProviderServer, type Scenario, startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import { providerMessages } from "./providerRequest";
import { panelOnRail } from "./scenarios/panelOnRail";
import { PERSONAL_PANEL_PROMPT_MARKER, personalPanels } from "./scenarios/personalPanels";

/**
 * A crewmate photographs the panel it builds when the first mate runs in
 * `<app> run` and the window is opened beside it, as the packaged desktop
 * app does (docs/run.md, "The window opened beside it"; outside issue #654).
 * The command's own program draws no window, so `capture_panel` is taken by
 * the window's program (docs/personal-panels.md, "Placed on the rail"): its
 * draft drawn out of sight, then the panel docked on its rail, on the left
 * rail where a panel that names none lands and on the right rail a manifest
 * names. Data: the crew script's Tokyo clock panel. Shared resources: one
 * mock provider per test, one command and its window on their own loopback port.
 */

test.afterEach(endCommands);

/** The crewmate's `capture_panel` answers, in order, from its newest request that carries them. */
function captureAnswers(provider: MockProviderServer): string[] {
  let answers: string[] = [];
  for (const body of provider.requestBodies()) {
    const read = providerMessages(body)
      .filter((message) => message.role === "tool")
      .map((message) => message.text)
      .filter(
        (text) =>
          text.startsWith(`Captured "${MOCK_PANEL_ID}"`) ||
          text.startsWith(`Could not capture "${MOCK_PANEL_ID}"`),
      );
    if (read.length > answers.length) answers = read;
  }
  return answers;
}

/** A PNG file's width and height, from its header chunk. */
function pngSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(file);
  expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

for (const rail of ["left", "right"] as const) {
  test(`beside a command, a crewmate photographs its draft and its panel docked on the ${rail} rail`, async () => {
    test.setTimeout(300_000);
    const scenarios: Scenario[] = rail === "right" ? [panelOnRail("right")] : [];
    const provider = await startMockProvider({ scenarios: [...scenarios, personalPanels] });
    try {
      const userDataDir = scratchDir("infinitary-capture-beside-");
      seedMockModelCatalog(userDataDir, mockModelsJson(provider.port));
      const ran = run(await runEnv(userDataDir));
      await ran.started();
      const opened = await launchApp({ userDataDir });
      try {
        const { page } = opened;
        const input = promptInput(page);
        await input.click();
        await input.fill(`${PERSONAL_PANEL_PROMPT_MARKER} ${MOCK_PANEL_TITLE}`);
        await input.press("Enter");
        // The crew script captures its draft, places it, captures it again, then reports.
        await expect
          .poll(() => provider.requestBodies().some((body) => body.includes(MOCK_PANEL_REPORT)), {
            timeout: 180_000,
          })
          .toBe(true);
        await expect(
          page.locator(`[data-rail="${rail}"] [data-side-panel="${MOCK_PANEL_ID}"]`),
        ).toBeVisible({ timeout: 30_000 });

        const answers = captureAnswers(provider);
        expect(answers, answers.join("\n\n")).toHaveLength(2);
        // The draft first, drawn out of sight, then the version place put on the rail.
        expect(answers[0]).toContain("drawn out of sight");
        expect(answers[1]).toContain("docked on the captain's rail");

        // The docked capture wrote both themes under the crewmate's own folder.
        const crewmates = join(userDataDir, "crewmates");
        const captures = readdirSync(crewmates)
          .map((task) => join(crewmates, task, "captures"))
          .filter((dir) => existsSync(dir));
        expect(captures).toHaveLength(1);
        for (const theme of ["dark", "light"]) {
          const size = pngSize(join(captures[0] as string, `${MOCK_PANEL_ID}-${theme}.png`));
          expect(size.width).toBeGreaterThan(0);
          expect(size.height).toBeGreaterThan(0);
        }
      } finally {
        await opened.close();
        ran.child.kill("SIGTERM");
        await ran.exited;
      }
    } finally {
      await provider.close();
    }
  });
}
