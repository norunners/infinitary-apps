import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { openDatabase } from "../../src/core/storage/db";
import { INTEGRATIONS_WORDS } from "../../src/shared/integrations";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { launchClaudeCrew } from "./claudeCrew";
import { waitForFirstmateIdle } from "./crew";
import { type GitHubStub, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import type { Scenario } from "./mockProvider";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";

export const git = (...args: string[]) =>
  execFileSync("git", args, { stdio: "pipe" }).toString().trim();

function seedGitHubProject(dir: string, origin: string, remote?: string) {
  git("init", "--initial-branch=main", dir);
  git("-C", dir, "config", "user.name", "Test");
  git("-C", dir, "config", "user.email", "test@localhost");
  mkdirSync(join(dir, ".github/workflows"), { recursive: true });
  writeFileSync(
    join(dir, ".github/workflows/verify.yml"),
    "name: verify\non:\n  workflow_dispatch:\n    inputs:\n      profile:\n        type: string\n      perf:\n        type: boolean\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo verified\n",
  );
  git("-C", dir, "add", ".github/workflows/verify.yml");
  git("-C", dir, "commit", "-m", "chore: seed verification");
  git("-C", dir, "remote", "add", "origin", origin);
  if (remote) {
    git("-C", dir, "config", `url.${remote}.insteadOf`, origin);
    git("-C", dir, "push", "origin", "HEAD:refs/heads/main");
  }
}

export type ArrangedSignin = {
  launched: LaunchedApp;
  github: GitHubStub;
  userDataDir: string;
  bare: string;
};

/**
 * A fresh app over two projects on GitHub - meterlab, whose pushes land on a
 * bare repository here, and ledger, which the captain keeps on this Mac -
 * and a fresh GitHub stand-in. With `signedIn`, the app starts with its
 * sign-in already made and the test waits until GitHub has answered it.
 * With `host`, the projects and the stand-in live on that GitHub
 * Enterprise host instead, which the app does not know yet.
 */
export type ArrangeOptions = {
  signedIn: boolean;
  /** The crew on Claude's own client, for a commission whose title asks for it. */
  claude?: boolean;
  host?: string;
  /** A stand-in GitHub CLI the app finds on this computer, by its path. */
  githubCli?: string;
  /** Also a project with no origin at all, kept on this computer: notebook. */
  keptHere?: boolean;
};

export async function arrangeSignin(
  { signedIn, host = "github.com", keptHere = false, githubCli, claude = false }: ArrangeOptions,
  scenarios: readonly Scenario[],
): Promise<ArrangedSignin> {
  const userDataDir = scratchDir("infinitary-forge-signin-");
  const bare = join(userDataDir, "github-meterlab.git");
  git("init", "--bare", "--initial-branch=main", bare);
  const meterlab = join(userDataDir, "meterlab");
  seedGitHubProject(meterlab, `https://${host}/octo/meterlab.git`, bare);
  const ledger = join(userDataDir, "ledger");
  seedGitHubProject(ledger, `https://${host}/octo/ledger.git`);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: meterlab,
    name: "meterlab",
    setupKind: "clone",
    origin: `https://${host}/octo/meterlab.git`,
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
    addedAt: 1,
  });
  // On GitHub, but the captain keeps it on this Mac.
  seedProject(db, {
    id: "repo-ledger",
    path: ledger,
    name: "ledger",
    setupKind: "clone",
    origin: `https://${host}/octo/ledger.git`,
    runsOn: null,
    delivery: "local-only",
    rigor: "quick",
    addedAt: 2,
  });
  if (keptHere) {
    const notebook = join(userDataDir, "notebook");
    git("init", "--initial-branch=main", notebook);
    git("-C", notebook, "config", "user.name", "Test");
    git("-C", notebook, "config", "user.email", "test@localhost");
    git("-C", notebook, "commit", "--allow-empty", "-m", "init");
    seedProject(db, {
      id: "repo-notebook",
      path: notebook,
      name: "notebook",
      setupKind: "clone",
      delivery: "local-only",
      rigor: "quick",
      addedAt: 3,
    });
  }
  db.close();
  if (signedIn) seedGitHubSignIn(userDataDir);

  const github = await startGitHubStub({ host });
  github.setProjects([
    { fullName: "octo/meterlab", private: true, updatedAt: "2026-09-22T10:00:00Z" },
    { fullName: "octo/website", updatedAt: "2026-09-01T10:00:00Z" },
  ]);
  github.headOf((branch) => git("-C", bare, "rev-parse", `refs/heads/${branch}`));
  const env = { ...github.env, ...(githubCli ? { INFINITARY_GITHUB_CLI: githubCli } : {}) };
  let launched: LaunchedApp | undefined;
  try {
    const started = claude
      ? await launchClaudeCrew({ scenarios, userDataDir, env })
      : await launchApp({ withMockProvider: true, scenarios, userDataDir, env });
    launched = started;
    // The system browser, replaced by a recorder: nothing here opens a page.
    await started.app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
    });
    if (signedIn) {
      await expect
        .poll(() => signInStates(started.page), { timeout: 15_000 })
        .toEqual([["github.com", "ok"]]);
    }
    return { launched: started, github, userDataDir, bare };
  } catch (error) {
    await launched?.close();
    await github.close();
    throw error;
  }
}

/** Each sign-in's host and health, off the typed surface Settings renders. */
export function signInStates(page: Page): Promise<[string, string][]> {
  return page.evaluate(async () =>
    (await window.infinitary.forges.list()).signIns.map((signIn): [string, string] => [
      signIn.host,
      signIn.state,
    ]),
  );
}

/**
 * The health log's lines without their dates. Every sign-in, change of
 * health and sign-out leaves one dated line with GitHub's answer - never
 * the sign-in itself - and the log outlives signing out.
 */
export function healthLines(userDataDir: string): string[] {
  const healthLog = readFileSync(join(userDataDir, "forges", "health.log"), "utf8");
  expect(healthLog).not.toMatch(/gh[or]_/);
  const lines = healthLog.trimEnd().split("\n");
  for (const line of lines) expect(line).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /);
  return lines.map((line) => line.slice(line.indexOf(" ") + 1));
}

export async function openProjects(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Projects" }).click();
}

/** Settings -> Integrations, where the github.com sign-in lives (INF-775, the captain's q2). */
export async function openIntegrations(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title }).click();
}

export async function send(page: Page, text: string) {
  const input = promptInput(page);
  await input.click();
  await input.fill(text);
  await input.press("Enter");
}

/** The captain asks the first mate, which answers with exactly these calls. */
export async function askFirstmate(
  launched: LaunchedApp,
  words: string,
  calls: ScriptedCall[],
): Promise<string[]> {
  if (!launched.mockProvider) throw new Error("Asking the first mate needs the mock provider");
  await waitForFirstmateIdle(launched.page);
  const answer = launched.mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    calls,
  );
  await send(launched.page, words);
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
  return answer.outcome().results;
}

export const section = (page: Page) => page.locator("[data-integrations]");
export const codeOf = (page: Page) => page.locator("[data-code-step-code]");

/**
 * The words the sign-in specs assert on, re-exported here so only
 * `forge-signin.spec.ts` imports the vocabulary directly: a module more than
 * the selection cap's journeys import counts as a hub and stops selecting
 * its importers (scripts/affected-journeys.ts).
 */
export {
  CHECK_WORDS,
  MERGE_WORDS,
  PROJECT_DELIVERY_WORDS,
  sendWriteWords,
} from "../../src/shared/vocabulary";
