import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { cardLabelKey, parsePlainLabelRows } from "../../scripts/interaction-metrics";
import { presentationCommitMessage } from "../../src/core/forge";
import { PERSONAL_WORKSPACE_NAME } from "../../src/core/paths";
import {
  FORGE_SECTION_WORDS,
  forgeKeyPage,
  forgeKeyProblemText,
  forgeRefusedText,
  forgeSignInTitle,
  GITHUB_ENTERPRISE,
  LOCAL_PROJECTS_UNAFFECTED,
} from "../../src/shared/forges";
import { INTEGRATIONS_WORDS } from "../../src/shared/integrations";
import {
  type ArrangeOptions,
  arrangeSignin,
  CHECK_WORDS,
  codeOf,
  git,
  healthLines as healthLinesIn,
  MERGE_WORDS,
  openIntegrations,
  openProjects,
  PROJECT_DELIVERY_WORDS,
  send,
} from "./forgeSigninFixtures";
import { cardBody } from "./frames";
import {
  type GitHubStub,
  STUB_LOGIN,
  STUB_USER_CODE,
  stubRefreshToken,
  stubRenewedToken,
} from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { addedProjects, openProject, projectLine } from "./projects";
import { putInLine } from "./rails";
import { MOCK_GITHUB_STORY } from "./scenarios/changeStory";
import { continueChange } from "./scenarios/continueChange";
import {
  forgeSignin,
  LOCATE_PROJECTS_PROMPT_MARKER,
  MOCK_LOCATED_CARD_TITLE,
  MOCK_PROJECT_LIVES_CARD_TITLE,
  PROJECT_LIVES_PROMPT_MARKER,
} from "./scenarios/forgeSignin";
import { forgeSigninReads } from "./scenarios/forgeSigninReads";
import {
  GITHUB_CHANGE_PROMPT_MARKER,
  githubChange,
  MOCK_GITHUB_CHANGE,
  MOCK_GITHUB_CHANGE_CARD_TITLE,
} from "./scenarios/githubChange";
import { mergeWriteGuard } from "./scenarios/mergeWriteGuard";
import { unsafeDataReader } from "./scenarios/unsafeDataReader";
import { expectNoCard, factsStrip, noteDone, shownCard } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * What the GitHub sign-in does over time: when GitHub stops accepting it, a
 * project kept on this Mac, a restart, a short-lived sign-in that renews
 * itself, and a GitHub Enterprise host (`forge-signin.spec.ts` holds the
 * sign-in itself; docs/forge.md).
 */

/** The hand-scored plain-language sample (roadmap 1.5). */
const PLAIN_LABELS = join(process.cwd(), "tests", "fixtures", "plain-language", "labels.jsonl");

/** The host's one card for a sign-in GitHub refused. */
const SIGN_IN_AGAIN = forgeSignInTitle("GitHub");

async function cardsTitled(page: Page, title: string): Promise<number> {
  const cards = await page.evaluate(() => window.infinitary.cards.list());
  return cards.filter((card) => card.title === title).length;
}

/** The context's `lives` fact for each project, as the Firstmate was served it (PR 1.3). */
async function servedLives(page: Page): Promise<string[]> {
  await send(page, PROJECT_LIVES_PROMPT_MARKER);
  const card = cardBody(page, MOCK_PROJECT_LIVES_CARD_TITLE);
  await expect(card.locator("li").first()).toBeVisible({ timeout: 30_000 });
  // The personal workspace lives nowhere else; these journeys read the projects the captain added.
  const lives = (await card.locator("li").allTextContents()).filter(
    (line) => !line.startsWith(`${PERSONAL_WORKSPACE_NAME}:`),
  );
  await noteDone(page).click();
  // Gone from the stack, read off the cards the app holds: the feed's
  // latest-activity line still names the card it just dismissed.
  await expect
    .poll(() =>
      page.evaluate(async () => (await window.infinitary.cards.list()).map((held) => held.title)),
    )
    .not.toContain(MOCK_PROJECT_LIVES_CARD_TITLE);
  return lives;
}

const scenarios = [
  githubChange,
  continueChange,
  forgeSignin,
  unsafeDataReader,
  forgeSigninReads,
  mergeWriteGuard,
];

let launched: LaunchedApp;
let github: GitHubStub;
let userDataDir: string;
let bare: string;
/** Stops what this test started, however it ended. */
let stop: (() => Promise<void>) | undefined;

async function arrange(options: ArrangeOptions): Promise<void> {
  ({ launched, github, userDataDir, bare } = await arrangeSignin(options, scenarios));
  // `launched` is read when the test ends, so a relaunch is the one stopped.
  stop = async () => {
    await launched.close();
    await github.close();
  };
}

test.afterEach(async () => {
  await stop?.();
  stop = undefined;
});

