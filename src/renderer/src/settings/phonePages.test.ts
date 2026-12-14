import type { AccountView } from "@shared/accounts";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { automationRuleSchema, automationRunSchema, eventsWords } from "@shared/automation";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { quotaSnapshotViewSchema } from "@shared/quota";
import { repoViewSchema } from "@shared/repos";
import { runbookViewSchema } from "@shared/runbooks";
import { deviceSignInsSchema } from "@shared/signIns";
import { projectViewSchema } from "@shared/tasks";
import {
  EMPTY_USAGE_AMOUNT,
  type UsageAmount,
  type UsageModel,
  type UsageSummary,
} from "@shared/usage";
import { describe, expect, it } from "vitest";
import {
  automationRulePage,
  intelligencePage,
  projectsPage,
  runbooksPage,
  usagePage,
} from "./phonePages";

/**
 * INF-3563's Intelligence page groups accounts by the computer they are on
 * (its done criteria: "grouped by computer", a waiting row "says to sign in
 * on the computer", a computer out of reach "keeps the last reading"). The
 * phone check's stand-in home runs no second computer, so this file owns
 * those three facts; tests/phone-settings-pages.test.ts owns the pages built
 * from a real home's answers.
 * Fixture: the account and reading shapes the home sends for a computer that
 * runs work, parsed by the published schema so a shape it would refuse fails
 * here.
 */
const NOW = Date.UTC(2026, 10, 12, 18, 0);

const account = (id: string, label: string, extra: Partial<AccountView> = {}): AccountView => ({
  id,
  providerId: "openai-codex",
  kind: "subscription_oauth",
  label,
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: 1,
  ...extra,
});

const providers = [
  {
    id: "openai-codex",
    name: "Codex",
    tier: "subscription" as const,
    authTypes: ["oauth" as const],
    connected: true,
    billedPerToken: false,
  },
];

const mini = (reach: "in-reach" | "out-of-reach") =>
  deviceSignInsSchema.parse({
    deviceId: "mini",
    name: "Mac mini",
    onThisMac: false,
    reach,
    asOf: NOW - 5 * 60_000,
    signIns: {
      providers,
      accounts: [account("acct_m1", "Builder"), account("acct_m2", "Spare", { connected: false })],
      quota: {
        generatedAt: new Date(NOW - 5 * 60_000).toISOString(),
        fetchedAt: NOW - 5 * 60_000,
        providers: [
          {
            provider: "codex",
            label: "Codex",
            accountId: "acct_m1",
            status: "ok",
            stale: false,
            windows: [{ id: "weekly", label: "weekly", percentRemaining: 38 }],
          },
        ],
      },
    },
  });

const page = (reach: "in-reach" | "out-of-reach") =>
  intelligencePage({
    accounts: [account("acct_h1", "Personal")],
    snapshot: null,
    providers,
    devices: [mini(reach)],
    firstmateAccount: "acct_h1",
    home: "Studio",
    now: NOW,
  });

// INF-9941's plan, part 1: a pay-per-use row says its month on the phone as
// on the computer's Intelligence page, from the home's ledger, which books a
// computer's turns too; a row with an allowance says none.
describe("the phone's Intelligence page for a pay-per-use account", () => {
  const bedrock = (id: string, label: string) =>
    account(id, label, { providerId: "amazon-bedrock", kind: "api_key" });
  const billed = (accountId: string) => ({
    provider: "amazon-bedrock",
    label: "Amazon Bedrock",
    accountId,
    status: "not_measured",
    stale: false,
    windows: [],
    detail: "Billed by use on your AWS account.",
  });
  const computer = deviceSignInsSchema.parse({
    deviceId: "mini",
    name: "Mac mini",
    onThisMac: false,
    reach: "in-reach",
    asOf: NOW,
    signIns: {
      providers,
      accounts: [bedrock("acct_mb", "Lab")],
      quota: {
        generatedAt: new Date(NOW).toISOString(),
        fetchedAt: NOW,
        providers: [billed("acct_mb")],
      },
    },
  });
  const snapshot = quotaSnapshotViewSchema.parse({
    generatedAt: new Date(NOW).toISOString(),
    fetchedAt: NOW,
    providers: [billed("acct_b1")],
    spend: [
      { accountId: "acct_b1", cost: 0.17, records: 3, unpriced: 1, uncounted: 0 },
      { accountId: "acct_cx", cost: 2, records: 4, unpriced: 0, uncounted: 0 },
      { accountId: "acct_mb", cost: null, records: 2, unpriced: 2, uncounted: 0 },
    ],
  });
  const states = (spend: typeof snapshot | null) =>
    new Map(
      intelligencePage({
        accounts: [bedrock("acct_b1", "Work"), account("acct_cx", "Codex")],
        snapshot: spend,
        providers,
        devices: [computer],
        firstmateAccount: null,
        home: "Studio",
        now: NOW,
      }).groups.flatMap((group) => group.rows.map((row) => [row.id, row.state?.text ?? ""])),
    );

  it("adds the month to the row's words, a computer's from the home's ledger", () => {
    const rows = states(snapshot);
    expect(rows.get("acct_b1")).toBe(
      "Billed by use on your AWS account. About $0.17 this month, estimated · 1 reply had no price",
    );
    expect(rows.get("acct_mb")).toBe(
      "Billed by use on your AWS account. No estimate this month · 2 replies had no price",
    );
    expect(rows.get("acct_cx")).not.toMatch(/this month/);
  });

  it("says no month without the home's reading", () => {
    expect(states(null).get("acct_b1")).not.toMatch(/this month/);
  });
});

