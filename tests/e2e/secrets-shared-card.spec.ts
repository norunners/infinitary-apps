import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRET_ROWS_WORDS, SECRETS_WORDS, secretRowField } from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { resizeWindow } from "./layout";
import { regionShot } from "./pictures";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { settingsSection } from "./settings";
import { shownCard, shownEntry } from "./stack";
import { focusOn, pressKey, pressWindowKey, runFromSearch, untilFocused } from "./windowKeys";

/**
 * INF-10968's approved plan, part 1, for the outside request #901 (approving
 * a series of secret uses asked for the system password once per use): crew
 * uses that wait together share one Secrets card, answered fully by keys; in
 * Settings, Review request on a waiting row brings that shared card forward
 * and Cancel request takes only its own row off it (docs/secrets.md, "Uses
 * that wait together"; docs/keyboard.md).
 * Data: `launchSecrets`' disposable custody and counting confirmation, one
 * invented secret, three tasks and a shell script that notes each run.
 * Completion signal: the card's rows and buttons, the Settings waiting list,
 * the confirmation count and which runs the script noted.
 * Prerequisites: Electron and the built renderer; no account, native store or
 * network.
 */

const LABEL = "Release signing key";
const TASKS = [
  { id: "shared-card-task-a", title: "Publish the docs site" },
  { id: "shared-card-task-b", title: "Upload the nightly build" },
  { id: "shared-card-task-c", title: "Check the staging release" },
];

test("crew uses that wait together share one Secrets card, answered by keys and from Settings", async () => {
  test.setTimeout(180_000);
  const cwd = realpathSync(scratchDir("secrets-shared-card-"));
  const ran = join(cwd, "ran");
  writeFileSync(join(cwd, "upload.sh"), `test -n "$KEY" && echo "$1" >> "${ran}"\n`);
  const runs = () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n").sort() : []);
  const launched = await launchSecrets();
  const { app, page } = launched;
  try {
    await resizeWindow(app, page, { width: 1280, height: 900 });
    const asked = await app.evaluate(
      async (_electron, { label, tasks, cwd }) => {
        const services = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services;
        const view = await services.secrets.put({
          label,
          value: "invented-release-signing-value",
          expectedVersion: 0,
          expectedRevision: null,
          environment: "",
        });
        const ref = view.entries.find((entry) => entry.label === label)?.ref ?? "";
        const requests: string[] = [];
        for (const [i, task] of tasks.entries()) {
          services.tasks.create({ ...task, prompt: task.title, repoId: null });
          const receipt = await services.secrets.commandFor({ task: task.id }).inject({
            id: `upload-${i}`,
            reason: task.title,
            cwd,
            argv: ["/bin/sh", "upload.sh", `--run-${i}`],
            env: { KEY: ref },
          });
          requests.push(receipt.request);
        }
        return requests;
      },
      { label: LABEL, tasks: TASKS, cwd },
    );
    const [a, , c] = asked as [string, string, string];
    const three = SECRET_ROWS_WORDS.title(3);
    const two = SECRET_ROWS_WORDS.title(2);
    const confirmations = () =>
      app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations);

    await test.step("Review request on a waiting row brings the shared card forward", async () => {
      await runFromSearch(app, page, "settings.secrets");
      const waiting = settingsSection(page, "secrets").locator("[data-secret-waiting]");
      await expect(waiting).toHaveCount(3);
      await pressKey(
        waiting.nth(2).getByRole("button", { name: SECRETS_WORDS.waiting, exact: true }),
        "Enter",
      );
      await expect(page.locator("[data-settings-column]")).toHaveCount(0);
      await expect(shownCard(page, three)).toBeVisible();
      const body = cardBody(page, three).locator("body");
      for (const task of TASKS) await expect(body).toContainText(task.title);
      await regionShot(shownEntry(page), test.info().outputPath("shared-card-three-rows.png"));
    });

    await test.step("Cancel request takes only its own row off the card", async () => {
      await runFromSearch(app, page, "settings.secrets");
      const waiting = settingsSection(page, "secrets").locator("[data-secret-waiting]");
      await pressKey(
        waiting.nth(1).getByRole("button", { name: m.settingsSecretsCancelRequest(), exact: true }),
        "Enter",
      );
      await expect(waiting).toHaveCount(2);
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-settings-column]")).toHaveCount(0);
      await expect(shownCard(page, two)).toBeVisible();
      await expect(cardBody(page, two).locator("body")).not.toContainText(TASKS[1]?.title ?? "");
    });

    await test.step("a row is unticked and the card answered by keys", async () => {
      const body = cardBody(page, two);
      const boxA = body.locator(`input[name="${secretRowField(a)}"]`);
      const boxC = body.locator(`input[name="${secretRowField(c)}"]`);
      await expect(boxA).toBeChecked();
      await expect(boxC).toBeChecked();
      await regionShot(shownEntry(page), test.info().outputPath("shared-card-ticked.png"));
      // ⌘J lands on the first row's box; Enter on a box goes on to the next
      // row's without changing it, and Space unticks it (docs/keyboard.md).
      const once = shownEntry(page).getByRole("button", { name: SECRETS_WORDS.once, exact: true });
      await focusOn(once);
      await pressWindowKey(app, "J", ["meta"]);
      await untilFocused(boxA);
      await page.keyboard.press("Enter");
      await untilFocused(boxC);
      await page.keyboard.press("Space");
      await expect(boxC).not.toBeChecked();
      await expect(boxA).toBeChecked();
      await regionShot(shownEntry(page), test.info().outputPath("shared-card-unticked.png"));
      // Past the last row, Enter puts focus on the default button, Only this time.
      await page.keyboard.press("Enter");
      await expect(once).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(shownCard(page, two)).toHaveCount(0);
      await expect.poll(runs).toEqual(["--run-0"]);
      expect(await confirmations()).toBe(1);
      const states = () =>
        app.evaluate(async (_electron, requests) => {
          const view = await (
            globalThis as SecretsJourneyGlobal
          ).secretsJourney.core.services.secrets.view();
          return requests.map(
            (request) =>
              view.uses.find((use) => use.request === request)?.state ??
              view.history.find((item) => item.request === request)?.state,
          );
        }, asked);
      // The script notes its run before its process ends, and the first use
      // reads executing until the run's end is recorded.
      await expect.poll(states).toEqual(["completed", "cancelled", "denied"]);
    });
  } finally {
    await launched.close();
  }
});