const healthLines = () => healthLinesIn(userDataDir);

test("when GitHub stops accepting the sign-in: one card, gone once signed in again", async () => {
  await arrange({ signedIn: true });
  const { page } = launched;
  const logged = healthLines().length;
  const refuse = async () => {
    github.rejectSignIn();
    // A request GitHub refuses - here the open-changes read a personal
    // panel makes - makes the app ask GitHub who the sign-in is; GitHub's
    // own refusal is the proof, and the card is raised once.
    await page.evaluate(() => window.infinitary.forges.changes());
  };
  const card = shownCard(page, SIGN_IN_AGAIN);

  await refuse();
  await expect(card).toBeVisible({ timeout: 30_000 });
  expect(await cardsTitled(page, SIGN_IN_AGAIN)).toBe(1);
  const body = cardBody(page, SIGN_IN_AGAIN);
  // No proposed change is open, so none is waiting on the sign-in.
  await expect(body.locator("p").first()).toHaveText(forgeRefusedText("GitHub"));
  await expect(body.locator("body")).toContainText(LOCAL_PROJECTS_UNAFFECTED);
  // The card's words were read by hand in the plain-language sample (PR
  // 1.3): the row keyed by exactly these words must exist and say plain, so
  // a copy change here is read again before it ships.
  const shown = (await page.evaluate(() => window.infinitary.cards.list())).find(
    (entry) => entry.id === "card-forge-github.com",
  );
  expect(shown).toBeDefined();
  const label = parsePlainLabelRows(readFileSync(PLAIN_LABELS, "utf8")).find(
    (row) => row.key === cardLabelKey({ title: shown?.title ?? "", body: shown?.body ?? "" }),
  );
  expect(label).toMatchObject({ plain: true, from: "tests/e2e/forge-signin.spec.ts" });
  await page.screenshot({ path: test.info().outputPath("forge-signin-again-card.png") });

  await openIntegrations(page);
  const row = page.locator('[data-forge-row="github.com"]');
  await expect(row).toHaveAttribute("data-forge-state", "needs_reauth");
  await expect(row).toContainText(FORGE_SECTION_WORDS.reauth);
  await page.screenshot({ path: test.info().outputPath("forge-signin-row-again.png") });
  await row.getByRole("button", { name: "Sign in again" }).click();
  await expect(codeOf(page)).toHaveText(STUB_USER_CODE);
  github.acceptSignIn();
  github.device.approve();
  await expect(row).toHaveAttribute("data-forge-state", "ok", { timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expectNoCard(page, SIGN_IN_AGAIN);

  await refuse();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Sign in again", exact: true }).click();
  await expect(codeOf(page)).toHaveText(STUB_USER_CODE, { timeout: 15_000 });
  github.acceptSignIn();
  github.device.approve();
  await expect(page.locator('[data-forge-row="github.com"]')).toHaveAttribute(
    "data-forge-state",
    "ok",
    { timeout: 15_000 },
  );
  await page.keyboard.press("Escape");
  await expectNoCard(page, SIGN_IN_AGAIN);

  expect(healthLines().slice(logged)).toEqual([
    "github.com sign-in ok -> needs_reauth (answered 401)",
    "github.com sign-in needs_reauth -> ok (signed in, answered 200)",
    "github.com sign-in ok -> needs_reauth (answered 401)",
    "github.com sign-in needs_reauth -> ok (signed in, answered 200)",
  ]);
});

test("a project kept on this Mac never names a host or a sign-in, and signing out leaves the quiet line", async () => {
  await arrange({ signedIn: true });
  const { page } = launched;
  const logged = healthLines().length;
  await openProjects(page);
  const ledger = projectLine(page, "repo-ledger");
  await expect(ledger).toContainText(PROJECT_DELIVERY_WORDS["local-only"]);
  await expect(ledger).not.toContainText("GitHub");
  const settings = await openProject(page, "repo-ledger");
  await expect(settings).not.toContainText(/GitHub|sign in/i);
  await page.locator("[data-project-back]").click();

  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title }).click();
  await page.getByRole("button", { name: "GitHub actions" }).click();
  await page.getByRole("menuitem", { name: "Sign out and remove" }).click();
  await expect(page.locator("[data-integrations-quiet]")).toHaveText(INTEGRATIONS_WORDS.quiet);
  await expect(page.locator("[data-forge-row]")).toHaveCount(0);
  expect(existsSync(join(userDataDir, "forges", "github.com"))).toBe(false);
  await page.keyboard.press("Escape");

  // The sign-out left its one dated line, and the log outlives signing out
  // - so a sign-in GitHub stops accepting says when.
  expect(healthLines().slice(logged)).toEqual(["github.com sign-in ok -> none (signed out)"]);

  expect(await servedLives(page)).toEqual(["meterlab: github (not signed in)", "ledger: github"]);
});