describe("the phone's Intelligence page with a computer that runs work", () => {
  it("groups each account under the computer it is on, and says where a waiting one signs in", () => {
    const { groups, summary } = page("in-reach");
    expect(groups.map((group) => [group.label, group.rows.map((row) => row.name)])).toEqual([
      ["Studio", ["Personal"]],
      ["Mac mini", ["Builder", "Spare"]],
    ]);
    expect(groups[1]?.note).toBeUndefined();
    expect(groups[1]?.rows[1]?.signIn).toBe("Sign in on Mac mini.");
    expect(summary).toBe("3 accounts · 1 needs a sign-in");
  });

  it("keeps the last reading of a computer that went out of reach, and says so", () => {
    const [, away] = page("out-of-reach").groups;
    expect(away?.note).toMatch(/^out of reach · as of /);
    expect(away?.rows[0]?.meters).toMatchObject([{ label: "weekly", text: "38%" }]);
  });

  it("says where a waiting account signs in in the phone's language", () => {
    const { groups } = inLanguage("de", () => page("in-reach"));
    expect(groups[1]?.rows[1]?.signIn).toBe("Anmelden auf Mac mini.");
  });

  // INF-9589's approved plan, from the captain's ask to make clear that "active" holds within one
  // provider: the phone draws a one-at-a-time provider's accounts as the same read-only group as
  // Settings, with no Active mark, and keeps the crew-preference star for spread providers.
  it("draws a one-at-a-time provider's accounts as one group and keeps the star on spread providers", () => {
    const { groups } = intelligencePage({
      accounts: [
        { ...account("acct_ag1", "Personal"), providerId: ANTIGRAVITY_PROVIDER_ID, pinned: true },
        { ...account("acct_ag2", "Work"), providerId: ANTIGRAVITY_PROVIDER_ID, pinned: false },
        { ...account("acct_cx1", "Codex"), providerId: "openai-codex", pinned: true },
      ],
      snapshot: null,
      providers,
      devices: [],
      firstmateAccount: null,
      home: "Studio",
      now: NOW,
    });
    const rows = groups[0]?.rows ?? [];
    const personal = rows.find((row) => row.id === "acct_ag1");
    const work = rows.find((row) => row.id === "acct_ag2");
    expect(personal?.marks).toEqual([]);
    expect(personal?.group).toEqual({
      place: "first",
      inUse: true,
      stop: "Personal, the active Antigravity account",
      caption: "one at a time",
      dimmed: false,
    });
    expect(work?.group).toEqual({
      place: "last",
      inUse: false,
      stop: "Work, not active",
      dimmed: true,
    });
    expect(work?.verdict?.text).toBe("not active");
    expect(rows.find((row) => row.id === "acct_cx1")?.marks).toEqual(["✱"]);
    expect(rows.find((row) => row.id === "acct_cx1")?.group).toBeUndefined();
  });
});

/**
 * The plan's Automation page shows each rule as the computer's Automation
 * does, and turns a draft on only after the computer's review. An event rule
 * may say what it waits for (docs/automation.md, "The event screen"): the
 * phone names it, reads a look that sent nothing as the computer's history
 * does, and hands the condition back when it turns the draft on. The phone
 * check's stand-in home screens no events, so this file owns those facts.
 * Fixture: a rule and its runs as the home sends them, parsed by the
 * published schemas, with the skipped look's prompt written by the
 * scheduler's own `eventsWords`.
 */
