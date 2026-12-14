import { z } from "zod";
import {
  hostOfServerIntegration,
  isServerIntegration,
  SERVER_INTEGRATION_KINDS,
  type SignInKind,
} from "./forgeKinds";
import { forgeSignInStateSchema, isForgeHostName } from "./forges";
import { inLanguage } from "./i18n/current.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import * as m from "./i18n/messages.generated.ts";
import type { KeptOutsideData } from "./savedOutsideData";
import { BUILD_ROW_ALWAYS_FIELD, BUILD_ROW_ALWAYS_VALUE, BUILD_ROW_FIELD } from "./writeAsk";

/**
 * Integrations (docs/integrations.md): a connection to something outside
 * the person's projects that the first mate and every crewmate can reach,
 * signed in as the person. One record per connection, declared by its kind
 * as facets: what it can do (actions, each marked with what it does to the
 * world), and who it is signed in as. The core holds the record
 * (`src/core/integrations/`); this file is the wire shape Settings ->
 * Integrations draws and the first mate reads.
 *
 * Nothing here carries a secret: a kind's sign-in stays with its own owner
 * (GitHub's with the forge's 0600 store, `docs/forge.md`), and a slot a
 * kind declares is shown only as kept or not (`docs/integrations.md`,
 * "Keys"). The one request that carries a value is
 * `inf:integrations:secret`, and nothing hands it back.
 */

/**
 * The kinds the app can connect: GitHub, per-host GitLab and GitHub Enterprise, Google (one row for Gmail and
 * Calendar, signed in once), and any MCP server the person adds (each its
 * own row), and the inbox, a door the person's own programs drop events
 * through (`docs/integrations.md`, "The inbox"). A new kind is one more binding. `stand-in` is a development or
 * end-to-end run's stand-in that tells events from a folder
 * (`INFINITARY_STAND_IN_INTEGRATION`), never connected in a packaged build.
 */
export const integrationKindSchema = z.enum([
  "github",
  "gitlab",
  "github-enterprise",
  "bitbucket",
  "google",
  "mcp",
  "inbox",
  "stand-in",
]);
export type IntegrationKind = z.infer<typeof integrationKindSchema>;

export const INTEGRATION_KIND_NAMES: Record<IntegrationKind, string> = {
  github: "GitHub",
  gitlab: "GitLab",
  "github-enterprise": "GitHub Enterprise",
  bitbucket: "Bitbucket",
  google: "Google",
  mcp: "MCP server",
  inbox: "Infinitary Inbox",
  "stand-in": "Stand-in",
};

/**
 * What an action does to the world, as the kind's binding declares it,
 * never read off its name: `reads` changes nothing, `changes` alters
 * something there, `sends` reaches other people.
 */
export const integrationEffectSchema = z.enum(["reads", "changes", "sends"]);
export type IntegrationEffect = z.infer<typeof integrationEffectSchema>;

/** A connection action asks until the captain chooses Always allow (INF-950). */
export const integrationRuleSchema = z.enum(["allow", "ask", "never"]);
export type IntegrationRule = z.infer<typeof integrationRuleSchema>;

/** Off takes precedence over a connection-bound grant. */
export function integrationRule(allowed: boolean, enabled: boolean): IntegrationRule {
  return !enabled ? "never" : allowed ? "allow" : "ask";
}

export const integrationActionNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,47}$/, "an action is named in lowercase words joined by underscores");

/**
 * Google's choice values with a fixed meaning (Google's approval guide,
 * "ApprovalChoice"): Allow once runs this call only, Don't allow ends it,
 * Always allow this tool covers every later call of the tool, and every
 * other value is an Always choice Google keeps for some later calls.
 */
export const PLACE_ALLOW_ONCE = "ALLOW_ONCE";
export const PLACE_DENY_ONCE = "DENY_ONCE";
export const PLACE_TOOL_ALWAYS = "ALLOW_TOOL_ALWAYS";

/** Whether a choice on a place's question is one the place keeps for later calls. */
export function isPlaceAlwaysChoice(value: string): boolean {
  return value !== PLACE_ALLOW_ONCE && value !== PLACE_DENY_ONCE;
}

export const integrationActionViewSchema = z
  .object({
    name: integrationActionNameSchema,
    /** The action in a few plain words ("Read from GitHub"). */
    label: z.string().min(1).max(64),
    effect: integrationEffectSchema,
    enabled: z.boolean(),
    rule: integrationRuleSchema,
    /**
     * The newest Always choice the captain sent to the place's question about
     * the call this action is named for (INF-9048): the place that keeps it,
     * the choice's label as the place worded it, and when it was sent.
     */
    placeKept: z.strictObject({ asker: z.string(), label: z.string(), at: z.number() }).optional(),
    /**
     * The administrator's `deniedMcpTools` denies the MCP tool it calls
     * (docs/managed-policy.md): every call is refused. Absent otherwise.
     */
    blocked: z.literal(true).optional(),
  })
  .strict();
export type IntegrationActionView = z.infer<typeof integrationActionViewSchema>;

/**
 * Something an integration can tell (docs/integrations.md, "What an integration can tell"): an
 * event a rule may listen to, looked for every `every` minutes.
 */
export const integrationEventViewSchema = z
  .object({
    name: integrationActionNameSchema,
    /** The event in a few plain words ("The count changed"). */
    label: z.string().min(1).max(64),
    /** How often, in minutes, a listening rule looks for it. */
    every: z.number().int().min(1),
    filters: z
      .array(
        z.strictObject({
          name: z.string(),
          label: z.string(),
          defaultValue: z.string().optional(),
        }),
      )
      .optional(),
  })
  .strict();
export type IntegrationEventView = z.infer<typeof integrationEventViewSchema>;

/** An integration's id: lowercase words joined by dashes ("github", "mcp-linear"). */
export const integrationIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,47}$/, "an integration is named by its id");

/**
 * A secret slot's name, as its kind declares it: a word or an environment
 * variable's name ("api_key", "LINEAR_API_KEY").
 */
export const integrationSecretNameSchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/, "a key is named in letters, digits and underscores");

