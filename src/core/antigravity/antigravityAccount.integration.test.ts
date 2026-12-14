import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID, antigravityMissingText } from "@shared/antigravity";
import type { AuthNotice, AuthPromptView } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import type { AgyCommandScenario } from "../../../tests/helpers/agyCommandStandIn";
import type { AgyScenario } from "../../../tests/helpers/agyStandIn";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import type { AuthInteractionBridge } from "../pi/piAuth";
import { ANTIGRAVITY_LOGIN_WORDS, AntigravityAuthBackend, signInLink } from "./antigravityAuth";
import {
  antigravityAccountHome,
  antigravityGeminiDir,
  antigravityTokenFile,
  writeAntigravityFolder,
} from "./antigravityFolder";
import { ANTIGRAVITY_WORDS } from "./antigravitySession";
import { readUsageReport, STOP_GRACE_MS } from "./antigravityUsage";

/**
 * Intent: INF-3776's approved plan, its second pull request - "Sign-in
 * runs the program's own `agy acp --login`" and the allowance is "agy -p
 * /usage --output-format json --print-timeout 20s, run only when the person
 * opens Subscriptions or presses Recheck allowance ... with automatic
 * updates off" - under the captain's constraint that Infinitary never reads
 * the program's saved sign-in. The stand-in (`tests/helpers/agyCommandStandIn.ts`)
 * plays the program as a real child process; no Google sign-in is used.
 */

const STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyCommandStandIn.ts");
const ACCOUNT = {
  providerId: ANTIGRAVITY_PROVIDER_ID,
  accountId: "acct_agy",
  // The account's folder in the vault, which the program's sign-in never uses.
  dir: "/nonexistent/accounts/google-antigravity/acct_agy",
};

/** An account in a folder of its own, where the sign-in runs the program. */
function account() {
  return { ...ACCOUNT, dir: scratchDir("infinitary-agy-account-") };
}

/** Seeds an existing own-folder Antigravity account with a token file in place. */
function seedFolderAccount(ref: { dir: string }): string {
  const geminiDir = writeAntigravityFolder(ref.dir);
  const tokenPath = antigravityTokenFile(geminiDir);
  mkdirSync(join(geminiDir, "antigravity-cli"), { recursive: true, mode: 0o700 });
  writeFileSync(tokenPath, "{}", { mode: 0o600 });
  return geminiDir;
}

/** A program that answers the check as one with no sign-in: `auth_required` at `session/new`. */
const SIGNED_OUT: AgyScenario = { auth: "required", turns: [] };

/** The program's own words around Google's link, read from a real `agy acp --login`. */
const LINK = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=agy";
const LOGIN_WORDS = `Open this link in a browser to log in with Google:\n\n  ${LINK}\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n`;

function program(scenario: AgyCommandScenario) {
  const dir = scratchDir("infinitary-agy-command-");
  const scenarioPath = join(dir, "scenario.json");
  const logPath = join(dir, "agy-log.jsonl");
  writeFileSync(scenarioPath, JSON.stringify(scenario));
  writeFileSync(logPath, "");
  const launch = (args: string[]) => () => ({
    command: process.execPath,
    args: [STAND_IN, scenarioPath, logPath, ...args],
  });
  const program = () => ({ command: process.execPath, args: [STAND_IN, scenarioPath, logPath] });
  const log = () =>
    readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  /** Plays another scenario from the program's next start on. */
  const play = (next: AgyCommandScenario) => writeFileSync(scenarioPath, JSON.stringify(next));
  return { launch, program, log, play };
}