test("a sign-in on file is still signed in after a real quit and start of the app", async () => {
  await arrange({ signedIn: true });
  await launched.close();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [forgeSignin, forgeSigninReads, mergeWriteGuard],
    userDataDir,
    env: github.env,
  });
  const { page } = launched;
  await openIntegrations(page);
  await expect(page.locator('[data-forge-row="github.com"]')).toHaveAttribute(
    "data-forge-state",
    "ok",
    { timeout: 15_000 },
  );
  await page.keyboard.press("Escape");
});

test("a sign-in GitHub makes short-lived renews itself when its eight hours run out: no card, and git's helper answers with the new one", async () => {
  await arrange({ signedIn: false });
  const { page } = launched;
  // GitHub's default for an OAuth App registered since 2026-08-14 - the
  // owner's first sign-in died eight hours in when the app kept only the
  // access token.
  github.issueShortLived();
  await openIntegrations(page);
  await page.getByRole("button", { name: "Sign in to GitHub", exact: true }).click();
  await expect(codeOf(page)).toHaveText(STUB_USER_CODE, { timeout: 15_000 });
  // The access token GitHub hands this sign-in, eight hours long.
  const shortLived = "gho_e2e_short_lived";
  github.device.approve(shortLived);
  const row = page.locator('[data-forge-row="github.com"]');
  await expect(row).toHaveAttribute("data-forge-state", "ok", { timeout: 15_000 });
  await page.keyboard.press("Escape");
  expect(github.exchanges()).toBe(1);
  const file = join(userDataDir, "forges", "github.com", "sign-in.json");
  const stored = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  expect(stored()).toMatchObject({
    token: shortLived,
    refreshToken: stubRefreshToken(1),
  });
  expect(Number(stored().expiresAt)).toBeGreaterThan(Date.now() + 7 * 60 * 60 * 1000);

  // Eight hours on, GitHub stops accepting the access token. The next
  // request GitHub refuses renews it - the owner's "sign in again" never comes.
  github.endAccess();
  await page.evaluate(() => window.infinitary.forges.changes());
  await expect.poll(() => stored().token, { timeout: 15_000 }).toBe(stubRenewedToken(1));
  expect(stored().refreshToken).toBe(stubRefreshToken(2));
  expect(github.refreshes()).toEqual([stubRefreshToken(1)]);
  await openIntegrations(page);
  await expect(row).toHaveAttribute("data-forge-state", "ok");
  await page.keyboard.press("Escape");
  await expectNoCard(page, SIGN_IN_AGAIN);

  const answer = execFileSync(
    join(process.cwd(), "resources", "git-askpass"),
    ["Password for 'https://x-access-token@github.com': "],
    {
      env: { PATH: process.env.PATH ?? "", INFINITARY_GIT_SIGNIN_DIR: join(userDataDir, "forges") },
    },
  ).toString();
  expect(answer).toBe(`${stubRenewedToken(1)}\n`);
  expect(healthLines()).toContainEqual(
    expect.stringMatching(/^github\.com sign-in renewed, short-lived until \d{4}-\d\d-\d\dT/),
  );
});

const ENTERPRISE = "github.example.com";
const ENTERPRISE_KEY = "ghp_e2e_enterprise_key_0123456789";