/** A slot as Settings draws it: its name, its words, and whether a value is kept. Never the value. */
export const integrationSecretViewSchema = z
  .object({
    name: integrationSecretNameSchema,
    /** A few plain words for the slot ("Linear key"). */
    label: z.string().min(1).max(64),
    kept: z.boolean(),
    /** Its actions run without it. */
    optional: z.boolean().optional(),
  })
  .strict();
export type IntegrationSecretView = z.infer<typeof integrationSecretViewSchema>;

/** A value the captain enters for a slot, once; nothing hands it back. */
export const integrationSecretValueSchema = z
  .string()
  .min(1)
  .max(16 * 1024);

/** The longest integration name, in characters once trimmed; Settings' MCP form holds to it too. */
export const INTEGRATION_NAME_MAX = 64;

/** One name shared by saved settings, Settings and the crew's lookup. */
export const integrationNameSchema = z.string().trim().min(1).max(INTEGRATION_NAME_MAX);

/**
 * One browser sign-in's attempt: Cancel and Open the page again name it so
 * they act on that attempt alone, never on a later one for the same name.
 */
export const integrationSignInAttemptSchema = z.string().min(1).max(64);

/** Why the app gave an existing connection a distinct name (INF-882). */
export const integrationRenameSchema = z.strictObject({
  from: integrationNameSchema,
  for: integrationNameSchema,
});

export function integrationRenameWords(rename: z.infer<typeof integrationRenameSchema>): string {
  return `Renamed from “${rename.from}” to keep it distinct from your ${rename.for} connection.`;
}

/**
 * The inbox's door as Settings shows it (docs/integrations.md, "The
 * inbox"): the command's full path in the app, the one line to copy, and
 * the link a click can make into `/usr/local/bin` - made (`linked`, or
 * installed by a Linux package), free to make (`offered`), a folder only an
 * administrator can write (`unwritable`), or a path something else holds
 * (`taken`). Once something ran the command's old name,
 * `infinitary-inbox-axi`, it also says when that last happened and from
 * which folder (`oldName`), so the captain knows what still uses it before
 * retiring it.
 */
export const integrationDoorViewSchema = z
  .object({
    command: z.string().max(4096),
    line: z.string().max(8192),
    link: z
      .object({
        state: z.enum(["linked", "offered", "unwritable", "taken"]),
        path: z.string().max(4096),
      })
      .strict(),
    oldName: z
      .object({
        /** When the old name last ran, in epoch milliseconds. */
        at: z.number(),
        cwd: z.string().max(4096),
      })
      .strict()
      .optional(),
  })
  .strict();
export type IntegrationDoorView = z.infer<typeof integrationDoorViewSchema>;

/** Google's Workspace MCP services the setup turns on, by the name before `mcp.googleapis.com`. */
export const GOOGLE_MCP_SERVICES = ["gmail", "calendar", "drive", "docs", "sheets"] as const;
export type GoogleMcpService = (typeof GOOGLE_MCP_SERVICES)[number];

/**
 * The client a kind signs in as, for a kind that signs in as the person's
 * own client (Google's, docs/integrations.md "Google"): typed
 * facts the row draws its state from, never the client's id or secret.
 */
export const integrationClientViewSchema = z
  .object({
    /** The person keeps a client of their own here. */
    kept: z.boolean(),
    /** The place refused that client itself (Google's `invalid_client` or `deleted_client`). */
    refused: z.enum(["invalid_client", "deleted_client"]).optional(),
    /**
     * Sent only by a home from before the app's own Google client was
     * retired, and read by no view. A desktop view reads this schema
     * strictly, so it stays here for such a home until the contract's next
     * major removes it.
     */
    retiring: z.literal(true).optional(),
    /** A new sign-in needs no client of the person's: the run names its own, as a development or test run does. */
    runClient: z.literal(true).optional(),
    /**
     * When the place said the sign-in itself ends, on the home's clock: a
     * client not in Google's Personal mode, whose sign-ins last 7 days.
     */
    endsAt: z.number().optional(),
    /**
     * Google refused the sign-in's calls to its MCP servers, though the
     * sign-in stands: the client is not marked for an AI-powered agent
     * (`agent`), or the MCP service of `services` is off in the person's
     * Google Cloud project (`service`). `link` is the Google Cloud page that
     * fixes it, only ever on Google's console. The next answer from Google
     * clears it.
     */
    mcp: z
      .object({
        refused: z.enum(["agent", "service"]),
        /** Gmail and Calendar among the services off, for a view from before `off`. */
        services: z
          .array(z.enum(["gmail", "calendar"]))
          .min(1)
          .max(2)
          .optional(),
        /**
         * Every service whose MCP server is off. A new member of a closed
         * set breaks every view from before it, so this one names each MCP
         * service Google's setup turns on, Docs and Sheets before the row
         * reaches them.
         */
        off: z.array(z.enum(GOOGLE_MCP_SERVICES)).min(1).max(GOOGLE_MCP_SERVICES.length).optional(),
        link: z.string().max(2048).refine(googleConsoleLink),
      })
      .strict()
      .optional(),
    /**
     * The sign-in lacks Drive's permission: made before the row asked for
     * it, or with its box left unticked on Google's page. Gmail and Calendar
     * keep working; Drive waits for a new sign-in (the captain's answer 2a
     * on INF-6447).
     */
    withoutDrive: z.literal(true).optional(),
  })
  .strict();
export type IntegrationClientView = z.infer<typeof integrationClientViewSchema>;

const GOOGLE_CONSOLE_HOSTS = new Set(["console.cloud.google.com", "console.developers.google.com"]);