const WAITS_FOR = "invoices and quotes from suppliers";

const eventRule = (state: "enabled" | "draft") =>
  automationRuleSchema.parse({
    id: "rule_invoices",
    name: "Supplier invoices",
    state,
    spec: { kind: "event", integration: "Stand-in", event: "item_arrived", waitsFor: WAITS_FOR },
    prompt: "File what needs paying: {{events}}",
    revision: 2,
    nextFire: null,
    lastFired: state === "enabled" ? NOW - 60 * 60_000 : null,
    captainRequested: true,
    when: "An item arrives in Stand-in",
  });

const run = (id: number, extra: Record<string, unknown>) =>
  automationRunSchema.parse({
    id,
    revision: 2,
    plannedAt: NOW - id * 60 * 60_000,
    firedAt: NOW - id * 60 * 60_000,
    catchUp: false,
    missed: 0,
    settledAt: NOW - id * 60 * 60_000,
    tasks: [],
    cards: [],
    ...extra,
  });

const rulePage = (state: "enabled" | "draft") =>
  automationRulePage({
    rule: eventRule(state),
    dates: [],
    runs:
      state === "draft"
        ? []
        : [
            // Every new event was kept from the first mate: nothing was sent.
            run(1, {
              events: 0,
              screened: 2,
              delivery: "cancelled",
              prompt: eventsWords([
                { id: "m2", summary: "From Bo: Lunch on Friday?", screened: true },
                { id: "m5", summary: "From Ed: Team photo", screened: true },
              ]),
            }),
            // One event was sent and handled, one was kept back.
            run(2, {
              events: 1,
              screened: 1,
              delivery: "handled",
              prompt:
                "File what needs paying: - From Acme Supplies: Invoice 1042 due December 1 (id m1)",
            }),
          ],
    projects: [],
    integrations: null,
    home: "Studio",
    now: NOW,
  });

describe("the phone's page of an event rule that says what it waits for", () => {
  it("names the condition, and reads a look that sent nothing as skipped with the events it skipped", () => {
    const page = rulePage("enabled");
    expect(page.facts.find((fact) => fact.term === m.automationWaitsFor())?.value).toBe(WAITS_FOR);
    const [skipped, sent] = page.history.runs;
    expect([skipped?.state, skipped?.promptTitle, skipped?.note]).toEqual([
      m.automationRunSkippedState(),
      m.automationEventsSkipped(),
      m.automationScreenedNote(),
    ]);
    expect(skipped?.prompt).toContain("From Bo: Lunch on Friday?");
    expect([sent?.state, sent?.promptTitle]).toEqual([
      m.settingsAutomationDeliveryHandled(),
      m.settingsAutomationPromptAsSent(),
    ]);
    expect(sent?.line).toContain(m.automationRunAlsoSkipped({ count: "1" }));
  });

  it("shows the condition in a draft's review, and turns the draft on with it", () => {
    const { review } = rulePage("draft");
    expect(review?.facts.find((fact) => fact.term === m.automationWaitsFor())?.value).toBe(
      `${WAITS_FOR}. ${m.automationWaitsForNote()}`,
    );
    expect(review?.save).toMatchObject({ enable: true, spec: { waitsFor: WAITS_FOR } });
  });
});

/**
 * A draft from a repository's files was not set up by the first mate, so its
 * page names its file and never says it was (docs/project-files.md, "In
 * Settings and on the phone"). Fixture: a rule as the home lists a file
 * rule's draft, parsed by the published schema.
 */
describe("the phone's page of a draft from a repository's files", () => {
  it("names its file and commit, and does not say the first mate set it up", () => {
    const rule = automationRuleSchema.parse({
      id: "rule_weekly",
      name: "Weekly summary",
      state: "draft",
      spec: { kind: "weekly", days: [5], hour: 16, minute: 0, timeZone: "America/Los_Angeles" },
      prompt: "Sum up what merged this week and what still waits.",
      revision: 1,
      nextFire: null,
      lastFired: null,
      captainRequested: false,
      when: "Fridays at 4:00 PM",
      source: {
        repoId: "repo-harbour",
        repository: "harbour",
        json: ".infinitary/rules/weekly-summary.json",
        md: ".infinitary/rules/weekly-summary.md",
        commit: "35d8cfbed0331dcbd0768a72b2d3a3e616ba5291",
      },
    });
    const { notes } = automationRulePage({
      rule,
      dates: [],
      runs: [],
      projects: [],
      integrations: null,
      home: "Studio",
      now: NOW,
    });
    expect(notes).toContain("From harbour/.infinitary/rules/weekly-summary.md at 35d8cfb");
    expect(notes).not.toContain(m.settingsPhoneByFirstMate());
  });
});

