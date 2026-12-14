import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { ClaudeAuthBackendOptions } from "../../src/core/claude/claudeAuth";
import { NO_BROWSER } from "../../src/core/claude/claudeCli";
import { keychainServiceFor } from "../../src/core/claude/claudeQuota";
import { startComputerAccounts } from "../../src/core/helper/accounts";
import { joinHome } from "../../src/core/helper/join";
import { startSignIns } from "../../src/core/helper/signIns";
import type { HostKeychain, HostKeychainQuery } from "../../src/core/host";
import { configureGitSignIn, hostEnv } from "../../src/core/hostEnv";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { catalogRefreshesSettled } from "../../src/core/pi/modelRuntime";
import type { QuotaHttp } from "../../src/core/quota/http";
import { DEVICE_FORGE_WORDS } from "../../src/renderer/src/settings/deviceForgeWords";
import type { ACTIONS } from "../../src/shared/actions";
import { CLAUDE_CLIENT_MISSING_TEXT } from "../../src/shared/claudeClient";
import { customNetworkLabel } from "../../src/shared/customApi";
import { HERE } from "../../src/shared/deviceNames";
import { deviceSetupTitle } from "../../src/shared/deviceSetup";
import { SIGN_IN_KINDS } from "../../src/shared/forgeKinds";
import {
  FORGE_CLI_WORDS,
  FORGE_SECTION_WORDS,
  forgeCliOffer,
  forgeKeyProblemText,
  GITHUB_ENTERPRISE,
} from "../../src/shared/forges";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATIONS_WORDS } from "../../src/shared/integrations";
import { CLAUDE_PROVIDER_ID } from "../../src/shared/providers";
import type { AccountSpend } from "../../src/shared/quota";
import { type DeviceSignIns, signInPlace } from "../../src/shared/signIns";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { seedAccountRegistry, seedAccountRoot, seedAccountStore } from "./accountFixtures";
import { waitForFirstmateIdle } from "./crew";
import {
  addCustomHeader,
  customApiBlock,
  customApiEditDialog,
  customApiFile,
  customApiForm,
  fillCustomApi,
  saveCustomApi,
} from "./customApi";
import { startCustomApiFixture } from "./customApiFixture";
import { type GitHubStub, STUB_USER_CODE, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { handoverCard, leaveSettings, offeredCard } from "./handoverCards";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { askFirstmate } from "./lastTurn";
import { builtAppDir, type LaunchedApp, launchApp } from "./launch";
import { readInMain } from "./mainProcess";
import { APP_CATALOG_PROMPT_MARKER } from "./mockProvider";
import {
  closeModelPanel,
  levelLane,
  openModelPanel,
  openModelsBoard,
  setLevelInPanel,
} from "./modelsBoard";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { feedLineOf } from "./rails";
import { savedText } from "./savedText";
import { expectNoCard, showCard, shownCard, shownCardFrame } from "./stack";
import { focusOn, pressKey, typeInto, untilFocused } from "./windowKeys";

/**
 * A computer that runs work signs in to its own subscriptions from the Mac
 * where Firstmate lives (docs/helper.md, "Its own sign-ins"; design skill
 * `components/devices/SignInOnAMac`): Settings -> Intelligence lists it in
 * its own group, its chips start a sign-in there, the aside draws the flow
 * that runs there, Firstmate's card opens it with the sign-in started, and
 * the allowance it reads shows in its row. What the captain types goes to
 * that computer once: nothing the home saves holds it.
 *
 * Settings -> Integrations does the same for the computer's own GitHub
 * sign-in, which its clones and pushes use: GitHub's code to read is drawn
 * here, and the computer finishes the sign-in and its git answers GitHub
 * with it. Settings -> Projects holds no sign-in at all.
 *
 * The home is the built app. The computer is the helper as the work mode
 * composes it, in this test's own process, joined as another macOS user on
 * this Mac; its providers are stand-ins answered here, GitHub is the local
 * stand-in, and Claude's client is a script, so nothing reaches the network
 * and nobody signs in to anything real.
 */

const KEY = "sk-or-v1-e2e-typed-key-7731";
/** The code inside the address Codex's page sends the browser back to. */
const PASTED = "e2e-pasted-code-7731";
/** The code Claude's page shows, pasted back here. */
const CLAUDE_CODE = "e2e-claude-code#state-7731";
const CLAUDE_CODE_PAGE =
  "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&state=s7731";
/** GitHub's sign-in for the computer's approved code, never the home's own. */
const COMPUTER_GITHUB = "gho_e2e_computer_7731";
/** What GitHub CLI on the computer prints for github.com: its own sign-in, never one the app made. */
const COMPUTER_GITHUB_CLI = "gho_e2e_computer_cli_7731";
const ASKPASS = join(process.cwd(), "resources", "git-askpass");
/** Another macOS user on this Mac, as the computer says it runs as. */
const BUILDER = { name: "builder", uid: (process.getuid?.() ?? userInfo().uid) + 1000 };
/** How the home names that computer in its sign-ins ("Builder"). */
const PLACE = signInPlace({ name: "Mac mini", user: BUILDER.name, onThisMac: true });

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part(claims)}.sig`;
}
const CODEX_ACCESS = token({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-e2e" } });

/**
 * Grok's and Codex's sign-in endpoints as Pi asks them in this process,
 * answered here; nothing else leaves this Mac.
 */
function standInProviders(): () => void {
  const real = globalThis.fetch;
  let grokPending = 1;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    // The local GitHub stand-in, which the computer in this process asks too.
    if (url.startsWith("http://127.0.0.1:")) return real(input, init);
    const json = (status: number, value: unknown) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url === "https://auth.x.ai/oauth2/device/code")
      return json(200, {
        device_code: "e2e-device",
        user_code: "WXYZ-7731",
        verification_uri: "https://accounts.x.ai/device",
        expires_in: 600,
        interval: 1,
      });
    if (url === "https://auth.x.ai/oauth2/token")
      return grokPending-- > 0
        ? json(400, { error: "authorization_pending" })
        : json(200, { access_token: "e2e-grok", refresh_token: "e2e-grok-r", expires_in: 3600 });
    // GitHub Enterprise on the person's own server, which only the computer asks.
    if (url === "https://github.example.com/api/v3/user") {
      const auth = new Headers(init?.headers).get("authorization");
      return auth === `Bearer ${COMPUTER_ENTERPRISE}` || auth === `token ${COMPUTER_ENTERPRISE}`
        ? json(200, { login: "mona" })
        : json(401, { message: "Bad credentials" });
    }
    if (url === "https://auth.openai.com/oauth/token")
      return json(200, {
        access_token: CODEX_ACCESS,
        refresh_token: "e2e-codex-r",
        expires_in: 3600,
      });
    return json(404, {});
  }) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

/** A key the person made on their GitHub Enterprise server for the computer. */
const COMPUTER_ENTERPRISE = "ghp_e2e_enterprise_7731";
/** The access in the Claude login Claude Code keeps on the computer. */
const COMPUTER_CLAUDE = "e2e-claude-access-7731";
/** The organization Claude Code there says its login signs in under. */
const ORGANIZATION = "Builder's Studio";
/** A Claude account connected there before each account kept its own folder. */
const TERMINAL_ACCOUNT = "acct_claude_terminal";

/** The share of Codex's session the stand-in reads as used; its row shows the rest left. */
const CODEX_USED = 12;
/** The share of Claude's session used, for the computer's own login alone. */
const CLAUDE_USED = 27;

/**
 * Whether Claude's session reads as used up there, with extra usage on and
 * `CLAUDE_CREDITS_USED` of it spent: a test sets it, and each test starts without it.
 */
let claudeSpent = false;
/** The share of Claude's extra usage spent while `claudeSpent` holds. */
const CLAUDE_CREDITS_USED = 10;

/** The allowance's stand-in readings, `CODEX_USED` and `CLAUDE_USED`, or Claude spent. */
const allowance: QuotaHttp = async (url, init) => {
  if (url === "https://chatgpt.com/backend-api/wham/usage")
    return {
      status: 200,
      json: {
        plan_type: "plus",
        rate_limit: {
          primary_window: {
            used_percent: CODEX_USED,
            limit_window_seconds: 18_000,
            reset_after_seconds: 3_600,
          },
        },
      },
    };
  if (url === "https://api.anthropic.com/api/oauth/usage")
    return init.headers?.Authorization === `Bearer ${COMPUTER_CLAUDE}`
      ? {
          status: 200,
          json: {
            five_hour: {
              utilization: claudeSpent ? 100 : CLAUDE_USED,
              resets_at: new Date(Date.now() + 2 * 3_600_000).toISOString(),
            },
            ...(claudeSpent
              ? { extra_usage: { is_enabled: true, utilization: CLAUDE_CREDITS_USED } }
              : {}),
          },
        }
      : { status: 401 };
  return { status: 404 };
};

/**
 * The computer's saved passwords, where Claude Code keeps its login: a read
 * macOS would not ask about gets that login, and one macOS would have to ask
 * about is refused, as macOS refuses it. Every query is written down. They
 * hold the login while `holds` says so: from the start, or once Claude Code
 * there has signed in and kept it.
 */
function savedPasswords(allows: boolean, holds: (service: string) => boolean = () => true) {
  const queries: HostKeychainQuery[] = [];
  const login = JSON.stringify({
    claudeAiOauth: {
      accessToken: COMPUTER_CLAUDE,
      expiresAt: Date.now() + 3_600_000,
      refreshTokenExpiresAt: Date.now() + 30 * 86_400_000,
    },
  });
  const keychain: HostKeychain = {
    findGenericPassword: async (query) => {
      queries.push(query);
      if (!holds(query.service)) return { kind: "absent" };
      return { kind: "found", modifiedAt: "20261004120000Z", locked: false };
    },
    readGenericPassword: async (query) => {
      queries.push(query);
      if (!holds(query.service)) return { kind: "absent" };
      return allows
        ? { kind: "value", value: login }
        : { kind: "failed", code: -25308, message: "User interaction is not allowed." };
    },
  };
  return { keychain, queries };
}

/**
 * A busy main process can lose this evaluation's answer to a garbage
 * collection (`readInMain`); installing again keeps the record the first
 * install made, so asking again leaves one record either way.
 */
function recordOpens(launched: LaunchedApp): Promise<void> {
  return readInMain(() =>
    launched.app.evaluate(({ shell }) => {
      const marks = globalThis as { __fmOpened?: string[] };
      marks.__fmOpened ??= [];
      const recorded = marks.__fmOpened;
      shell.openExternal = async (url: string) => {
        recorded.push(url);
      };
    }),
  );
}

function opened(launched: LaunchedApp): Promise<string[]> {
  return readInMain(() =>
    launched.app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []),
  );
}

/** The address a browser ends on once the provider approves `code` for a sign-in `link`. */
function browserEndsOn(link: string, code: string): string {
  const asked = new URL(link);
  const back = new URL(asked.searchParams.get("redirect_uri") ?? "");
  back.search = new URLSearchParams({
    code,
    state: asked.searchParams.get("state") ?? "",
  }).toString();
  return back.toString();
}

async function ask(page: Page, action: string, value: unknown) {
  const input = promptInput(page);
  await input.fill(APP_CATALOG_PROMPT_MARKER + JSON.stringify({ action, value }));
  await input.press("Enter");
}

/**
 * Claude's client on the computer, as a script that prints what Claude Code
 * 2.1.288 prints with no terminal and waits for the code on stdin. Its store
 * is read as in production: who the login is beside it in its folder, and the
 * login itself in the saved passwords a test stands in, never a login file.
 * Each folder keeps its own login: the terminal's (`terminal`), signed in or
 * not from the start, and each account's own folder a sign-in made.
 */
function scriptedClaude(terminalSignedIn = false, organization?: string) {
  const seen = { browser: [] as unknown[], pasted: [] as unknown[], logouts: [] as string[] };
  // Nested, so each account's own folder beside it stays in this scratch folder.
  const terminal = join(scratchDir("infinitary-e2e-computer-claude-"), "terminal");
  mkdirSync(terminal, { mode: 0o700 });
  const signedIn = new Set<string>(terminalSignedIn ? [terminal] : []);
  const who = (folder: string) =>
    writeFileSync(
      join(folder, ".config.json"),
      // As Claude Code keeps it: which account the login is, never the login itself.
      JSON.stringify({
        oauthAccount: {
          emailAddress: "builder@example.com",
          accountUuid: "e2e-builder-account",
          ...(organization ? { organizationName: organization } : {}),
        },
      }),
    );
  who(terminal);
  const options: ClaudeAuthBackendOptions = {
    available: () => true,
    configDir: () => terminal,
    run: async (args, folder, run) => {
      if (args[0] === "auth" && args[1] === "login") {
        seen.browser.push(run?.env?.BROWSER);
        run?.onStdout?.(`If the browser didn't open, visit: ${CLAUDE_CODE_PAGE}\n`);
        run?.onStdout?.("Paste code here if prompted > ");
        const code = await run?.paste;
        seen.pasted.push(code);
        if (code !== CLAUDE_CODE) return { code: 1, stdout: "", stderr: "" };
        signedIn.add(folder);
        who(folder);
        return { code: 0, stdout: "", stderr: "" };
      }
      if (args[0] === "auth" && args[1] === "logout") {
        seen.logouts.push(folder === terminal ? "terminal" : "own folder");
        signedIn.delete(folder);
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 0, stdout: JSON.stringify({ loggedIn: signedIn.has(folder) }), stderr: "" };
    },
  };
  return {
    options,
    seen,
    /** Whether the terminal's own login is still signed in. */
    terminalSignedIn: () => signedIn.has(terminal),
    /** How many accounts' own folders hold a login now. */
    ownLogins: () => [...signedIn].filter((folder) => folder !== terminal).length,
    /** Whether the saved passwords hold the login of the folder this item names. */
    holds: (service: string) =>
      [...signedIn].some((folder) => keychainServiceFor(folder) === service),
  };
}

