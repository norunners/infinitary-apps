import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { runAntigravityMultiAccount } from "@shared/providers";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { AgyCommandScenario } from "../../../tests/helpers/agyCommandStandIn";
import type { AgyScenario } from "../../../tests/helpers/agyStandIn";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { createAccountStore } from "../models/accountStore";
import type { AuthInteractionBridge } from "../pi/piAuth";
import { AntigravityHome, OFFERS_FRESH_MS } from "./antigravityHome";

/**
 * Intent: INF-8664's approved plan, part 1 - "check Antigravity's offered
 * models without a conversation", run on its own (the captain's answer:
 * "Both: on its own, plus that menu item"): after the startup sweep, on each
 * catalog pass, and when Settings opens with offers over 10 minutes old. Its
 * acceptance: "with tests/helpers/agyStandIn.ts offering Gemini A, then A
 * and B, the account lists B at start, after a pass and after Settings
 * opens, with no conversation. The stand-in's log shows only initialize,
 * session/new with no tool servers and session/close. Signed-out, silent,
 * exiting, malformed and non-Gemini answers change nothing, and --login
 * never runs." The account store, served lists, vault and backend are the
 * app's own; the program is the scripted stand-in run as a child process
 * (`tests/helpers/agyCommandStandIn.ts`), never a real Google sign-in.
 */

const STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyCommandStandIn.ts");
const ACCOUNT_ID = "acct_agy_offers";
const A = { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" };
const B = { id: "gemini-4-helium", name: "Gemini 4 Helium" };
const TIER = "Google AI Pro";

type Entry = Record<string, unknown>;

function standIn(acp: AgyScenario) {
  const dir = scratchDir("infinitary-agy-offers-");
  const scenarioPath = join(dir, "scenario.json");
  const logPath = join(dir, "agy-log.jsonl");
  const play = (next: AgyScenario) =>
    writeFileSync(scenarioPath, JSON.stringify({ acp: next } satisfies AgyCommandScenario));
  play(acp);
  writeFileSync(logPath, "");
  const log = (): Entry[] =>
    readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Entry);
  return {
    play,
    log,
    program: () => ({ command: process.execPath, args: [STAND_IN, scenarioPath, logPath] }),
    loginScenario: (login: AgyCommandScenario["login"], next: AgyScenario) =>
      writeFileSync(scenarioPath, JSON.stringify({ acp: next, login })),
  };
}

const methods = (log: Entry[]) =>
  log.flatMap((entry) => (typeof entry.method === "string" ? [entry.method] : []));
const starts = (log: Entry[]) => log.filter((entry) => Array.isArray(entry.args));
const ranLogin = (log: Entry[]) =>
  starts(log).some((entry) => (entry.args as string[]).includes("--login"));

