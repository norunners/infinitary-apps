import { z } from "zod";
import { ANTIGRAVITY_PROVIDER_ID, ANTIGRAVITY_SIGN_IN_WARNING } from "./antigravity.ts";

/**
 * The offered provider catalog: Codex, xAI, Claude, Kimi Code, GitHub
 * Copilot and OpenCode Go are subscriptions; OpenRouter connects with an API key. API-key
 * providers are allowed (D-6) with UI emphasis on subscriptions. A supported
 * subscription is one that runs through Pi; Claude and Antigravity are the
 * two exceptions (captain, 2026-09-24 and 2026-11-11). Cursor was removed; stored accounts for its id are
 * ignored on load (`isRetiredProvider`), not deleted. Kimi Code and GitHub
 * Copilot came back through Pi on 2026-10-19 (INF-560): an account stored
 * under either id before then loads again, and a sign-in that lapsed
 * meanwhile asks to sign in again from the quota rules' own proof.
 *
 * Every entry names the backend that serves it and the roles it may serve.
 * Claude rides its own first-party client because Anthropic refuses
 * subscription OAuth from third-party clients. Since W1 (2026-09-26) it
 * serves both roles: a Claude login may seat the Firstmate too. The
 * single-vendor risk that once kept it crew-only - the always-on
 * orchestrator stopping when that one vendor cuts it off - is answered by
 * the cut-off contract (a typed cut-off pauses the seat and asks by card
 * before any move; docs/architecture.md §16), not by the catalog.
 */

export const unavailableSchema = z.object({
  note: z.string(),
  detail: z.string(),
  link: z.object({ label: z.string(), url: z.string() }).optional(),
  appFound: z.boolean().optional(),
  /**
   * The provider is off for now (`isComingSoonProvider`), not missing a
   * program: the window says the computer's own words, never an install
   * sentence of its own. A computer built before it
   * (`unavailable-coming-soon.md`) sends none.
   */
  comingSoon: z.literal(true).optional(),
});
export type ProviderUnavailable = z.infer<typeof unavailableSchema>;

export const providerViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  /**
   * Catalog placement. `key` is an API-key sign-in. `escape_hatch` remains
   * so an older view still parses; nothing in the catalog uses it, and the
   * chip labels both as "API key".
   */
  tier: z.enum(["subscription", "key", "escape_hatch"]),
  /** Auth methods Pi offers for this provider. */
  authTypes: z.array(z.enum(["oauth", "api_key"])),
  /**
   * Why there is no way in right now, when the provider's backend has a
   * sentence for it and `authTypes` is empty: `note` is the short line on the
   * chip, `detail` the sentence behind it. A Claude account runs the Claude
   * Code the person installed (F14), so a Mac without it says so here.
   * `link` is where the person installs what is missing, drawn beside the
   * chip; `appFound` says the provider's own desktop app is there without
   * the program Infinitary runs (Antigravity's app or IDE without `agy`), so
   * the home can say so in its own words for another computer. A computer
   * built before either (`unavailable-install-link.md`) sends neither.
   */
  unavailable: unavailableSchema.optional(),
  connected: z.boolean(),
  activeAuthType: z.enum(["oauth", "api_key"]).optional(),
  billedPerToken: z.boolean(),
  /**
   * The provider keeps one account on this computer, on the sign-in its own
   * program keeps (Antigravity while `antigravityMultiAccount` is off): once
   * a row is there the chip adds no other, and rows offer no Make active and
   * no sign-in with another account. A computer built before it
   * (`provider-one-account.md`) sends none.
   */
  oneAccount: z.literal(true).optional(),
});
export type ProviderView = z.infer<typeof providerViewSchema>;

export const authPromptSchema = z.object({
  promptId: z.string(),
  providerId: z.string(),
  /** Which account row this prompt belongs to, when a login is account-scoped. */
  accountId: z.string().optional(),
  kind: z.enum(["text", "secret", "select", "manual_code"]),
  message: z.string(),
  placeholder: z.string().optional(),
  /**
   * What a text prompt's field starts with, such as a value read from the
   * person's own settings. Absent, the field starts empty.
   */
  value: z.string().optional(),
  options: z
    .array(z.object({ id: z.string(), label: z.string(), description: z.string().optional() }))
    .optional(),
});
export type AuthPromptView = z.infer<typeof authPromptSchema>;

