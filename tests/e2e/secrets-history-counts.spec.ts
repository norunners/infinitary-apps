import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { formatDate } from "../../src/shared/i18n/format";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRET_STATE_WORDS, SECRETS_WORDS } from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import type { LaunchedApp } from "./launch";
import { launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { runFromSearch } from "./windowKeys";

/**
 * INF-11679's captain words - adding a model "is the consent for it to be
 * used already" - and INF-11957's captain choice to cap the Use history lines
 * such uses make (docs/secrets.md, "History"): a person who added Exa with
 * their own key sees the newest ten searches one by one in Secrets → Use
 * history and the older ones counted on one line a day; once a hundred wait,
 * the journal folds them on disk, and a restart reads the same history. Exa is
 * a local stand-in answering in its API's documented shape; Secrets is the
 * harness's disposable custody.
 */

const EXA_KEY = "invented-exa-key-for-the-journey";

let launched: LaunchedApp | undefined;
const stops: (() => Promise<void>)[] = [];
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  while (stops.length) await stops.pop()?.();
});

async function exaStandIn(): Promise<string> {
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          requestId: "invented",
          results: [
            {
              title: "BrowserWindow | Electron",
              url: "https://www.electronjs.org/docs/latest/api/browser-window",
              highlights: ["Shows the window but doesn't focus on it."],
            },
          ],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stops.push(() => new Promise((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/search`;
}

/** Searches Exa `count` times with the added key, numbered from `from`, as a crewmate's searches do. */
async function search(app: LaunchedApp, from: number, count: number): Promise<void> {
  const ended = await app.app.evaluate(
    (_electron, { from, count }) =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
        const outcomes: boolean[] = [];
        for (let n = from; n < from + count; n += 1)
          outcomes.push(
            (await services.webSearchKeys.search("exa-key", `electron showInactive ${n}`)).searched,
          );
        return outcomes;
      }),
    { from, count },
  );
  expect(ended).toEqual(Array.from({ length: count }, () => true));
}

async function history(page: Page) {
  return (await page.evaluate(() => window.infinitary.secrets.view())).history;
}

/** The journal's requested lines, one for each use it still holds whole. */
function journaledUses(userDataDir: string): number {
  const journals = readdirSync(userDataDir, { recursive: true, encoding: "utf8" }).filter((path) =>
    path.endsWith("history.jsonl"),
  );
  expect(journals).toHaveLength(1);
  return readFileSync(join(userDataDir, journals[0] as string), "utf8")
    .split("\n")
    .filter((line) => line.includes('"kind":"requested"')).length;
}

test("Use history lists an added key's newest ten searches and counts the rest by day, the same after the journal folds and the app restarts", async () => {
  test.setTimeout(4 * 60_000);
  const url = await exaStandIn();
  const userDataDir = scratchDir("infinitary-history-counts-");
  launched = await launchSecrets({ userDataDir, env: { INFINITARY_EXA_SEARCH_URL: url } });
  const first = launched;
  expect(
    await first.app.evaluate(
      (_electron, key) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(({ services }) =>
          services.webSearchKeys.add("exa-key", key),
        ),
      EXA_KEY,
    ),
  ).toEqual({ added: true });

  await test.step("after thirteen searches, the newest ten show one by one and the three before count on one line", async () => {
    await search(first, 1, 13);
    const uses = await history(first.page);
    const counted = uses.filter((use) => use.counted);
    expect(uses.filter((use) => !use.counted)).toHaveLength(10);
    // A day's line: thirteen searches seconds apart rarely cross midnight, and then make two.
    expect(counted.reduce((sum, use) => sum + (use.counted?.uses ?? 0), 0)).toBe(3);
    expect(uses.every((use) => use.state === "completed" && use.signIn)).toBe(true);

    await runFromSearch(first.app, first.page, "settings.secrets");
    const summary = await secretsArea(first.page, "history");
    await expect(summary).toContainText(SECRETS_WORDS.historySummary(13, SECRETS_WORDS.today));
    const section = settingsSection(first.page, "secrets");
    await expect(section.locator("[data-secret-history-item]")).toHaveCount(10 + counted.length);
    const rows = section.locator("[data-secret-history-counted]");
    await expect(rows).toHaveCount(counted.length);
    const newest = counted.at(-1);
    if (!newest?.counted) throw new Error("No counted line.");
    // Use history lists the newest first, so the newest counted line is the first counted row.
    await expect(rows.first()).toContainText(
      m.settingsSecretsCountedUses({
        count: newest.counted.uses,
        day: formatDate(newest.requestedAt, { dateStyle: "medium" }),
      }),
    );
    await expect(rows.first()).toContainText(
      m.settingsSecretsCountedEnded({
        state: SECRET_STATE_WORDS.completed,
        uses: String(newest.counted.uses),
      }),
    );
    expect(journaledUses(userDataDir)).toBe(13);
  });

  const before =
    await test.step("a hundred and twelve more fold a hundred of them into the journal's counted line", async () => {
      await search(first, 14, 112);
      const uses = await history(first.page);
      expect(uses.filter((use) => !use.counted)).toHaveLength(10);
      expect(uses.reduce((sum, use) => sum + (use.counted?.uses ?? 1), 0)).toBe(125);
      // The fold came at the hundred-and-tenth: ten whole, fifteen counted since.
      expect(journaledUses(userDataDir)).toBe(25);
      return uses;
    });

  await test.step("after a restart, Use history reads the same", async () => {
    const slots = await first.app.evaluate(() =>
      [...(globalThis as SecretsJourneyGlobal).secretsJourney.custody.slots].map(
        ([slot, bytes]) => [slot, bytes.toString("base64")] as const,
      ),
    );
    await first.close();
    launched = undefined;
    launched = await launchSecrets({
      userDataDir,
      leftCustody: new Map(slots.map(([slot, bytes]) => [slot, Buffer.from(bytes, "base64")])),
      env: { INFINITARY_EXA_SEARCH_URL: url },
    });
    const second = launched;
    expect(await history(second.page)).toEqual(before);
    await runFromSearch(second.app, second.page, "settings.secrets");
    const summary = await secretsArea(second.page, "history");
    await expect(summary).toContainText(SECRETS_WORDS.historySummary(125, SECRETS_WORDS.today));
  });
});
