import type { FmUsage } from "@shared/events";
import {
  ownSearchRow,
  SEARCH_SERVICES,
  type SearchService,
  type ServiceSearchOutcome,
  WEB_SEARCH_PLAN_PROVIDERS,
  type WebSearchChoice,
  type WebSearchPlanRow,
} from "@shared/webSearch";
import type { PlacedSpec } from "@shared/work";
import { webSearchRows } from "../search/webSearchRows";
import { type RowSearch, type WebSearchCaller, WebSearchService } from "../search/webSearchService";
import type { SessionBinding, SessionFactory } from "../session/session";

/**
 * The routed `web_search` of a crewmate on this computer, run here beside it
 * on this computer's own accounts (docs/web-search.md): the home answers only
 * the Web search list as it stands, and the model each plan row searches
 * with, before the search and before each row; a plan row with no account
 * here is skipped; a service the person added is sent by the home, which
 * alone keeps its key; what a search spent is booked at the home.
 */

/** The home's answer to `inf:work:web-search-choice`. */
export type HomeSearchChoice = {
  choice: WebSearchChoice;
  models: Partial<Record<WebSearchPlanRow, { provider: string; id: string }>>;
};

/** Every row off: what a search reads when the home cannot be asked, so it sends nothing. */
const NOTHING_ON: WebSearchChoice = { codex: false, claude: false, exa: false };

export type BesideWebSearchOptions = {
  sessions: Partial<Record<"pi" | "claude", SessionFactory>>;
  /** A binding resolved with this computer's own sign-ins (`bindHere`). */
  bind: (binding: PlacedSpec["binding"], model?: PlacedSpec["model"]) => Promise<SessionBinding>;
  /** This computer's own accounts of a provider. */
  accounts: (providerId: string) => Promise<readonly { id: string; enabled: boolean }[]>;
  /** The Claude login with no account (`CLAUDE_LOGIN_HERE`), which no search runs on. */
  claudeLoginHere: string;
  exaUrl: string;
  home: {
    choice: () => Promise<HomeSearchChoice>;
    book: (input: {
      accountId?: string;
      model?: { provider: string; id: string };
      usage: FmUsage;
    }) => Promise<void>;
    /** One search the home sends with an added service (`inf:work:web-search-service`). */
    service: (service: SearchService, query: string) => Promise<ServiceSearchOutcome>;
  };
  log: (line: string) => void;
  fetch?: typeof fetch;
};