export const authNoticeSchema = z.object({
  providerId: z.string(),
  /** Which account row this notice belongs to, when a login is account-scoped. */
  accountId: z.string().optional(),
  kind: z.enum(["info", "auth_url", "device_code", "progress"]),
  message: z.string(),
  url: z.string().optional(),
  userCode: z.string().optional(),
  /**
   * When a device code stops working, in epoch milliseconds, from the
   * provider's own answer (`expires_in`): the code step says the code
   * expired once a sign-in ends past it.
   */
  expiresAt: z.number().optional(),
  /** Set when the system opener could not launch a browser for this address. */
  openFailed: z.boolean().optional(),
  /** Set when this sign-in flow offered Pi's headless device_code method. */
  deviceCodeOption: z.boolean().optional(),
});
export type AuthNotice = z.infer<typeof authNoticeSchema>;

/**
 * Which backend serves a provider's accounts. `pi` is the default; `claude`
 * and `antigravity` are the two subscriptions Pi cannot reach. Pi and Claude
 * each have a Firstmate seat of their own (`src/core/orchestrator/seat.ts`);
 * Antigravity runs crewmates only (docs/antigravity-client.md).
 */
export const backendIdSchema = z.enum(["pi", "claude", "antigravity", "kiro"]);
export type BackendId = z.infer<typeof backendIdSchema>;

export type ProviderRole = "firstmate" | "crewmate";

/**
 * How a provider's accounts serve work: `spread` (default) lets routing and
 * run-out moves spread work across every signed-in account; `one_active` runs
 * only the provider's one active account (its pin in `registry.pins`), and
 * another account becomes active only on the captain's click.
 */
export type AccountMode = "spread" | "one_active";

export type ProviderCatalogEntry = {
  id: string;
  name: string;
  tier: ProviderView["tier"];
  backend: BackendId;
  roles: ReadonlyArray<ProviderRole>;
  accountMode: AccountMode;
  /**
   * The provider signs in with a code the person types on its page, and the
   * app offers no key for it: its chip starts that sign-in at once, with no
   * browser-or-key question (INF-838). `site` names the page in the step's
   * words; `enterprise` offers the Use GitHub Enterprise row.
   */
  codeSignIn?: { site: string; enterprise?: true };
  /**
   * The provider signs in only with a pasted key: the key step adds a line
   * saying the key is on `site` once the person subscribes.
   */
  keySignIn?: { site: string };
  /**
   * What the person reads before the provider's sign-in starts, when its
   * terms need saying first (Antigravity, INF-3776): a title, its
   * sentences, two links and the go and not-now buttons, each read when
   * shown, so they speak the current language. Nothing starts until the go
   * button.
   */
  signInWarning?: SignInWarning;
  /**
   * The web search a crewmate session on this provider has, or null for none
   * (INF-10079's approved plan, part 1). The crewmate's served words name it
   * (`crewmateSearchLine`, src/core/pi/piResources.ts), so it finds pages with
   * it instead of opening the task's browser.
   */
  crewSearch: CrewSearch | null;
};

/**
 * A crewmate session's web search: `tool` is the name its tool list gives
 * it; `loadsBy` names the tool that loads it when the list holds it by name
 * only, as Claude's client does with every tool off its kept list
 * (docs/claude-client.md).
 */
export type CrewSearch = { tool: string; loadsBy?: "ToolSearch" };

export type SignInWarning = {
  title: string;
  sentences: readonly string[];
  links: readonly { label: string; url: string }[];
  go: string;
  notNow: string;
};

/** Claude Max: a subscription Pi cannot reach, hence its own backend. */
export const CLAUDE_PROVIDER_ID = "anthropic-claude";
export const BEDROCK_PROVIDER_ID = "amazon-bedrock";
export const OPENCODE_GO_PROVIDER_ID = "opencode-go";
export const BEDROCK_PROFILE_UNAVAILABLE = "bedrock_profile_unavailable";
export const BEDROCK_SIGN_IN = {
  unavailable: "Could not use your AWS sign-in.",
  key: "Bedrock API key",
  profile: "AWS profile on this computer",
  regionExample: "us-west-2",
} as const;