// INF-8221's plan, its project-file-settings part: a rigor a repository's own
// settings file sets reads without a choice, naming the file, as on the computer.
describe("the phone's project page for a repository whose file sets its rigor", () => {
  const harbour = (fileSettings?: object) =>
    repoViewSchema.parse({
      id: "repo-harbour",
      name: "harbour",
      path: "/Users/sam/Projects/harbour",
      setupKind: "clone",
      kind: "project",
      origin: "https://github.com/sam/harbour.git",
      host: { kind: "github", name: null },
      delivery: "direct-pr",
      autonomy: false,
      rigor: fileSettings ? "reviewed" : "quick",
      runsOn: null,
      ...(fileSettings ? { fileSettings } : {}),
    });
  const rigorRow = (repo: ReturnType<typeof harbour>) =>
    projectsPage({ repos: [repo], folder: null, devices: null, home: "Mac mini" }).projects[0]
      ?.rigor;

  it("shows the file's rigor fixed, with the file and commit, and the app's own choices otherwise", () => {
    const commit = "dc078f1a2b3c4d5e6f708192a3b4c5d6e7f80912";
    expect(
      rigorRow(
        harbour({
          commit,
          settings: { rigor: "reviewed" },
          saved: { scope: null, rigor: "quick", requireChecks: true },
        }),
      ),
    ).toEqual({
      title: "Rigor",
      description:
        "From .infinitary/settings.json at dc078f1. Change that file on the default branch to change this.",
      fixed: "Careful",
      value: "reviewed",
      choices: [],
    });
    expect(rigorRow(harbour())).toMatchObject({ value: "quick", choices: expect.any(Array) });
    expect(rigorRow(harbour())?.fixed).toBeUndefined();
    expect(rigorRow(harbour())?.choices).toHaveLength(3);
  });
});

// The captain's account Use on ask: the phone mirrors the computer's quiet
// tag on a limited account and the project's read-only Accounts row.
describe("the phone's pages once an account's Use on limits it to some projects", () => {
  const harbour = repoViewSchema.parse({
    id: "repo-harbour",
    name: "harbour",
    path: "/Users/sam/Projects/harbour",
    setupKind: "clone",
    kind: "project",
    origin: "https://github.com/sam/harbour.git",
    host: { kind: "github", name: null },
    delivery: "direct-pr",
    autonomy: false,
    rigor: "standard",
    runsOn: null,
  });
  const harbourProject = projectViewSchema.parse({
    id: "proj-harbour",
    key: "HAR",
    name: "harbour",
    repo: { id: "repo-harbour", name: "harbour", delivery: "direct-pr", autonomy: false },
    archived: false,
    counts: { needsYou: 0, waitingOnYou: 0, open: 0, active: 0, doneRecent: 0 },
  });
  const work = account("acct_work", "Work", { useOn: ["proj-other"] });
  const personal = account("acct_personal", "Personal");
  const projectNotes = (accounts: AccountView[]) =>
    projectsPage({
      repos: [harbour],
      projects: [harbourProject],
      folder: null,
      devices: [mini("in-reach")],
      accounts,
      home: "Studio",
    }).projects[0]?.notes;

  it("tags the limited account's row with its count of projects", () => {
    const rows = intelligencePage({
      accounts: [work, personal],
      snapshot: null,
      providers,
      devices: [],
      firstmateAccount: null,
      home: "Studio",
      now: NOW,
    }).groups[0]?.rows;
    expect(rows?.map((row) => [row.name, row.marks])).toEqual([
      ["Work", ["1 project"]],
      ["Personal", []],
    ]);
  });

  it("names the accounts a project may use, a computer's with where it is, once any is limited", () => {
    expect(projectNotes([work, personal])).toEqual([
      {
        text: "Accounts: Codex Personal, Codex Builder on Mac mini and Codex Spare on Mac mini",
        warn: false,
      },
    ]);
    expect(projectNotes([personal])).toEqual([]);
  });

  it("says the work waits when no account may run the project", () => {
    const limited = deviceSignInsSchema.parse({
      deviceId: "mini",
      name: "Mac mini",
      onThisMac: false,
      reach: "in-reach",
      signIns: {
        providers,
        accounts: [account("acct_m1", "Builder", { useOn: ["proj-other"] })],
        quota: { generatedAt: new Date(NOW).toISOString(), fetchedAt: NOW, providers: [] },
      },
    });
    expect(
      projectsPage({
        repos: [harbour],
        projects: [harbourProject],
        folder: null,
        devices: [limited],
        accounts: [work],
        home: "Studio",
      }).projects[0]?.notes,
    ).toEqual([{ text: m.settingsProjectsAccountsNone(), warn: true }]);
  });
});

