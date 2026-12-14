import type { FmUsage } from "@shared/events";
import type { BackendId } from "@shared/providers";
import {
  isSearchService,
  listedRows,
  rowAllowed,
  type SearchService,
  type ServedWebSearch,
  searchOrder,
  servedWebSearch,
  WEB_SEARCH_SOURCE_NAMES,
  type WebSearchChoice,
  type WebSearchPlanRow,
  type WebSearchRow,
} from "@shared/webSearch";
import { type WebSource, webSearchAnswer } from "../pi/codexSearch";

/**
 * The app's routed `web_search` (docs/web-search.md): each search reads the
 * Web search list as it stands at the call and tries its rows in
 * `searchOrder`, the crewmate's own provider's row first when it is on. A row
 * that is off is never asked. It runs on the crewmate's own computer, on that
 * computer's accounts; the switches are always the home's, read there at
 * the home and asked of it from a computer that runs work.
 */

/** Who searches: the crewmate's task, and its own provider's row, account and model when it has one. */
export type WebSearchCaller = {
  taskId: string;
  own?: WebSearchPlanRow;
  accountId?: string;
  model?: { provider: string; id: string };
};

/** What one row's search came to. */
export type RowSearchOutcome = {
  searched: boolean;
  sources: WebSource[];
  failure?: string;
  /** The row's service said it is limited for now (Exa Free's rate limit, a service's quota). */
  limited?: true;
  /** The added service refused the person's key. */
  refused?: true;
  /** What the search spent, on the account it ran on. */
  usage?: FmUsage;
  accountId?: string;
  model?: { provider: string; id: string };
};

/** One row's search; absent where this computer cannot serve that row. */
export type RowSearch = (
  caller: WebSearchCaller,
  query: string,
  signal?: AbortSignal,
) => Promise<RowSearchOutcome>;

export type WebSearchServiceOptions = {
  /**
   * The home's saved choice, read at the start of each search and again
   * before each row is asked (`SettingsStore.getWebSearch`, or
   * `inf:work:web-search-choice` from a computer that runs work).
   */
  choice(): WebSearchChoice | Promise<WebSearchChoice>;
  /** Whether a plan row has an account connected on this computer. */
  connected(row: WebSearchPlanRow): boolean;
  rows: Partial<Record<WebSearchRow, RowSearch>>;
  /** Books a search's usage on the account it ran on (docs/usage.md). */
  recordUsage(input: {
    taskId: string;
    accountId?: string;
    model?: { provider: string; id: string };
    usage: FmUsage;
  }): void;
  now?: () => number;
};

export type WebSearchAnswer = { text: string; isError: boolean; source?: WebSearchRow };

export class WebSearchService {
  constructor(private readonly options: WebSearchServiceOptions) {}

  /** Whether this computer can send a row's searches now: it has the row, and a plan row has an account. */
  protected serves = (row: Exclude<WebSearchRow, "exa">) =>
    this.options.rows[row] !== undefined && (isSearchService(row) || this.options.connected(row));

  /** The rows this search would try, in order, read at the call. */
  async order(caller: Pick<WebSearchCaller, "own">): Promise<WebSearchRow[]> {
    return searchOrder(await this.options.choice(), this.serves, caller.own).filter(
      (row) => this.options.rows[row] !== undefined,
    );
  }