test("a GitHub Enterprise host: signed in with a key made there, its projects are GitHub projects, listed, and a crewmate's change opens there for the captain to merge", async () => {
  await arrange({ signedIn: false, host: ENTERPRISE });
  const { page } = launched;
  const opened = () =>
    launched.app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);

  // Before the app knows the host, its projects are a plain Git host's.
  expect(await servedLives(page)).toEqual([`meterlab: git (${ENTERPRISE})`, "ledger: git"]);

  await openIntegrations(page);
  await pressKey(
    page.getByRole("button", { name: `Sign in to ${GITHUB_ENTERPRISE.name}` }),
    "Enter",
  );
  const form = page.getByRole("form", { name: `Sign in to ${GITHUB_ENTERPRISE.name}` });
  const address = form.getByLabel(FORGE_SECTION_WORDS.address);
  await expect(address).toBeFocused();
  await address.fill(`https://${ENTERPRISE}/octo/meterlab`);
  await form.getByRole("button", { name: `Make a key on ${ENTERPRISE}` }).click();
  await expect.poll(opened).toEqual([forgeKeyPage(GITHUB_ENTERPRISE.kind, ENTERPRISE)]);

  github.rejectSignIn();
  const key = form.getByLabel(FORGE_SECTION_WORDS.key);
  await key.fill("ghp_e2e_wrong_key_0123456789");
  await pressKey(key, "Enter");
  await expect(form.getByRole("status")).toHaveText(
    forgeKeyProblemText("refused", ENTERPRISE, GITHUB_ENTERPRISE),
  );
  expect(existsSync(join(userDataDir, "forges", ENTERPRISE))).toBe(false);
  github.acceptSignIn();
  await key.fill(ENTERPRISE_KEY);
  await pressKey(key, "Enter");
  await expect(form).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.infinitary.forges.list()))
    .toMatchObject({
      signIns: [
        {
          host: ENTERPRISE,
          name: ENTERPRISE,
          login: STUB_LOGIN,
          state: "ok",
          projects: 2,
          server: GITHUB_ENTERPRISE,
        },
      ],
    });
  await expect(page.locator(`[data-forge-row="${ENTERPRISE}"]`)).toHaveAttribute(
    "data-forge-state",
    "ok",
  );
  await page.keyboard.press("Escape");
  expect(github.requests()).toContain("GET /api/v3/user");

  // The key stays in its 0600 file on this Mac, with the name git gives the
  // host; nothing the window reads carries it, and the health log dates it.
  const file = join(userDataDir, "forges", ENTERPRISE, "sign-in.json");
  expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
    token: ENTERPRISE_KEY,
    login: STUB_LOGIN,
    kind: "github",
    gitUser: "x-access-token",
  });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(JSON.stringify(await page.evaluate(() => window.infinitary.forges.list()))).not.toContain(
    ENTERPRISE_KEY,
  );
  expect(readFileSync(join(userDataDir, "forges", "health.log"), "utf8")).not.toContain(
    ENTERPRISE_KEY,
  );
  expect(healthLines()).toContain(
    `${ENTERPRISE} sign-in none -> ok (signed in with a key, answered 200)`,
  );
  const askpass = (prompt: string) =>
    execFileSync(join(process.cwd(), "resources", "git-askpass"), [prompt], {
      env: { PATH: process.env.PATH ?? "", INFINITARY_GIT_SIGNIN_DIR: join(userDataDir, "forges") },
    }).toString();
  expect(askpass(`Username for 'https://${ENTERPRISE}': `)).toBe("x-access-token\n");
  expect(askpass(`Password for 'https://x-access-token@${ENTERPRISE}': `)).toBe(
    `${ENTERPRISE_KEY}\n`,
  );

  expect((await addedProjects(page)).map((repo) => repo.host)).toEqual([
    { kind: "github", name: ENTERPRISE },
    { kind: "github", name: ENTERPRISE },
  ]);
  expect(await servedLives(page)).toEqual([
    `meterlab: github (signed in as ${STUB_LOGIN})`,
    "ledger: github",
  ]);

  await send(page, `${LOCATE_PROJECTS_PROMPT_MARKER}website`);
  const listing = cardBody(page, MOCK_LOCATED_CARD_TITLE);
  await expect(listing.locator("li")).toHaveText(["octo/website"], { timeout: 30_000 });
  expect(github.requests()).toContain("GET /api/v3/user/repos");
  await noteDone(page).click();

  const title = `meterlab ${GITHUB_CHANGE_PROMPT_MARKER}`;
  await send(page, `${SPAWN_PROMPT_MARKER} ${title}`);
  await expect(shownCard(page, MOCK_GITHUB_CHANGE_CARD_TITLE)).toBeVisible({
    timeout: 45_000,
  });
  const board = await page.evaluate(() => window.infinitary.tasks.board());
  const task = board.tasks.find((row) => row.title === title);
  expect(task).toBeDefined();
  const sentUp = git("-C", bare, "rev-parse", `refs/heads/${task?.repo?.branch}`);
  expect(github.requests()).toContain("POST /api/v3/repos/octo/meterlab/pulls");
  const facts = factsStrip(cardBody(page, MOCK_GITHUB_CHANGE_CARD_TITLE));
  await expect(
    facts.change.locator(`a[href="https://${ENTERPRISE}/octo/meterlab/pull/100"]`),
  ).toHaveText("#100");
  await expect(facts.checks).toHaveText(CHECK_WORDS.green);
  await page.getByRole("button", { name: MERGE_WORDS["merge-pr"], exact: true }).click();
  await expect(putInLine(page, task?.key as string)).toBeVisible({ timeout: 30_000 });
  expect(github.merges()).toEqual([
    {
      number: 100,
      sha: sentUp,
      method: "squash",
      title: MOCK_GITHUB_CHANGE.title,
      // INF-1965: Enterprise squashes the saved story's summary, like public GitHub.
      message: presentationCommitMessage(MOCK_GITHUB_STORY),
    },
  ]);
  // A GitHub Enterprise Server that supports only the older API version
  // refuses the background merge's version, and the app merges directly.
  expect(github.mergeRequests()).toEqual([
    "PUT /api/v3/repos/octo/meterlab/pulls/100/merge-async",
    "PUT /api/v3/repos/octo/meterlab/pulls/100/merge",
  ]);
});