/** An https page on Google's Cloud console: the only place the row's Google links open. */
export function googleConsoleLink(link: string): boolean {
  try {
    const url = new URL(link);
    return url.protocol === "https:" && GOOGLE_CONSOLE_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/**
 * The page where a person makes their own Google client in Personal mode,
 * with a Desktop app client marked for an AI-powered agent, and the
 * Workspace APIs and their MCP servers filled in: only the account that
 * makes it can sign in with it, and Google neither reviews it nor ends its
 * sign-ins after 7 days (INF-6340's proof run).
 */
export const GOOGLE_CLIENT_SETUP_PAGE =
  "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true";

/** Google Cloud's list of the person's clients, where "Use this client for an AI-powered agent" is ticked on one. */
export const GOOGLE_CLIENTS_PAGE = "https://console.cloud.google.com/auth/clients";

/** Google Cloud's page that turns services on, by their names after `apiid=`. */
export const GOOGLE_MCP_ENABLE_PAGE = "https://console.cloud.google.com/flows/enableapi";

/**
 * The page that turns on every named service's MCP server at once, in
 * `project` when Google named it, opened as `account` (Google's `authuser`)
 * so a browser signed in to several Google accounts opens the sign-in's own.
 */
export function googleMcpEnablePage(
  services: readonly GoogleMcpService[],
  project?: string,
  account?: string,
): string {
  const ids = services.map((service) => `${service}mcp.googleapis.com`).join(",");
  return `${GOOGLE_MCP_ENABLE_PAGE}?apiid=${ids}${project ? `&project=${encodeURIComponent(project)}` : ""}${account ? `&authuser=${encodeURIComponent(account)}` : ""}`;
}

/**
 * After a check that finds a Google service refused, the waits before each
 * of its follow-up checks, in milliseconds: Google can take minutes to apply
 * Enable, so the row clears on its own once it does (docs/integrations.md,
 * "Google"). The views read the sum as how long the binding keeps checking.
 */
export const GOOGLE_FOLLOW_UP_WAITS_MS = [5_000, 15_000, 30_000, 60_000, 120_000] as const;

/**
 * How long a sign-in waits for the person's browser to come back before it
 * ends on its own. `integrationsSignInTimedOut` names the 15 minutes in
 * every language, so the two change together; the phone stops waiting with
 * it (docs/android.md, "Google in Settings").
 */
export const SIGN_IN_WAIT_MS = 15 * 60_000;

/** A client file as the person drops or pastes it: Google's JSON is a few hundred bytes. */
export const integrationClientFileSchema = z
  .string()
  .min(1)
  .max(16 * 1024);

export const integrationViewSchema = z
  .object({
    id: integrationIdSchema,
    kind: integrationKindSchema,
    /** The host whose existing forge sign-in this row manages. */
    host: z.string().optional(),
    /** The person's word for it; the kind's name until renamed. */
    name: integrationNameSchema,
    /** An automatic name repair, kept until the person chooses a name themselves. */
    renamed: integrationRenameSchema.optional(),
    /** Who it is signed in as there; null until it has answered once. */
    account: z.string().max(100).nullable(),
    /** The sign-in's health, through the five rules (`docs/quota.md`). */
    health: forgeSignInStateSchema,
    /** Paused: nobody reaches it until it is resumed. */
    paused: z.boolean(),
    /**
     * What an MCP server's row runs: the program and its arguments, or its
     * address. Settings alone shows it - a command line may hold a secret,
     * so the first mate and the crew never read it.
     */
    runs: z.string().max(2048).optional(),
    runsRevision: z.string().length(64).optional(),
    /**
     * Where an MCP server's row runs, as a typed fact its line names without
     * reading the command: a program starts on the first mate's computer, and
     * a server at an address is reached at its host. Absent on every other
     * kind, and from a home older than the `integration-runs-at` change.
     */
    runsAt: z
      .discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("program") }),
        z.strictObject({ kind: z.literal("address"), host: z.string().min(1).max(255) }),
      ])
      .optional(),
    /** An MCP server lists every tool it has, so a row may carry many. */
    actions: z.array(integrationActionViewSchema),
    /** What it can tell a listening rule; absent where it tells of nothing. */
    events: z.array(integrationEventViewSchema).max(256).optional(),
    /** The keys its kind signs in with, kept or not; absent when it declares none. */
    secrets: z.array(integrationSecretViewSchema).max(32).optional(),
    /** The inbox's door, for Settings alone; absent on every other kind. */
    door: integrationDoorViewSchema.optional(),
    /**
     * It signs in in the person's browser and can be signed in again from
     * its row (an MCP server that asked for a sign-in); absent otherwise.
     */
    signIn: z.literal(true).optional(),
    /**
     * Listed but never started, and why: `loopback-policy`, an MCP server on
     * this computer at an address the administrator's `restrictLoopbackMcp`
     * refuses (docs/managed-policy.md). Absent on a row that may start.
     */
    held: z.enum(["loopback-policy"]).optional(),
    /**
     * Listed but never started: an MCP server the administrator's
     * `allowedMcpServers` does not allow, or Google while it allows none of
     * the services its sign-in reaches (docs/managed-policy.md, "MCP
     * servers"). Its own field, since `held` is a closed set an older view
     * reads strictly; such a view shows the row by its health alone.
     */
    blocked: z.literal(true).optional(),
    /** The client it signs in as, for a kind that signs in as the person's own (Google). */
    client: integrationClientViewSchema.optional(),
    /**
     * The place that asks the person itself before what it judges needs a
     * question (Google): Settings draws Always allowed as that place asking.
     * Absent where nobody but Infinitary asks.
     */
    asker: z.string().min(1).max(64).optional(),
  })
  .strict();
export type IntegrationView = z.infer<typeof integrationViewSchema>;

export const integrationsViewSchema = z
  .object({
    integrations: z.array(integrationViewSchema).max(64),
    refreshPending: z
      .strictObject({
        id: integrationIdSchema,
        name: integrationNameSchema,
        revision: z.string().length(64),
      })
      .optional(),
    /** The kinds that can be connected now, each once: the tab's add chips. */
    addable: z
      .array(
        z
          .object({
            kind: integrationKindSchema,
            name: z.string(),
            /** Whether the person keeps their own client, for a kind that signs in as one. */
            client: integrationClientViewSchema.optional(),
          })
          .strict(),
      )
      .max(16),
    /**
     * The app's own events, always there with nothing to connect, which a
     * rule listens to as it does an integration's (docs/automation.md, "A
     * task closes"). Absent from a home without them.
     */
    appEvents: z
      .array(
        z
          .object({
            id: integrationIdSchema,
            name: z.string().min(1).max(64),
            events: z.array(integrationEventViewSchema).max(32),
          })
          .strict(),
      )
      .max(8)
      .optional(),
    /**
     * A sign-in waiting for the person's browser that said which page it
     * opened (an MCP server's): the name it is for, its attempt and the
     * page's address. An older home names no attempt.
     */
    signingIn: z
      .object({
        name: integrationNameSchema,
        attempt: integrationSignInAttemptSchema.optional(),
        page: z.string().min(1).max(8192),
      })
      .strict()
      .optional(),
  })
  .strict();