/**
 * Offered providers, in display order. Ids are Pi provider ids where Pi
 * serves them; names follow the design skill's product vocabulary.
 */
export const PROVIDER_CATALOG: ReadonlyArray<ProviderCatalogEntry> = [
  {
    id: "openai-codex",
    name: "Codex",
    tier: "subscription",
    backend: "pi",
    roles: ["firstmate", "crewmate"],
    accountMode: "spread",
    // The app's own tool on the Codex backend's search (`createWebSearchTool`,
    // src/core/pi/codexSearch.ts; INF-10079's plan, part 2).
    crewSearch: { tool: "web_search" }, // i18n-exempt: a tool's own name
  },
  {
    id: "xai",
    name: "Grok",
    tier: "subscription",
    backend: "pi",
    roles: ["firstmate", "crewmate"],
    accountMode: "spread",
    crewSearch: null,
  },
  {
    id: CLAUDE_PROVIDER_ID,
    name: "Claude",
    tier: "subscription",
    backend: "claude",
    roles: ["firstmate", "crewmate"],
    accountMode: "spread",
    crewSearch: { tool: "WebSearch", loadsBy: "ToolSearch" }, // i18n-exempt: the client's tool names
  },
  {
    // Pi offers a device code or a pasted Kimi Code key; the chip starts
    // the code (INF-838).
    id: "kimi-coding",
    name: "Kimi Code",
    tier: "subscription",
    backend: "pi",
    roles: ["firstmate", "crewmate"],
    accountMode: "spread",
    codeSignIn: { site: "Kimi" },
    crewSearch: null,
  },
  {
    // Pi's Copilot sign-in presents itself to GitHub as VS Code's Copilot
    // Chat: the client id and editor headers are fixed inside Pi's provider,
    // outside its login options. The captain chose to proceed through Pi
    // knowing this (INF-560, 2026-10-19), and later chose a chip with no
    // note and a code step that says GitHub asks to approve a Copilot app
    // (INF-838, 2026-10-22).
    id: "github-copilot",
    name: "Copilot",
    tier: "subscription",
    backend: "pi",
    roles: ["firstmate", "crewmate"],
    accountMode: "spread",
    codeSignIn: { site: "GitHub", enterprise: true },
    crewSearch: null,
  },
  {
    // Pi's own provider: a pasted OpenCode key, the only way in (INF-6873).
    id: OPENCODE_GO_PROVIDER_ID,
    name: "OpenCode Go", // i18n-exempt: a product's own name
    tier: "subscription",
    backend: "pi",
    roles: ["firstmate", "crewmate"],
    accountMode: "spread",
    keySignIn: { site: "OpenCode Console" }, // i18n-exempt: a product's own page name
    crewSearch: null,
  },
  {
    id: "kiro",
    name: "Kiro", // i18n-exempt: a product's own name
    tier: "subscription",
    backend: "kiro",
    roles: ["crewmate"],
    accountMode: "spread",
    crewSearch: null,
  },
  {
    // Google's own installed Antigravity program, in its mode for other
    // apps, on the person's own sign-in (INF-3776): crewmates only, each
    // handed a whole task on the program as Google ships it, the use Google's
    // terms and its reply on agy issue #2065 allow. The first mate never
    // runs on it: as the orchestrator it would be the external agent loop
    // the terms forbid (docs/antigravity-client.md, "Google's terms").
    id: ANTIGRAVITY_PROVIDER_ID,
    name: "Antigravity", // i18n-exempt: a product's own name
    tier: "subscription",
    backend: "antigravity",
    roles: ["crewmate"],
    accountMode: "one_active",
    signInWarning: ANTIGRAVITY_SIGN_IN_WARNING,
    // The program's own search tool (INF-10079).
    crewSearch: { tool: "search_web" }, // i18n-exempt: a tool's own name
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    tier: "key",
    backend: "pi",
    roles: ["firstmate", "crewmate"],
    accountMode: "spread",
    crewSearch: null,
  },
  {
    id: BEDROCK_PROVIDER_ID,
    name: "Amazon Bedrock",
    tier: "key",
    backend: "pi",
    roles: ["firstmate", "crewmate"],
    accountMode: "spread",
    crewSearch: null,
  },
];

