import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { GateRecord } from "@shared/actionGate";
import { scratchDir } from "../helpers/scratchDirs";
import { userHooksHome } from "./hooksFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import {
  CHECKED_LINE,
  DENY_MARK,
  HOOKS_MARKER,
  hooksResults,
  personalHooks,
} from "./scenarios/personalHooks";

/**
 * INF-11292's approved plan, part personal-hooks: "with Hooks on, a
 * crewmate on ... a Pi model ... is stopped before a call a turned-on hook
 * denies, reads an after-call hook's words in that call's result". A Pi
 * crewmate on the stand-in model runs two shell commands under Full
 * access: the person's guard script, a real file turned on in Settings,
 * denies the first, and an after-call check fails the second's result.
 */

const GUARD_WORDS = "the keel stays sealed";
const CHECK_WORDS = "rivet check failed: 2 loose";

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

async function commission(page: Page, marker: string): Promise<string> {
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${marker}`);
  await input.press("Enter");
  let id = "";
  await expect
    .poll(
      async () => {
        const board = await page.evaluate(() => window.infinitary.tasks.board());
        id = board.tasks.find((row) => row.title.includes(marker))?.id ?? "";
        return id;
      },
      { timeout: 30_000 },
    )
    .not.toBe("");
  return id;
}

async function verdicts(page: Page, taskId: string): Promise<GateRecord[]> {
  const detail = await page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
  return (detail?.events ?? []).flatMap((event) =>
    event.data?.actionGate ? [event.data.actionGate as GateRecord] : [],
  );
}

test("a Pi crewmate is stopped by a hook the person turned on, and reads an after-call hook's words", async () => {
  test.setTimeout(180_000);
  const proof = join(scratchDir("infinitary-hooks-gate-"), "ran.txt");
  writeFileSync(proof, "");
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [personalHooks(proof)],
    prepareHome: userHooksHome(
      (guard) => ({
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: guard }] }],
        PostToolUse: [
          {
            matcher: "Bash",
            hooks: [
              {
                type: "command",
                command: `input=$(cat); case "$input" in *${CHECKED_LINE}*) echo "${CHECK_WORDS}" >&2; exit 2;; esac; exit 0`,
              },
            ],
          },
        ],
      }),
      `input=$(cat); case "$input" in *${DENY_MARK}*) echo "${GUARD_WORDS}" >&2; exit 2;; esac; exit 0`,
    ),
  });
  const { page } = launched;

  await test.step("both hooks are turned on as the person would, at the fingerprint they saw", async () => {
    await page.evaluate(async () => {
      const api = window.infinitary.settings;
      const view = await api.changeHooks({ kind: "enabled", enabled: true });
      for (const row of view.rows)
        await api.changeHooks({ kind: "on", id: row.hook.id, fingerprint: row.hook.fingerprint });
    });
    const view = await page.evaluate(() => window.infinitary.settings.getHooks());
    expect(view.rows.map((row) => row.state)).toEqual(["on", "on"]);
  });

  const taskId = await commission(page, HOOKS_MARKER);

  await test.step("the denied command never runs, the crewmate reads the guard's words, and the stop is recorded", async () => {
    await expect.poll(() => hooksResults.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
    const [denied, checked] = hooksResults;
    expect(denied).toContain(GUARD_WORDS);
    expect(readFileSync(proof, "utf8").split("\n").filter(Boolean)).toEqual([CHECKED_LINE]);
    const records = await verdicts(page, taskId);
    expect(records[0]).toMatchObject({ run: false, step: "hook" });
    writeFileSync(
      test.info().outputPath("hooks-results.json"),
      JSON.stringify(hooksResults, null, 2),
    );
    writeFileSync(test.info().outputPath("hooks-verdicts.json"), JSON.stringify(records, null, 2));
    await test.step("the checked command ran, and its result carries the after-call hook's words", async () => {
      expect(checked).toContain(CHECK_WORDS);
    });
  });
});