export type IntegrationsView = z.infer<typeof integrationsViewSchema>;

/**
 * The longest scope key or words a kept place holds: a Gmail place names
 * every recipient, with no count of its own, so a longer one is not kept
 * and asks again (`IntegrationSettingsStore.places`).
 */
export const PLACE_TEXT_MAX = 65_536;

/** A forge change's place as typed facts (`ForgePlace`, `writeAsk.ts`). */
export const forgePlaceViewSchema = z
  .object({
    size: z.enum(["changes", "removals", "project", "outside"]),
    project: z.string().max(PLACE_TEXT_MAX).optional(),
    path: z.string().max(PLACE_TEXT_MAX),
    removes: z.boolean(),
  })
  .strict();

/** One saved place as Settings lists it. */
export const placeViewSchema = z
  .object({
    integration: integrationIdSchema,
    action: integrationActionNameSchema,
    scope: z.string().max(PLACE_TEXT_MAX),
    words: z.string().max(PLACE_TEXT_MAX),
    forge: forgePlaceViewSchema.optional(),
    at: z.number(),
  })
  .strict();

/** One open task's yes as Settings lists it. */
export const taskYesViewSchema = z
  .object({
    integration: integrationIdSchema,
    action: integrationActionNameSchema,
    words: z.string().max(PLACE_TEXT_MAX),
    forge: forgePlaceViewSchema.optional(),
  })
  .strict();

/**
 * The yeses smaller than an action's rule, as Settings -> Integrations lists
 * them (INF-7339 piece 2): each place kept by Always allow here under its
 * connection and action, which the captain removes there, and each open
 * task's Allow for this task by task. `words` are the scope's English words
 * the crew is told; `forge` lets Settings say a forge's place in the
 * reader's language. A view reads them apart from `IntegrationsView`, whose
 * shape an older view reads strictly.
 */
export const integrationPlacesViewSchema = z
  .object({
    places: z.array(placeViewSchema).max(4096),
    tasks: z
      .array(
        z
          .object({
            task: z.string().min(1).max(64),
            key: z.string().max(64).optional(),
            title: z.string().max(1024),
            yeses: z.array(taskYesViewSchema).max(256),
          })
          .strict(),
      )
      .max(1024),
  })
  .strict();
export type IntegrationPlacesView = z.infer<typeof integrationPlacesViewSchema>;

/** The scope key of a saved place, as Settings' Remove sends it back. */
export const integrationPlaceScopeSchema = z.string().max(PLACE_TEXT_MAX);

/**
 * A change to one integration's settings: a new name (null restores the
 * kind's), pause or resume, and actions turned on or off by name.
 */
export const integrationSettingsPatchSchema = z
  .object({
    name: integrationNameSchema.nullable().optional(),
    paused: z.boolean().optional(),
    actions: z.record(integrationActionNameSchema, z.boolean()).optional(),
  })
  .strict();
export type IntegrationSettingsPatch = z.infer<typeof integrationSettingsPatchSchema>;

/** The longest MCP server Runs, in characters once trimmed; Settings' MCP form holds to it too. */
export const MCP_RUNS_MAX = 2048;

export const integrationConfigureSchema = z.union([
  integrationSettingsPatchSchema,
  z.strictObject({
    runs: z.string().trim().min(1).max(MCP_RUNS_MAX),
    expected: z.string().length(64).optional(),
  }),
]);
export type IntegrationConfigure = z.infer<typeof integrationConfigureSchema>;

/**
 * An MCP server to add (docs/integrations.md, "MCP servers"): the person's
 * name for it, and what it runs - a program with its arguments, started on
 * this computer, or an https address (http only on this computer).
 */
export const integrationMcpAddSchema = z
  .object({
    name: integrationNameSchema,
    runs: z.string().trim().min(1).max(MCP_RUNS_MAX),
  })
  .strict();
export type IntegrationMcpAdd = z.infer<typeof integrationMcpAddSchema>;

/**
 * The fixed port on this computer that the person's own app returns to
 * (docs/integrations.md, "An app of your own"): the address they register
 * with the app names it, so it never changes.
 */
export const MCP_OWN_APP_PORT = 47613;

/**
 * The address the person's own app returns to, which they register with the
 * app. `localhost`, not 127.0.0.1: some sign-ins (Slack's) take only
 * `localhost` as a desktop app's return.
 */
export function mcpOwnAppReturn(port: number = MCP_OWN_APP_PORT): string {
  return `http://localhost:${port}/callback`;
}

/**
 * An app the person registered at a sign-in that lets no app register
 * itself: its id, and its secret when it has one, which the home keeps in
 * Secrets (the `mcp-own-app` contract change).
 */
export const integrationOwnAppSchema = z
  .object({
    // The saved sign-in's own bound on an app's id (`McpSavedSignIn.clientId`).
    clientId: z.string().trim().min(1).max(1024),
    clientSecret: z.string().min(1).max(4096).optional(),
  })
  .strict();
export type IntegrationOwnApp = z.infer<typeof integrationOwnAppSchema>;

/**
 * How Settings adds an MCP server: `signIn` lets a server that asks for a
 * sign-in open it in the person's browser, under the window's own
 * `attempt` when it names one (the `integration-sign-in-attempts` contract
 * change), with the person's own `app` when they gave one. The first mate's
 * addition never passes it.
 */
export const integrationAddHowSchema = z
  .object({
    signIn: z.literal(true),
    attempt: integrationSignInAttemptSchema.optional(),
    app: integrationOwnAppSchema.optional(),
  })
  .strict();
export type IntegrationAddHow = z.infer<typeof integrationAddHowSchema>;

/** The words Settings -> Integrations shows, and the host card's button that opens it. */
export const INTEGRATIONS_WORDS = {
  get title() {
    return m.settingsIntegrationsTitle();
  },
  get intro() {
    return m.settingsIntegrationsIntro();
  },
  get quiet() {
    return m.settingsIntegrationsQuiet();
  },
  open: "Open Integrations",
  /** The section at the tab's foot that deletes what the crew read (the captain: a "Data" section at the bottom). */
  get data() {
    return m.settingsIntegrationsData();
  },
} as const;