/** This Mac's account store with one saved Antigravity account, and the home that checks its offers. */
async function setUp(
  acp: AgyScenario,
  options: { enabled?: boolean; program?: "missing"; checkTimeoutMs?: number } = {},
) {
  const agy = standIn(acp);
  const accountsDir = join(scratchDir("infinitary-agy-offers-vault-"), "accounts");
  mkdirSync(accountsDir, { recursive: true });
  writeFileSync(
    join(accountsDir, "registry.json"),
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: ACCOUNT_ID,
          providerId: ANTIGRAVITY_PROVIDER_ID,
          kind: "subscription_oauth",
          label: "Personal",
          enabled: options.enabled ?? true,
          createdAt: 3,
        },
      ],
      pins: {},
    }),
  );
  let clock = 1_000_000;
  const logged: string[] = [];
  const home = new AntigravityHome({
    program: options.program === "missing" ? () => undefined : agy.program,
    // Long enough for the stand-in's own start on a loaded Mac.
    checkTimeoutMs: options.checkTimeoutMs ?? 5_000,
    now: () => clock,
    log: (line) => logged.push(line),
    // Opening Settings also reads the allowance; never the installed program's report here.
    readUsage: async () => ({ status: "missing" }),
  });
  const settled: string[] = [];
  const { vault, served } = createAccountStore(
    { accountsDir },
    {
      backends: [home.backend],
      antigravityOffers: home.offers,
      packaged: false,
      claudeConfigDir: () => join(accountsDir, "no-claude"),
      rail: { protectedIds: () => [] },
      onSettled: (account) => settled.push(account.accountId),
    },
  );
  home.connect(
    vault,
    { record: () => {} },
    { latest: () => undefined, refresh: async () => undefined },
    (accountId, cutOff) => vault.noteCutOff(accountId, cutOff),
    { served, accountsDir },
  );
  const listed = () =>
    vault
      .availableModelsByAccount()
      .find((row) => row.accountId === ACCOUNT_ID)
      ?.models.map((model) => model.id);
  const folder = join(accountsDir, ANTIGRAVITY_PROVIDER_ID, ACCOUNT_ID);
  // The startup sweep's status read, which lists a connected account's models.
  await vault.status(ACCOUNT_ID);
  return {
    agy,
    home,
    vault,
    served,
    listed,
    logged,
    settled,
    folder,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

describe("Antigravity's background offer check", () => {
  it("lists a newly offered model at start, after a catalog pass and after Settings opens, with no conversation", async () => {
    const app = await setUp({ models: [A], turns: [] });

    // The startup sweep.
    await app.home.checkOffers();
    expect(app.listed()).toEqual([A.id]);

    // The program now offers B too; the catalog pass finds it.
    app.agy.play({ models: [A, B], turns: [] });
    await app.home.checkOffers();
    expect(app.listed()).toEqual([A.id, B.id]);

    // Settings opens within 10 minutes of that check: nothing starts.
    app.agy.play({ models: [B], turns: [] });
    const before = starts(app.agy.log()).length;
    app.tick(OFFERS_FRESH_MS - 1);
    await app.home.opened();
    await app.home.checkOffers({ staleOnly: true });
    expect(starts(app.agy.log())).toHaveLength(before);
    expect(app.listed()).toEqual([A.id, B.id]);

    // Settings opens once the offers are over 10 minutes old: the check runs.
    app.tick(2);
    await app.home.opened();
    await app.home.checkOffers({ staleOnly: true });
    expect(app.listed()).toEqual([B.id]);

    // Each check opened one session with no tool servers, sent no prompt and closed it,
    // in a folder inside the account's own, which it removed.
    const log = app.agy.log();
    expect(methods(log)).toEqual(
      Array(3).fill(["initialize", "session/new", "session/close"]).flat(),
    );
    for (const start of starts(log)) {
      expect(start.args).toEqual(["acp", "--gemini-dir", join(app.folder, "offer-check")]);
    }
    for (const entry of log.filter((e) => e.method === "session/new")) {
      expect(entry.params).toEqual({ cwd: join(app.folder, "offer-check"), mcpServers: [] });
    }
    expect(existsSync(join(app.folder, "offer-check"))).toBe(false);
    expect(app.settled.filter((id) => id === ACCOUNT_ID)).toHaveLength(3);
  });

  it("shows the plan tier the program names on the account's row", async () => {
    const app = await setUp({ models: [A], tier: TIER, turns: [] });
    await app.home.checkOffers();
    const row = (await app.vault.views()).find((view) => view.id === ACCOUNT_ID);
    expect(row?.plan).toBe(TIER);
  });

  it.each([
    ["signed out", { auth: "required", turns: [] }, "signed-out"],
    ["silent", { silent: true, turns: [] }, "timed-out"],
    ["exiting", { exitAt: "session/new", turns: [] }, "stopped"],
    ["malformed", { malformedAt: "session/new", turns: [] }, "other"],
    [
      "offering no Gemini model",
      { models: [{ id: "claude-sonnet", name: "Claude Sonnet" }], turns: [] },
      "no-gemini",
    ],
  ] satisfies [string, AgyScenario, string][])(
    "keeps the offers and tier, records no sign-out and logs once when the program is %s",
    async (_case, answer, why) => {
      const app = await setUp({ models: [A], tier: TIER, turns: [] });
      await app.home.checkOffers();
      expect(app.listed()).toEqual([A.id]);

      app.agy.play({ ...answer, tier: "Another tier" });
      await app.home.checkOffers();
      await app.home.checkOffers();

      expect(app.listed()).toEqual([A.id]);
      expect(app.vault.cutOff(ACCOUNT_ID)).toBeUndefined();
      // Read past the row's cache: the tier saved in the account's folder.
      const health = await app.vault.health(ACCOUNT_ID, { refresh: true });
      expect(health.identity?.plan).toBe(TIER);
      expect(ranLogin(app.agy.log())).toBe(false);
      expect(app.logged).toEqual([
        `${ACCOUNT_ID}: the offer check kept the offers in hand (${why})`,
      ]);
    },
    // The silent case waits out two 5 s checks.
    30_000,
  );

  it("leaves a paused account, a signed-out account and a computer without the program alone", async () => {
    const paused = await setUp({ models: [A], turns: [] }, { enabled: false });
    await paused.home.checkOffers();
    expect(starts(paused.agy.log())).toEqual([]);

    const signedOut = await setUp({ models: [A], turns: [] });
    signedOut.vault.noteCutOff(ACCOUNT_ID, { class: "signed_out" });
    await signedOut.home.checkOffers();
    expect(starts(signedOut.agy.log())).toEqual([]);

    const missing = await setUp({ models: [A], turns: [] }, { program: "missing" });
    await missing.home.checkOffers();
    expect(starts(missing.agy.log())).toEqual([]);
    expect(missing.logged).toEqual([]);
  });

  it("starts no check while the program's sign-in runs, and one check for triggers that overlap", async () => {
    const app = await setUp({ models: [A], turns: [] });
    // A sign-in for another Google account, waiting on Google's page.
    app.agy.loginScenario({ stdout: "", hang: true }, { models: [A], turns: [] });
    const controller = new AbortController();
    const bridge: AuthInteractionBridge = {
      prompt: async () => "",
      notify: () => {},
      openExternal: async () => {},
      signal: controller.signal,
    };
    const login = app.home.backend
      .login({
        providerId: ANTIGRAVITY_PROVIDER_ID,
        accountId: ACCOUNT_ID,
        dir: app.folder,
        type: "oauth",
        another: true,
        bridge,
      })
      .catch(() => {});
    // The stand-in's sign-in never ends on its own, and the run's end sweep
    // stops only programs holding the run's folders, which it does not: a
    // failure or timeout before the abort below would leave it running.
    onTestFinished(async () => {
      controller.abort();
      await login;
    });
    await expect.poll(() => ranLogin(app.agy.log())).toBe(true);
    // The sign-in's own starts: its version question and the program's sign-in.
    const signIn = starts(app.agy.log()).length;
    await app.home.checkOffers();
    expect(starts(app.agy.log())).toHaveLength(signIn);
    controller.abort();
    await login;

    await Promise.all([app.home.checkOffers(), app.home.checkOffers(), app.home.opened()]);
    expect(starts(app.agy.log())).toHaveLength(signIn + 1);
    expect(app.listed()).toEqual([A.id]);
  });

  it("changes an account's offers or tier only when its session opened, and never signs in or sends a prompt", async () => {
    // Formal verification of the plan's rule, over generated programs: from
    // a known list and tier, whatever the program answers, the account's
    // served list or row tier moved only if the program's log shows a
    // session it opened, and no check ran the program's sign-in or sent a
    // prompt. Fixed seed, so a failure replays.
    const next = seededRandom(8664);
    const steps = ["initialize", "session/new", "session/close"] as const;
    const modelLists = [[A], [A, B], [B], [{ id: "gpt-x", name: "GPT X" }], []];
    const tiers = [undefined, TIER, "", "Google AI Ultra"];
    const answers = [
      () => ({}),
      () => ({ authAt: pickFrom(next, steps) }),
      () => ({ exitAt: pickFrom(next, steps) }),
      () => ({ malformedAt: pickFrom(next, steps) }),
      () => ({ auth: "required" as const }),
      () => ({ silent: true as const }),
    ];
    const app = await setUp({ models: [A], tier: TIER, turns: [] }, { checkTimeoutMs: 3_000 });
    await app.home.checkOffers();
    expect(app.listed()).toEqual([A.id]);
    let openedCases = 0;
    let refusedCases = 0;
    for (let index = 0; index < 30; index += 1) {
      const named = pickFrom(next, tiers);
      const acp: AgyScenario = {
        ...pickFrom(next, answers)(),
        models: pickFrom(next, modelLists),
        ...(named !== undefined ? { tier: named } : {}),
        turns: [],
      };
      app.agy.play(acp);
      const listedBefore = app.listed();
      // Read past the row's cache, so a tier written or removed shows at once.
      const tier = async () =>
        (await app.vault.health(ACCOUNT_ID, { refresh: true })).identity?.plan;
      const tierBefore = await tier();
      const logBefore = app.agy.log().length;

      app.tick(OFFERS_FRESH_MS + 1);
      await app.home.checkOffers();

      const log = app.agy.log().slice(logBefore);
      const opened = log.some((entry) => typeof entry.created === "string");
      const tierAfter = await tier();
      const context = JSON.stringify({ index, acp, log });
      if (opened) openedCases += 1;
      else {
        refusedCases += 1;
        expect(app.listed(), context).toEqual(listedBefore);
        expect(tierAfter, context).toBe(tierBefore);
      }
      expect(ranLogin(log), context).toBe(false);
      expect(methods(log), context).not.toContain("session/prompt");
      expect(app.vault.cutOff(ACCOUNT_ID), context).toBeUndefined();
    }
    // The seed reaches both sides of the rule.
    expect(openedCases).toBeGreaterThan(5);
    expect(refusedCases).toBeGreaterThan(5);
    // 30 checks, each starting the stand-in program once, the silent ones waiting
    // out 3 s: a shorter limit cut the stand-in's own start on a loaded Mac.
  }, 120_000);
});

/**
 * Intent: issue #808, "Antigravity sign-in lists only one model": after a
 * fresh sign-in Settings listed only Gemini 4 Hydrogen, the shipped list,
 * for up to ten minutes, though the program offered three models. A sign-in
 * that ends signed in reads what the program offers the new sign-in at
 * once, on agy's own sign-in (the shipped one-account path) and in an
 * account's own folder; and a check that failed before the sign-in no longer
 * holds the next opening of Settings for ten minutes. The program offers
 * what INF-12662's lab heard from it: Neon, Carbon and Hydrogen.
 */
describe("An Antigravity sign-in", () => {
  const OFFERED = [
    { id: "gemini-4-neon", name: "Gemini 4 Neon" },
    { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
    A,
  ];
  const LINK = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=agy";
  const LOGIN: NonNullable<AgyCommandScenario["login"]> = {
    stdout: `Open this link in a browser to log in with Google:\n\n  ${LINK}\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n`,
    readCode: true,
    exit: 0,
  };

  afterEach(() => {
    runAntigravityMultiAccount(true);
    vi.unstubAllEnvs();
  });

  /**
   * The app at start with the program signed out, so the startup sweep's
   * check failed, on agy's own sign-in or in the account's folder. The
   * home folder is a scratch one, so agy's own sign-in is never the real one.
   */
  async function signedOutAtStart(path: "agy's own sign-in" | "the account's folder") {
    runAntigravityMultiAccount(path === "the account's folder");
    const home = scratchDir("infinitary-agy-offers-home-");
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    const app = await setUp({ auth: "required", turns: [] });
    await app.home.checkOffers();
    expect(app.listed()).toEqual([A.id]);
    return app;
  }

  /** Signs in as Settings does, the program's page answered with a code once `onPage` has run. */
  async function signIn(app: Awaited<ReturnType<typeof setUp>>, onPage: () => void) {
    const bridge: AuthInteractionBridge = {
      prompt: async () => {
        onPage();
        return "4/0Abc-code";
      },
      notify: () => {},
      openExternal: async () => {},
      signal: new AbortController().signal,
    };
    await app.vault.signIn(ACCOUNT_ID, bridge);
    // What Settings does once a sign-in ends (`signInHere`).
    await app.served.refresh(ACCOUNT_ID);
  }

  it.each(["agy's own sign-in", "the account's folder"] as const)(
    "lists every offered model and the plan tier at once on %s",
    async (path) => {
      const app = await signedOutAtStart(path);
      app.agy.loginScenario(LOGIN, { auth: "required", turns: [] });

      // Google's page signs the program in while the person reads it.
      await signIn(app, () =>
        app.agy.loginScenario(LOGIN, { models: OFFERED, tier: TIER, turns: [] }),
      );

      expect(app.listed()).toEqual(OFFERED.map((model) => model.id));
      const row = (await app.vault.views()).find((view) => view.id === ACCOUNT_ID);
      expect(row?.plan).toBe(TIER);
      const log = app.agy.log();
      expect(methods(log)).not.toContain("session/prompt");
      // One sign-in, and the read after it, which opened a session.
      expect(
        starts(log).filter((entry) => (entry.args as string[]).includes("--login")),
      ).toHaveLength(1);
      const signedIn = log.findIndex((entry) => entry.code === "4/0Abc-code");
      expect(methods(log.slice(signedIn))).toEqual(["initialize", "session/new", "session/close"]);
    },
  );

  it.each(["agy's own sign-in", "the account's folder"] as const)(
    "checks again when Settings opens after a sign-in whose read heard nothing, on %s",
    async (path) => {
      const app = await signedOutAtStart(path);
      app.agy.loginScenario(LOGIN, { auth: "required", turns: [] });
      // The program is still not ready when the sign-in reads its offers.
      await signIn(app, () => {});
      expect(app.listed()).toEqual([A.id]);

      // A minute later, well inside ten minutes of the startup sweep's
      // failed check, the program answers and Settings opens.
      app.agy.play({ models: OFFERED, turns: [] });
      app.tick(60_000);
      await app.home.opened();
      await app.home.checkOffers({ staleOnly: true });

      expect(app.listed()).toEqual(OFFERED.map((model) => model.id));
    },
    // Up to six starts of the stand-in; the fastest of ten Mac runs took 1.02 s (docs/test-cohorts.md, "Budgets").
    10_000,
  );
});

/**
 * INF-8664's approved plan, part 3: Check for new models on an Antigravity
 * account's row runs the offer check now and says "Checked just now" or why
 * it failed.
 */
describe("Check for new models on an Antigravity account", () => {
  it("lists a newly offered model at once, even inside ten minutes of the last check", async () => {
    const app = await setUp({ models: [A], turns: [] });
    await app.home.checkOffers();
    app.agy.play({ models: [A, B], turns: [] });

    expect(await app.home.checkAccount(ACCOUNT_ID)).toBe("checked");
    expect(app.listed()).toEqual([A.id, B.id]);
    expect(methods(app.agy.log())).toEqual(
      Array(2).fill(["initialize", "session/new", "session/close"]).flat(),
    );
  });

  it.each([
    ["signed out", { auth: "required", turns: [] }, "signed-out"],
    ["silent", { silent: true, turns: [] }, "timed-out"],
    ["exiting", { exitAt: "session/new", turns: [] }, "failed"],
  ] satisfies [string, AgyScenario, string][])(
    "says why when the program is %s, and keeps the offers",
    async (_case, answer, outcome) => {
      const app = await setUp({ models: [A], turns: [] });
      await app.home.checkOffers();
      app.agy.play(answer);

      expect(await app.home.checkAccount(ACCOUNT_ID)).toBe(outcome);
      expect(app.listed()).toEqual([A.id]);
      expect(ranLogin(app.agy.log())).toBe(false);
    },
    15_000,
  );

  it("says the program is missing, and has nothing to check on a paused account", async () => {
    const missing = await setUp({ models: [A], turns: [] }, { program: "missing" });
    expect(await missing.home.checkAccount(ACCOUNT_ID)).toBe("missing");

    const paused = await setUp({ models: [A], turns: [] }, { enabled: false });
    expect(await paused.home.checkAccount(ACCOUNT_ID)).toBe("none");
    expect(starts(paused.agy.log())).toEqual([]);
  });

  it("runs the offer check for its own account, and hands any other account to the model-list read", async () => {
    const app = await setUp({ models: [A], turns: [] });
    await app.home.checkOffers();
    app.agy.play({ models: [A, B], turns: [] });
    const read: string[] = [];
    const modelListRead = async (accountId: string) => {
      read.push(accountId);
      return "checked" as const;
    };

    expect(await app.home.checkModels(ACCOUNT_ID, modelListRead)).toBe("checked");
    expect(app.listed()).toEqual([A.id, B.id]);
    expect(read).toEqual([]);

    expect(await app.home.checkModels("a-claude-account", modelListRead)).toBe("checked");
    expect(read).toEqual(["a-claude-account"]);
    expect(starts(app.agy.log())).toHaveLength(2);
  });

  // INF-9071 part 3: background offer check runs for the active Antigravity
  // account only; inactive rows check only on their own Check for new models.
  it("runs background offer checks for the active account only, while Check for new models checks an inactive row", async () => {
    const agy = standIn({ models: [A], turns: [] });
    const accountsDir = join(scratchDir("infinitary-agy-offers-two-"), "accounts");
    mkdirSync(accountsDir, { recursive: true });
    writeFileSync(
      join(accountsDir, "registry.json"),
      JSON.stringify({
        version: 1,
        accounts: [
          {
            id: "acct_agy_active",
            providerId: ANTIGRAVITY_PROVIDER_ID,
            kind: "subscription_oauth",
            label: "Personal",
            enabled: true,
            createdAt: 3,
          },
          {
            id: "acct_agy_other",
            providerId: ANTIGRAVITY_PROVIDER_ID,
            kind: "subscription_oauth",
            label: "Work",
            enabled: true,
            createdAt: 4,
          },
        ],
        pins: { [ANTIGRAVITY_PROVIDER_ID]: "acct_agy_active" },
        oneActiveMigrated: [ANTIGRAVITY_PROVIDER_ID],
      }),
    );
    const home = new AntigravityHome({
      program: agy.program,
      checkTimeoutMs: 5_000,
      readUsage: async () => ({ status: "missing" }),
    });
    const { vault, served } = createAccountStore(
      { accountsDir },
      {
        backends: [home.backend],
        antigravityOffers: home.offers,
        packaged: false,
        claudeConfigDir: () => join(accountsDir, "no-claude"),
        rail: { protectedIds: () => [] },
      },
    );
    home.connect(
      vault,
      { record: () => {} },
      { latest: () => undefined, refresh: async () => undefined },
      (accountId, cutOff) => vault.noteCutOff(accountId, cutOff),
      { served, accountsDir },
    );

    await home.checkOffers();
    const afterBackground = starts(agy.log());
    expect(afterBackground).toHaveLength(1);
    expect(afterBackground[0]?.args).toEqual([
      "acp",
      "--gemini-dir",
      join(accountsDir, ANTIGRAVITY_PROVIDER_ID, "acct_agy_active", "offer-check"),
    ]);

    // Checking the inactive row explicitly checks that row alone.
    expect(await home.checkAccount("acct_agy_other")).toBe("checked");
    const afterManual = starts(agy.log());
    expect(afterManual).toHaveLength(2);
    expect(afterManual[1]?.args).toEqual([
      "acp",
      "--gemini-dir",
      join(accountsDir, ANTIGRAVITY_PROVIDER_ID, "acct_agy_other", "offer-check"),
    ]);
  });
});
