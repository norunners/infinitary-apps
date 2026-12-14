import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type ElectronApplication, expect } from "@playwright/test";
import { joinHome } from "../../src/core/helper/join";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { catalogRefreshesSettled } from "../../src/core/pi/modelRuntime";
import { forkChildProcess } from "../../src/core/sql/forkChildProcess";
import { bundleAxiProcess } from "../helpers/axiProcessBundle";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { waitForFirstmateIdle } from "./crew";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import type { LaunchedApp } from "./launch";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import type { Scenario } from "./mockProvider";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { starterFor } from "./starters";
import { pressWindowKey, typeInto } from "./windowKeys";

/**
 * A home with Secrets and a computer that runs work joined to it, for the
 * journeys of Secrets uses there: the built app over `launchSecrets`'
 * disposable custody and confirmation stand-in, and the helper as the work
 * mode composes it, in the test's own process, joined as another macOS user
 * of this Mac. Each crewmate answers through the stand-in provider's Grok.
 */

export const MINI = "Mac mini";
const BUILDER = { name: "builder", uid: (process.getuid?.() ?? userInfo().uid) + 1000 };
const GROK = starterFor("xai", "medium");
const AXI_BIN_DIR = resolve("resources/axi-bin");

const runs: HelperRun[] = [];
const apps: LaunchedApp[] = [];

/**
 * Stops each computer and closes each home `homeAndComputer` started. A spec
 * registers it with its own `test.afterEach`: a module loads once in a
 * worker, so a hook it registered would reach only the first file.
 */
export async function stopHomesAndComputers(): Promise<void> {
  await Promise.all(runs.splice(0).map((run) => run.stop()));
  await catalogRefreshesSettled();
  for (const app of apps.splice(0)) await app.close();
}

/** A project named website with a bare origin, holding `files` beside its README. */
export function projectWithOrigin(files: Record<string, string> = {}): string {
  const root = scratchDir("infinitary-e2e-work-computer-secrets-");
  const origin = join(root, "origin.git");
  const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const website = join(root, "website");
  git(root, ["clone", "--quiet", origin, website]);
  writeFileSync(join(website, "README.md"), "# website\n");
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(website, name)), { recursive: true });
    writeFileSync(join(website, name), text);
  }
  git(website, ["add", "-A"]);
  git(website, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  git(website, ["push", "--quiet", "origin", "HEAD:main"]);
  return website;
}

/** A Grok key, the crew's one account, in an app's data folder: its model answers at the stand-in. */
function seedGrokKey(dir: string): void {
  seedAccountStore(dir, "xai", "acct_crew");
  seedAccountAuth(dir, "xai", "acct_crew", { xai: { type: "api_key", key: "disposable-key" } });
  seedAccountRegistry(dir, [
    {
      id: "acct_crew",
      providerId: "xai",
      kind: "api_key",
      label: "Crew",
      enabled: true,
      createdAt: 1,
    },
  ]);
}

function grokModels(port: number): string {
  const config = JSON.parse(mockModelsJson(port));
  config.providers.xai = {
    ...config.providers[MOCK_PROVIDER_ID],
    models: [{ id: GROK, name: "Mock Grok", input: ["text", "image"] }],
  };
  return JSON.stringify(config);
}

/**
 * The home, launched with `scenarios`, and the Mac mini joined to it as a
 * computer that runs work, in reach. The Mac mini's data folder is a real
 * path, as an app's own folder is, so the folder its roster names for its
 * working copies is where their files really are.
 */
export async function homeAndComputer(scenarios: Scenario[]) {
  process.env.PI_OFFLINE = "1";
  const userDataDir = scratchDir("infinitary-e2e-work-computer-secrets-home-");
  seedGrokKey(userDataDir);
  const quota = join(userDataDir, "quota");
  const generatedAt = new Date().toISOString();
  seedQuotaFixture(
    quota,
    { generatedAt, providers: [] },
    {
      generatedAt,
      models: [{ provider: "grok", id: GROK, label: "Mock Grok", effectivePercentRemaining: 80 }],
    },
  );
  const app = await launchSecrets({
    userDataDir,
    scenarios,
    modelsJson: grokModels,
    env: { INFINITARY_QUOTA_FIXTURE_DIR: quota },
  });
  apps.push(app);
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  const invite = await app.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const dataDir = realpathSync(scratchDir("infinitary-e2e-work-computer-secrets-computer-"));
  seedGrokKey(dataDir);
  mkdirSync(join(dataDir, "pi-base"), { recursive: true });
  writeFileSync(join(dataDir, "pi-base", "models.json"), grokModels(port));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: MINI, user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  // Its task channel, as the work mode opens it over the bundled command
  // process, so its crewmate's shell reaches Secrets there; no page opens.
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    browser: {
      host: {
        open: async () => {
          throw new Error("No page opens on this computer here.");
        },
      },
      spawner: forkChildProcess(await bundleAxiProcess()),
      binDir: AXI_BIN_DIR,
    },
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  return { app, deviceId: joined.grant.deviceId, dataDir };
}

/** The home's Secrets view, as Settings reads it. */
export const secretsView = (app: ElectronApplication) =>
  app.evaluate(async () =>
    (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.view(),
  );

/** The captain's words, answered by a Firstmate turn that makes `calls`. */
export async function ask(app: LaunchedApp, words: string, calls: ScriptedCall[]): Promise<void> {
  if (!app.mockProvider) throw new Error("Asking Firstmate needs the mock provider");
  await waitForFirstmateIdle(app.page);
  const answer = app.mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    calls,
  );
  const input = promptInput(app.page);
  await pressWindowKey(app.app, "l", ["meta"]);
  await expect(input).toBeFocused();
  await input.press("ControlOrMeta+A");
  await typeInto(input, words);
  await input.press("Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
}
