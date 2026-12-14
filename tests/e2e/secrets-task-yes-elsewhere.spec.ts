import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRET_APPROVAL_CARD_WORDS, SECRETS_WORDS } from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { readSavedData } from "./savedData";
import { savedText } from "./savedText";
import { TASK_YES_GOAL, TASK_YES_REPORT, taskYesElsewhere } from "./scenarios/taskYesElsewhere";
import { type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { showCard, shownCard } from "./stack";
import { pressKey, runFromSearch } from "./windowKeys";
import {
  ask,
  homeAndComputer,
  MINI,
  projectWithOrigin,
  secretsView,
  stopHomesAndComputers,
} from "./workComputerSecrets";

/**
 * Intent: INF-10598's approved plan, part 1, for the outside request #532
 * (asked again and again for the same secret while one task runs on a Mac and
 * a Linux computer that run work): Allow for this task, pressed in the first
 * mate's computer's window, covers that task's later run of the same program
 * with the same secret on the computer that runs work, with no second card,
 * in place so the file beside the script loads; the card line, the secret's
 * End access row and the use history name that computer.
 *
 * The home is the built app with disposable Secrets custody and a
 * confirmation stand-in (`launchSecrets`); the computer that runs work is the
 * helper as the work mode composes it, in this test's own process, joined as
 * another macOS user of this Mac. The crewmate's choices are scripted; its
 * command, the home's card, the allowance and the runs are the app's own.
 * No real account, Keychain or sign-in is touched.
 */

const SH = basename(realpathSync("/bin/sh"));
const ENTRY = { ref: "release-upload", label: "Release upload", environment: "Production" };
const TOKEN = "invented-release-upload-token";
const TASK_TITLE = "Upload the release";

test.afterEach(stopHomesAndComputers);

/**
 * The task's scripts: `upload.sh` needs nothing beside it; `check.sh` loads
 * `lib/helpers.sh`, which only a run in place finds, since an exact run
 * starts from a private copy (docs/secrets.md, "The recipient").
 */
function scripts() {
  const cwd = realpathSync(scratchDir("secrets-task-yes-elsewhere-scripts-"));
  const ran = join(cwd, "ran");
  mkdirSync(join(cwd, "lib"));
  writeFileSync(join(cwd, "lib", "helpers.sh"), "LOADED=yes\n");
  writeFileSync(
    join(cwd, "upload.sh"),
    `[ "$DEPLOY_KEY" = '${TOKEN}' ] && echo upload >> '${ran}'\n`,
  );
  writeFileSync(
    join(cwd, "check.sh"),
    `. "$(dirname "$0")/lib/helpers.sh"\n[ "$LOADED" = yes ] && [ "$DEPLOY_KEY" = '${TOKEN}' ] && echo check >> '${ran}'\n`,
  );
  return {
    cwd,
    ran: () => (existsSync(ran) ? readFileSync(ran, "utf8") : "").split("\n").filter(Boolean),
  };
}

test("Allow for this task on a computer that runs work covers the task's later run there with no second card, and names the computer", async () => {
  test.setTimeout(240_000);
  const f = scripts();
  const { app: launched, deviceId } = await homeAndComputer([taskYesElsewhere(f.cwd, ENTRY.ref)]);
  const { app, page, userDataDir } = launched;
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  await resizeWindow(app, page, { width: 1280, height: 860 });
  // Trusted fixture entry only; the crewmate's command, the card and the runs stay real.
  const put = await app.evaluate(
    async (_electron, input) => {
      const saved = await (
        globalThis as SecretsJourneyGlobal
      ).secretsJourney.core.services.secrets.put(input);
      return { saved: saved.saved?.ref, message: saved.message };
    },
    { ...ENTRY, value: TOKEN, expectedVersion: 0, expectedRevision: null },
  );
  expect(put).toMatchObject({ saved: ENTRY.ref });
  const { repo } = await page.evaluate(
    async ({ path, device }) => {
      const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "website" });
      await window.infinitary.devices.runsOn(result.repo.id, device);
      return result;
    },
    { path: projectWithOrigin(), device: deviceId },
  );

  // e2e-typed-words: the captain asks for a task in the project that runs on the Mac mini
  await ask(launched, "Upload the release from website.", [
    {
      name: "spawn_crewmate",
      args: {
        title: TASK_TITLE,
        goal: TASK_YES_GOAL,
        user_words: "Upload the release from website.",
        repo_id: repo.id,
        shape: { skipped_plan_because: "One protected upload and its check" },
      },
    },
  ]);

  // The first run's card offers Allow for this task, its line naming that computer.
  const title = SECRET_APPROVAL_CARD_WORDS.titleProgram([ENTRY.label], SH);
  const card = shownCard(page, title);
  // The computer's own setup card may be shown first; the approval waits beside it.
  await expect.poll(() => secretsView(app).then((v) => v.uses.length), { timeout: 90_000 }).toBe(1);
  await showCard(page, title);
  const body = cardBody(card, title).locator("body");
  await expect(body).toContainText(SECRET_APPROVAL_CARD_WORDS.taskOn(SH, false, MINI));
  const allow = card.getByRole("button", { name: SECRETS_WORDS.task, exact: true });
  await expect(allow).toBeVisible();
  if (evidence) {
    await regionShot(card, join(evidence, "card-after.png"));
    await heroShot(app, page, { region: card, name: "secret-task-yes-elsewhere" });
  }
  await pressKey(allow, "Enter");

  // The second run went without a card: the crewmate reports after both ran,
  // and the one confirmation is the card's.
  await expect
    .poll(
      () =>
        readSavedData(
          userDataDir,
          (db) =>
            (
              db.prepare("SELECT outcome FROM tasks WHERE title = ?").get(TASK_TITLE) as
                | { outcome: string | null }
                | undefined
            )?.outcome,
        ),
      { timeout: 90_000 },
    )
    .toBe(TASK_YES_REPORT);
  // check.sh found the file beside it, so it ran where it is.
  expect(f.ran()).toEqual(["upload", "check"]);
  expect(
    await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations),
  ).toBe(1);
  expect((await secretsView(app)).history.filter((item) => item.forTask)).toMatchObject([
    { computer: MINI },
  ]);
  const traffic = (launched.mockProvider?.requestBodies() ?? []).join("\n");
  expect(traffic).not.toContain(TOKEN);
  for (const { file, text } of savedText(userDataDir)) expect(text, file).not.toContain(TOKEN);

  // Settings names the computer on the secret's End access row and in the history.
  await runFromSearch(app, page, "settings.secrets");
  const section = settingsSection(page, "secrets");
  const row = section.locator(`[data-secret-row="${ENTRY.ref}"]`);
  const allowance = row.getByText(
    m.settingsSecretsAllowedForTaskRowOn({ program: SH, task: TASK_TITLE, computer: MINI }),
  );
  await expect(allowance).toBeVisible();
  await expect(
    row.getByRole("button", { name: m.settingsSecretsEndAllowance(), exact: true }),
  ).toBeVisible();
  if (evidence) await regionShot(row, join(evidence, "settings-row-after.png"));
  await secretsArea(page, "history");
  const history = section.locator('details[data-secrets-area="history"]');
  await expect(history).toContainText(m.settingsSecretsAllowedForItsTaskOn({ computer: MINI }));
  if (evidence) await regionShot(history, join(evidence, "history-after.png"));
});
