import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { CREWMATE_TAB_LABEL } from "../../src/shared/crewTranscript";
import { INFO_TAB_LABEL } from "../../src/shared/taskBrowser";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import { crewComposer, crewmateView } from "./crewmateTab";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { MOCK_MODEL_ID, MOCK_MODEL_LABEL, MOCK_PROVIDER_ID } from "./mockModels";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { pressRow, recordCard, reportLine, taskKey } from "./rails";
import { showTabByKeys, taskTabs } from "./taskBrowser";
import { focusOn, typeInto } from "./windowKeys";

/**
 * INF-10069's approved plan, part harness-fit (INF-10097): the words a person
 * types reach the model as a text block of their own, for the first mate and
 * for a line typed to a crewmate, and the home's settings file sets the first
 * mate's effort for a captain turn, medium without it, an operational wake
 * staying low. Read from the request bodies the stand-in model received.
 */

const FIRST_MATE_WORDS = "Paint the stern rail a darker blue";
const CREW_TITLE = "write a short note on the stern rail";
const CREW_LINE = "Name the paint's colour code too";
const WORDS_MARK = String.fromCharCode(0x2064);
const WAKE_HEADER = `${String.fromCharCode(0x2063)}FIRSTMATE_OP: v1 wake crewmate-report: `;

/** The one mock model, as a reasoning model, so Pi sends the turn's effort. */
const reasoningModels = (port: number): string =>
  `${JSON.stringify(
    {
      providers: {
        [MOCK_PROVIDER_ID]: {
          name: "Mock provider",
          baseUrl: `http://127.0.0.1:${port}/v1`,
          api: "openai-completions",
          apiKey: "mock-key",
          models: [
            {
              id: MOCK_MODEL_ID,
              name: MOCK_MODEL_LABEL,
              input: ["text", "image"],
              reasoning: true,
            },
          ],
        },
      },
    },
    null,
    2,
  )}\n`;

type Part = { type: string; text?: string };
type Request = {
  reasoning_effort?: string;
  messages?: Array<{ role: string; content: string | Part[] }>;
};

/** The last user message of a request as its text blocks, in order. */
function lastUserTexts(request: Request): string[] {
  const user = (request.messages ?? []).filter((message) => message.role === "user").at(-1);
  if (!user) return [];
  if (typeof user.content === "string") return [user.content];
  return user.content.filter((part) => part.type === "text").map((part) => part.text ?? "");
}

/** The first request the stand-in received whose last user message's text blocks `holds` accepts. */
async function requestWith(
  launched: LaunchedApp,
  holds: (texts: string[]) => boolean,
): Promise<Request> {
  let found: Request | undefined;
  await expect
    .poll(
      () => {
        found = (launched.mockProvider?.requestBodies() ?? [])
          .map((body) => JSON.parse(body) as Request)
          .find((request) => holds(lastUserTexts(request)));
        return found !== undefined;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  return found as Request;
}

async function crewmateTab(page: Page, key: string, id: string) {
  await pressRow(page, key);
  await expect(recordCard(page)).toHaveAttribute("data-task-record", id);
  const { strip, selected } = taskTabs(page);
  await expect(selected).toHaveText(INFO_TAB_LABEL);
  await expect(strip.locator('[data-task-tab="crewmate"]')).toHaveText(CREWMATE_TAB_LABEL);
  await showTabByKeys(page, "crewmate");
  return crewmateView(page, id);
}

/** A request body in the test's evidence folder, which a passing journeys run keeps. */
function keep(testInfo: TestInfo, name: string, request: Request): void {
  const path = testInfo.outputPath("evidence", name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(request, null, 2)}\n`);
}

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("typed words travel as their own text block, and the effort stays medium without the settings file", async ({}, testInfo) => {
  const launched = await launchApp({ withMockProvider: true, modelsJson: reasoningModels });
  try {
    const { page } = launched;

    await test.step("the first mate's typed words are the last text block, the frame before them", async () => {
      await askFirstmate(page, FIRST_MATE_WORDS);
      const request = await requestWith(launched, (texts) => texts.includes(FIRST_MATE_WORDS));
      keep(testInfo, "first-mate-request.json", request);
      const texts = lastUserTexts(request);
      expect(texts.length).toBeGreaterThan(1);
      expect(texts.at(-1)).toBe(FIRST_MATE_WORDS);
      expect(texts.at(-2)?.endsWith("[user]\n")).toBe(true);
      expect(texts.join("")).toContain(`[user]\n${FIRST_MATE_WORDS}`);
      expect(JSON.stringify(request)).not.toContain(WORDS_MARK);
      expect(request.reasoning_effort).toBe("medium");
    });

    const key =
      await test.step("a crewmate's report wakes the first mate at low effort", async () => {
        const input = promptInput(page);
        await input.click();
        await input.fill(`${SPAWN_PROMPT_MARKER} ${CREW_TITLE}`);
        await input.press("Enter");
        const key = await taskKey(page, CREW_TITLE);
        await expect(reportLine(page, key)).toBeVisible({ timeout: 30_000 });
        await waitForFirstmateIdle(page, 30_000);
        const wake = await requestWith(launched, (texts) =>
          texts.some((text) => text.includes(WAKE_HEADER)),
        );
        keep(testInfo, "first-mate-wake-request.json", wake);
        expect(wake.reasoning_effort).toBe("low");
        return key;
      });

    await test.step("a line typed in the Crewmate tab is its own text block after the host's lead", async () => {
      const id = await page.evaluate(
        async (wanted) =>
          (await window.infinitary.tasks.board()).tasks.find((task) => task.key === wanted)?.id,
        key,
      );
      expect(id).toBeDefined();
      const view = await crewmateTab(page, key, id as string);
      const field = crewComposer(view);
      await focusOn(field);
      await typeInto(field, CREW_LINE);
      await page.keyboard.press("Enter");
      await expect(field).toHaveValue("");
      const request = await requestWith(launched, (texts) => texts.includes(CREW_LINE));
      keep(testInfo, "crewmate-request.json", request);
      const texts = lastUserTexts(request);
      const at = texts.indexOf(CREW_LINE);
      expect(at).toBeGreaterThan(0);
      expect(texts[at - 1]?.trim().length).toBeGreaterThan(0);
      expect(JSON.stringify(request)).not.toContain(WORDS_MARK);
    });
  } finally {
    await launched.close();
  }
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("a home whose settings file names high effort sends a captain turn at high", async ({}, testInfo) => {
  const userDataDir = scratchDir("infinitary-typed-words-effort-");
  // e2e-fixture: input -- Author the home's settings file, which the person writes and the app only reads.
  writeFileSync(join(userDataDir, "settings.json"), '{ "firstmateEffort": "high" }\n');
  const launched = await launchApp({
    withMockProvider: true,
    modelsJson: reasoningModels,
    userDataDir,
  });
  try {
    await askFirstmate(launched.page, FIRST_MATE_WORDS);
    const request = await requestWith(launched, (texts) => texts.includes(FIRST_MATE_WORDS));
    keep(testInfo, "first-mate-high-request.json", request);
    expect(request.reasoning_effort).toBe("high");
    expect(lastUserTexts(request).at(-1)).toBe(FIRST_MATE_WORDS);
  } finally {
    await launched.close();
  }
});