/** Claude's row there, signed in with the code its link shows pasted back. */
async function signInClaudeThere(page: Page, deviceId: string) {
  const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
  await group.locator('[data-connect-provider="anthropic-claude"]').click();
  const aside = group.locator('[data-sign-in-step="anthropic-claude"]');
  await aside.getByLabel(`The code for ${PLACE.who}`).fill(CLAUDE_CODE);
  await aside.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true }).click();
  const row = group.locator('[data-account-row]:has-text("Claude")');
  await expect(row).toHaveCount(1);
  return row;
}

let restoreFetch: (() => void) | undefined;
let github: GitHubStub | undefined;
const runs: HelperRun[] = [];
const apps: LaunchedApp[] = [];
test.afterEach(async () => {
  claudeSpent = false;
  await Promise.all(runs.splice(0).map((run) => run.stop()));
  await catalogRefreshesSettled();
  for (const app of apps.splice(0)) await app.close();
  restoreFetch?.();
  restoreFetch = undefined;
  // Every address the GitHub stand-in pointed this process at goes with it,
  // so a later test's own server is never sent to a stand-in that closed.
  for (const name of Object.keys(github?.env ?? {})) delete process.env[name];
  await github?.close();
  github = undefined;
  // The computer in this process pointed its git at its own store.
  configureGitSignIn(undefined);
});

/** The home, and a computer joined to it as another user on this Mac, running. */
async function homeAndComputer(
  options: {
    claude?: ClaudeAuthBackendOptions;
    github?: GitHubStub;
    keychain?: HostKeychain;
    /** GitHub CLI on that computer, by its path; none otherwise, so the one on this Mac is never found. */
    githubCli?: string;
    /** That computer runs the built app's own version, as a move of the first mate needs. */
    sameVersion?: true;
    /** Lays out that computer's data folder before it starts, such as its saved accounts. */
    prepare?: (dataDir: string) => void;
  } = {},
) {
  process.env.PI_OFFLINE = "1";
  // The computer in this process finds GitHub CLI only where the test put one.
  process.env.INFINITARY_GITHUB_CLI = options.githubCli ?? "none";
  // Codex's own callback page would listen on this Mac; the pasted code is the path here.
  process.env.PI_OAUTH_CALLBACK_HOST = "203.0.113.1";
  restoreFetch = standInProviders();
  // The computer in this process asks the same GitHub stand-in the home does.
  if (options.github) Object.assign(process.env, options.github.env);
  const userDataDir = scratchDir("infinitary-e2e-");
  if (options.github) seedGitHubSignIn(userDataDir);
  const app = await launchApp({
    withMockProvider: true,
    userDataDir,
    ...(options.github ? { env: options.github.env } : {}),
  });
  apps.push(app);
  const { page } = app;
  const invite = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const dataDir = scratchDir("infinitary-e2e-computer-");
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: "Mac mini", user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  options.prepare?.(dataDir);
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    // Every git it starts answers GitHub with its own sign-in.
    gitAskpass: ASKPASS,
    ...(options.sameVersion
      ? {
          appVersion: JSON.parse(readFileSync(join(builtAppDir(), "package.json"), "utf8")).version,
        }
      : {}),
    // Its saved passwords, where Claude Code keeps its login there.
    ...(options.keychain ? { keychain: options.keychain } : {}),
    signIns: (start) =>
      startSignIns({
        ...start,
        accounts: (accountsOptions) =>
          startComputerAccounts({
            ...accountsOptions,
            http: allowance,
            clock: false,
            // No Claude Code on that computer, unless the test puts its script there.
            claude: options.claude ?? { available: () => false },
            // Its model list is never this Mac's own client's: the script answers
            // none, so a Claude account there lists Claude's shipped catalog.
            claudeList: {
              read: async () => {
                throw new Error(CLAUDE_CLIENT_MISSING_TEXT);
              },
            },
          }),
      }),
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  // The join raises the computer's setup card (device-setup.spec.ts is its
  // journey); this spec's subject is the sign-in itself, so Not now.
  const setup = deviceSetupTitle(
    signInPlace({ name: "Mac mini", user: BUILDER.name, onThisMac: true }),
  );
  await expect(shownCard(page, setup)).toBeVisible();
  await page.getByRole("button", { name: "Not now", exact: true }).click();
  await expectNoCard(page, setup);
  return { app, page, deviceId: joined.grant.deviceId, dataDir };
}