  /** One search: never throws; the answer says which row answered, or why none did. */
  async search(
    caller: WebSearchCaller,
    query: string,
    signal?: AbortSignal,
  ): Promise<WebSearchAnswer> {
    const asked = JSON.stringify(query.replace(/\s+/g, " ").trim());
    const order = await this.order(caller);
    if (order.length === 0)
      return {
        // i18n-exempt: served to a crewmate model
        text: `web_search ${asked} sent nothing: every source in Settings > Intelligence > Web search is off or not connected. Use addresses you know, and say in your report what you could not find.`,
        isError: true,
      };
    const misses: string[] = [];
    let empty: WebSearchRow | undefined;
    for (const row of order) {
      // Each row is read again before it is asked, so a switch turned off or a
      // service removed mid-search stops the rest.
      const now = await this.options.choice();
      if (!rowAllowed(now, row) || !listedRows(now).includes(row)) continue;
      const search = this.options.rows[row];
      if (!search) continue;
      const outcome = await search(caller, query, signal);
      if (outcome.usage)
        this.options.recordUsage({
          taskId: caller.taskId,
          ...(outcome.accountId ? { accountId: outcome.accountId } : {}),
          ...(outcome.model ? { model: outcome.model } : {}),
          usage: outcome.usage,
        });
      const name = WEB_SEARCH_SOURCE_NAMES[row];
      if (outcome.sources.length > 0)
        return {
          ...webSearchAnswer(
            query,
            { searched: outcome.searched, sources: outcome.sources },
            (this.options.now ?? Date.now)(),
            name,
          ),
          source: row,
        };
      if (signal?.aborted) break;
      // i18n-exempt: served to a crewmate model
      if (outcome.limited) misses.push(`${name} is limited for now`);
      // i18n-exempt: served to a crewmate model
      else if (outcome.refused) misses.push(`${name} refused the key in Settings`);
      else if (outcome.failure) misses.push(`${name} failed (${oneLine(outcome.failure)})`);
      else if (outcome.searched) empty ??= row;
      // i18n-exempt: served to a crewmate model
      else misses.push(`${name} answered without searching`);
    }
    if (empty)
      return {
        // i18n-exempt: served to a crewmate model
        text: `web_search ${asked} with ${WEB_SEARCH_SOURCE_NAMES[empty]} found no pages. Try other words.`,
        isError: false,
        source: empty,
      };
    return {
      // i18n-exempt: served to a crewmate model
      text: `web_search ${asked} found nothing: ${misses.join("; ") || "the search was stopped"}. Try again in a while, or use addresses you know; never open a browser to search.`,
      isError: true,
    };
  }
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * The home's own routed search, for its own crewmates, and what it serves
 * a crewmate session as it opens, here or on another computer: there each
 * search runs beside the crewmate, which asks the home only the choice.
 */
export class HomeWebSearch extends WebSearchService {
  constructor(
    private readonly home: Omit<WebSearchServiceOptions, "choice"> & {
      choice(): WebSearchChoice;
      /** The model each plan row searches with where the crewmate does not own it. */
      models(): Partial<Record<WebSearchPlanRow, { provider: string; id: string }>>;
      /**
       * The same for a task on a computer that runs work, from that
       * computer's own sign-ins (`homeWebSearch`).
       */
      modelsThere?(
        deviceId: string,
        taskId: string,
      ): Promise<Partial<Record<WebSearchPlanRow, { provider: string; id: string }>>>;
    },
  ) {
    super(home);
  }

  /**
   * What a crewmate session opening now is served (`servedWebSearch`). On
   * another computer that computer's own accounts serve the plan rows, and a
   * row with none there is skipped at the search.
   */
  served(
    providerId: string | undefined,
    backend: BackendId,
    here = true,
    /** On another computer: whether it asks the home to search with an added service (`web-search-services.md`). */
    servicesThere = false,
  ): ServedWebSearch {
    return servedWebSearch(
      this.home.choice(),
      here ? this.serves : (row) => !isSearchService(row) || (servicesThere && this.serves(row)),
      providerId,
      backend,
    );
  }

  /**
   * A search a computer that runs work asks the home to send with an added
   * service (`inf:work:web-search-service`), since only the home keeps its
   * key: sent only while the service is added and its switch is on now.
   */
  async searchService(
    taskId: string,
    service: SearchService,
    query: string,
    signal?: AbortSignal,
  ): Promise<RowSearchOutcome> {
    const choice = this.home.choice();
    const search = this.home.rows[service];
    if (!search || !choice.added?.includes(service) || choice[service] === false)
      // i18n-exempt: served to a crewmate model
      return { searched: false, sources: [], failure: "it is off in Settings" };
    return search({ taskId }, query, signal);
  }

  /** Whether a row's switch is on now: a Claude crewmate's own WebSearch asks it before each search. */
  allowed(row: WebSearchRow): boolean {
    return this.home.choice()[row] !== false;
  }

  /**
   * What a computer that runs work is answered before each search and each
   * row (`inf:work:web-search-choice`) for a task there: the list as it
   * stands, and each plan row's model as that computer's sign-ins serve it.
   */
  async answer(
    deviceId: string,
    taskId: string,
  ): Promise<{
    choice: WebSearchChoice;
    models: Partial<Record<WebSearchPlanRow, { provider: string; id: string }>>;
  }> {
    const models = this.home.modelsThere
      ? await this.home.modelsThere(deviceId, taskId)
      : this.home.models();
    return { choice: this.home.choice(), models };
  }

  /** A search a computer that runs work ran, booked here on the account it ran on there. */
  book(input: Parameters<WebSearchServiceOptions["recordUsage"]>[0]): void {
    this.home.recordUsage(input);
  }
}
