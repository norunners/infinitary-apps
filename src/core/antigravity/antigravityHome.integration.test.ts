import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it } from "vitest";
import type { AgyScenario } from "../../../tests/helpers/agyStandIn";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import { appPathsFor } from "../paths";
import { AccountVault } from "../pi/accountVault";
import type { QuotaService } from "../quota/quotaService";
import { recordCutOff } from "../quota/spentAllowance";
import { AccountSelector } from "../routing/accountRouter";
import { Router } from "../routing/router";
import { SessionBinder } from "../session/binding";
import type { SessionEvent } from "../session/session";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { AntigravityHome } from "./antigravityHome";
import { antigravityAvailableModels } from "./antigravityModels";
import { ANTIGRAVITY_WORDS } from "./antigravitySession";
import type { UsageRead } from "./antigravityUsage";

/**
 * Intent: INF-7957's approved plan restores Antigravity crewmates "so saved
 * accounts come back", and its review asked that a restored account take
 * routed work and that a sign-in the program refuses on reopening a
 * conversation withhold the account from routing and allowance reads.
 * INF-8117: a new account's first turn runs on the model it offers before
 * any session has named the program's list. The vault, router, account
 * selector, binder and the host's Antigravity wiring are the app's own; the
 * program is the scripted stand-in (`tests/helpers/agyStandIn.ts`), and the
 * account's sign-in check answers healthy, as the installed program would.
 */

const STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyStandIn.ts");
const SAVED_ID = "acct_agy_saved";
const UNCLEAR: WorkShape = { kind: "unclear", kind_source: "none" };

/**
 * The installed program's own answer to `session/new` on a Google AI plan,
 * read from `agy acp`, its conversation id replaced and its plan tier left out.
 */
const PROGRAM_ANSWER = JSON.parse(
  readFileSync("tests/fixtures/antigravity/session-new.json", "utf8"),
) as {
  configOptions: {
    category: string;
    currentValue: string;
    options: { value: string; name: string }[];
  }[];
};

function programChoice(category: "model" | "thought_level") {
  const choice = PROGRAM_ANSWER.configOptions.find((option) => option.category === category);
  if (!choice) throw new Error(`The program's answer offers no ${category} choice`);
  return choice;
}

function accountVault() {
  const paths = appPathsFor(scratchDir("infinitary-vault-"));
  mkdirSync(paths.accountsDir, { recursive: true });
  // The entry a sign-in writes, which is also how an account saved before Antigravity was removed reads.
  writeFileSync(
    join(paths.accountsDir, "registry.json"),
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: SAVED_ID,
          providerId: ANTIGRAVITY_PROVIDER_ID,
          kind: "subscription_oauth",
          label: "Personal",
          enabled: true,
          createdAt: 3,
        },
      ],
      pins: {},
    }),
  );
  const backend: AccountBackend = {
    id: "antigravity",
    authTypes: () => ["oauth"],
    login: async () => {},
    logout: async () => ({ login: "kept" }),
    health: async () => ({ state: "healthy", authType: "oauth" }),
    renew: async () => ({ outcome: "unsupported" }),
    status: async () => statusFromHealth({ state: "healthy", authType: "oauth" }),
    binding: () => ({ via: "antigravity-login" }),
  };
  return AccountVault.create(paths, {
    backends: [backend],
    // The shipped list, which serves until an account's own read succeeds
    // (`createAccountStore`).
    modelsForAccount: ({ providerId }) =>
      providerId === ANTIGRAVITY_PROVIDER_ID ? antigravityAvailableModels() : [],
  });
}

/**
 * The app's routing over the vault's accounts: the router and account
 * selector, walking the quota service's catalog of the shipped Antigravity
 * rows with allowance to spare.
 */
function routing(vault: AccountVault) {
  const db = openInMemoryDatabase();
  const quota = {
    latest: () => undefined,
    latestModels: () => ({
      generatedAt: "now",
      models: antigravityAvailableModels().map((model) => ({
        provider: "antigravity",
        id: model.id,
        label: model.name,
        effectivePercentRemaining: 90,
      })),
    }),
    refresh: async () => undefined,
  } as unknown as QuotaService;
  const availableModels = () => vault.availableModelsByAccount().flatMap((row) => row.models);
  const router = new Router({
    decisions: new DecisionStore(db),
    settings: new SettingsStore(db),
    quota,
    availableModels,
  });
  const selector = new AccountSelector({
    pool: vault,
    quota,
    flagshipAccountId: () => null,
    decisions: new DecisionStore(db),
    accountModels: () => vault.availableModelsByAccount(),
  });
  return { quota, router, selector, placed: { work: [], samples: [], charges: {} } };
}

function program(scenario: AgyScenario) {
  const dir = scratchDir("infinitary-antigravity-home-");
  const scenarioPath = join(dir, "scenario.json");
  const logPath = join(dir, "agy-log.jsonl");
  writeFileSync(scenarioPath, JSON.stringify(scenario));
  const person = join(dir, "person");
  mkdirSync(person);
  const cwd = join(dir, "project");
  mkdirSync(cwd);
  const log = () =>
    readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return {
    launch: () => ({ command: process.execPath, args: [STAND_IN, scenarioPath, logPath] }),
    person,
    cwd,
    recordDir: join(dir, "record"),
    log,
  };
}