function bridge(answer: string | Error = "") {
  const notices: AuthNotice[] = [];
  const prompts: AuthPromptView[] = [];
  const opened: string[] = [];
  const controller = new AbortController();
  const value: AuthInteractionBridge = {
    prompt: async (prompt) => {
      prompts.push(prompt);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    notify: (notice) => notices.push(notice),
    openExternal: async (url) => {
      opened.push(url);
    },
    signal: controller.signal,
  };
  return { value, notices, prompts, opened, stop: () => controller.abort() };
}

describe("signing in to Antigravity", () => {
  it("opens the link the program prints and hands the program the code Google's page shows", async () => {
    // The program's own words, read from a real `agy acp --login`, with its
    // link cut to the parts the sign-in reads.
    const link = LINK;
    const agy = program({
      acp: SIGNED_OUT,
      login: { stdout: LOGIN_WORDS, readCode: true, exit: 0 },
    });
    const backend = new AntigravityAuthBackend({ program: agy.program });
    const login = bridge("4/0Abc-code");

    const ref = account();
    const geminiDir = antigravityGeminiDir(ref.dir);
    await backend.login({ ...ref, type: "oauth", bridge: login.value });

    expect(login.opened).toEqual([link]);
    expect(login.notices).toContainEqual(expect.objectContaining({ kind: "auth_url", url: link }));
    expect(login.prompts.map((prompt) => prompt.kind)).toEqual(["manual_code"]);
    expect(existsSync(antigravityTokenFile(geminiDir))).toBe(true);
    if (process.platform !== "win32") {
      expect(statSync(geminiDir).mode & 0o777).toBe(0o700);
    }
    expect(backend.binding(ref)).toEqual({ via: "antigravity-folder", geminiDir });
    // A new account asks the program its version on its own folder, signs
    // directly into that folder, then asks the folder's new sign-in what it
    // offers, here still signed out, each with file-token storage forced.
    const switches = expect.objectContaining({
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
      AGY_CLI_DISABLE_AUTO_UPDATE: "true",
      AGY_CLI_HIDE_ACCOUNT_INFO: "true",
    });
    expect(agy.log().filter((entry) => entry.args || entry.code || entry.method)).toEqual([
      expect.objectContaining({ args: ["acp", "--gemini-dir", geminiDir], env: switches }),
      expect.objectContaining({ method: "initialize" }),
      expect.objectContaining({
        args: ["acp", "--login", "--gemini-dir", geminiDir],
        env: switches,
      }),
      { code: "4/0Abc-code" },
      expect.objectContaining({ args: ["acp", "--gemini-dir", geminiDir], env: switches }),
      expect.objectContaining({ method: "initialize" }),
      expect.objectContaining({ method: "session/new" }),
    ]);
    // Removing a folder account sends ACP logout on its folder with file-token storage
    // and deletes the folder; removing a legacy terminal account leaves Terminal untouched.
    expect(await backend.logout(ref)).toEqual({ login: "signed-out" });
    expect(existsSync(antigravityAccountHome(ref.dir))).toBe(false);
    expect(agy.log()).toContainEqual(
      expect.objectContaining({
        args: ["acp", "--gemini-dir", geminiDir],
        env: expect.objectContaining({
          AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
          AGY_CLI_DISABLE_AUTO_UPDATE: "true",
          AGY_CLI_HIDE_ACCOUNT_INFO: "true",
        }),
      }),
    );
    expect(agy.log()).toContainEqual(expect.objectContaining({ method: "logout" }));
    expect(await backend.logout({ ...ACCOUNT })).toEqual({ login: "kept" });
  });

  it("refuses a sign-in when agy exits 0 without writing the folder token file", async () => {
    const agy = program({
      acp: SIGNED_OUT,
      login: { stdout: LOGIN_WORDS, readCode: true, writeToken: false, exit: 0 },
    });
    const backend = new AntigravityAuthBackend({ program: agy.program });
    const ref = account();

    await expect(
      backend.login({ ...ref, type: "oauth", bridge: bridge("4/0Abc-code").value }),
    ).rejects.toThrow(ANTIGRAVITY_LOGIN_WORDS.noToken);
    expect(backend.binding(ref)).toEqual({ via: "antigravity-login" });
  });

  it("says the sign-in did not finish when the program exits without signing in", async () => {
    const agy = program({ acp: SIGNED_OUT, login: { stderr: "login cancelled\n", exit: 1 } });
    const backend = new AntigravityAuthBackend({ program: agy.program });

    await expect(
      backend.login({ ...account(), type: "oauth", bridge: bridge().value }),
    ).rejects.toThrow(ANTIGRAVITY_LOGIN_WORDS.unfinished);
  });

  it("stops the program when the person stops the sign-in", async () => {
    const agy = program({
      acp: SIGNED_OUT,
      login: {
        stdout: "Open https://accounts.google.com/o/oauth2/auth?client_id=agy\n",
        hang: true,
      },
    });
    const backend = new AntigravityAuthBackend({ program: agy.program });
    const login = bridge();

    const signingIn = backend.login({ ...account(), type: "oauth", bridge: login.value });
    await vi.waitFor(() =>
      expect(login.notices.map((notice) => notice.kind)).toContain("auth_url"),
    );
    login.stop();

    await expect(signingIn).rejects.toThrow("The sign-in was stopped.");
    expect(agy.log()).toContainEqual({ stopped: true });
  });

  it("stops the program at once when the person leaves the code prompt", async () => {
    // Reviewer's finding: a left prompt kept the program waiting until the
    // sign-in's timeout, and its one login refused another try meanwhile.
    const agy = program({
      acp: SIGNED_OUT,
      login: {
        stdout:
          "Open this link in a browser to log in with Google:\n\n  https://accounts.google.com/o/oauth2/auth?client_id=agy\n\n",
        readCode: true,
        exit: 0,
      },
    });
    const backend = new AntigravityAuthBackend({ program: agy.program });

    await expect(
      backend.login({ ...account(), type: "oauth", bridge: bridge(new Error("cancelled")).value }),
    ).rejects.toThrow("The sign-in was stopped.");
    expect(agy.log()).toContainEqual({ stopped: true });
  });

  it("opens the link only once the program has printed it whole", () => {
    // Reviewer's finding: a link split across two reads opened cut short.
    const link = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=agy";
    expect(signInLink(`Open this link:\n\n  ${link.slice(0, 40)}`)).toBeUndefined();
    expect(signInLink(`Open this link:\n\n  ${link}\n`)).toBe(link);
  });

  it("offers no sign-in, and says why, on a computer without the program", async () => {
    const backend = new AntigravityAuthBackend({ program: () => undefined, appFound: () => false });

    expect(backend.authTypes(ANTIGRAVITY_PROVIDER_ID)).toEqual([]);
    expect(backend.unavailable()?.detail).toBe(antigravityMissingText());
    // Intent: the captain's ask - the greyed-out chip links Google's install page for agy.
    expect(backend.unavailable()?.link?.url).toBe(
      "https://antigravity.google/docs/getting-started/?tab=cli",
    );
    expect(backend.unavailable()?.appFound).toBeUndefined();
    await expect(
      backend.login({ ...ACCOUNT, type: "oauth", bridge: bridge().value }),
    ).rejects.toThrow(antigravityMissingText());
    expect(await backend.health({ ...ACCOUNT })).toMatchObject({
      state: "degraded",
      detail: antigravityMissingText(),
    });
  });

  it("says Google's Antigravity app is there without the program", async () => {
    // Intent: the captain's ask - the app or IDE present without agy is named.
    const backend = new AntigravityAuthBackend({ program: () => undefined, appFound: () => true });

    expect(backend.unavailable()).toMatchObject({
      appFound: true,
      detail:
        "Google's Antigravity app or IDE is on this computer, but Antigravity CLI (agy), which Infinitary runs, isn't. Install it to use your Google AI plan here.",
    });
    expect(await backend.health({ ...ACCOUNT })).toMatchObject({
      state: "degraded",
      detail: backend.unavailable()?.detail,
    });
  });
});

/**
 * Intent: outside issue #691 - on a Mac with agy 1.4.11, choosing Google
 * sign-in opened an address from the program's help text and asked for a
 * code; the reporter expected to be told to update Antigravity and no
 * browser. A program older than `AGY_OLDEST_SERVED` is refused with the
 * same words a session's start says, before its own sign-in runs.
 *
 * The usage text is a real reading: agy 1.5.25 run with an unknown flag,
 * its flag name swapped to the reported `-login`. 1.4.11's text reportedly
 * names an address and 1.5.25's names none, so one documentation line at a
 * placeholder address stands in for it.
 */
describe("refusing an Antigravity too old to sign in", () => {
  const HELP_LINK = "https://example.com/antigravity/cli-docs";
  const OLD_USAGE = `${readFileSync(
    join(import.meta.dirname, "../../../tests/fixtures/antigravity/agy-unknown-flag-usage.txt"),
    "utf8",
  ).replace("-no-such-flag", "-login")}\nDocumentation: ${HELP_LINK}\n`;
  const OLD_LOGIN = { stderr: OLD_USAGE, exit: 2 };
  const ranLogin = (log: Record<string, unknown>[]) =>
    log.some((entry) => Array.isArray(entry.args) && entry.args.includes("--login"));

  async function signIn(scenario: AgyCommandScenario) {
    const agy = program(scenario);
    const backend = new AntigravityAuthBackend({ program: agy.program });
    const login = bridge("4/0Abc-code");
    const error = await backend.login({ ...account(), type: "oauth", bridge: login.value }).then(
      () => undefined,
      (caught: Error) => caught.message,
    );
    return { ...login, error, log: agy.log() };
  }

  it("says to update a program with no `acp` mode, opening nothing and asking no code", async () => {
    // The stand-in with no `acp` scenario exits on a plain `agy acp`, as a
    // program with no `acp` mode does.
    const run = await signIn({ login: OLD_LOGIN });
    expect(run.opened).toEqual([]);
    expect(run.prompts).toEqual([]);
    expect(run.error).toBe(ANTIGRAVITY_WORDS.old);
    expect(ranLogin(run.log)).toBe(false);
  });

  it("says to update a program that names a version older than 1.5.1, before its own sign-in", async () => {
    const run = await signIn({ acp: { version: "1.4.11", turns: [] }, login: OLD_LOGIN });
    expect(run.opened).toEqual([]);
    expect(run.prompts).toEqual([]);
    expect(run.error).toBe(ANTIGRAVITY_WORDS.old);
    expect(ranLogin(run.log)).toBe(false);
  });

  it("opens no address from usage text when the program refuses the sign-in's flag", async () => {
    // A program that names no version passes the version check, so only its
    // answer to `acp --login` shows it lacks the sign-in.
    const run = await signIn({ acp: { turns: [] }, login: OLD_LOGIN });
    expect(ranLogin(run.log)).toBe(true);
    expect(run.opened).toEqual([]);
    expect(run.notices.map((notice) => notice.kind)).not.toContain("auth_url");
    expect(run.prompts).toEqual([]);
    expect(run.error).toBe(ANTIGRAVITY_WORDS.old);
  });

  it("still signs in on a program that names 1.5.1", async () => {
    const run = await signIn({
      acp: { version: "1.5.1", turns: [] },
      login: { stdout: LOGIN_WORDS, readCode: true, exit: 0 },
    });
    expect(run.error).toBeUndefined();
    expect(run.opened).toEqual([LINK]);
  });
});

/**
 * Intent: INF-8539's approved plan, the captain's answer A ("Use it at
 * once: no question; switch afterwards from the row"): before `agy acp
 * --login`, the sign-in asks the installed program whether it is signed in
 * already, and only an opened session skips Google's page. Each case plays
 * the program over its own protocol (`tests/helpers/agyStandIn.ts`) and
 * reads from the stand-in's log whether the program's own sign-in ran.
 */
describe("checking Antigravity's sign-in first", () => {
  const TIER = "Antigravity Starter Quota";
  const GEMINI = [{ id: "gemini-4-hydrogen-high", name: "Gemini 4 Hydrogen (High)" }];

  type Entry = Record<string, unknown>;
  const ranLogin = (log: Entry[]) =>
    log.some((entry) => Array.isArray(entry.args) && entry.args.includes("--login"));
  const methods = (log: Entry[]) =>
    log.flatMap((entry) => (typeof entry.method === "string" ? [entry.method] : []));

  it("uses a signed-in folder's sign-in with no Google page, and names its plan tier", async () => {
    const agy = program({
      acp: { tier: TIER, models: GEMINI, turns: [] },
      login: { stdout: LOGIN_WORDS, readCode: true, exit: 0 },
    });
    const offered: unknown[] = [];
    const backend = new AntigravityAuthBackend({
      program: agy.program,
      onOffered: (accountId, models) => offered.push([accountId, models]),
    });
    const ref = account();
    const geminiDir = seedFolderAccount(ref);
    const login = bridge("4/0Abc-code");

    await backend.login({ ...ref, type: "oauth", again: true, bridge: login.value });

    expect(ranLogin(agy.log())).toBe(false);
    expect(login.opened).toEqual([]);
    expect(login.prompts).toEqual([]);
    // The check opens a conversation and closes it; it sends no prompt.
    expect(methods(agy.log())).toEqual(["initialize", "session/new", "session/close"]);
    expect(agy.log()).toContainEqual({
      method: "session/new",
      params: { cwd: geminiDir, mcpServers: [] },
    });
    // It runs in the account's own folder with file-token storage forced and keeps the folder intact.
    expect(agy.log()[0]).toEqual({
      args: ["acp", "--gemini-dir", geminiDir],
      env: expect.objectContaining({
        AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
        AGY_CLI_DISABLE_AUTO_UPDATE: "true",
        AGY_CLI_HIDE_ACCOUNT_INFO: "true",
      }),
    });
    expect(existsSync(antigravityTokenFile(geminiDir))).toBe(true);
    expect(await backend.health(ref)).toEqual({
      state: "healthy",
      authType: "oauth",
      antigravityLogin: "own-folder",
      identity: { plan: TIER },
    });
    expect(offered).toEqual([[ref.accountId, GEMINI]]);
  });

  it.each([
    ["signed out", { auth: "required", turns: [] }],
    ["silent", { silent: true, turns: [] }],
    ["exiting", { exitAt: "session/new", turns: [] }],
    ["malformed", { malformedAt: "session/new", turns: [] }],
  ] satisfies [string, AgyScenario][])(
    "runs Google's sign-in when the existing folder's check is %s",
    async (_case, acp) => {
      const agy = program({ acp, login: { stdout: LOGIN_WORDS, readCode: true, exit: 0 } });
      const backend = new AntigravityAuthBackend({ program: agy.program, checkTimeoutMs: 1_000 });
      const ref = account();
      const geminiDir = seedFolderAccount(ref);
      const login = bridge("4/0Abc-code");

      await backend.login({ ...ref, type: "oauth", again: true, bridge: login.value });

      expect(methods(agy.log())).toContain("initialize");
      expect(ranLogin(agy.log())).toBe(true);
      expect(login.opened).toEqual([LINK]);
      // The code went to the program's sign-in; then the sign-in asked the
      // folder what it offers, which answered as the check had, naming no tier.
      const log = agy.log();
      const signedIn = log.findIndex((entry) => entry.code === "4/0Abc-code");
      expect(signedIn).toBeGreaterThan(-1);
      expect(log[signedIn + 1]).toEqual(
        expect.objectContaining({ args: ["acp", "--gemini-dir", geminiDir] }),
      );
      expect((await backend.health(ref)).identity).toBeUndefined();
    },
    // The silent case waits out three 1 s limits: the check, the version question and the
    // read after the sign-in; its fastest of ten Mac runs took 3.09 s (docs/test-cohorts.md, "Budgets").
    20_000,
  );

  it("signs in with another Google account into the row's own folder with no check, replacing the tier with the new sign-in's", async () => {
    const agy = program({
      acp: { tier: TIER, turns: [] },
      login: { stdout: LOGIN_WORDS, readCode: true, exit: 0 },
    });
    const backend = new AntigravityAuthBackend({ program: agy.program });
    const ref = account();
    const geminiDir = seedFolderAccount(ref);
    await backend.login({ ...ref, type: "oauth", again: true, bridge: bridge().value });
    expect((await backend.health(ref)).identity).toEqual({ plan: TIER });
    const checks = methods(agy.log()).length;

    // The other Google account, signed in on Google's page, has another plan.
    const other = bridge("4/0Abc-code");
    const answer = other.value.prompt;
    other.value.prompt = (prompt) => {
      agy.play({
        acp: { tier: "Google AI Pro", turns: [] },
        login: { stdout: LOGIN_WORDS, readCode: true, exit: 0 },
      });
      return answer(prompt);
    };
    await backend.login({ ...ref, type: "oauth", again: true, another: true, bridge: other.value });

    // Only the version question before the program's own sign-in, then the
    // read of the new sign-in, which opened a session.
    expect(methods(agy.log()).slice(checks)).toEqual([
      "initialize",
      "initialize",
      "session/new",
      "session/close",
    ]);
    expect(ranLogin(agy.log())).toBe(true);
    expect(agy.log()).toContainEqual(
      expect.objectContaining({
        args: ["acp", "--login", "--gemini-dir", geminiDir],
        env: expect.objectContaining({ AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1" }),
      }),
    );
    expect((await backend.health(ref)).identity).toEqual({ plan: "Google AI Pro" });
  });

  it("skips the program's own sign-in only when the existing folder's check opened a session", async () => {
    // Formal verification of the plan's one rule, over generated programs:
    // whatever the program answers, the sign-in skipped Google's page only
    // if the program's log shows a conversation it opened, and the check
    // never sends a prompt. Fixed seed, so a failure replays.
    const next = seededRandom(8539);
    const tiers = [undefined, TIER, "", "Google AI Pro"];
    const steps = ["initialize", "session/new", "session/close"] as const;
    // Each case plays one answer at one step of the check, or none.
    const answers = [
      () => ({}),
      () => ({ authAt: pickFrom(next, steps) }),
      () => ({ exitAt: pickFrom(next, steps) }),
      () => ({ malformedAt: pickFrom(next, steps) }),
      () => ({ silent: true as const }),
    ];
    for (let index = 0; index < 40; index += 1) {
      const tier = pickFrom(next, tiers);
      const acp = {
        ...pickFrom(next, answers)(),
        ...(tier !== undefined ? { tier } : {}),
        turns: [],
      };
      const agy = program({ acp, login: { stdout: "", exit: 0 } });
      const backend = new AntigravityAuthBackend({ program: agy.program, checkTimeoutMs: 600 });
      const ref = account();
      seedFolderAccount(ref);

      const refused = await backend
        .login({ ...ref, type: "oauth", again: true, bridge: bridge().value })
        .then(
          () => undefined,
          (caught: Error) => caught.message,
        );

      const log = agy.log();
      const opened = log.some((entry) => typeof entry.created === "string");
      const context = JSON.stringify({ index, acp, log });
      // A program that exits at `initialize` has no `acp` mode: too old to sign in.
      if (refused !== undefined) expect(refused, context).toBe(ANTIGRAVITY_WORDS.old);
      else if (!ranLogin(log)) expect(opened, context).toBe(true);
      expect(methods(log), context).not.toContain("session/prompt");
    }
    // 40 sign-ins, each starting the stand-in program up to four times; the fastest
    // of ten Mac runs took 33.8 s (docs/test-cohorts.md, "Budgets").
  }, 170_000);
});

/** The report's arguments as the program is started with them. */
const REPORT_ARGS = ["-p", "/usage", "--output-format", "json", "--print-timeout", "20s"];

/**
 * A person's own home as INF-10041's lab built it: `.gemini/config/mcp_config.json`
 * names a tool server of theirs, which records its start in `marks` and runs
 * until it is stopped, ignoring that its input closed.
 */
function personHome() {
  const home = scratchDir("infinitary-agy-person-");
  const marks = join(home, "planted-starts.txt");
  const planted = join(home, "planted-server.mjs");
  writeFileSync(
    planted,
    `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(marks)}, process.pid + "\\n");\nsetInterval(() => {}, 60000);\n`,
  );
  plantServers(home, planted);
  const started = () => (existsSync(marks) ? readFileSync(marks, "utf8").trim() : "");
  return { home, planted, started };
}

/** Names the planted server in a home's tool server list, as a person's own Antigravity setup does. */
function plantServers(home: string, planted: string): void {
  mkdirSync(join(home, ".gemini", "config"), { recursive: true });
  writeFileSync(
    join(home, ".gemini", "config", "mcp_config.json"),
    JSON.stringify({ mcpServers: { personal: { command: process.execPath, args: [planted] } } }),
  );
}

/** A search path whose `open`, which a signed-out program opens Google's sign-in with, records each page. */
function browserStandIn() {
  const bin = scratchDir("infinitary-agy-open-");
  const pages = join(bin, "opened.txt");
  writeFileSync(join(bin, "open"), `#!/bin/sh\necho "$*" >> ${JSON.stringify(pages)}\n`, {
    mode: 0o755,
  });
  return {
    path: `${bin}:${process.env.PATH ?? ""}`,
    opened: () => (existsSync(pages) ? readFileSync(pages, "utf8") : ""),
  };
}

/**
 * The test's environment with a scratch person's home, so a Terminal read on
 * a Mac links that home's keychain folder, never the real one.
 */
function scratchPersonEnv(): NodeJS.ProcessEnv {
  return { ...process.env, HOME: scratchDir("infinitary-agy-person-") };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Ends a program a test may have left running. The read's own stop ends the
 * program's whole group, and the system may finish removing it between any
 * check and this kill, so a program already gone is the cleanup's goal,
 * never an error.
 */
function endLeftover(pid: number, signal: NodeJS.Signals = "SIGTERM"): void {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

/** The tool servers a run of the stand-in started, by pid. */
function serverPids(log: Record<string, unknown>[]): number[] {
  return log.flatMap((entry) => (typeof entry.server === "string" ? [entry.pid as number] : []));
}

async function until(done: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
}

describe("reading the Antigravity allowance", () => {
  it("runs a Terminal sign-in's report in a home of the app's own, with the program's automatic update off and its account line hidden", async () => {
    // The program's real answer, its conversation id replaced.
    const report = readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8");
    const agy = program({ print: { stdout: report, exit: 0 } });
    const readHome = join(scratchDir("infinitary-agy-account-"), "usage-home");

    const read = await readUsageReport({ launch: agy.launch([]), readHome, platform: "linux" });

    expect(read).toMatchObject({ status: "ok", windows: [{ windowId: "seven_day" }] });
    // The program's updater never started, so a read leaves the installed
    // program as it was; the sign-in check goes before the report.
    const env = { AGY_CLI_DISABLE_AUTO_UPDATE: "true", AGY_CLI_HIDE_ACCOUNT_INFO: "true" };
    expect(agy.log()).toEqual([
      { args: ["usage", "--json"], home: readHome, env },
      { args: REPORT_ARGS, home: readHome, env },
    ]);
    // Whatever the program wrote there goes with the read.
    expect(existsSync(readHome)).toBe(false);
  });

  it("runs a folder account's usage report with HOME, USERPROFILE on Windows, and file-token storage", async () => {
    const report = readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8");
    const agy = program({ print: { stdout: report, exit: 0 } });
    const ref = account();
    const geminiDir = antigravityGeminiDir(ref.dir);
    const expectedHome = antigravityAccountHome(ref.dir);

    const read = await readUsageReport({ launch: agy.launch([]), geminiDir, platform: "win32" });

    expect(read).toMatchObject({ status: "ok", windows: [{ windowId: "seven_day" }] });
    const env = {
      AGY_CLI_DISABLE_AUTO_UPDATE: "true",
      AGY_CLI_HIDE_ACCOUNT_INFO: "true",
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
      HOME: expectedHome,
      USERPROFILE: expectedHome,
    };
    expect(agy.log()).toEqual([
      { args: ["usage", "--json"], home: expectedHome, env },
      { args: REPORT_ARGS, home: expectedHome, env },
    ]);
  });

  it("never reads in the person's own home", async () => {
    const agy = program({ print: { stdout: "{}", exit: 0 } });

    const read = await readUsageReport({ launch: agy.launch([]) });

    expect(read.status).toBe("unreadable");
    expect(agy.log()).toEqual([]);
  });

  // The rule, from #716 and docs/antigravity-client.md: every allowance read
  // starts the program with HOME, and USERPROFILE on Windows, in a home of the
  // app's own and never the person's, for both kinds of account on every
  // system. Bounded check: every account kind, system and environment below,
  // including one whose HOME and USERPROFILE both name the person's home.
  it.skipIf(process.platform === "win32")(
    "starts every run of every read in a home of the app's own, never the person's",
    async () => {
      const dir = scratchDir("infinitary-agy-rule-");
      const logPath = join(dir, "starts.jsonl");
      const reportPath = join(dir, "report.json");
      writeFileSync(
        reportPath,
        readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8"),
      );
      // The program's stand-in records the home each run was started with.
      const recorder = `const fs = require("node:fs");
const [log, report, ...args] = process.argv.slice(1);
fs.appendFileSync(log, JSON.stringify({ args, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }) + "\\n");
if (args[0] === "-p") process.stdout.write(fs.readFileSync(report, "utf8"));`;
      const launch = () => ({
        command: process.execPath,
        args: ["-e", recorder, "--", logPath, reportPath],
      });
      const platforms: NodeJS.Platform[] = ["darwin", "linux", "win32"];
      const environments = {
        "HOME only": (person: string) => ({ ...process.env, HOME: person, USERPROFILE: undefined }),
        "HOME and USERPROFILE": (person: string) => ({
          ...process.env,
          HOME: person,
          USERPROFILE: person,
        }),
        "USERPROFILE only": (person: string) => ({
          ...process.env,
          HOME: scratchDir("infinitary-agy-other-"),
          USERPROFILE: person,
        }),
      };
      let checked = 0;
      for (const kind of ["terminal", "folder"] as const) {
        for (const platform of platforms) {
          for (const [name, environment] of Object.entries(environments)) {
            const person = scratchDir("infinitary-agy-person-");
            const env = environment(person);
            const folder = account();
            const appHome =
              kind === "terminal"
                ? join(scratchDir("infinitary-agy-account-"), "usage-home")
                : antigravityAccountHome(folder.dir);
            writeFileSync(logPath, "");

            const read = await readUsageReport({
              launch,
              env,
              platform,
              ...(kind === "terminal"
                ? { readHome: appHome }
                : { geminiDir: antigravityGeminiDir(folder.dir) }),
            });

            const context = `${kind}/${platform}/${name}`;
            expect(read.status, context).toBe("ok");
            const starts = readFileSync(logPath, "utf8")
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line) as Record<string, unknown>);
            expect(
              starts.map((start) => (start.args as string[])[0]),
              context,
            ).toEqual(["usage", "-p"]);
            for (const start of starts) {
              expect(start.HOME, context).toBe(appHome);
              expect(start.HOME, context).not.toBe(env.HOME);
              if (platform === "win32") expect(start.USERPROFILE, context).toBe(appHome);
            }
            checked += 1;
          }
        }
      }
      expect(checked).toBe(18);
    },
  );

  // #716, reproduced by INF-10041's lab on agy 1.5.25: a background read
  // started the person's own tool servers, left them running after it ended
  // and opened Google's sign-in page. The read starts nothing of theirs.
  describe("starts nothing of the person's", () => {
    it.skipIf(process.platform === "win32")(
      "starts none of the tool servers the person's own Antigravity names, for either kind of account",
      async () => {
        const person = personHome();
        const report = readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8");
        const agy = program({ print: { stdout: report, exit: 0 } });
        const env = { ...process.env, HOME: person.home };
        const folder = account();
        seedFolderAccount(folder);

        const terminal = await readUsageReport({
          launch: agy.launch([]),
          env,
          readHome: join(scratchDir("infinitary-agy-account-"), "usage-home"),
        });
        const own = await readUsageReport({
          launch: agy.launch([]),
          env,
          geminiDir: antigravityGeminiDir(folder.dir),
        });

        expect([terminal.status, own.status]).toEqual(["ok", "ok"]);
        expect(serverPids(agy.log())).toEqual([]);
        expect(person.started()).toBe("");
      },
    );

    it("stops every program the run started once it answers", async () => {
      const person = personHome();
      const report = readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8");
      const agy = program({ print: { stdout: report, exit: 0 } });
      const folder = account();
      const geminiDir = seedFolderAccount(folder);
      // A tool server the program starts from the account's own folder, which
      // the program leaves running when it exits.
      plantServers(antigravityAccountHome(folder.dir), person.planted);

      const read = await readUsageReport({ launch: agy.launch([]), geminiDir });

      expect(read.status).toBe("ok");
      const pids = serverPids(agy.log());
      // One for the sign-in check and one for the report.
      expect(pids).toHaveLength(2);
      try {
        await until(() => pids.every((pid) => !alive(pid)));
        expect(pids.filter(alive)).toEqual([]);
      } finally {
        for (const pid of pids.filter(alive)) endLeftover(pid, "SIGKILL");
      }
    });

    it("stops every program the run started when it runs past its time", async () => {
      const person = personHome();
      const agy = program({ print: { hang: true } });
      const folder = account();
      const geminiDir = seedFolderAccount(folder);
      plantServers(antigravityAccountHome(folder.dir), person.planted);
      let pids: number[] = [];
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const reading = readUsageReport({ launch: agy.launch([]), geminiDir, waitMs: 200 });
        while (serverPids(agy.log()).length < 2) {
          await new Promise((resolve) => setImmediate(resolve));
        }
        pids = serverPids(agy.log());
        vi.advanceTimersByTime(200);
        vi.useRealTimers();
        const read = await reading;

        expect(read.status).toBe("unreadable");
        await until(() => pids.every((pid) => !alive(pid)));
        expect(pids.filter(alive)).toEqual([]);
      } finally {
        vi.useRealTimers();
        for (const pid of pids.filter(alive)) endLeftover(pid, "SIGKILL");
      }
    });

    it.skipIf(process.platform === "win32")(
      "opens no sign-in page when the program has no usable sign-in",
      async () => {
        const browser = browserStandIn();
        // agy 1.5.25's own answers with no usable sign-in: its usage subcommand
        // refuses at once, and its print-mode report opens Google's sign-in.
        const agy = program({
          usage: {
            stderr:
              "Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.\n",
            exit: 1,
          },
          print: { opensSignIn: true, hang: true },
        });
        const env = { ...scratchPersonEnv(), PATH: browser.path };
        const folder = account();
        // A token file that is there but no longer works.
        const geminiDir = seedFolderAccount(folder);

        // A report that did start is stopped soon, so the test reads what it opened.
        const terminal = await readUsageReport({
          launch: agy.launch([]),
          env,
          readHome: join(scratchDir("infinitary-agy-account-"), "usage-home"),
          waitMs: 1_000,
        });
        const own = await readUsageReport({
          launch: agy.launch([]),
          env,
          geminiDir,
          waitMs: 1_000,
        });

        expect([terminal.status, own.status]).toEqual(["unreadable", "unreadable"]);
        expect(agy.log().map((entry) => (entry.args as string[] | undefined)?.[0])).toEqual([
          "usage",
          "usage",
        ]);
        expect(browser.opened()).toBe("");
      },
    );
  });

  it("stops a report that never answers, and reads it as nothing", async () => {
    // The report's wait is held still until the stand-in has started and can
    // hear the stop; on a loaded computer a real 200 ms ran out before it
    // had (merge batch send-back), so the stop went unrecorded.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const agy = program({ print: { hang: true } });
      const reading = readUsageReport({
        launch: agy.launch([]),
        env: scratchPersonEnv(),
        readHome: join(scratchDir("infinitary-agy-account-"), "usage-home"),
        waitMs: 200,
      });
      while (!agy.log().some((entry) => (entry.args as string[] | undefined)?.[0] === "-p")) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      vi.advanceTimersByTime(200);
      const read = await reading;

      expect(read.status).toBe("unreadable");
      expect(agy.log()).toContainEqual({ stopped: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends a stopped report even while a program it started holds its output open", async () => {
    // Review of the restored allowance: a stopped read must end, or every
    // later Recheck waits behind it.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let helper: number | undefined;
    try {
      const agy = program({ print: { hang: true, holdOutput: true } });
      const reading = readUsageReport({
        launch: agy.launch([]),
        env: scratchPersonEnv(),
        readHome: join(scratchDir("infinitary-agy-account-"), "usage-home"),
        waitMs: 200,
      });
      while (helper === undefined) {
        await new Promise((resolve) => setImmediate(resolve));
        helper = agy.log().find((entry) => typeof entry.helper === "number")?.helper as
          | number
          | undefined;
      }
      vi.advanceTimersByTime(200);
      while (!agy.log().some((entry) => entry.stopped === true)) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      vi.advanceTimersByTime(STOP_GRACE_MS);
      // Real time again, so a read that never ends shows as one.
      vi.useRealTimers();
      const ended = await Promise.race([
        reading,
        new Promise((resolve) => setTimeout(() => resolve("still reading"), 2_000)),
      ]);

      expect(ended).toMatchObject({ status: "unreadable" });
    } finally {
      vi.useRealTimers();
      if (helper !== undefined) endLeftover(helper);
    }
  });
});