/** A project with an origin, for a task to run in on the computer. */
function projectWithOrigin(): string {
  const root = scratchDir("infinitary-e2e-device-project-");
  const origin = join(root, "origin.git");
  const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const studio = join(root, "studio");
  git(root, ["clone", "--quiet", origin, studio]);
  writeFileSync(join(studio, "README.md"), "# studio\n");
  git(studio, ["add", "-A"]);
  git(studio, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  git(studio, ["push", "--quiet", "origin", "HEAD:main"]);
  return studio;
}

/** The captain's words, answered by the first mate's scripted calls. */
async function askWithCalls(app: LaunchedApp, words: string, calls: ScriptedCall[]): Promise<void> {
  if (!app.mockProvider) throw new Error("Asking the first mate needs the mock provider");
  await waitForFirstmateIdle(app.page);
  const answer = app.mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    calls,
  );
  const input = promptInput(app.page);
  await input.fill(words);
  await pressKey(input, "Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
}

async function openIntelligence(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Intelligence", exact: true }).click();
}

test("a computer signs in to its own subscriptions from Settings here, and nothing typed is kept here", async () => {
  const { app, page, deviceId, dataDir } = await homeAndComputer();
  await openIntelligence(page);

  const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
  await expect(group).toBeVisible();
  await expect(group.locator("[data-device-no-sign-ins]")).toBeVisible();
  // No Claude Code there, so its chip cannot start one.
  await expect(group.locator('[data-connect-provider="anthropic-claude"]')).toBeDisabled();

  await group.locator('[data-connect-provider="openrouter"]').click();
  await group.getByRole("button", { name: "API key", exact: true }).click();
  const aside = group.locator('[data-sign-in-step="openrouter"]');
  const send = aside.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true });
  await expect(send).toBeDisabled();
  // The captain's accepted row 6: the home owns the prompt, not this mounted tab.
  const [before] = await page.evaluate(() => window.infinitary.devices.signIns());
  const signInId = before?.flows?.find((flow) => flow.target === "account")?.signInId;
  expect(signInId).toBeTruthy();
  await page.getByRole("tab", { name: "Appearance", exact: true }).click();
  await expect(group).toHaveCount(0);
  await page.getByRole("tab", { name: "Intelligence", exact: true }).click();
  await expect(aside.getByLabel(`The key for ${PLACE.who}`)).toBeVisible();
  await expect(aside.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  const [after] = await page.evaluate(() => window.infinitary.devices.signIns());
  expect(after?.flows?.find((flow) => flow.target === "account")?.signInId).toBe(signInId);
  await aside.getByLabel(`The key for ${PLACE.who}`).fill(KEY);
  await send.click();
  await expect(group.locator("[data-account-row]")).toHaveCount(1);
  await expect(group.locator('[data-account-row]:has-text("OpenRouter")')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, {
      type: "device_signed_in",
      deviceId,
      who: PLACE.who,
      provider: "OpenRouter",
    }),
  ).toBeVisible();

  await ask(page, "device-sign-in", { deviceId, provider: "xai" });
  const signIn = page.getByRole("button", { name: "Sign in", exact: true });
  await expect(signIn).toBeVisible();
  await signIn.click();
  await expect(page.getByRole("tab", { name: "Intelligence", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // Grok signs in either way, so it asks which first, as it does for this Mac.
  await group.getByRole("button", { name: "Sign in with your browser", exact: true }).click();
  const grok = group.locator('[data-sign-in-step="xai"]');
  await expect(grok.locator("[data-code-step-code]")).toHaveText("WXYZ-7731");
  await expect(group.locator("[data-account-row]")).toHaveCount(2);

  // Codex's page sends the browser back to this Mac, where the computer's
  // sign-in does not wait: the address the browser ends on is pasted back
  // here, and the allowance it reads there shows in its row.
  await recordOpens(app);
  await group.locator('[data-connect-provider="openai-codex"]').click();
  const codex = group.locator('[data-sign-in-step="openai-codex"]');
  await codex.getByRole("button", { name: /^Browser login/ }).click();
  await codex.getByRole("button", { name: "Open the link", exact: true }).click();
  await expect.poll(() => opened(app)).toHaveLength(1);
  const [link = ""] = await opened(app);
  const endsOn = browserEndsOn(link, PASTED);
  expect(new URL(endsOn).hostname).toBe("localhost");
  await codex.getByLabel(`The address for ${PLACE.who}`).fill(endsOn);
  await codex.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true }).click();
  await expect(group.locator("[data-account-row]")).toHaveCount(3);
  const codexRow = group.locator('[data-account-row]:has-text("Codex")');
  await expect(codexRow).toContainText(`${100 - CODEX_USED}%`);

  // Nothing the home keeps holds what was typed; the computer's own store does.
  const readable = JSON.stringify([
    await page.evaluate(() => window.infinitary.cards.list()),
    await page.evaluate(() => window.infinitary.devices.signIns()),
  ]);
  for (const typed of [KEY, PASTED, endsOn]) {
    expect(readable).not.toContain(typed);
    expect(savedText(app.userDataDir).filter(({ text }) => text.includes(typed))).toEqual([]);
  }
  expect(savedText(join(dataDir, "accounts")).some(({ text }) => text.includes(KEY))).toBe(true);
});

test("a computer signs in to Claude with the link opened here and the code it shows pasted back", async () => {
  const claude = scriptedClaude();
  // No login there until Claude Code signs in and keeps it in its saved passwords.
  const saved = savedPasswords(true, claude.holds);
  const { app, page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
  });
  await openIntelligence(page);
  const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
  await group.locator('[data-connect-provider="anthropic-claude"]').click();
  const aside = group.locator('[data-sign-in-step="anthropic-claude"]');
  await expect(aside.getByRole("button", { name: "Open the link", exact: true })).toBeVisible();
  await aside.getByLabel(`The code for ${PLACE.who}`).fill(CLAUDE_CODE);
  await aside.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true }).click();
  await expect(group.locator('[data-account-row]:has-text("Claude")')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, { type: "device_signed_in", deviceId, who: PLACE.who, provider: "Claude" }),
  ).toBeVisible();

  expect(claude.seen.pasted).toEqual([CLAUDE_CODE]);
  expect(claude.seen.browser).toEqual([NO_BROWSER]);
  expect(savedText(app.userDataDir).filter(({ text }) => text.includes(CLAUDE_CODE))).toEqual([]);

  // The allowance it reads there, with its own login, shows in its row,
  // and nothing let macOS ask on that screen.
  await openIntelligence(page);
  const claudeRow = group.locator('[data-account-row]:has-text("Claude")');
  await expect(claudeRow).toHaveAttribute("data-row-kind", "ok");
  await expect(claudeRow).toContainText(`${100 - CLAUDE_USED}%`);
  expect(saved.queries.filter((query) => query.interactive === true)).toEqual([]);

  await claudeRow.getByRole("button", { name: /actions$/ }).click();
  await page.getByRole("menuitem", { name: "Disconnect", exact: true }).click();
  await expect(claudeRow).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, {
      type: "device_signed_out",
      deviceId,
      who: PLACE.who,
      provider: "Claude",
      login: "signed-out",
    }),
  ).toBeVisible();
  expect(claude.ownLogins()).toBe(0);
  expect(claude.seen.logouts).toEqual(["own folder"]);
});