describe("a restored Antigravity account on this computer", () => {
  it("takes routed crewmate work, and a sign-in refused on reopening withholds it from routing and allowance reads", async () => {
    const vault = accountVault();
    await vault.status(SAVED_ID);
    const { quota, router, selector, placed } = routing(vault);

    const choice = router.preview("tidy the notes", UNCLEAR, { placed })?.result.choice;
    expect(choice?.provider).toBe(ANTIGRAVITY_PROVIDER_ID);
    expect(choice?.id).toMatch(/^gemini-/);
    const accountId = selector.crewAccount(ANTIGRAVITY_PROVIDER_ID, choice?.id ?? "", placed);
    expect(accountId).toBe(SAVED_ID);
    const binding = await new SessionBinder({
      runtimeFor: () => Promise.reject(new Error("no Pi runtime here")),
    }).bindAccount(SAVED_ID, ANTIGRAVITY_PROVIDER_ID);
    expect(binding).toEqual({ backend: "antigravity", accountId: SAVED_ID });

    // The conversation the task ran is reopened, and the program's sign-in is gone.
    const agy = program({ resume: true, authAt: "session/resume", turns: [] });
    const reads: string[] = [];
    const home = new AntigravityHome({
      launch: agy.launch,
      home: agy.person,
      readUsage: async (): Promise<UsageRead> => {
        reads.push("read");
        return { status: "unreadable", detail: "not read here" };
      },
    });
    home.connect(
      vault,
      { record: () => {} },
      quota,
      (id, cutOff) =>
        recordCutOff(
          {
            providerOf: (accountId) => vault.get(accountId)?.providerId,
            latest: () => undefined,
            sensedLeft: () => undefined,
            hold: (accountId, held, seen) => vault.noteCutOff(accountId, held, seen),
            holding: (accountId) => vault.cutOff(accountId)?.class === "no_headroom",
            refuse: () => {},
            refresh: () => {},
          },
          id,
          cutOff,
          Date.now(),
        ),
      { served: { refresh: async () => undefined }, accountsDir: scratchDir("infinitary-vault-") },
    );
    const spec = codingSpec({
      binding,
      cwd: agy.cwd,
      instructions: "You are a crewmate on the print shop project.",
      tools: [],
      recordDir: agy.recordDir,
    });
    const factory = home.sessions("9.9.9-test", { refresh: async () => undefined });
    const resumed = {
      ...spec,
      shape:
        spec.shape.turns === "rolling"
          ? {
              ...spec.shape,
              record: {
                ...spec.shape.record,
                resume: { backend: "antigravity" as const, sessionId: "standin-earlier" },
              },
            }
          : spec.shape,
    };
    await expect(factory.open(resumed)).rejects.toThrow(ANTIGRAVITY_WORDS.signedOut);
    expect(agy.log()).toContainEqual(expect.objectContaining({ method: "session/resume" }));

    expect(vault.cutOff(SAVED_ID)?.class).toBe("signed_out");
    expect(router.preview("tidy the notes", UNCLEAR, { placed })?.result.choice).toBeUndefined();
    expect(selector.crewAccount(ANTIGRAVITY_PROVIDER_ID, choice?.id ?? "", placed)).toBeUndefined();
    expect(await home.press()).toBe(false);
    expect(reads).toEqual([]);
  });
});

describe("a new Antigravity account on this computer", () => {
  it("is routed, before any session, only a model the program offers, and its first turn runs on it", async () => {
    // INF-8117: the shipped list named gemini-3.8-flash after the program
    // stopped offering it, so a new account's first turn was refused with
    // "Antigravity does not offer the model gemini-3.8-flash on this sign-in".
    const offered = programChoice("model");
    const offeredIds = offered.options.map((option) => option.value);
    for (const model of antigravityAvailableModels()) expect(offeredIds).toContain(model.id);

    const vault = accountVault();
    await vault.status(SAVED_ID);
    const { router, selector, placed } = routing(vault);
    const choice = router.preview("tidy the notes", UNCLEAR, { placed })?.result.choice;
    expect(choice?.provider).toBe(ANTIGRAVITY_PROVIDER_ID);
    expect(offeredIds).toContain(choice?.id);
    expect(selector.crewAccount(ANTIGRAVITY_PROVIDER_ID, choice?.id ?? "", placed)).toBe(SAVED_ID);
    const binding = await new SessionBinder({
      runtimeFor: () => Promise.reject(new Error("no Pi runtime here")),
    }).bindAccount(SAVED_ID, ANTIGRAVITY_PROVIDER_ID);

    const agy = program({
      models: offered.options.map((option) => ({ id: option.value, name: option.name })),
      currentModel: offered.currentValue,
      thoughtLevels: programChoice("thought_level").options.map((option) => option.value),
      turns: [[{ say: "Tidied the notes." }]],
    });
    const home = new AntigravityHome({ launch: agy.launch, home: agy.person });
    const factory = home.sessions("9.9.9-test", { refresh: async () => undefined });
    const session = await factory.open(
      codingSpec({
        binding,
        cwd: agy.cwd,
        model: { provider: ANTIGRAVITY_PROVIDER_ID, id: choice?.id ?? "" },
        recordDir: agy.recordDir,
      }),
    );
    const events: SessionEvent[] = [];
    session.subscribe((event) => events.push(event));
    try {
      await session.prompt("Tidy the notes.");
    } finally {
      session.dispose();
      await session.closed();
    }

    expect(events).toContainEqual({
      type: "model_served",
      model: { provider: ANTIGRAVITY_PROVIDER_ID, id: choice?.id },
    });
    expect(events.map((event) => event.type)).not.toContain("turn_failed");
    expect(events.at(-1)).toEqual({ type: "turn_closed", text: "Tidied the notes." });
  });
});
