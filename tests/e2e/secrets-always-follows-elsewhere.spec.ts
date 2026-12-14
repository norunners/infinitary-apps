import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, test } from "@playwright/test";
import { SECRET_APPROVAL_CARD_WORDS, SECRETS_WORDS } from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { readSavedData } from "./savedData";
import {
  alwaysFollowsElsewhere,
  DEPLOYED,
  MONDAY_GOAL,
  TUESDAY_GOAL,
} from "./scenarios/alwaysFollowsElsewhere";
import type { SecretsJourneyGlobal } from "./secretsHarness";
import { showCard, shownCard } from "./stack";
import { pressKey } from "./windowKeys";
import {
  ask,
  homeAndComputer,
  projectWithOrigin,
  secretsView,
  stopHomesAndComputers,
} from "./workComputerSecrets";

/**
 * Intent: INF-10598's approved plan, part 2, for the outside request #532
 * (asked again and again for the same secret, on a Mac and a Linux computer
 * that run work), with the captain's answer to its question 1, "Every
 * computer where the run is identical": Always allow on a run inside a task's
 * working copy on a computer that runs work follows the project, so a later
 * task of the same project there runs the unchanged script with no card, and
 * the card's Always allow line says that reach.
 *
 * The home and the Mac mini are `homeAndComputer`'s: the built app over
 * disposable Secrets custody and a confirmation stand-in, and the helper as
 * the work mode composes it, joined as another macOS user of this Mac. Each
 * task's working copy there is the app's own, made from the project; the
 * crewmates' choices are scripted, while the command, the card, the saved
 * decision and the runs are the app's own. No real account, Keychain or
 * sign-in is touched.
 */

test.afterEach(stopHomesAndComputers);

const SH = basename(realpathSync("/bin/sh"));
const ENTRY = { ref: "website-deploy", label: "Website deployment", environment: "Staging" };
const TOKEN = "invented-website-deploy-token";
const MONDAY = "Deploy Monday's fixes";
const TUESDAY = "Deploy Tuesday's fixes";

const outcome = (userDataDir: string, title: string) =>
  readSavedData(
    userDataDir,
    (db) =>
      (
        db.prepare("SELECT outcome FROM tasks WHERE title = ?").get(title) as
          | { outcome: string | null }
          | undefined
      )?.outcome,
  );

test("Always allow on a computer that runs work lets a later task of the project run the same script there with no card", async () => {
  test.setTimeout(300_000);
  // Each run of the project's script writes its argument here, outside both copies.
  const ran = join(realpathSync(scratchDir("secrets-always-follows-elsewhere-ran-")), "ran");
  const lines = () =>
    (existsSync(ran) ? readFileSync(ran, "utf8") : "").split("\n").filter(Boolean);
  const deploy = `[ "$DEPLOY_KEY" = '${TOKEN}' ] && echo "$1" >> '${ran}'\n`;
  const { app: launched, deviceId } = await homeAndComputer([alwaysFollowsElsewhere(ENTRY.ref)]);
  const { app, page, userDataDir } = launched;
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  await resizeWindow(app, page, { width: 1280, height: 860 });
  // Trusted fixture entry only; the crewmates' command, the card and the runs stay real.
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
    { path: projectWithOrigin({ "deploy.sh": deploy }), device: deviceId },
  );
  const spawn = (title: string, goal: string, words: string) =>
    ask(launched, words, [
      {
        name: "spawn_crewmate",
        args: {
          title,
          goal,
          user_words: words,
          repo_id: repo.id,
          shape: { skipped_plan_because: "One protected deploy" },
        },
      },
    ]);

  // e2e-typed-words: the captain asks for Monday's deploy, a task of the project on the Mac mini
  await spawn(MONDAY, MONDAY_GOAL, "Deploy Monday's fixes from website.");
  const title = SECRET_APPROVAL_CARD_WORDS.titleProgram([ENTRY.label], SH);
  const card = shownCard(page, title);
  // The computer's own setup card may be shown first; the approval waits beside it.
  await expect.poll(() => secretsView(app).then((v) => v.uses.length), { timeout: 90_000 }).toBe(1);
  await showCard(page, title);
  // Its Always allow line says the decision reaches this project on every computer.
  await expect(cardBody(card, title).locator("body")).toContainText(
    SECRET_APPROVAL_CARD_WORDS.alwaysProject,
  );
  const always = card.getByRole("button", { name: SECRETS_WORDS.always, exact: true });
  await expect(always).toBeVisible();
  if (evidence) {
    await regionShot(card, join(evidence, "card-after.png"));
    await heroShot(app, page, { region: card, name: "secret-always-follows-elsewhere" });
  }
  await pressKey(always, "Enter");
  await expect.poll(() => outcome(userDataDir, MONDAY), { timeout: 90_000 }).toBe(DEPLOYED);
  await expect.poll(() => secretsView(app).then((v) => v.rules.length)).toBe(1);
  expect(lines()).toEqual(["--staging"]);

  // e2e-typed-words: the captain asks for Tuesday's deploy, another task of the project there
  await spawn(TUESDAY, TUESDAY_GOAL, "Deploy Tuesday's fixes from website.");
  await expect.poll(() => outcome(userDataDir, TUESDAY), { timeout: 90_000 }).toBe(DEPLOYED);
  // Its own copy's unchanged script ran under the saved decision: no second card or confirmation.
  expect(lines()).toEqual(["--staging", "--staging"]);
  await expect(shownCard(page, title)).toHaveCount(0);
  expect(
    await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations),
  ).toBe(1);
  const history = (await secretsView(app)).history;
  expect(history.map((item) => item.state)).toEqual(["completed", "completed"]);
});