test("a computer's Claude row says why its allowance is not read there when macOS would have to ask", async () => {
  // The account's own login there, made from a pasted code; macOS there would
  // ask before Firstmate reads it.
  const claude = scriptedClaude();
  const saved = savedPasswords(false, claude.holds);
  const { page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
  });
  await openIntelligence(page);
  const claudeRow = await signInClaudeThere(page, deviceId);

  // Never "reading" with no end: the row says why, and offers no Retry that
  // would have to ask on a screen nobody may be at: its one button is its menu.
  await expect(claudeRow).toHaveAttribute("data-row-kind", "unavailable");
  await expect(claudeRow.getByRole("button")).toHaveCount(1);
  await expect(claudeRow.getByRole("button", { name: /actions$/ })).toHaveCount(1);
  expect(saved.queries.filter((query) => query.interactive === true)).toEqual([]);

  // Disconnect signs the account's own login out there, even one macOS would ask to read.
  await claudeRow.getByRole("button", { name: /actions$/ }).click();
  await page.getByRole("menuitem", { name: "Disconnect", exact: true }).click();
  await expect(claudeRow).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, {
      type: "device_signed_out",
      deviceId,
      who: "Builder",
      provider: "Claude",
      login: "signed-out",
    }),
  ).toBeVisible();
  expect(claude.ownLogins()).toBe(0);
});

// INF-8204, the captain's claude-folder answer: every Claude account there, the first
// included, signs in once into a folder of its own, and the terminal's login there stays.
test("a computer already signed in to Claude signs a new account in with a code into its own folder, and leaves that login", async () => {
  // Claude Code there is signed in, its login in that Mac's saved passwords alone.
  const claude = scriptedClaude(true);
  const saved = savedPasswords(true, claude.holds);
  const { page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
  });
  await openIntelligence(page);
  const claudeRow = await signInClaudeThere(page, deviceId);
  await expect(claudeRow).toContainText(m.settingsSubscriptionsClaudeOwnLogin());
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, { type: "device_signed_in", deviceId, who: "Builder", provider: "Claude" }),
  ).toBeVisible();

  // The sign-in ran there into the account's own folder, the terminal's login
  // stays, and macOS was never let ask there.
  expect(claude.seen.pasted).toEqual([CLAUDE_CODE]);
  expect(claude.ownLogins()).toBe(1);
  expect(claude.terminalSignedIn()).toBe(true);
  expect(saved.queries.filter((query) => query.interactive === true)).toEqual([]);

  // Disconnect signs that folder out alone.
  await openIntelligence(page);
  await claudeRow.getByRole("button", { name: /actions$/ }).click();
  await page.getByRole("menuitem", { name: "Disconnect", exact: true }).click();
  await expect(claudeRow).toHaveCount(0);
  expect(claude.seen.logouts).toEqual(["own folder"]);
  expect(claude.terminalSignedIn()).toBe(true);
});

// INF-8661's approved plan, part 4: the home asks a computer's Claude account
// still on that computer's Terminal login for its one sign-in by the rule it
// asks its own by, naming the organization its client signs in under, and
// asks again once a sign-in there ends with the account still on that login.
test("a computer's Claude account still on its Terminal login is asked once, naming its organization, asked again after a sign-in there that left it, and not after one that moved it", async () => {
  const claude = scriptedClaude(true, ORGANIZATION);
  const saved = savedPasswords(true, claude.holds);
  const { page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
    // Connected there before each account kept its own folder: no folder of its own.
    prepare: (dataDir) => {
      seedAccountRoot(dataDir);
      seedAccountStore(dataDir, CLAUDE_PROVIDER_ID, TERMINAL_ACCOUNT);
      seedAccountRegistry(dataDir, [
        {
          id: TERMINAL_ACCOUNT,
          providerId: CLAUDE_PROVIDER_ID,
          kind: "subscription_oauth",
          label: "builder@example.com",
          enabled: true,
          createdAt: 1,
        },
      ]);
    },
  });
  const account = "builder@example.com";
  const title = m.cardClaudeOwnFolderTitleThere({ account, where: PLACE.where });
  await showCard(page, title);
  const card = shownCard(page, title);
  await expect(
    shownCardFrame(page).getByText(
      m.cardClaudeOwnFolderWho({ account, organization: ORGANIZATION }),
    ),
  ).toBeVisible();
  await regionShot(card, test.info().outputPath("own-folder-card-there.png"));

  await test.step("its Sign in starts that computer's own sign-in, and one left on the Terminal login asks again", async () => {
    await card.getByRole("button", { name: m.cardClaudeOwnFolderSignIn(), exact: true }).click();
    const aside = page
      .locator(`[data-device-sign-ins="${deviceId}"]`)
      .locator('[data-sign-in-step="anthropic-claude"]');
    await expect(aside.getByLabel(`The code for ${PLACE.who}`)).toBeVisible();
    await expectNoCard(page, title);
    await aside.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(aside).toHaveCount(0);
    await leaveSettings(page);
    await showCard(page, title);
    expect(claude.seen.pasted).toEqual([]);
    expect(claude.ownLogins()).toBe(0);
  });

  await test.step("a sign-in there that gives it a folder of its own takes the card down, and it stays down", async () => {
    await card.getByRole("button", { name: m.cardClaudeOwnFolderSignIn(), exact: true }).click();
    const aside = page
      .locator(`[data-device-sign-ins="${deviceId}"]`)
      .locator('[data-sign-in-step="anthropic-claude"]');
    await aside.getByLabel(`The code for ${PLACE.who}`).fill(CLAUDE_CODE);
    await aside.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true }).click();
    await expect(aside).toHaveCount(0);
    expect(claude.seen.pasted).toEqual([CLAUDE_CODE]);
    expect(claude.ownLogins()).toBe(1);
    await leaveSettings(page);
    await expectNoCard(page, title);
  });
});

test("a computer's own Claude account keeps going on credits, turned on by keys from its row here", async () => {
  // Claude there has used up its session, and extra usage is on.
  claudeSpent = true;
  const claude = scriptedClaude();
  const saved = savedPasswords(true, claude.holds);
  const { page, deviceId } = await homeAndComputer({
    claude: claude.options,
    keychain: saved.keychain,
  });
  await openIntelligence(page);
  const claudeRow = await signInClaudeThere(page, deviceId);
  await expect(claudeRow).toContainText(
    m.settingsSubscriptionsCreditsClaudeAvailableUsed({ percent: String(CLAUDE_CREDITS_USED) }),
  );

  const kebab = claudeRow.getByRole("button", { name: /actions$/ });
  await pressKey(kebab, "Enter");
  const item = page.locator('[data-menu-item="keep-going"]');
  await expect(item).toHaveText(new RegExp(m.settingsSubscriptionsMenuKeepGoing()));
  // The menu opens on Prefer for crew work, as this Mac's rows do; Use on is
  // next, then the switch.
  await expect(page.locator('[data-menu-item="prefer"]')).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('[data-menu-item="use-on"]')).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item).toBeFocused();
  await expect(item).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Enter");
  await expect(claudeRow).toContainText(m.settingsSubscriptionsCreditsKeepsGoing());

  // The menu stays open on the same item, its switch now on.
  await expect(item).toHaveAttribute("aria-checked", "true");
  await expect(item).toBeFocused();
  await page.keyboard.press("Escape");
});

