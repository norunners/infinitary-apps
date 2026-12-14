import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { type GitHubStub, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { settingsSection } from "./settings";
import { pressKey, runFromSearch, typeInto } from "./windowKeys";

/**
 * A connection's commit identity from the keyboard (docs/forge.md, "Commit
 * identity on a connection"; the keyboard principle, docs/keyboard.md "A new
 * feature").
 *
 * - Promised result: under the GitHub row in Settings -> Integrations,
 *   Enter on Commits as' Change opens its form with the focus on Name, a name
 *   and email typed there save with Enter, the row then shows them and the
 *   focus is back on Change, and Use Git's settings clears them again, each
 *   held by the core's own sign-in view.
 * - Data: a github.com sign-in already on file (`seedGitHubSignIn`), which
 *   the app's real health read checks against the local GitHub stand-in.
 * - Completion signal: `window.infinitary.forges.list()` answers the saved
 *   identity, then none.
 * - Platform prerequisites: none beyond the hermetic launcher; nothing
 *   reaches github.com.
 * - Shared resources: none; the app, its folder and the stand-in are this
 *   test's own.
 */

const NAME = "Ada Example";
const EMAIL = "ada@example.invalid";

let launched: LaunchedApp | undefined;
let github: GitHubStub | undefined;

test.afterEach(async () => {
  await launched?.close();
  await github?.close();
});

test("Commits as under the GitHub row saves a name and email, and goes back to Git's settings, by keys alone", async () => {
  const userDataDir = scratchDir("infinitary-commit-identity-");
  seedGitHubSignIn(userDataDir);
  github = await startGitHubStub();
  launched = await launchApp({ withMockProvider: true, userDataDir, env: github.env });
  const { app, page } = launched;
  const saved = () =>
    page.evaluate(
      async () =>
        (await window.infinitary.forges.list()).signIns.find((row) => row.host === "github.com")
          ?.commitIdentity,
    );
  await expect.poll(saved, { timeout: 15_000 }).toBeNull();

  await runFromSearch(app, page, "settings.integrations");
  const identity = settingsSection(page, "integrations").locator(
    '[data-commit-identity="github.com"]',
  );
  const change = identity.locator("[data-commit-identity-change]");
  const value = identity.locator("[data-commit-identity-value]");
  await pressKey(change, "Enter");
  const name = identity.getByLabel(m.settingsAddProjectName());
  const email = identity.getByLabel(m.settingsForgeCommitEmail());
  // The form takes the focus on Name as it opens.
  await expect(name).toBeFocused();
  await typeInto(name, NAME);
  await pressKey(name, "Tab");
  await typeInto(email, EMAIL);
  await pressKey(email, "Enter");

  await expect.poll(saved).toEqual({ name: NAME, email: EMAIL });
  await expect(value).toContainText(EMAIL);
  // Saving gives the focus back to Change.
  await expect(change).toBeFocused();

  await pressKey(change, "Enter");
  await pressKey(identity.getByRole("button", { name: m.settingsForgeCommitDefault() }), "Enter");
  await expect.poll(saved).toBeNull();
  await expect(value).not.toContainText(EMAIL);
  await expect(change).toBeFocused();
});