/** The chip and sign-in label for every provider that connects with an API key. */
export const API_KEY_LABEL = "API key";

/**
 * Providers removed from the catalog. Their credential directories and
 * registry rows stay on disk (nothing is deleted), and every live read
 * skips them so an old sign-in is neither a row nor a routing candidate.
 */
export const RETIRED_PROVIDER_IDS = ["cursor"] as const;

export function isRetiredProvider(id: string): boolean {
  return (RETIRED_PROVIDER_IDS as readonly string[]).includes(id);
}

/**
 * Providers turned off for now (docs/architecture.md, "Provider set"): the
 * catalog keeps the entry, so its chip stays, greyed out as coming soon, but
 * nothing runs for it - no sign-in, no session, no allowance read, no
 * routing - and a saved sign-in stays on disk, unused, exactly as a retired
 * provider's does. Taking an id off this list turns it back on. None is off
 * now: Antigravity came back for crewmates only.
 */
let comingSoonIds: readonly string[] = [];

/**
 * Names the providers turned off for now. The build names none; a test of
 * the off state names the provider it turns off, and names none again after.
 */
export function setComingSoonProviders(ids: readonly string[]): void {
  comingSoonIds = ids;
}

let comingSoonRuns = false;

/**
 * Runs the coming-soon providers as though they were on, so their code stays
 * exercised while it is off for everyone: every test process turns it on
 * (tests/helpers/comingSoonRuns.ts), and an unpackaged run's core when a
 * journey names it (`readStandIns`). A packaged app never calls it. Each
 * process holds its own answer, and the window, which never calls it, takes
 * what the core sends.
 */
export function runComingSoonProviders(on: boolean): void {
  comingSoonRuns = on;
}

let antigravityMultiAccountRuns = false;

/**
 * Whether Antigravity may hold more than one account on a computer, each
 * with a sign-in Infinitary saves in a folder of its own (docs/antigravity-client.md,
 * "One account on agy's own sign-in"). Off in every build: Google asked that
 * the integration use the sign-in the agy program keeps and that Infinitary
 * manage no sign-in of its own (docs/architecture.md §16.1). The
 * per-account folder, second-account and Make active code stays behind it
 * for a later answer, and stays tested: every test process turns it on
 * (tests/helpers/antigravityMultiAccountRuns.ts), and an unpackaged run's
 * core when a journey names it (`readStandIns`). A packaged app never
 * turns it on. The window never reads it: it reads `ProviderView.oneAccount`.
 */
export function antigravityMultiAccount(): boolean {
  return antigravityMultiAccountRuns;
}

/** Turns the multi-account path on in a test process, or off again for a test of the off state. */
export function runAntigravityMultiAccount(on: boolean): void {
  antigravityMultiAccountRuns = on;
}

/** Whether this build keeps the provider to one account on its program's own sign-in. */
export function keepsOneAccount(providerId: string): boolean {
  return providerId === ANTIGRAVITY_PROVIDER_ID && !antigravityMultiAccountRuns;
}

/** Whether a provider is in the catalog but off for now, greyed out as coming soon. */
export function isComingSoonProvider(id: string): boolean {
  return !comingSoonRuns && comingSoonIds.includes(id);
}

/**
 * Whether this build runs nothing for a provider: retired, or coming soon.
 * Every live read skips its accounts, models and routes.
 */
export function isProviderOff(id: string): boolean {
  return isRetiredProvider(id) || isComingSoonProvider(id);
}

/** The mono note on a provider's chip: "API key" on a non-subscription, else none. */
export function providerSignInNote(
  provider: Pick<ProviderView, "tier"> & Partial<Pick<ProviderView, "id">>,
): string | undefined {
  return provider.id === BEDROCK_PROVIDER_ID || provider.tier === "subscription"
    ? undefined
    : API_KEY_LABEL;
}