test("a computer's own account is preferred, renamed and paused by keys from its row here, and saved only there", async () => {
  const { app, page, deviceId, dataDir } = await homeAndComputer();
  await openIntelligence(page);
  const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
  await group.locator('[data-connect-provider="openrouter"]').click();
  await group.getByRole("button", { name: "API key", exact: true }).click();
  const aside = group.locator('[data-sign-in-step="openrouter"]');
  await aside.getByLabel(`The key for ${PLACE.who}`).fill(KEY);
  await aside.getByRole("button", { name: `Send to ${PLACE.who}`, exact: true }).click();
  const row = group.locator('[data-account-row]:has-text("OpenRouter")');
  await expect(row).toHaveCount(1);
  const kebab = row.getByRole("button", { name: /actions$/ });

  await pressKey(kebab, "Enter");
  const prefer = page.locator('[data-menu-item="prefer"]');
  await expect(prefer).toHaveText(new RegExp(m.settingsSubscriptionsMenuPrefer()));
  await expect(prefer).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row.locator("[data-crew-preferred]")).toBeVisible();
  await expect(prefer).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await pressKey(kebab, "Enter");
  await pressKey(page.locator('[data-menu-item="rename"]'), "Enter");
  const name = row.getByPlaceholder(m.settingsSubscriptionsRenamePlaceholder());
  await untilFocused(name);
  await page.keyboard.press("ControlOrMeta+A");
  await typeInto(name, "Studio router");
  await page.keyboard.press("Enter");
  await expect(row.locator("[data-account-name]")).toContainText("Studio router");

  // Paused keeps its sign-in and marks the row paused; its switch turns on.
  await pressKey(kebab, "Enter");
  const pause = page.locator('[data-menu-item="pause"]');
  await expect(pause).toHaveText(m.settingsMenuPaused());
  await expect(pause).toHaveAttribute("aria-checked", "false");
  await pressKey(pause, "Enter");
  await expect(row).toHaveAttribute("data-paused", "true");
  await expect(pause).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  // The computer's own account store keeps all three; the home's keeps none
  // (its record still names the account in the feed lines it showed).
  const there = savedText(join(dataDir, "accounts"));
  expect(there.some(({ text }) => text.includes("Studio router"))).toBe(true);
  const home = join(app.userDataDir, "accounts");
  const kept = existsSync(home) ? savedText(home) : [];
  expect(kept.filter(({ text }) => text.includes("Studio router"))).toEqual([]);
});

test("a computer signs in to GitHub for its own clones and pushes from Settings -> Integrations here", async () => {
  github = await startGitHubStub();
  const { app, page, deviceId, dataDir } = await homeAndComputer({ github });
  await page.getByRole("button", { name: "Settings", exact: true }).click();

  // The captain: these sign-ins do not belong in Projects "any more. it should
  // be only in integrations tab". Projects draws no sign-in, this Mac's or the
  // computer's, and no pointer to them.
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await expect(page.locator('[data-settings-section="projects"]')).toBeVisible();
  await expect(
    page.locator("[data-forges], [data-device-forge-row], [data-forge-row]"),
  ).toHaveCount(0);

  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title, exact: true }).click();
  const list = page.locator("[data-integrations-list]");
  await expect(list.locator('[data-forge-row="github.com"]')).toHaveAttribute(
    "data-forge-state",
    "ok",
  );
  const row = list.locator(`[data-device-forge-row="${deviceId}"]`);
  await expect(row).toHaveAttribute("data-forge-state", "none");

  await row.getByRole("button", { name: "Sign in", exact: true }).click();
  const aside = page.locator('[data-sign-in-step="github.com"]');
  await expect(aside.locator("[data-code-step-code]")).toHaveText(STUB_USER_CODE);
  // The same row 6 guardrail for the other caller: a code stays available on return.
  await page.getByRole("tab", { name: "Appearance", exact: true }).click();
  await expect(aside).toHaveCount(0);
  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title, exact: true }).click();
  await expect(aside.locator("[data-code-step-code]")).toHaveText(STUB_USER_CODE);
  await expect(aside.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  github.device.approve(COMPUTER_GITHUB);
  await expect(row).toHaveAttribute("data-forge-state", "ok");
  await expect(row).toContainText(DEVICE_FORGE_WORDS.deviceRole);
  await expect(aside).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    feedLineOf(page, { type: "device_signed_in", deviceId, who: "Builder", provider: "GitHub" }),
  ).toBeVisible();

  const answer = (prompt: string) =>
    execFileSync("sh", [ASKPASS, prompt], { env: hostEnv(), encoding: "utf8" }).trim();
  expect(answer("Username for 'https://github.com':")).toBe("x-access-token");
  expect(answer("Password for 'https://x-access-token@github.com':")).toBe(COMPUTER_GITHUB);
  expect(savedText(app.userDataDir).filter(({ text }) => text.includes(COMPUTER_GITHUB))).toEqual(
    [],
  );
  expect(
    savedText(join(dataDir, "forges")).some(({ text }) => text.includes(COMPUTER_GITHUB)),
  ).toBe(true);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title, exact: true }).click();
  await row.getByRole("button", { name: "GitHub as Builder actions" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(row).toHaveAttribute("data-forge-state", "none");
  expect(savedText(dataDir).filter(({ text }) => text.includes(COMPUTER_GITHUB))).toEqual([]);
});

// INF-5326's approved plan, piece 2, and its review: the first mate's card for a computer's own
// act opens that computer's row, where only the captain's click acts, or starts its GitHub sign-in
// here; and none goes up where the row shows no such control. The computer is the one this file
// joins, on the built app's version, with the GitHub stand-in; the completion signal is the
// chosen row with its control, nothing started, the computer's code, and no card for a refusal.
test("the first mate's cards for a computer open its row or its GitHub sign-in, and none goes up where its row has no such control", async () => {
  github = await startGitHubStub();
  const { page, deviceId } = await homeAndComputer({ github, sameVersion: true });
  const askFor = (action: keyof typeof ACTIONS, value: unknown) =>
    askFirstmate(page, APP_CATALOG_PROMPT_MARKER + JSON.stringify({ action, value }));
  const devices = await page.evaluate(() => window.infinitary.devices.list());

  await test.step("joined by a command, it has no address to change, and one first mate needs no keeping", async () => {
    const computer = devices.find((device) => device.id === deviceId);
    expect(() => offeredCard("device-change-address", { deviceId }, devices)).toThrow(
      "not added by its address",
    );
    await askFor("device-change-address", { deviceId });
    await expectNoCard(page, `Change the address of ${computer?.name}?`);
    await askFor("keep-home", {});
    await expectNoCard(page, "Keep one of your two first mates");
    await expect(page.locator("[data-settings-column]")).toHaveCount(0);
  });

  for (const action of ["home-move", "standby-keep"] as const)
    await test.step(`the ${action} card chooses its row, where the captain's own button is, and starts nothing`, async () => {
      const offer = offeredCard(action, { deviceId }, devices, { standbys: [] });
      await askFor(action, { deviceId });
      const card = await handoverCard(page, offer);
      await pressKey(card.getByRole("button", { name: offer.label, exact: true }), "Enter");
      const row = page.locator(`[data-device-row="${deviceId}"]`);
      // The captain's own choice is that row's switch: Runs your first mate for a move, Can run your first mate for a copy.
      await expect(
        row
          .locator(`[data-ability="${action === "home-move" ? "runs" : "run"}"]`)
          .getByRole("switch"),
      ).toHaveAttribute("aria-checked", "false");
      // Nothing started: no move's Ready list, and no copy kept.
      await expect(page.locator(`[data-home-move="${deviceId}"]`)).toHaveCount(0);
      expect(
        (await page.evaluate(() => window.infinitary.devices.standby.list())).standbys.map(
          (view) => view.deviceId,
        ),
      ).toEqual([]);
      await leaveSettings(page);
    });

  await test.step("the GitHub card opens Integrations with that computer's code started", async () => {
    const signIns = async () =>
      (await page.evaluate(() => window.infinitary.devices.signIns())) as DeviceSignIns[];
    // The computer says it can sign in to GitHub once its sign-ins answer.
    await expect
      .poll(async () => {
        try {
          return offeredCard("device-forge-sign-in", { deviceId }, await signIns()).label;
        } catch (refused) {
          return String(refused);
        }
      })
      .toBe("Sign in");
    const offer = offeredCard("device-forge-sign-in", { deviceId }, await signIns());
    await askFor("device-forge-sign-in", { deviceId });
    const card = await handoverCard(page, offer);
    await pressKey(card.getByRole("button", { name: offer.label, exact: true }), "Enter");
    const aside = page.locator('[data-sign-in-step="github.com"]');
    await expect(aside.locator("[data-code-step-code]")).toHaveText(STUB_USER_CODE);
  });
});