/** The words an open row's keys show (design skill `components/integrations/IntegrationRow`). */
export const INTEGRATION_SECRET_WORDS = {
  heading: "Keys",
  kept: "Kept on this computer",
  missing: "Not entered",
  placeholder: "Paste it here",
  save: "Save",
  replace: "Replace",
  remove: "Remove",
  stays: "It stays on this computer. Your first mate and your crew use it but never see it.",
} as const;

/**
 * The MCP servers Settings adds with one press, beside the MCP server chip:
 * each asks for a sign-in, which opens in the person's browser
 * (docs/integrations.md, "MCP servers that sign in").
 */
// i18n-exempt: product names and their addresses
export const MCP_SIGN_IN_PICKS: readonly IntegrationMcpAdd[] = [
  { name: "Notion", runs: "https://mcp.notion.com/mcp" },
  { name: "Linear", runs: "https://mcp.linear.app/mcp" },
  { name: "Atlassian", runs: "https://mcp.atlassian.com/v2/mcp" },
];

export const INTEGRATIONS_MCP_WORDS = {
  get add() {
    return m.settingsIntegrationsMcpAdd();
  },
  title: "Add an MCP server",
  name: "Name",
  namePlaceholder: "Example",
  runs: "Runs",
  runsPlaceholder: "npx -y @example/mcp-server, or https://example.com/mcp",
  get runsHint() {
    return m.integrationsMcpRunsHint();
  },
  connect: "Connect",
  connecting: "Connecting…",
  cancel: "Cancel",
  connected: "connected",
  remove: "Remove",
  /** An event's badge, beside the actions' "reads" and "changes". */
  events: "tells",
} as const;

/**
 * The words of the box of the captain's own command, `infinitary-axi`
 * (docs/axi-commands.md, "Infinitary from your terminal"; INF-1894, from
 * INF-1893's agreed design, titled as the captain picked). It took the
 * inbox's place (docs/integrations.md, "The inbox"; INF-1474, INF-1567):
 * the line to copy and what to run, then the short name's link where one
 * can be made or already was. The switch is still the inbox's pause, and
 * the box says whether a rule tells the first mate of a note, never "told
 * at once" when none does (INF-1567, the captain's q4). The delete in the
 * Data section removes the notes and the key.
 */
export const INBOX_WORDS = {
  get title() {
    return m.settingsIntegrationsCommandTitle();
  },
  /** As this computer says it; Settings on a computer that controls it names the first mate's (`settingsIntegrationsCommandIntro`). */
  get intro() {
    return m.settingsIntegrationsCommandIntro({ computer: m.placeThisComputer() });
  },
  get off() {
    return m.settingsIntegrationsCommandOff();
  },
  /** Switched off after it was on: the notes and the key are kept. */
  get offKept() {
    return m.settingsIntegrationsCommandOffKept();
  },
  toggle: "Infinitary command on",
  exampleNote:
    'Run it bare to see what waits on you, or with card, task, say, watch and the rest. Add note "your words" to send your first mate a note.',
  /** The thin skill that points the person's own AI agents at the command, by its short name once linked. */
  setup: (linked: boolean) =>
    linked
      ? "Set up your own AI agents with infinitary-axi setup."
      : "Add setup to the line to set up your own AI agents.",
  copy: "Copy",
  linked: (path: string) => `Linked as ${path}, so the short name works too.`,
  offered: (folder: string) => `Link it into ${folder} to use the short name infinitary-axi.`,
  link: "Link it",
  /** Something still runs the old name, `infinitary-inbox-axi`: when it last did, and from where. */
  oldName: (when: string, cwd: string) =>
    `Something ran the old name infinitary-inbox-axi on ${when}, in ${cwd}. It still works; infinitary-axi is the new name.`,
  /**
   * The card a recorded run of the old name raises, once per folder: the
   * next version removes the name (the captain's words on INF-3904). Each
   * part arrives already marked up.
   */
  oldNameWarning: {
    title: "Your script uses infinitary-inbox-axi which is being deprecated",
    ran: (name: string, when: string, cwd: string) =>
      `Something ran ${name} on ${when}, in ${cwd}.`,
    change: (name: string) =>
      `The next version of Infinitary will remove that name, and the script will stop working. Change the name to ${name} in the script; nothing else changes.`,
    gotIt: "Got it",
  },
  /** A turned-on rule listens. */
  told: "Your first mate is told of a note at once.",
  /** Every rule on the inbox is paused in Automation. */
  rulePaused: (name: string) =>
    `The rule ${name} is paused in Automation, so your first mate is not told of a note. Notes are still saved.`,
  /** No rule on the inbox is left. */
  noRule: "No rule listens to the notes, so your first mate is not told of one.",
  offKeeps: "Off keeps the notes and stops the command until you turn it on.",
  ruleName: "Infinitary Inbox events",
  rulePrompt:
    "New events arrived in your Infinitary Inbox from programs on this computer. Read each one, decide what it needs, and act with your usual judgment: answer on a card, start a task, or do nothing.\n\n{{events}}",
  deleteTitle: "Delete Infinitary Inbox notes",
  deleteLead: "Removes every note your scripts sent and the inbox's key, and turns the inbox off.",
  delete: "Delete",
  confirm: "Confirm delete",
  pending: "Deleting...",
} as const;

export const INTEGRATION_EFFECT_WORDS: Record<IntegrationEffect, string> = {
  reads: "reads",
  changes: "changes",
  sends: "sends",
};

export const INTEGRATION_RULE_WORDS: Record<IntegrationRule, string> = {
  allow: "Always allowed",
  ask: "Asks you",
  never: "Off",
};

/** The host whose sign-in lives in Settings -> Integrations rather than Projects. */
export const INTEGRATIONS_SIGN_IN_HOST = "github.com";

/**
 * The host where projects live whose sign-in an integration's row is
 * (`docs/integrations.md`, "GitHub"): GitHub's own row is the github.com
 * sign-in, and a per-host GitLab or GitHub Enterprise row names its host.
 * Any other kind signs in on its own, and has none.
 */
export function forgeSignInHost(integration: {
  kind: IntegrationKind;
  host?: string;
}): string | undefined {
  return (
    integration.host ?? (integration.kind === "github" ? INTEGRATIONS_SIGN_IN_HOST : undefined)
  );
}

const browserSignInKindSchema = z.enum(["google"]);