export const CODEX_PROVIDER_ID = "openai-codex";
export const GROK_PROVIDER_ID = "xai";
export const COPILOT_PROVIDER_ID = "github-copilot";

/**
 * The code step's words (INF-838), shared by the first screen and Settings,
 * after the GitHub sign-in in Settings -> Integrations.
 */
export const CODE_STEP_WORDS = {
  /** GitHub names the app it asks to approve after VS Code's Copilot, never Infinitary. */
  approve: "GitHub will ask you to approve a GitHub Copilot app. That is this sign-in.",
  useEnterprise: "Use GitHub Enterprise",
  useGitHubCom: "Use github.com",
  enterpriseLabel: "GitHub Enterprise address",
  enterprisePlaceholder: "company.ghe.com",
  getCode: "Get a code",
  badEnterprise: "That is not a GitHub Enterprise address. It looks like company.ghe.com.",
} as const;

/**
 * The GitHub Enterprise host a person typed, as the sign-in uses it: the
 * host name alone, or null when it is not one. Blank is github.com, and
 * github.com itself is not an Enterprise host.
 */
export function githubEnterpriseHost(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const host = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`).hostname;
    if (!host.includes(".") || host === "github.com") return null;
    return host;
  } catch {
    return null;
  }
}

/**
 * True when `id` is in the offered catalog (connect UI, routing, login). A
 * coming-soon provider is in the catalog but not offered.
 */
export function isOfferedProvider(id: string): boolean {
  return !isComingSoonProvider(id) && PROVIDER_CATALOG.some((entry) => entry.id === id);
}

export function catalogEntry(id: string): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG.find((entry) => entry.id === id);
}

/**
 * The web search a crewmate session has: its provider's catalog fact. Claude
 * and Antigravity each serve one provider, read by the backend, since a
 * resumed session names no model; a Pi session reads its routed provider, and
 * one off the catalog or naming none has no search.
 */
export function crewSearchFor(
  providerId: string | undefined,
  backend: BackendId,
): CrewSearch | null {
  const entry =
    backend === "pi"
      ? providerId
        ? catalogEntry(providerId)
        : undefined
      : PROVIDER_CATALOG.find((candidate) => candidate.backend === backend);
  return entry?.crewSearch ?? null;
}

export function backendForProvider(id: string): BackendId {
  return catalogEntry(id)?.backend ?? "pi";
}

export function accountModeForProvider(id: string): AccountMode {
  return catalogEntry(id)?.accountMode ?? "spread";
}

export function isOneActiveProvider(id: string): boolean {
  return accountModeForProvider(id) === "one_active";
}

/**
 * Whether a provider's accounts may serve a role. The catalog's roles are
 * read here, at every selection and rebind point, so one catalog edit
 * governs them rather than a backend-specific branch. An id
 * outside the catalog is a custom provider from models.json: it rides the
 * base Pi runtime (`backendForProvider` defaults to Pi), which serves every
 * role - `resolveModel()` can auto-derive and persist such a pin. A retired
 * or coming-soon provider serves no role at all.
 */
export function providerServesRole(id: string, role: ProviderRole): boolean {
  if (isProviderOff(id)) return false;
  return catalogServesRole(id, role);
}

/**
 * The catalog's own roles for a provider, whether or not it is off for now:
 * where the window places a chip, which stays in its group while greyed out.
 */
export function catalogServesRole(id: string, role: ProviderRole): boolean {
  if (isRetiredProvider(id)) return false;
  const entry = catalogEntry(id);
  return entry ? entry.roles.includes(role) : backendForProvider(id) === "pi";
}

/**
 * Whether the provider's backend can build a fenced session for an unsafe
 * data reader (`SessionSpec.fenced`: reads only, no shell, no file change,
 * docs/agents-reach.md). Antigravity's program brings its own tools and no
 * way to take them away, so a reader never routes there.
 */
export function providerFencesReaders(id: string): boolean {
  const backend = backendForProvider(id);
  return backend !== "antigravity" && backend !== "kiro";
}

/** Providers whose accounts ride Pi's in-process runtime. */
export function isPiProvider(id: string): boolean {
  return backendForProvider(id) === "pi" && isOfferedProvider(id);
}
