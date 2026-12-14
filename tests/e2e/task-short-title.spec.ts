import { expect, test } from "@playwright/test";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { openDatabase } from "../../src/core/storage/db";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { waitForFirstmateIdle } from "./crew";
import { seedRepo } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { pressWindowKey, typeInto } from "./windowKeys";

/**
 * A task's short title (docs/task-record.md, "A task's short title"): the
 * captain asked for crew labels that can show a description of at most
 * three words, so the first mate writes one with every title it files.
 * The running app saves it on the record and serves it on the board and the
 * task's detail; one over the room is refused and nothing is filed.
 * Its data is one disposable project in the launcher's private home.
 */

async function ask(app: LaunchedApp, words: string, calls: ScriptedCall[]): Promise<string[]> {
  if (!app.mockProvider) throw new Error("Asking Firstmate needs the mock provider");
  await waitForFirstmateIdle(app.page);
  const answer = app.mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    calls,
  );
  const input = promptInput(app.page);
  await pressWindowKey(app.app, "l", ["meta"]);
  await expect(input).toBeFocused();
  await typeInto(input, words);
  await input.press("Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
  return answer.outcome().results;
}

test("a task filed with a short title keeps it on the board and in its detail, and one too long is refused", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-task-short-title-");
  const { repoDir } = seedRepo(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, { id: "repo-harbour", path: repoDir, name: "harbour", key: "HAR", runsOn: null });
  db.close();

  const launched = await launchApp({ withMockProvider: true, userDataDir });
  try {
    const { page } = launched;
    const file = (title: string, shortTitle: string) =>
      ask(launched, `File ${title}.`, [
        {
          name: "create_task",
          args: {
            title,
            short_title: shortTitle,
            goal: `${title}, done.`,
            user_words: `file ${title}`,
            repo_id: "repo-harbour",
            start_policy: "on-request",
          },
        },
      ]);

    await test.step("the short title is saved and read back on the board and in the detail", async () => {
      const [planned] = await file("Fix the footer links on the pricing page", "Footer fix");
      const [, id] = /\(task_id ([^)]+)\)/.exec(planned ?? "") ?? [];
      if (!id) throw new Error(`No task was filed: ${planned}`);
      const board = await page.evaluate(() => window.infinitary.tasks.board());
      expect(board.tasks.find((task) => task.id === id)?.shortTitle).toBe("Footer fix");
      const detail = await page.evaluate((task) => window.infinitary.tasks.detail(task), id);
      expect(detail.shortTitle).toBe("Footer fix");
    });

    await test.step("a short title over three words is refused, naming its room, and nothing is filed", async () => {
      const title = "Let crew labels show a short description";
      const [refused] = await file(title, "Crew label setting choice");
      expect(refused).toContain("The short title is 4 words and 25 characters");
      const board = await page.evaluate(() => window.infinitary.tasks.board());
      expect(board.tasks.some((task) => task.title === title)).toBe(false);
    });
  } finally {
    await launched.close();
  }
});