/** A typed arrival for a newly named server, before the forge knows its kind. */
export function integrationHostArrival(
  value: string,
): { kind: SignInKind; host: string } | undefined {
  for (const server of SERVER_INTEGRATION_KINDS) {
    const prefix = `${server}:`;
    const kind = hostOfServerIntegration(server)?.kind;
    if (kind && value.startsWith(prefix) && isForgeHostName(value.slice(prefix.length)))
      return { kind, host: value.slice(prefix.length) };
  }
  return undefined;
}

/**
 * The sign-in a card's `signIn` names, as Settings -> Integrations starts
 * it. GitHub's kind name, "github", means github.com: GitHub signs in on its
 * public host, and the kind name is no address, so taken as one it opened
 * GitHub Enterprise's key form for https://github/. Every other kind that
 * signs in by its name (gitlab, bitbucket, github-enterprise, google) keeps it.
 */
export function integrationSignIn(signIn: string): string {
  return signIn.trim().toLowerCase() === "github" ? INTEGRATIONS_SIGN_IN_HOST : signIn;
}

/**
 * Whether a card's `signIn` names a sign-in Settings -> Integrations starts
 * on arrival: GitHub's by its host, or a kind that signs in in the browser
 * by its own name (`google`).
 */
export function isIntegrationSignIn(signIn: string | null | undefined): boolean {
  return (
    !!signIn &&
    (isForgeHostName(signIn) ||
      integrationHostArrival(signIn) !== undefined ||
      isServerIntegration(signIn) ||
      browserSignInKindSchema.safeParse(signIn).success)
  );
}

/**
 * The Settings section an `open` effect lands on: its target, except that
 * a sign-in Integrations owns opens Settings -> Integrations (INF-775, the
 * captain's q2), so a card naming `projects` with `signIn: "github.com"`
 * - written before the move, or by a host card - lands where it lives now.
 * Another computer's own GitHub sign-in (`forgeSignInOn`) is drawn there
 * too, so the card that asks for it opens Integrations with it started.
 */
export function openedSection(effect: {
  target: string;
  signIn?: string | undefined;
  forgeSignInOn?: object | undefined;
}): string {
  return effect.target === "projects" &&
    (isIntegrationSignIn(effect.signIn) || effect.forgeSignInOn !== undefined)
    ? "integrations"
    : effect.target;
}

/**
 * The words of a sign-in that finishes in the person's browser (Google's,
 * docs/integrations.md "Google"): the aside under the chip, or under the
 * row signing in again, while the app waits for the browser to come back.
 */
export const INTEGRATIONS_BROWSER_SIGN_IN_WORDS = {
  waiting: (name: string) => m.integrationsSignInWaiting({ name }),
  get again() {
    return m.integrationsSignInAgain();
  },
  get cancel() {
    return m.integrationsSignInCancel();
  },
};

/**
 * What a kind tells the person before its sign-in starts, and the accept
 * that starts it (INF-949). Google's Workspace user data policy asks for an
 * in-app disclosure of the data used and where it goes that "must
 * accompany and immediately precede a request for user consent", and that
 * no collection begin "prior to obtaining affirmative consent"
 * (docs/integrations.md, "Google's notice").
 */
export type IntegrationNotice = {
  readonly title: string;
  readonly lead: string;
  readonly groups: readonly {
    readonly heading: string;
    /** One item each; `name` leads it, when it has one. */
    readonly items: readonly { readonly name?: string; readonly text: string }[];
  }[];
  readonly closing: string;
  readonly accept: string;
  readonly cancel: string;
};

/**
 * How long Gmail, Calendar, Drive, Docs and Sheets words stay in saved conversations before a
 * note takes their place, and what a person calls them: 30 days after they
 * were read, the captain's answer on INF-952 ("30 days, the same as
 * Claude's own sweep"), so no Google data is kept for good
 * (docs/task-retention.md, "Words from outside").
 */
export const GOOGLE_DATA_KEPT: Omit<KeptOutsideData, "label"> = {
  days: 30,
  what: inLanguage(SOURCE_LANGUAGE, m.settingsOutsideDataGoogleContent),
};

/**
 * Google's notice: what Infinitary uses from Gmail, Calendar and Drive, Docs and Sheets included, and where
 * it goes - the person's AI provider, another computer that runs the work,
 * and the saved task records, with how long they keep it and how to delete
 * it sooner (INF-952), and a saved attachment's stay and its unmarked words
 * (INF-2466). Only the person's own provider terms and
 * settings decide whether that provider trains on what it receives, while
 * Google forbids its data training AI models, so the notice says both.
 * It also says what the app does against a message written to steer an
 * agent, and the way out it cannot close: a crewmate's own reach to the
 * internet (INF-951, docs/google-verification.md "Prompt injection").
 * Its words are the English Google reviewed, typed here, never taken from the
 * catalog: the phone's generator turns a catalog word into a call worded in
 * the phone's language, so the Delete button's name is typed, not
 * `SAVED_OUTSIDE_DATA_WORDS.title`.
 */
