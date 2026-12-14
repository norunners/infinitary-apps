import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { presentationCommitMessage, presentationMarkdown } from "../../src/core/forge";
import { MERGE_WRITE_REFUSAL } from "../../src/core/forge/apiWriteGuard";
import { SYNC_CAP_MS } from "../../src/core/jobs/jobManager";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { FORGE_CLI_WORDS, FORGE_SECTION_WORDS } from "../../src/shared/forges";
import * as m from "../../src/shared/i18n/messages.generated";
import { CHECK_WORDS, MERGE_WORDS } from "../../src/shared/vocabulary";
import { scratchDir } from "../helpers/scratchDirs";
import { API_WRITE_GUARD_MARKER, mergeWriteCases } from "./apiWriteCases";
import {
  type ArrangeOptions,
  arrangeSignin,
  codeOf,
  git,
  healthLines as healthLinesIn,
  openIntegrations,
  section,
  send,
  signInStates,
} from "./forgeSigninFixtures";
import { cardBody } from "./frames";
import { type GitHubStub, STUB_LOGIN, STUB_USER_CODE } from "./githubStub";
import type { LaunchedApp } from "./launch";
import { minimumWindowSize, overflows, resizeWindow, within } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { regionShot } from "./pictures";
import { putInLine } from "./rails";
import { readSavedData } from "./savedData";
import { MOCK_GITHUB_STORY } from "./scenarios/changeStory";
import {
  CONTINUE_CHANGE_CARD_TITLE,
  CONTINUE_CHANGE_PROMPT_MARKER,
  CONTINUE_CHANGE_TITLE,
  continueChange,
  MOCK_CONTINUE_CHANGE,
  MOCK_CONTINUE_STORY,
} from "./scenarios/continueChange";
import {
  forgeSignin,
  LOCATE_PROJECTS_PROMPT_MARKER,
  MOCK_LOCATED_CARD_TITLE,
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
import { assertSettingsFits } from "./settings";
import { clickInBody, factsStrip, noteDone, shownCard } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

/**
 * The app's own GitHub sign-in (git integration PR 1.2, `docs/forge.md`),
 * the way a person meets it. GitHub is a local stand-in (`./githubStub.ts`)
 * that speaks GitHub's device flow and REST API; the app runs its real
 * sign-in service, its real forge, its real health read, its real git
 * helper and its real Settings section against it. Nothing here reaches
 * github.com, opens a browser, or raises a keychain or password prompt:
 * the system browser is replaced in the main process by a recorder, and
 * every push goes to a bare repository on this Mac through git's own
 * `insteadOf`.
 *
 * Settings -> Integrations offers the sign-in as optional, and Settings ->
 * Projects points there (INF-775, the captain's q2); a code the person
 * cancels, refuses on GitHub, or lets run out ends quietly or with a fresh
 * code on request; an approved code signs in and the row says who; the
 * Firstmate lists the projects there; a crewmate sends its branch up, opens
 * the proposed change and reads its checks with its own two tools, and the
 * captain's click puts it in on GitHub; when GitHub stops accepting the
 * sign-in, the one host card appears, its "Sign in again" lands on the code
 * in Settings and approving it takes the card down; a project kept on this
 * Mac never names a host; and signing out leaves the one quiet line.
 *
 * Each test arranges its own app, projects and stand-in (`arrange`). The
 * device flow is the first test's subject; every other test that needs a
 * sign-in starts with one already made (`seedGitHubSignIn`), so no test
 * borrows an earlier one's sign-in, change or health log (docs/testing.md).
 */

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

test("Settings -> Integrations offers the GitHub sign-in as optional, and each way a code can end", async () => {
  await arrange({ signedIn: false });
  const { page } = launched;
  // GitHub's sign-in is only in Integrations; that Projects holds none is
  // device-sign-ins.spec.ts's, with a computer's own row there too.
  await openIntegrations(page);
  const forges = section(page);
  expect(await signInStates(page)).toEqual([]);
  await expect(forges).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("forge-signin-optional.png") });

  const chip = page.getByRole("button", { name: "Sign in to GitHub", exact: true });
  await chip.click();
  await expect(codeOf(page)).toHaveText(STUB_USER_CODE);
  await page.screenshot({ path: test.info().outputPath("forge-signin-code.png") });
  await forges.getByRole("button", { name: "Copy code and open GitHub" }).click();
  await expect
    .poll(() =>
      launched.app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []),
    )
    .toEqual([`${github.url}/login/device`]);

  await forges.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("[data-code-step]")).toHaveCount(0);
  await expect(page.locator("[data-integrations-quiet]")).toBeVisible();

  await chip.click();
  await expect(codeOf(page)).toBeVisible();
  github.device.deny();
  await expect(page.locator("[data-code-step]")).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator("[data-sign-in-ended], [data-code-expired]")).toHaveCount(0);
  await expect(page.locator("[data-forge-row]")).toHaveCount(0);

  await chip.click();
  await expect(codeOf(page)).toBeVisible();
  github.device.expire();
  await expect(page.locator("[data-code-expired]")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Get a new code" }).click();
  await expect(codeOf(page)).toHaveText(STUB_USER_CODE);

  github.device.approve();
  const row = page.locator('[data-forge-row="github.com"]');
  await expect(row).toContainText("GitHub", { timeout: 15_000 });
  await expect(row).toContainText(STUB_LOGIN);
  await expect(row).toHaveAttribute("data-forge-state", "ok");
  await expect(page.locator("[data-integrations-quiet]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign in to GitHub", exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("forge-signin-signed-in.png") });

  // The sign-in lives in its own 0700 folder and 0600 file, and no surface
  // the window reads ever carries it.
  const dir = join(userDataDir, "forges", "github.com");
  expect(statSync(dir).mode & 0o777).toBe(0o700);
  expect(statSync(join(dir, "sign-in.json")).mode & 0o777).toBe(0o600);
  expect(readFileSync(join(dir, "sign-in.json"), "utf8")).toContain("gho_e2e_sign_in");
  const view = await page.evaluate(() => window.infinitary.forges.list());
  expect(JSON.stringify(view)).not.toContain("gho_");
  // Only the sign-in left a line: a cancelled, refused or expired code did not.
  expect(healthLines()).toEqual(["github.com sign-in none -> ok (signed in, answered 200)"]);

  // The words: nothing a person reads here names the machinery.
  const words = (await forges.innerText()).toLowerCase();
  for (const never of ["token", "credential", "oauth", "keyring", "device code", " cli", " gh "]) {
    expect(words, never).not.toContain(never);
  }
  await page.keyboard.press("Escape");
});