describe("the phone's Usage page for a model with no price", () => {
  // In dollars, the phone row adds the recorded token count beside the provider
  // when a price is unavailable. In tokens, the count is the row's value instead.
  const NEON: UsageAmount = {
    tokens: { input: 20_110_807, output: 637_366, cacheRead: 407_448_517, cacheWrite: 0 },
    records: 599,
    counted: 599,
    tokenReported: { input: 599, output: 599, cacheRead: 599, cacheWrite: 599 },
    cost: null,
    priced: 0,
    costParts: { input: null, output: null, cacheRead: null, cacheWrite: null },
    split: 0,
  };
  const neon: UsageModel = {
    id: "google-antigravity/gemini-4-neon",
    provider: ANTIGRAVITY_PROVIDER_ID,
    providerName: "Antigravity",
    model: "gemini-4-neon",
    name: "Gemini 4 Neon",
    attribution: "served",
    priceSources: [],
    amount: NEON,
    places: [],
    where: { firstmate: EMPTY_USAGE_AMOUNT, projects: [], other: EMPTY_USAGE_AMOUNT },
  };
  const summary: UsageSummary = {
    query: { period: "30d", scope: "all" },
    since: null,
    at: 0,
    total: NEON,
    days: [],
    models: [neon],
    places: [],
    where: { firstmate: EMPTY_USAGE_AMOUNT, projects: [], other: EMPTY_USAGE_AMOUNT },
    finished: 0,
    finishedEver: 0,
  };
  const page = (unit: "usd" | "tokens") => usagePage({ summary, unit, home: "Studio" });

  it("names the recorded tokens on the row, in dollars only", () => {
    expect(page("usd").models.rows[0]).toMatchObject({
      name: "Gemini 4 Neon",
      line: "Antigravity · 428.20M tokens recorded, no price",
      value: "Not available",
    });
    expect(page("tokens").models.rows[0]).toMatchObject({
      line: "Antigravity",
      value: "428.20M",
    });
  });
});

// The runbooks key (docs/managed-policy.md, "The runbooks key", the approved
// enterprise plan's locked values part): the phone keeps its row's switch,
// which the home refuses, so the row's one line says the organization sets it.
describe("the phone's Runbooks page under a policy that locks a runbook", () => {
  it("says on a locked runbook's row that the organization sets it, and on no other", () => {
    const books = [
      {
        id: "lessons",
        name: "lessons",
        description: "",
        enabled: false,
        source: "builtin",
        policyLocked: true,
      },
      { id: "sequences", name: "sequences", description: "", enabled: true, source: "builtin" },
    ].map((book) => runbookViewSchema.parse(book));
    const rows = runbooksPage({ books, home: "Studio Mac" }).groups[0]?.books;
    expect(rows?.map((row) => [row.id, row.enabled, row.error])).toEqual([
      [
        "lessons",
        false,
        "Set by your organization on this computer: the Lessons runbook. It cannot be changed here.",
      ],
      ["sequences", true, undefined],
    ]);
  });
  // The captain's answer on this change's review: a built-in kept off because
  // a runbook the policy keeps on replaces it names that runbook.
  it("names the runbook kept on in a built-in's place on that built-in's row", () => {
    const books = [
      {
        id: "sequences",
        name: "sequences",
        description: "",
        enabled: false,
        source: "builtin",
        policyReplacedBy: "My workflows",
      },
    ].map((book) => runbookViewSchema.parse(book));
    const rows = runbooksPage({ books, home: "Studio Mac" }).groups[0]?.books;
    expect(rows?.map((row) => [row.id, row.enabled, row.error])).toEqual([
      [
        "sequences",
        false,
        "Off: your organization keeps the My workflows runbook on in its place. It cannot be changed here.",
      ],
    ]);
  });
});