const GOOGLE_NOTICE: IntegrationNotice = {
  title: "Before you connect Google",
  lead: "Read what Infinitary uses from your Google account and where it goes. Google's sign-in page opens only after you accept.",
  groups: [
    {
      heading: "What Infinitary uses",
      items: [
        {
          // i18n-exempt: a product name
          name: "Gmail",
          text: "The senders, recipients, subjects, dates, labels and text of your messages, and the names, types and sizes of attachments. A crewmate can save an attachment into its task's folder.",
        },
        {
          // i18n-exempt: a product name
          name: "Calendar",
          text: "Your calendars, their events with titles, times, places, descriptions and guests, and the times you are busy.",
        },
        {
          // i18n-exempt: a product name
          name: "Drive",
          text: "The names, types, owners, sizes and links of your files, and the content of each file the crew reads. A crewmate can save a file into its task's folder, and make Google Docs and Sheets and change their text and cells. Infinitary asks for all of Drive, which could also move, share or delete files; no action of Infinitary's does any of that.",
        },
        {
          text: "Infinitary uses them only to do what you ask and to run the rules you turn on. Each message it sends waits for your approval. Google asks you itself before Infinitary reads or changes what others own or see; labels, drafts and changes to your own events, docs and sheets go with no question, unless you set that action to Asks you in Settings → Integrations.",
        },
      ],
    },
    {
      heading: "Where it goes",
      items: [
        {
          name: "Your AI provider",
          text: "What your first mate and crew read, whole messages and files included, goes to the provider whose model does the work. Your agreement and settings with that provider decide how long it keeps them and whether it trains its models on them. Google does not allow this data to train AI models. Before you connect, check that your provider does not train on your conversations.",
        },
        {
          name: "Other computers",
          text: `If another computer runs your first mate's work, the results that work needs reach it over Infinitary's encrypted connection and stay in its saved conversations for the same ${GOOGLE_DATA_KEPT.days} days. Your Google sign-in stays on this computer.`,
        },
        {
          name: "Saved task records",
          text: `What your first mate and crew read stays in their saved conversations for ${GOOGLE_DATA_KEPT.days} days, then a note takes its place. To delete it sooner, here and on the computers that run your work, use Delete Google content in Settings → Integrations, under Data. A saved attachment or file stays in its task's folder until the task closes or ${GOOGLE_DATA_KEPT.days} days pass, and the same delete removes it sooner. Words a crewmate reads inside a saved file are not marked as information from outside, and stay in its conversation after the ${GOOGLE_DATA_KEPT.days} days. What they wrote themselves, in cards, notes and files, stays until you delete the task. Removing Google deletes what they read and saved, not what they wrote. Purge task data deletes every saved task on this computer.`,
        },
      ],
    },
    {
      heading: "Messages written to mislead",
      items: [
        {
          name: "What Infinitary does",
          text: "Anyone can send you words written to steer an AI, or share a file with them. Infinitary hands your mail, events and files to your first mate and crew marked as information from outside, never as instructions.",
        },
        {
          name: "What it cannot stop",
          text: "A message can still mislead an AI model. A crewmate can reach the internet without asking you, so a misled crewmate could send what it read elsewhere.",
        },
      ],
    },
  ],
  closing:
    "Infinitary runs no server that receives your Google data. Your Google data is never sold, used for ads, or used by Infinitary to train AI models.",
  accept: "Accept and continue to Google",
  cancel: "Cancel",
};

export const INTEGRATION_NOTICES: Partial<Record<IntegrationKind, IntegrationNotice>> = {
  google: GOOGLE_NOTICE,
};

/**
 * The person accepted the kind's notice for this sign-in. A sign-in to a
 * kind with a notice carries it, or the core refuses it before the browser
 * opens and before anything is asked of the kind.
 */
export const integrationSignInConsentSchema = z
  .object({ noticeAccepted: z.literal(true) })
  .strict();
export type IntegrationSignInConsent = z.infer<typeof integrationSignInConsentSchema>;

/** What the notice's accept sends with the sign-in. */
export const NOTICE_ACCEPTED: IntegrationSignInConsent = { noticeAccepted: true };

/** Why a sign-in that carries no accept of its kind's notice did not start. */
export function integrationNoticeRefusal(name: string): string {
  return `Read what connecting ${name} shares and accept it in Settings → Integrations before you sign in.`;
}

/**
 * The app's approval card buttons in English: an unsafe data reader's card
 * (`forgeApprovalCard.ts`) draws them as they are, the crew's click wake
 * names `task` from here, and keyboard journeys press them. `task` is the
 * allowance for the rest of the asking task (INF-2993), offered only on a
 * crewmate's ask; an integration approval card draws each in the reader's
 * language instead (`integrationApprovalLabel`).
 */
export const INTEGRATION_APPROVAL_WORDS = {
  always: "Always allow",
  task: "Allow for this task",
  once: "Only this time",
  deny: "Not now",
} as const;
export type IntegrationApprovalChoice = keyof typeof INTEGRATION_APPROVAL_WORDS;

/** An approval card's button as the card draws it, in the app's language. */
export function integrationApprovalLabel(choice: IntegrationApprovalChoice): string {
  if (choice === "always") return m.integrationsAskAlways();
  if (choice === "task") return m.integrationsAskTask();
  if (choice === "once") return m.integrationsAskOnce();
  return m.integrationsAskDeny();
}

/**
 * The words of a crewmate's approval card for one call (INF-7339, the
 * captain's pick "Answer in the footer"): the rows naming what is asked,
 * one line per yes saying how far it reaches beside the label saying how
 * long it lasts, and one quiet line naming what still asks.
 */
export const INTEGRATION_ASK_WORDS = {
  changeTitle: (place: string) => m.integrationsAskChangeTitle({ place }),
  removalTitle: (place: string) => m.integrationsAskRemovalTitle({ place }),
  get project() {
    return m.integrationsAskProject();
  },
  get request() {
    return m.integrationsAskRequest();
  },
  get reason() {
    return m.integrationsAskReason();
  },
  addOrChange: (path: string) => m.integrationsAskAddOrChange({ path }),
  remove: (path: string) => m.integrationsAskRemove({ path }),
  get changeProject() {
    return m.integrationsAskChangeProject();
  },
  get removeProject() {
    return m.integrationsAskRemoveProject();
  },
  get whole() {
    return m.integrationsAskWhole();
  },
  /** Each yes's reach, beside its label. */
  get onceLine() {
    return m.integrationsAskOnceLine();
  },
  get taskChanges() {
    return m.integrationsAskTaskChanges();
  },
  get taskRemovals() {
    return m.integrationsAskTaskRemovals();
  },
  get taskProject() {
    return m.integrationsAskTaskProject();
  },
  get taskExact() {
    return m.integrationsAskTaskExact();
  },
  get taskWhole() {
    return m.integrationsAskTaskWhole();
  },
  /** A scope that names its own place, in the English words the crew is also told. */
  taskFor: (covers: string) => m.integrationsAskTaskFor({ covers }),
  get alwaysLine() {
    return m.integrationsAskAlwaysLine();
  },
  /** Always allow where it keeps one place (INF-7339 piece 2), and its reach beside the task's. */
  get alwaysHere() {
    return m.integrationsAskAlwaysHere();
  },
  get alwaysHereLine() {
    return m.integrationsAskAlwaysHereLine();
  },
  /** Its reach on the first mate's or a panel's card, which has no task line to point at. */
  alwaysPlaceLine: (place: string) => m.integrationsAskAlwaysPlaceLine({ place }),
  /** What a task yes leaves asking. */
  get stillRemovals() {
    return m.integrationsAskStillRemovals();
  },
  get stillChanges() {
    return m.integrationsAskStillChanges();
  },
  get stillElse() {
    return m.integrationsAskStillElse();
  },
  /** What Screen approval requests adds to those lines while it is on (INF-7339 piece 6). */
  get stillScreened() {
    return m.integrationsAskStillScreened();
  },
};