/** A private clipboard stand-in: no test reads or changes the person's clipboard. */
type CopyProbe = { writes: string[]; finish?: (success: boolean) => void };
const copyProbe = (page: Page) =>
  page.evaluate(() => (window as unknown as { __fmCopy: CopyProbe }).__fmCopy.writes);
const finishCopy = (page: Page, success: boolean) =>
  page.evaluate(
    (ok) => (window as unknown as { __fmCopy: CopyProbe }).__fmCopy.finish?.(ok),
    success,
  );

test("the GitHub code can be copied by keyboard, with honest feedback scoped to the current code", async () => {
  await arrange({ signedIn: false });
  const { page } = launched;
  await openIntegrations(page);
  await page.evaluate(() => {
    const probe: CopyProbe = { writes: [] };
    (window as unknown as { __fmCopy: CopyProbe }).__fmCopy = probe;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string) => {
          probe.writes.push(text);
          return new Promise<void>((resolve, reject) => {
            probe.finish = (ok) => (ok ? resolve() : reject(new Error("Clipboard unavailable")));
          });
        },
      },
    });
  });
  const forges = section(page);
  const chip = page.getByRole("button", { name: "Sign in to GitHub", exact: true });
  const code = codeOf(page);
  const copy = forges.getByRole("button", { name: "Copy code", exact: true });
  // Copy address keeps a status line of its own below the code's.
  const feedback = forges.locator("[data-code-step-line]").getByRole("status");
  const open = forges.getByRole("button", { name: "Copy code and open GitHub" });
  await chip.click();
  await expect(code).toHaveText(STUB_USER_CODE);
  await expect(feedback).toHaveAttribute("aria-live", "polite");
  await expect(feedback).toHaveAttribute("aria-atomic", "true");

  await pressKey(open, "Shift+Tab");
  await expect(copy).toBeFocused();
  await copy.press("Enter");
  const copying = forges.getByRole("button", { name: "Copying...", exact: true });
  await expect(copying).toBeDisabled();
  await expect(copying).toHaveAttribute("aria-busy", "true");
  await expect(feedback).toBeEmpty(); // pending is not success
  expect(await copyProbe(page)).toEqual([STUB_USER_CODE]);
  expect(github.exchanges()).toBe(0);
  await finishCopy(page, true);
  await expect(feedback).toHaveText(FORGE_SECTION_WORDS.copied);
  await expect(copy).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath("forge-copy-success.png") });

  await copy.press("Space");
  await expect(feedback).toBeEmpty();
  await finishCopy(page, false);
  await expect(feedback).toHaveText(FORGE_SECTION_WORDS.copyFailed);
  await expect(code).toHaveText(STUB_USER_CODE);
  await expect(copy).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath("forge-copy-failure.png") });
  await copy.click();
  await finishCopy(page, true);
  await expect(feedback).toHaveText(FORGE_SECTION_WORDS.copied);

  // A late clipboard answer for an expired code cannot confirm a fresh code.
  await copy.click();
  await expect(copying).toBeDisabled();
  github.device.expire();
  await expect(page.locator("[data-code-expired]")).toBeVisible({ timeout: 15_000 });
  github.device.setCode("FRESH-CODE");
  await page.getByRole("button", { name: "Get a new code" }).click();
  await expect(code).toHaveText("FRESH-CODE");
  await finishCopy(page, true);
  await expect(feedback).toBeEmpty();
  await expect(copy).toBeEnabled();
  await copy.click();
  await finishCopy(page, true);
  await expect(feedback).toHaveText(FORGE_SECTION_WORDS.copied);
  expect(await copyProbe(page)).toEqual([
    STUB_USER_CODE,
    STUB_USER_CODE,
    STUB_USER_CODE,
    STUB_USER_CODE,
    "FRESH-CODE",
  ]);

  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await copy.click();
  await expect(feedback).toHaveText(FORGE_SECTION_WORDS.copyFailed);
  await resizeWindow(launched.app, page, await minimumWindowSize(launched.app));
  expect(await overflows(forges)).toBe(0);
  const narrowCopy = await copy.boundingBox();
  const container = await forges.boundingBox();
  if (!narrowCopy || !container) throw new Error("Copy button or its container has no visible box");
  expect(within(narrowCopy, container)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("forge-copy-narrow.png") });
  await assertSettingsFits(page);

  expect(
    await launched.app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened),
  ).toEqual([]);
  await open.click();
  expect(
    await launched.app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened),
  ).toEqual([`${github.url}/login/device`]);
  await forges.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("[data-code-step]")).toHaveCount(0);
  await chip.click();
  await expect(code).toHaveText("FRESH-CODE");
  await expect(feedback).toBeEmpty();
  github.device.approve();
  await expect(page.locator('[data-forge-row="github.com"]')).toHaveAttribute(
    "data-forge-state",
    "ok",
    { timeout: 15_000 },
  );
  expect(github.exchanges()).toBe(1);
  expect(healthLines()).toEqual(["github.com sign-in none -> ok (signed in, answered 200)"]);
});