test("a computer signs in to GitHub Enterprise with a key typed here, by keys, and nothing typed is kept here", async () => {
  const { app, page, deviceId, dataDir } = await homeAndComputer();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title, exact: true }).click();

  const servers = page.locator(`[data-device-forge-servers="${deviceId}"]`);
  const chip = servers.locator(`[data-forge-chip="github@${deviceId}"]`);
  await expect(servers.locator("[data-forge-chip]")).toHaveCount(SIGN_IN_KINDS.length);
  await pressKey(chip, "Enter");

  const form = servers.locator('[data-forge-key-form="github"]');
  const address = form.getByLabel(FORGE_SECTION_WORDS.address, { exact: true });
  const key = form.getByLabel(FORGE_SECTION_WORDS.key, { exact: true });
  await expect(address).toBeFocused();
  await typeInto(address, "https://github.example.com/acme/api");
  // Tab passes the button that opens the server's key page, then reaches the key.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await typeInto(key, "ghp_e2e_revoked_7731");
  await page.keyboard.press("Enter");
  await expect(form.locator("[data-forge-key-problem]")).toHaveText(
    forgeKeyProblemText("refused", "github.example.com", GITHUB_ENTERPRISE),
  );
  await expect(key).toHaveValue("");

  await focusOn(key);
  await typeInto(key, COMPUTER_ENTERPRISE);
  await page.keyboard.press("Enter");
  const row = page.locator(
    `[data-device-forge-row="${deviceId}"][data-forge-host="github.example.com"]`,
  );
  await expect(row).toHaveAttribute("data-forge-state", "ok");
  await expect(row).toContainText("mona");
  await expect(form).toHaveCount(0);

  expect(
    savedText(app.userDataDir).filter(({ text }) => text.includes(COMPUTER_ENTERPRISE)),
  ).toEqual([]);
  expect(
    savedText(join(dataDir, "forges")).some(({ text }) => text.includes(COMPUTER_ENTERPRISE)),
  ).toBe(true);
  const answer = (prompt: string) =>
    execFileSync("sh", [ASKPASS, prompt], { env: hostEnv(), encoding: "utf8" }).trim();
  expect(answer("Password for 'https://x-access-token@github.example.com':")).toBe(
    COMPUTER_ENTERPRISE,
  );

  await pressKey(row.getByRole("button", { name: /actions$/ }), "Enter");
  const signOut = page.locator('[data-menu-item="sign-out"]');
  await expect(signOut).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row).toHaveCount(0);
  expect(savedText(dataDir).filter(({ text }) => text.includes(COMPUTER_ENTERPRISE))).toEqual([]);
});