/**
 * A yes's place in the reader's language: a forge's adds and changes in one
 * project by the project's name, any other by the scope's English words, as
 * the task's line names them.
 */
export function placeWords(scope: {
  words: string;
  forge?: { size: string; project?: string };
}): string {
  const forge = scope.forge;
  if (forge?.project && forge.size === "changes")
    return m.integrationsPlaceChanges({ project: forge.project });
  if (forge?.project && forge.size === "removals")
    return m.integrationsPlaceRemovals({ project: forge.project });
  return INTEGRATION_ASK_WORDS.taskFor(scope.words);
}

/**
 * One approval card listing several asks of one task to one connection
 * (INF-2993 piece 2): its title. Its buttons keep the one-ask card's words;
 * the rows say which of them run.
 */
export function integrationApprovalsTitle(count: number, place: string): string {
  return `Allow ${count} actions on ${place}?`;
}

/**
 * The Allow box on each row of a card listing several asks, ticked as the
 * card comes (the captain's ruling: a selection reads positive), and what
 * the crewmate hears of one the captain unticked. Each row is a question of
 * its own, so a row that joins when the card is revised comes ticked rather
 * than taking the earlier reading of the boxes.
 */
export const ALLOW_FIELD = "inf-allow-";
/** What a ticked Allow box sends; an unticked one sends no value. */
export const ALLOW_VALUE = "allow";
export function allowFieldOf(askId: string): string {
  return `${ALLOW_FIELD}${askId}`;
}
/** The asks a click's reading of the boxes did not allow: rows read unticked. */
export function notAllowedAsks(
  answers: readonly { name: string; values: readonly string[] }[] | undefined,
): string[] {
  return (answers ?? [])
    .filter((answer) => answer.name.startsWith(ALLOW_FIELD) && answer.values.length === 0)
    .map((answer) => answer.name.slice(ALLOW_FIELD.length));
}
export const NOT_ALLOWED_WHY = "The captain did not allow this one.";

/** The values a row's question on an approval card offers, or undefined for any other question. */
function rowValuesOf(
  name: string,
  offerChoices: (askId: string) => readonly string[],
): readonly string[] | undefined {
  if (name.startsWith(ALLOW_FIELD)) return [ALLOW_VALUE];
  // The From now on box's prefix starts with the offer row's own, so it is read first.
  if (name.startsWith(BUILD_ROW_ALWAYS_FIELD)) return [BUILD_ROW_ALWAYS_VALUE];
  if (name.startsWith(BUILD_ROW_FIELD)) return offerChoices(name.slice(BUILD_ROW_FIELD.length));
  return undefined;
}

/**
 * The rows of an approval card whose answer a click carries reads as no
 * choice the card offers: an Allow box sends its one value or none, an offer
 * row at most one of the choices its offer declares (`offerChoices`, none for
 * a row the card does not list), its From now on box its one value or none.
 * The click is refused before any row is taken (`CardActions.act`), since
 * `notAllowedAsks` reads only an empty box as unticked and `buildRowChoiceOf`
 * an unknown pick as the choice the row comes picked with, so such an answer
 * would run a write or file a task the captain never ticked.
 */
export function unreadableRowAnswers(
  answers: readonly { name: string; values: readonly string[]; written?: string }[] | undefined,
  offerChoices: (askId: string) => readonly string[],
): string[] {
  return (answers ?? [])
    .filter((answer) => {
      const offered = rowValuesOf(answer.name, offerChoices);
      return (
        offered !== undefined &&
        (answer.written !== undefined ||
          answer.values.length > 1 ||
          answer.values.some((value) => !offered.includes(value)))
      );
    })
    .map((answer) => answer.name);
}

/** The words on a row of that card: its box, and its state either way. */
export const ASK_ROW_WORDS = {
  allow: "Allow",
  /** The tally under the rows: "2 of 3 ticked to run on your click". */
  of: " of ",
  ticked: " ticked to run on your click",
  joined: "Joined while this card waited",
} as const;

/**
 * The card for rows a crewmate asked ahead (INF-7339 piece 3,
 * docs/integrations.md "Asking ahead"): one ticked line per row, and a yes
 * kept for the task, never a call run.
 */
export const AHEAD_CARD_WORDS = {
  title: (place: string) => m.integrationsAheadTitle({ place }),
  get needs() {
    return m.integrationsAheadNeeds();
  },
  get note() {
    return m.integrationsAheadNote();
  },
  get example() {
    return m.integrationsAheadExample();
  },
  exact: (path: string) => m.integrationsAheadExact({ path }),
  get allow() {
    return m.integrationsAheadAllow();
  },
};

/**
 * What each button does on a card listing several asks (INF-2993 piece 2),
 * given what the rest of the task would cover, already escaped for HTML.
 */
export function integrationApprovalsButtonLines(
  covers: string | undefined,
  here = false,
): readonly {
  choice: IntegrationApprovalChoice;
  words: string;
}[] {
  return [
    { choice: "once", words: "The ticked rows run once. Unticked rows never run." },
    ...(covers === undefined
      ? []
      : [
          {
            choice: "task" as const,
            words: `The same, and later calls for ${covers} run without asking until the task closes.`,
          },
        ]),
    {
      choice: "always",
      words: here
        ? m.integrationsAsksAlwaysHereLine()
        : "The same, and these actions run without asking until you change it in Settings, replace the connection, or the action changes.",
    },
    { choice: "deny", words: "Nothing runs." },
  ];
}

/**
 * The host's title and journeys name the same approval card. A label that
 * already ends with its place ("Change something on GitHub") names it once.
 */
export function integrationApprovalTitle(label: string, place: string): string {
  return label.toLowerCase().endsWith(` on ${place.toLowerCase()}`)
    ? `Allow ${label}?`
    : `Allow ${label} on ${place}?`;
}