test("a refused native clipboard write leaves the GitHub sign-in code available", async () => {
  await arrange({ signedIn: false });
  const { page } = launched;
  await launched.app.evaluate(({ BrowserWindow }) => {
    const requested: string[] = [];
    (globalThis as { __fmPermissions?: string[] }).__fmPermissions = requested;
    const session = BrowserWindow.getAllWindows()[0]?.webContents.session;
    session?.setPermissionCheckHandler(() => false);
    session?.setPermissionRequestHandler((_contents, permission, callback) => {
      requested.push(permission);
      callback(false); // no native clipboard read or write is permitted by this probe
    });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await openIntegrations(page);
  await page.getByRole("button", { name: "Sign in to GitHub", exact: true }).click();
  const forges = section(page);
  const copy = forges.getByRole("button", { name: "Copy code", exact: true });
  await focusOn(copy);
  await copy.press("Enter");
  await expect(forges.locator("[data-code-step-line]").getByRole("status")).toContainText(
    FORGE_SECTION_WORDS.copyFailed,
  );
  expect(
    await launched.app.evaluate(
      () => (globalThis as { __fmPermissions?: string[] }).__fmPermissions,
    ),
  ).toEqual(["clipboard-sanitized-write"]);
  await expect(codeOf(page)).toHaveText(STUB_USER_CODE);
  await expect(copy).toBeEnabled();
  expect(github.exchanges()).toBe(0);
});

test("the Firstmate lists the projects there with the app's own sign-in", async () => {
  await arrange({ signedIn: true });
  const { page } = launched;
  await send(page, `${LOCATE_PROJECTS_PROMPT_MARKER}website`);
  const card = cardBody(page, MOCK_LOCATED_CARD_TITLE);
  await expect(card.locator("li")).toHaveText(["octo/website"], { timeout: 30_000 });
  expect(github.requests()).toContain("GET /user/repos");
  await noteDone(page).click();
});

test("a crewmate opens its change on GitHub with its own tools, and the captain's click puts it in", async () => {
  await arrange({ signedIn: true });
  const { page } = launched;
  const title = `meterlab ${GITHUB_CHANGE_PROMPT_MARKER}`;
  await send(page, `${SPAWN_PROMPT_MARKER} ${title}`);

  // The completion card cleared the checks gate: the change the crewmate
  // opened was found on GitHub and its checks read passed.
  await expect(shownCard(page, MOCK_GITHUB_CHANGE_CARD_TITLE)).toBeVisible({ timeout: 45_000 });
  const board = await page.evaluate(() => window.infinitary.tasks.board());
  const task = board.tasks.find((row) => row.title === title);
  expect(task).toBeDefined();
  const branch = task?.repo?.branch ?? "";
  expect(branch).not.toBe("");
  // The branch went up through git with the app's helper answering, and
  // the change opened on GitHub carries exactly that version.
  const sentUp = git("-C", bare, "rev-parse", `refs/heads/${branch}`);
  // The author waited for the background completion rather than repeating git.
  expect(git("-C", bare, "rev-list", "--count", `refs/heads/main..refs/heads/${branch}`)).toBe("1");
  expect(github.requests()).toContain("POST /repos/octo/meterlab/pulls");

  const frame = cardBody(page, MOCK_GITHUB_CHANGE_CARD_TITLE);
  const facts = factsStrip(frame);
  const link = facts.change.locator('a[href="https://github.com/octo/meterlab/pull/100"]');
  await expect(link).toHaveText("#100");
  await expect(facts.checks).toHaveText(CHECK_WORDS.green);
  await clickInBody(link);
  await expect
    .poll(() =>
      launched.app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []),
    )
    .toEqual(["https://github.com/octo/meterlab/pull/100"]);
  // INF-467: the real publication path reads one short story in two tiers.
  const presentation = readSavedData(
    launched.userDataDir,
    (db) => new TaskStore(db).get(task?.id as string)?.delivery?.presentation,
  );
  expect(presentation?.revisions.at(-1)?.version).toBe(2);
  expect(presentation?.revisions.at(-1)?.title).toBe(MOCK_GITHUB_CHANGE.title);
  const published = presentation?.published?.region ?? "";
  expect(published).toContain(`- [x] ${MOCK_GITHUB_STORY.checked[0]?.check}`);
  expect(published).not.toContain(sentUp);
  // A version-two story publishes in two tiers, never the version-one form:
  // no paragraph only that form writes (its checks line, its required
  // actions and not-done headings) is in the description.
  const story = presentation?.revisions.at(-1);
  if (!story) throw new Error("No saved story revision");
  const tiered = presentationMarkdown(story, new Map(), "pending");
  const legacyOnly = presentationMarkdown({ ...story, version: 1 }, new Map(), "pending")
    .split("\n\n")
    .filter((paragraph) => paragraph.trim() && !tiered.includes(paragraph));
  expect(legacyOnly).not.toEqual([]);
  for (const paragraph of legacyOnly) expect(published).not.toContain(paragraph);
  await expect(frame.locator("li").last()).toContainText(
    MOCK_GITHUB_STORY.checked[0]?.result ?? "",
  );
  const evidence = frame.locator("details");
  await expect(evidence).toHaveCount(1);
  await expect(evidence).not.toHaveAttribute("open", "");
  await expect(evidence.locator("p")).toBeHidden();
  const pictureDir = process.env.INFINITARY_STORY_PICTURES;
  await resizeWindow(launched.app, page, { width: 1280, height: 1000 });
  await regionShot(
    shownCard(page, MOCK_GITHUB_CHANGE_CARD_TITLE),
    pictureDir
      ? join(pictureDir, "card-after.png")
      : test.info().outputPath("forge-signin-completion-card.png"),
  );
  await focusOn(evidence.locator("summary"));
  await pressKey(evidence.locator("summary"), "Enter");
  await expect(evidence.locator("p")).toHaveText(MOCK_GITHUB_STORY.verification);
  if (pictureDir) {
    await regionShot(
      shownCard(page, MOCK_GITHUB_CHANGE_CARD_TITLE),
      join(pictureDir, "card-details-after.png"),
    );
    writeFileSync(join(pictureDir, "published-story.md"), published);
  }

  await page.getByRole("button", { name: MERGE_WORDS["merge-pr"], exact: true }).click();
  await expect(putInLine(page, task?.key as string)).toBeVisible({ timeout: 30_000 });
  // A squash of exactly the change the crewmate opened, at the version it
  // sent up, with the typed story's plain summary (captain's INF-228 F2).
  expect(github.merges()).toEqual([
    {
      number: 100,
      sha: sentUp,
      method: "squash",
      title: MOCK_GITHUB_CHANGE.title,
      message: presentationCommitMessage(MOCK_GITHUB_STORY),
    },
  ]);
  await expect
    .poll(() => page.evaluate((id) => window.infinitary.tasks.detail(id), task?.id as string))
    .toMatchObject({ status: "done", closedReason: "merged" });
});

/**
 * A stand-in GitHub CLI signed in to github.com with the stand-in GitHub's
 * own sign-in: it answers `gh auth token --hostname github.com` and logs
 * every call, as the person's own GitHub CLI would answer the app.
 */
function standInGitHubCli(): { path: string; calls: () => string[] } {
  const dir = scratchDir("infinitary-github-cli-");
  const log = join(dir, "gh-calls.log");
  const path = join(dir, "gh");
  writeFileSync(
    path,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nif [ "$1 $2 $3 $4" = "auth token --hostname github.com" ]; then echo gho_e2e_sign_in; exit 0; fi\necho "no oauth token found for $4" >&2\nexit 1\n`,
    { mode: 0o755 },
  );
  return {
    path,
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trimEnd().split("\n") : []),
  };
}

test("an organization that blocks the app: GitHub CLI's sign-in, chosen under the code, carries a crewmate's change", async () => {
  // INF-1775, the captain: "provide an alternative way for them to connect
  // infinitary with their github, which is through gh cli which they have
  // already setup on their machine".
  const cli = standInGitHubCli();
  await arrange({ signedIn: false, githubCli: cli.path });
  const { page } = launched;
  await openIntegrations(page);
  const forges = section(page);

  // The code stays first; GitHub CLI's one line sits under it, and nothing
  // asks GitHub CLI until the person clicks.
  await page.getByRole("button", { name: "Sign in to GitHub", exact: true }).click();
  await expect(codeOf(page)).toHaveText(STUB_USER_CODE);
  const line = forges.locator('[data-forge-cli="github.com"]');
  await expect(line).toContainText(FORGE_CLI_WORDS.offer);
  expect(cli.calls()).toEqual([]);
  await regionShot(
    forges.locator("[data-code-step]"),
    test.info().outputPath("forge-signin-github-cli-line.png"),
  );
  await line.getByRole("button", { name: FORGE_CLI_WORDS.use }).click();

  const row = page.locator('[data-forge-row="github.com"]');
  await expect(row).toHaveAttribute("data-forge-state", "ok", { timeout: 15_000 });
  await expect(row).toContainText(`GitHub · ${STUB_LOGIN}`);
  await expect(row).toContainText(`${m.settingsForgeDeviceRole()} · ${FORGE_CLI_WORDS.through}`);
  await expect(page.locator("[data-code-step]")).toHaveCount(0);
  await regionShot(row, test.info().outputPath("forge-signin-github-cli-row.png"));
  expect(cli.calls()).toContain("auth token --hostname github.com");
  // The app keeps the way and the program, never GitHub CLI's sign-in.
  const file = readFileSync(join(userDataDir, "forges", "github.com", "sign-in.json"), "utf8");
  expect(file).not.toContain("gho_");
  expect(JSON.parse(file)).toMatchObject({ way: "cli", program: cli.path, login: STUB_LOGIN });
  expect(healthLines()).toEqual([
    "github.com sign-in none -> ok (signed in through GitHub CLI, answered 200)",
  ]);
  await page.keyboard.press("Escape");

  const title = `meterlab ${GITHUB_CHANGE_PROMPT_MARKER}`;
  await send(page, `${SPAWN_PROMPT_MARKER} ${title}`);
  await expect(shownCard(page, MOCK_GITHUB_CHANGE_CARD_TITLE)).toBeVisible({ timeout: 45_000 });
  expect(github.requests()).toContain("POST /repos/octo/meterlab/pulls");
  const board = await page.evaluate(() => window.infinitary.tasks.board());
  const task = board.tasks.find((entry) => entry.title === title);
  expect(
    git("-C", bare, "rev-list", "--count", `refs/heads/main..refs/heads/${task?.repo?.branch}`),
  ).toBe("1");
});

test("a crewmate cannot merge or move the default branch through raw GitHub writes", async () => {
  await arrange({ signedIn: true });
  git("-C", bare, "branch", "topic", "main");
  const title = `meterlab ${API_WRITE_GUARD_MARKER}`;
  await send(launched.page, `${SPAWN_PROMPT_MARKER} ${title}`);
  let id = "";
  await expect
    .poll(
      async () => {
        const task = (
          await launched.page.evaluate(() => window.infinitary.tasks.board())
        ).tasks.find((row) => row.title === title);
        id = task?.id ?? "";
        return task?.activity;
      },
      { timeout: 45_000 },
    )
    .toBe("idle");
  const detail = await launched.page.evaluate(
    (taskId) => window.infinitary.tasks.detail(taskId),
    id,
  );
  const outcome = detail?.outcome ?? "";
  const calls = mergeWriteCases("github", "/repos/octo/meterlab");
  expect(outcome.split("(refused)").length - 1).toBe(calls.length);
  // INF-2744: the refusal points at the merge card, in its owner's words.
  expect(outcome).toContain(MERGE_WRITE_REFUSAL.split(";")[0]);
  expect(
    github.requests().filter((request) => /^(POST|PUT|PATCH|DELETE) \/repos\//.test(request)),
  ).toEqual(["PATCH /repos/octo/meterlab/git/refs/heads/topic"]);
  expect(outcome).toContain('"status": 200');
  expect(github.merges()).toEqual([]);
  const transcript = `${outcome}\n\nRequests:\n${github.requests().join("\n")}`;
  await test.info().attach("merge-api-guard", { body: transcript, contentType: "text/plain" });
  if (process.env.INFINITARY_TASK_EVIDENCE_DIR)
    writeFileSync(
      join(process.env.INFINITARY_TASK_EVIDENCE_DIR, "github-merge-api-guard.txt"),
      transcript,
    );
});
test("the first change goes in and its continuation starts from the landed project", async ({
  browserName: _browserName,
}, testInfo) => {
  await arrange({ signedIn: true });
  // INF-1099: the host takes a second longer than the crewmate's shell
  // waits, as a busy Mac does, so the push always finishes as a background
  // job and the crewmate carries on from that job's exit.
  const hook = join(bare, "hooks", "pre-receive");
  writeFileSync(hook, `#!/bin/sh\nsleep ${SYNC_CAP_MS / 1000 + 1}\n`);
  chmodSync(hook, 0o755);
  const { page, mockProvider } = launched;
  github.onPutIn((sha) => {
    git("-C", bare, "update-ref", "refs/heads/main", sha);
  });
  const title = `meterlab ${CONTINUE_CHANGE_PROMPT_MARKER}`;
  await send(page, `${SPAWN_PROMPT_MARKER} ${title}`);
  await expect(shownCard(page, CONTINUE_CHANGE_CARD_TITLE)).toBeVisible({ timeout: 45_000 });
  const origin = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
    (row) => row.title === title,
  );
  expect(origin).toBeDefined();
  const continuation = async () =>
    (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
      (row) => row.title === CONTINUE_CHANGE_TITLE,
    );
  // The report turn had no card, so Firstmate linked the origin before
  // making the filing ready and steering the crewmate to show this card.
  await expect.poll(continuation, { timeout: 30_000 }).toMatchObject({
    status: "open",
    startPolicy: "when-ready",
  });
  const next = await continuation();
  const edges = readSavedData(
    userDataDir,
    (db) =>
      db.prepare("SELECT from_id, to_id, type FROM task_links WHERE type = 'blocks'").all() as {
        from_id: string;
        to_id: string;
        type: string;
      }[],
  );
  expect(edges).toContainEqual({ from_id: origin?.id, to_id: next?.id, type: "blocks" });
  await page.screenshot({ path: testInfo.outputPath("continuation-before-put-in.png") });
  await page.getByRole("button", { name: MERGE_WORDS["merge-pr"], exact: true }).click();
  await expect
    .poll(() => page.evaluate((id) => window.infinitary.tasks.detail(id), origin?.id as string), {
      timeout: 30_000,
    })
    .toMatchObject({ status: "done", closedReason: "merged" });
  await expect.poll(continuation, { timeout: 30_000 }).toMatchObject({ status: "active" });
  const landedHead = git("-C", bare, "rev-parse", "refs/heads/main");
  expect(git("-C", bare, "rev-parse", `refs/heads/${origin?.repo?.branch}`)).toBe(landedHead);
  const nextDir = join(userDataDir, "worktrees", next?.id as string);
  // The row becomes active at "starting"; the pooled checkout follows it.
  await expect
    .poll(
      () => {
        if (!existsSync(nextDir)) return null;
        try {
          return git("-C", nextDir, "rev-parse", "HEAD");
        } catch {
          return null; // the warm working copy may not have its checkout yet
        }
      },
      { timeout: 30_000 },
    )
    .toBe(landedHead);
  const originKey = origin?.key;
  await expect
    .poll(
      () =>
        (mockProvider?.requestBodies() ?? []).some(
          (body) =>
            body.includes(CONTINUE_CHANGE_TITLE) &&
            body.includes(`(${originKey})`) &&
            body.includes(`Recorded origin ${originKey}`),
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  // One merge: the origin's, at the version that landed; the continuation
  // has only started.
  expect(github.merges()).toEqual([
    {
      number: 100,
      sha: landedHead,
      method: "squash",
      title: MOCK_CONTINUE_CHANGE.title,
      message: presentationCommitMessage(MOCK_CONTINUE_STORY),
    },
  ]);
});