/** GitHub CLI on the computer, signed in to github.com with a sign-in of its own; it logs every call. */
function standInGitHubCli(): { path: string; calls: () => string[] } {
  const dir = scratchDir("infinitary-e2e-computer-gh-");
  const log = join(dir, "gh-calls.log");
  const path = join(dir, "gh");
  writeFileSync(
    path,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nif [ "$1 $2 $3 $4" = "auth token --hostname github.com" ]; then echo ${COMPUTER_GITHUB_CLI}; exit 0; fi\necho "no oauth token found for $4" >&2\nexit 1\n`,
    { mode: 0o755 },
  );
  return {
    path,
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trimEnd().split("\n") : []),
  };
}

// INF-3145, the captain's user: registering a separate computer, its GitHub
// sign-in "doesn't have the recent change where it allows to sign with GH via
// already authenticated cli".
test("a computer signs in to GitHub through its own GitHub CLI from Settings -> Integrations here", async () => {
  github = await startGitHubStub();
  const cli = standInGitHubCli();
  const { app, page, deviceId, dataDir } = await homeAndComputer({ github, githubCli: cli.path });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title, exact: true }).click();
  const row = page.locator(`[data-device-forge-row="${deviceId}"]`);
  await expect(row).toHaveAttribute("data-forge-state", "none");

  await row.getByRole("button", { name: "Sign in", exact: true }).click();
  const aside = page.locator('[data-sign-in-step="github.com"]');
  await expect(aside.locator("[data-code-step-code]")).toHaveText(STUB_USER_CODE);
  const line = page.locator(`[data-device-forge-cli="${deviceId}"]`);
  await expect(line).toContainText(forgeCliOffer(PLACE.where));
  expect(cli.calls()).toEqual([]);
  await heroShot(app.app, page, {
    region: line,
    anchors: [row, aside],
    name: "computer-github-cli-sign-in",
  });
  await line.getByRole("button", { name: FORGE_CLI_WORDS.use }).click();

  await expect(row).toHaveAttribute("data-forge-state", "ok");
  // The computer's name heads its group; its row says what the sign-in does and through what.
  await expect(
    page.locator(`[data-forge-group="${deviceId}"] [data-forge-group-label]`),
  ).toHaveText(PLACE.label);
  await expect(row).toContainText(`${DEVICE_FORGE_WORDS.deviceRole} · ${FORGE_CLI_WORDS.through}`);
  await expect(aside).toHaveCount(0);
  await expect(line).toHaveCount(0);
  await regionShot(row, test.info().outputPath("computer-github-cli-row.png"));
  expect(cli.calls()).toContain("auth token --hostname github.com");

  // Its git asks that computer's GitHub CLI each time; nobody keeps its sign-in.
  const answer = (prompt: string) =>
    execFileSync("sh", [ASKPASS, prompt], { env: hostEnv(), encoding: "utf8" }).trim();
  expect(answer("Password for 'https://x-access-token@github.com':")).toBe(COMPUTER_GITHUB_CLI);
  const file = readFileSync(join(dataDir, "forges", "github.com", "sign-in.json"), "utf8");
  expect(JSON.parse(file)).toMatchObject({ way: "cli", program: cli.path });
  expect(savedText(dataDir).filter(({ text }) => text.includes(COMPUTER_GITHUB_CLI))).toEqual([]);
  expect(
    savedText(app.userDataDir).filter(({ text }) => text.includes(COMPUTER_GITHUB_CLI)),
  ).toEqual([]);
});

test("a custom API added on a computer is kept there and its model can be placed", async () => {
  test.setTimeout(120_000);
  const { app, page, deviceId, dataDir } = await homeAndComputer();
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  const api = await startCustomApiFixture(port, undefined, {
    object: "list",
    // A crewmate prompt is never sent past its model's window (docs/inbox.md, "The honest
    // retry"), and this journey runs a crewmate turn on the model, so it lists a window that
    // holds one.
    data: [{ id: "operator-model", context_length: 200_000, max_completion_tokens: 4096 }],
  });
  try {
    await openIntelligence(page);
    const group = page.locator(`[data-device-sign-ins="${deviceId}"]`);
    await group.locator("[data-connect-custom-api]").click();
    await expect(page.getByRole("dialog", { name: "Add a custom API as Builder" })).toBeVisible();
    const key = "sk-e2e-custom-there";
    await fillCustomApi(page, {
      name: "Studio models",
      address: api.baseUrl,
      network: "local",
      who: "Builder",
      key,
      pick: ["operator-model"],
    });
    expect(await saveCustomApi(page)).toBe("saved");
    await expect
      .poll(() =>
        page.evaluate(
          (id) =>
            window.infinitary.devices
              .signIns()
              .then(
                (rows) =>
                  rows.find((row) => row.deviceId === id)?.signIns?.custom?.[0]?.accountId ?? "",
              ),
          deviceId,
        ),
      )
      .not.toBe("");
    const accountId = await page.evaluate(
      (id) =>
        window.infinitary.devices
          .signIns()
          .then(
            (rows) =>
              rows.find((row) => row.deviceId === id)?.signIns?.custom?.[0]?.accountId ?? "",
          ),
      deviceId,
    );
    const block = customApiBlock(page, accountId);
    await expect(block.block).toContainText("Ready");
    await expect(block.block).toContainText("operator-model");
    await expect(block.block.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await expect(
      block.block.getByRole("button", { name: "Disconnect", exact: true }),
    ).toBeVisible();
    await expect(block.block.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await expect(block.firstmate("operator-model")).toHaveCount(0);

    const models = await openModelsBoard(page);
    const off = levelLane(models, "off");
    await expect(off.getByRole("button", { name: "operator-model", exact: true })).toBeVisible();
    await expect(off.locator("[data-model-row]").filter({ hasText: "Builder" })).toBeVisible();
    const panel = await openModelPanel(page, off, "operator-model");
    await setLevelInPanel(panel, "operator-model", "medium", true);
    await closeModelPanel(models);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.infinitary.models.slots().then((board) => {
            const row = [...board.models, ...board.byName].find(
              (model) => model.id === "operator-model",
            );
            return row ? `${row.place ?? ""}:${row.slots.join(",")}` : "";
          }),
        ),
      )
      .toBe("Builder:medium");
    const placed = await openModelsBoard(page);
    await expect(
      levelLane(placed, "medium").getByRole("button", { name: "operator-model", exact: true }),
    ).toBeVisible();

    const slots = await page.evaluate(() => window.infinitary.models.slots());
    expect(
      slots.models.find((model) => model.id === "operator-model" && model.place === "Builder")
        ?.slots,
    ).toEqual(["medium"]);
    // The key went to the computer once. This Mac keeps no copy; the computer's store does.
    expect(
      JSON.stringify(await page.evaluate(() => window.infinitary.devices.signIns())),
    ).not.toContain(key);
    expect(savedText(app.userDataDir).some(({ text }) => text.includes(key))).toBe(false);
    expect(savedText(dataDir).some(({ text }) => text.includes(key))).toBe(true);

    // INF-9941's plan, part 1: "a connection's copy on a computer that runs
    // work shows the same line". A task on that computer runs on its model,
    // the home books the turn under that computer's own account id, and the
    // computer's block here says the month from it.
    await leaveSettings(page);
    await openIntelligence(page);
    await expect(customApiBlock(page, accountId).spend).toContainText(m.settingsSpendNothing());
    const provider = slots.models.find(
      (model) => model.id === "operator-model" && model.place === "Builder",
    )?.provider;
    if (!provider) throw new Error("The computer's model has no provider on the board.");
    const { repo } = await page.evaluate(
      async ({ path, device }) => {
        const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "studio" });
        await window.infinitary.devices.runsOn(result.repo.id, device);
        return result;
      },
      { path: projectWithOrigin(), device: deviceId },
    );
    await leaveSettings(page);
    await askWithCalls(app, "Tidy the readme in studio on the Studio model.", [
      {
        name: "spawn_crewmate",
        args: {
          title: "Tidy the readme",
          goal: "The readme is tidy.",
          user_words: "Tidy the readme in studio on the Studio model.",
          repo_id: repo.id,
          shape: {
            skipped_plan_because: "A one-line edit",
            override_model_id: `${provider}/operator-model`,
          },
        },
      },
    ]);
    let month: AccountSpend | undefined;
    await expect
      .poll(
        async () => {
          month = (await page.evaluate(() => window.infinitary.quota.refresh()))?.spend?.find(
            (row) => row.accountId === accountId,
          );
          return month?.records ?? 0;
        },
        { timeout: 60_000 },
      )
      .toBeGreaterThan(0);
    await openIntelligence(page);
    await expect(customApiBlock(page, accountId).spend).toContainText(
      [m.settingsSpendNoEstimate(), m.settingsSpendNoPrice({ count: month?.unpriced ?? 0 })].join(
        " · ",
      ),
    );
  } finally {
    await api.close();
  }
});

// INF-6581's plan, piece 3: a connection here is used on a computer that runs
// work, which keeps its own key, runs its own check and follows later edits.
test("a custom API here is used on a computer, which keeps its own key and follows its edits", async () => {
  test.setTimeout(150_000);
  const { app, page, deviceId, dataDir } = await homeAndComputer();
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  const api = await startCustomApiFixture(port, undefined, {
    object: "list",
    data: [{ id: "operator-model", context_length: 8192, max_completion_tokens: 1024 }],
  });
  const thereKey = "sk-e2e-custom-used-there";
  /** The computer's connection that follows the one here, as it says it. */
  const there = (homeId: string) =>
    page.evaluate(
      ({ id, homeId }) =>
        window.infinitary.devices
          .signIns()
          .then((rows) =>
            rows
              .find((row) => row.deviceId === id)
              ?.signIns?.custom?.find((view) => view.home?.name === homeId),
          ),
      { id: deviceId, homeId },
    );
  try {
    await openIntelligence(page);
    await page.locator('[data-connect-chips="foot"] [data-connect-custom-api]').first().click();
    await fillCustomApi(page, {
      name: "Studio models",
      address: api.baseUrl,
      network: "local",
      key: "sk-e2e-custom-here",
      pick: ["operator-model"],
    });
    expect(await saveCustomApi(page)).toBe("saved");
    const homeId = await page.evaluate(() =>
      window.infinitary.accounts.custom.list().then((rows) => rows[0]?.accountId ?? ""),
    );
    const here = customApiBlock(page, homeId);
    await expect(here.block).toContainText("Ready");

    // Use as Builder: the connection's settings are fixed, and only Builder's own key is typed.
    await here.offerOn("as Builder").click();
    await expect(
      page.getByRole("dialog", { name: "Use Studio models as Builder", exact: true }),
    ).toBeVisible();
    const f = customApiForm(page);
    await expect(f.name).toHaveValue("Studio models");
    await expect(f.address).toHaveAttribute("readonly", "");
    await expect(f.sendsTo).toContainText(customNetworkLabel("local", "Builder"));
    await f.http.check();
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");
    await expect.poll(async () => (await there(homeId))?.home?.state).toBe("current");
    const thereId = (await there(homeId))?.accountId ?? "";
    const followed = customApiBlock(page, thereId);
    await expect(followed.block).toContainText(m.accountsCustomApiHomeTag({ home: HERE.this }));
    await expect(followed.block).toContainText("Ready");
    // Builder follows it now, so it is no longer offered for Builder.
    await expect(here.offerOn("as Builder")).toHaveCount(0);
    // The key went to the computer once; this Mac keeps no copy.
    expect(savedText(app.userDataDir).some(({ text }) => text.includes(thereKey))).toBe(false);
    expect(savedText(dataDir).some(({ text }) => text.includes(thereKey))).toBe(true);

    // A new name here reaches it at once, with no request to the server.
    const before = api.requests.length;
    await page.evaluate((id) => window.infinitary.accounts.rename(id, "Team models"), homeId);
    await expect.poll(async () => (await there(homeId))?.label).toBe("Team models");
    expect(api.requests.length).toBe(before);

    // A new limit here checks that model again there, with that computer's own key.
    const beforeLimit = api.requests.length;
    await here.edit.click();
    await expect(customApiEditDialog(page, "Team models")).toBeVisible();
    await customApiForm(page)
      .form.locator("[data-custom-model-row]")
      .first()
      .getByLabel(/^Context tokens/)
      .fill("4096");
    expect(await saveCustomApi(page)).toBe("saved");
    await expect
      .poll(async () => (await there(homeId))?.models.map(({ context }) => context))
      .toEqual([4096]);
    await expect
      .poll(() => api.requests.slice(beforeLimit).filter(({ key }) => key === thereKey).length)
      .toBeGreaterThan(0);
    expect((await there(homeId))?.models[0]?.checked).toBe(true);

    // A new header here pauses it there until it is approved again there.
    await here.edit.click();
    await expect(customApiEditDialog(page, "Team models")).toBeVisible();
    await addCustomHeader(page, "X-Org-Id", "synthetic-org");
    expect(await saveCustomApi(page)).toBe("saved");
    await expect.poll(async () => (await there(homeId))?.home?.state).toBe("changed");
    await expect(followed.block).toContainText(
      m.accountsCustomApiHomeChanged({ home: HERE.this, who: PLACE.who }),
    );
    await followed.approveAgain.click();
    await expect(f.form).toBeVisible();
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");
    await expect
      .poll(async () => {
        const view = await page.evaluate(
          (id) =>
            window.infinitary.devices
              .signIns()
              .then((rows) => rows.find((row) => row.deviceId === id)?.signIns?.custom ?? []),
          deviceId,
        );
        return view.map((entry) => `${entry.home?.state}:${entry.headers.map((h) => h.name)}`);
      })
      .toContain("current:X-Org-Id");

    // Disconnected here: paused there, never deleted.
    await here.block.getByRole("button", { name: "Disconnect", exact: true }).click();
    await here.block.getByRole("button", { name: "Stop work and disconnect", exact: true }).click();
    await expect
      .poll(async () => (await there(homeId))?.home?.state, { timeout: 15_000 })
      .toBe("missing");
    const gone = customApiBlock(page, (await there(homeId))?.accountId ?? "");
    await expect(gone.block).toContainText(
      m.accountsCustomApiHomeGone({ home: HERE.this, who: PLACE.who }),
    );
  } finally {
    await api.close();
  }
});

// INF-8364's plan, part 4 (the captain's answer "borrow"): Use checks the
// first model this Mac checked with that computer's own key, and each other
// model its list names takes this Mac's check; one it does not list is checked
// there. Approve again, after a change here holds it there, does the same.
test("a custom API used on a computer, and approved again there, checks there only the first model this Mac checked and each model its list does not name", async () => {
  test.setTimeout(150_000);
  const { app, page, deviceId } = await homeAndComputer();
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  const listed = ["studio-large", "studio-small", "studio-fast"];
  const api = await startCustomApiFixture(port, undefined, {
    object: "list",
    data: listed.map((id) => ({ id, context_length: 8192, max_completion_tokens: 1024 })),
  });
  const thereKey = "sk-e2e-custom-borrowed-there";
  try {
    await openIntelligence(page);
    await page.locator('[data-connect-chips="foot"] [data-connect-custom-api]').first().click();
    await fillCustomApi(page, {
      name: "Studio models",
      address: api.baseUrl,
      network: "local",
      key: "sk-e2e-custom-here",
      pick: listed,
      models: [{ id: "studio-private", context: 8192, output: 1024 }],
    });
    expect(await saveCustomApi(page)).toBe("saved");
    const homeId = await page.evaluate(() =>
      window.infinitary.accounts.custom.list().then((rows) => rows[0]?.accountId ?? ""),
    );
    const here = customApiBlock(page, homeId);
    await expect(here.block).toContainText("Ready");

    const fromThere = api.requests.length;
    await here.offerOn("as Builder").click();
    const f = customApiForm(page);
    await f.http.check();
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");
    const there = await page.evaluate(
      ({ id, homeId }) =>
        window.infinitary.devices
          .signIns()
          .then((rows) =>
            rows
              .find((row) => row.deviceId === id)
              ?.signIns?.custom?.find((view) => view.home?.name === homeId),
          ),
      { id: deviceId, homeId },
    );
    const followed = customApiBlock(page, there?.accountId ?? "");
    await expect(followed.block).toContainText("Ready");
    // Only the first model this Mac checked, and the one the list does not name, sent a check with that computer's key.
    const checkedThere = new Set(
      api.requests
        .slice(fromThere)
        .filter(({ key, path }) => key === thereKey && !path.endsWith("/models"))
        .map(({ body }) => body.model),
    );
    expect([...checkedThere].sort()).toEqual(["studio-large", "studio-private"]);
    expect(
      Object.fromEntries(
        (there?.models ?? []).map((model) => [model.id, model.checkedOnHome === true]),
      ),
    ).toEqual({
      "studio-large": false,
      "studio-small": true,
      "studio-fast": true,
      "studio-private": false,
    });
    // Each model that took this Mac's check says so in its folded detail.
    const marks = followed.block.locator("[data-custom-checked-on-home]");
    await expect(marks).toHaveCount(2);
    await marks.first().locator("summary").click();
    await expect(marks.first()).toContainText(
      m.accountsCustomApiCheckedOnHome({ home: HERE.this }),
    );

    // A new header here holds it there; Approve again takes this Mac's checks as Use did.
    await here.edit.click();
    await expect(customApiEditDialog(page, "Studio models")).toBeVisible();
    await addCustomHeader(page, "X-Org-Id", "synthetic-org");
    expect(await saveCustomApi(page)).toBe("saved");
    const approvedThere = () =>
      page.evaluate(
        ({ id, homeId }) =>
          window.infinitary.devices
            .signIns()
            .then((rows) =>
              rows
                .find((row) => row.deviceId === id)
                ?.signIns?.custom?.find(
                  (view) =>
                    view.home?.name === homeId &&
                    view.home.state === "current" &&
                    view.headers.some((header) => header.name === "X-Org-Id"),
                ),
            ),
        { id: deviceId, homeId },
      );
    await expect(followed.block).toContainText(
      m.accountsCustomApiHomeChanged({ home: HERE.this, who: PLACE.who }),
    );
    const fromApproval = api.requests.length;
    await followed.approveAgain.click();
    await expect(f.form).toBeVisible();
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");
    await expect.poll(async () => (await approvedThere())?.accountId).toBeTruthy();
    const approved = await approvedThere();
    expect(
      [
        ...new Set(
          api.requests
            .slice(fromApproval)
            .filter(({ key, path }) => key === thereKey && !path.endsWith("/models"))
            .map(({ body }) => body.model),
        ),
      ].sort(),
    ).toEqual(["studio-large", "studio-private"]);
    expect(
      Object.fromEntries(
        (approved?.models ?? []).map((model) => [model.id, model.checkedOnHome === true]),
      ),
    ).toEqual({
      "studio-large": false,
      "studio-small": true,
      "studio-fast": true,
      "studio-private": false,
    });
    const reapproved = customApiBlock(page, approved?.accountId ?? "");
    await expect(reapproved.block).toContainText("Ready");
    await expect(reapproved.block.locator("[data-custom-checked-on-home]")).toHaveCount(2);
  } finally {
    await api.close();
  }
});

// INF-6581's plan, piece 3: a connection from the connection file here is
// used on a computer too, and the file moving its address pauses it there
// until it is approved again there, which leaves one working connection.
test("a connection from the connection file here is used on a computer, and a new address there is approved again there", async () => {
  test.setTimeout(150_000);
  const { app, page, deviceId } = await homeAndComputer();
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  const list = {
    object: "list",
    data: [{ id: "operator-model", context_length: 8192, max_completion_tokens: 1024 }],
  };
  const api = await startCustomApiFixture(port, undefined, list);
  const moved = await startCustomApiFixture(port, undefined, list);
  const thereKey = "sk-e2e-custom-file-there";
  const path = join(scratchDir("custom-connection-file-"), "models.json");
  const reading = (baseUrl: string) =>
    JSON.stringify({
      providers: {
        "team-gateway": {
          name: "Team gateway",
          baseUrl,
          api: "openai-completions",
          models: [{ id: "operator-model", contextWindow: 8192, maxTokens: 1024 }],
        },
      },
    });
  /** The computer's connections that follow the one here, as it says them. */
  const there = (homeId: string) =>
    page.evaluate(
      ({ id, homeId }) =>
        window.infinitary.devices
          .signIns()
          .then(
            (rows) =>
              rows
                .find((row) => row.deviceId === id)
                ?.signIns?.custom?.filter((view) => view.home?.name === homeId) ?? [],
          ),
      { id: deviceId, homeId },
    );
  try {
    writeFileSync(path, reading(api.baseUrl));
    // The picker is the system's own sheet, answered in the main process.
    await app.app.evaluate(({ dialog }, answer) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [answer],
      })) as unknown as typeof dialog.showOpenDialog;
    }, path);
    await openIntelligence(page);
    const file = customApiFile(page);
    await file.choose.click();
    await file.pending("team-gateway").approve.click();
    const f = customApiForm(page);
    // A person ticks the HTTP box after reading where Save sends, so each tick
    // first waits for the line under the address to name it (INF-6840).
    const approveHttp = async (address: string) => {
      await expect(f.sendsTo).toContainText(address);
      await f.http.check();
    };
    await approveHttp(api.baseUrl);
    await f.key.fill("sk-e2e-custom-file-here");
    expect(await saveCustomApi(page)).toBe("saved");
    const homeId = await page.evaluate(() =>
      window.infinitary.accounts.custom.list().then((rows) => rows[0]?.accountId ?? ""),
    );
    const here = customApiBlock(page, homeId);
    await expect(here.block).toContainText("Ready");

    await here.offerOn("as Builder").click();
    await expect(f.address).toHaveValue(api.baseUrl);
    await approveHttp(api.baseUrl);
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");
    await expect
      .poll(async () => (await there(homeId)).map((view) => view.home?.state))
      .toEqual(["current"]);
    const firstId = (await there(homeId))[0]?.accountId ?? "";
    const first = customApiBlock(page, firstId);
    await expect(first.block).toContainText("Ready");

    // The file names a new address: paused there until approved again there.
    writeFileSync(path, reading(moved.baseUrl));
    await expect
      .poll(async () => (await there(homeId)).map((view) => view.home?.state))
      .toEqual(["changed"]);
    await expect(first.block).toContainText(
      m.accountsCustomApiHomeChanged({ home: HERE.this, who: PLACE.who }),
    );
    await first.approveAgain.click();
    await expect(f.address).toHaveValue(moved.baseUrl);
    await approveHttp(moved.baseUrl);
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");

    // One connection works there, at the new address; the old one only waits to be disconnected.
    await expect
      .poll(async () =>
        (await there(homeId)).map((view) => `${view.home?.state}:${view.baseUrl}`).sort(),
      )
      .toEqual([`changed:${api.baseUrl}`, `current:${moved.baseUrl}`].sort());
    const nextId =
      (await there(homeId)).find((view) => view.home?.state === "current")?.accountId ?? "";
    await expect(customApiBlock(page, nextId).block).toContainText("Ready");
    await expect(first.block).toContainText(
      m.accountsCustomApiHomeReplaced({ home: HERE.this, who: PLACE.who }),
    );
    await expect(first.approveAgain).toHaveCount(0);
    expect(moved.requests.some(({ key }) => key === thereKey)).toBe(true);
  } finally {
    await api.close();
    await moved.close();
  }
});