export function besideWebSearch(
  options: BesideWebSearchOptions,
  caller: WebSearchCaller,
  /** The task's project, for this computer's accounts' Use on; null for none. */
  project: string | null | undefined,
): (input: { query: string }, signal?: AbortSignal) => Promise<string> {
  return async (input, signal) => {
    let models: HomeSearchChoice["models"] = {};
    const choice = async (): Promise<WebSearchChoice> => {
      try {
        const answer = await options.home.choice();
        models = answer.models;
        return answer.choice;
      } catch (error) {
        // i18n-exempt: a line in this computer's own log, read in English like its others
        options.log(`the Web search list could not be read: ${messageOf(error)}`);
        return NOTHING_ON;
      }
    };
    const here = new Map<WebSearchPlanRow, boolean>();
    for (const row of ["codex", "claude"] as const)
      here.set(
        row,
        (await options.accounts(WEB_SEARCH_PLAN_PROVIDERS[row]).catch(() => [])).some(
          (account) => account.enabled,
        ),
      );
    const asked =
      (which: SearchService): RowSearch =>
      async (_caller, query) => {
        try {
          return await options.home.service(which, query);
        } catch (error) {
          // i18n-exempt: a line in this computer's own log, read in English like its others
          options.log(`a web search with an added service could not be asked: ${messageOf(error)}`);
          // i18n-exempt: served to a crewmate model
          return {
            searched: false,
            sources: [],
            failure: "the first mate's computer did not answer",
          };
        }
      };
    const service = new WebSearchService({
      choice,
      connected: (row) => here.get(row) === true,
      rows: {
        ...Object.fromEntries(SEARCH_SERVICES.map((which) => [which, asked(which)])),
        ...webSearchRows({
          sessions: options.sessions,
          bind: async (asking, row) => {
            const binding = await options.bind({
              backend: row === "claude" ? "claude" : "pi",
              provider: WEB_SEARCH_PLAN_PROVIDERS[row],
              ...(asking.own === row && asking.accountId ? { accountId: asking.accountId } : {}),
              ...(project !== undefined ? { project } : {}),
            });
            return binding.accountId === options.claudeLoginHere ? undefined : binding;
          },
          modelOf: (row) => models[row],
          exaUrl: options.exaUrl,
          ...(options.fetch ? { fetch: options.fetch } : {}),
        }),
      },
      recordUsage: ({ taskId: _task, ...spent }) => {
        void options.home.book(spent).catch((error: unknown) =>
          // i18n-exempt: a line in this computer's own log, read in English like its others
          options.log(`a web search's usage could not be booked: ${messageOf(error)}`),
        );
      },
    });
    return (await service.search(caller, input.query, signal)).text;
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** How a conversation on this computer asks its home one of its search requests. */
type AskHome = (
  channel:
    | "inf:work:web-search-choice"
    | "inf:work:web-search-usage"
    | "inf:work:web-search-service",
  args: Record<string, unknown>,
) => Promise<unknown>;

/**
 * What a conversation opening here is bound for web search: the routed
 * `web_search` run here, when this computer runs searches, and the gate on
 * its own provider's search as the home's spec asks (`providerSearch`).
 */
export function conversationWebSearch(input: {
  here: Pick<BesideWebSearchOptions, "accounts" | "claudeLoginHere" | "exaUrl"> | undefined;
  sessions: BesideWebSearchOptions["sessions"];
  bind: BesideWebSearchOptions["bind"];
  ask: AskHome;
  log: (line: string) => void;
  taskId: string;
  binding: SessionBinding;
  model: PlacedSpec["model"];
  project: string | null | undefined;
  providerSearch: PlacedSpec["providerSearch"];
}): {
  onWebSearch?: (input: { query: string }, signal?: AbortSignal) => Promise<string>;
  providerSearch?: false | (() => Promise<boolean>);
} {
  // The home's list, read before each search and each row run here and
  // before each of a Claude crewmate's own searches (`web-search-list.md`).
  const choice = async (): Promise<HomeSearchChoice> =>
    (await input.ask("inf:work:web-search-choice", {})) as HomeSearchChoice;
  const own = ownSearchRow(input.model?.provider, input.binding.backend);
  const onWebSearch = input.here
    ? besideWebSearch(
        {
          ...input.here,
          sessions: input.sessions,
          bind: input.bind,
          home: {
            choice,
            book: async (spent) => {
              await input.ask("inf:work:web-search-usage", { ...spent });
            },
            service: async (which, query) =>
              (await input.ask("inf:work:web-search-service", {
                service: which,
                query,
              })) as ServiceSearchOutcome,
          },
          log: input.log,
        },
        {
          taskId: input.taskId,
          ...(own ? { own } : {}),
          ...(input.binding.accountId ? { accountId: input.binding.accountId } : {}),
          ...(input.model ? { model: input.model } : {}),
        },
        input.project,
      )
    : undefined;
  // The routed `web_search` serves it instead, or the home's list says before
  // each of Claude's searches whether its row is still on; an unanswered ask
  // sends nothing (`web-search-list.md`).
  const providerSearch =
    input.providerSearch === false || (input.providerSearch === "ask" && !own)
      ? (false as const)
      : input.providerSearch === "ask" && own
        ? async () => {
            try {
              return (await choice()).choice[own] !== false;
            } catch (error) {
              // i18n-exempt: a line in this computer's own log, read in English like its others
              input.log(`web search switch could not be read: ${messageOf(error)}`);
              return false;
            }
          }
        : undefined;
  return {
    ...(onWebSearch ? { onWebSearch } : {}),
    ...(providerSearch !== undefined ? { providerSearch } : {}),
  };
}
