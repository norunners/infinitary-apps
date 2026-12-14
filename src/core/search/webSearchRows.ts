import { WEB_SEARCH_PLAN_PROVIDERS, type WebSearchPlanRow } from "@shared/webSearch";
import { runCodexSearch } from "../pi/codexSearch";
import { usageFromMessage } from "../pi/piEvents";
import { LOCAL_MACHINE_ID, type SessionBinding, type SessionFactory } from "../session/session";
import { runClaudeSearch } from "./claudeSearch";
import { exaSearch } from "./exaSearch";
import type { RowSearch, RowSearchOutcome, WebSearchCaller } from "./webSearchService";

/**
 * The Web search list's rows as one computer sends them (docs/web-search.md):
 * Codex on a Codex plan account through part 2's search session, Claude on a
 * Claude plan account through a one-shot WebSearch session, and Exa Free over
 * HTTP. The home and a computer that runs work each give their own accounts
 * and models; a crewmate's own row runs on its own account and model.
 */
export type WebSearchRowsOptions = {
  sessions: Partial<Record<"pi" | "claude", SessionFactory>>;
  /** The account a plan row searches on for this caller, bound; undefined when none here can. */
  bind(caller: WebSearchCaller, row: WebSearchPlanRow): Promise<SessionBinding | undefined>;
  /** The model a plan row searches with where the caller does not own it. */
  modelOf(row: WebSearchPlanRow): { provider: string; id: string } | undefined;
  /** Where Exa Free is asked (`exaFreeUrl`). */
  exaUrl: string;
  fetch?: typeof fetch;
};

// i18n-exempt: served to a crewmate model
const failed = (failure: string): RowSearchOutcome => ({ searched: false, sources: [], failure });

export function webSearchRows(
  options: WebSearchRowsOptions,
): Partial<Record<"codex" | "claude" | "exa", RowSearch>> {
  /** The bound account, or why the row cannot search; a bind's own words stay here. */
  const bound = async (
    caller: WebSearchCaller,
    row: WebSearchPlanRow,
  ): Promise<SessionBinding | string> => {
    try {
      const binding = await options.bind(caller, row);
      // i18n-exempt: served to a crewmate model
      return binding ?? `no ${row === "codex" ? "Codex" : "Claude"} account is free to search`;
    } catch {
      // i18n-exempt: served to a crewmate model
      return `the ${row === "codex" ? "Codex" : "Claude"} account did not bind`;
    }
  };
  const model = (caller: WebSearchCaller, row: WebSearchPlanRow) =>
    caller.own === row && caller.model?.provider === WEB_SEARCH_PLAN_PROVIDERS[row]
      ? caller.model
      : options.modelOf(row);
  const rows: Partial<Record<"codex" | "claude" | "exa", RowSearch>> = {
    exa: (_caller, query, signal) =>
      exaSearch(query, {
        url: options.exaUrl,
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(signal ? { signal } : {}),
      }),
  };
  const pi = options.sessions.pi;
  if (pi)
    rows.codex = async (caller, query, signal) => {
      const binding = await bound(caller, "codex");
      if (typeof binding === "string") return failed(binding);
      // i18n-exempt: served to a crewmate model
      if (binding.backend !== "pi") return failed("the Codex account did not bind");
      const searchModel = model(caller, "codex");
      // i18n-exempt: served to a crewmate model
      if (!searchModel) return failed("no Codex model is in use");
      const outcome = await runCodexSearch(
        {
          open: pi.open,
          runtime: binding.runtime,
          accountId: binding.accountId,
          machine: LOCAL_MACHINE_ID,
          owner: caller.taskId,
          model: searchModel,
          cwd: "/",
        },
        query,
        signal,
      );
      const usage = outcome.usage ? usageFromMessage({ usage: outcome.usage }) : undefined;
      const { usage: _usage, ...rest } = outcome;
      return {
        ...rest,
        ...(usage ? { usage } : {}),
        accountId: binding.accountId,
        model: searchModel,
      };
    };
  const claude = options.sessions.claude;
  if (claude)
    rows.claude = async (caller, query, signal) => {
      const binding = await bound(caller, "claude");
      if (typeof binding === "string") return failed(binding);
      // i18n-exempt: served to a crewmate model
      if (!binding.accountId) return failed("no Claude account is free to search");
      const searchModel = model(caller, "claude");
      const outcome = await runClaudeSearch(
        {
          open: claude.open,
          accountId: binding.accountId,
          ...(searchModel ? { model: searchModel } : {}),
          machine: LOCAL_MACHINE_ID,
          owner: caller.taskId,
          cwd: "/",
        },
        query,
        signal,
      );
      return {
        ...outcome,
        accountId: binding.accountId,
        ...(searchModel ? { model: searchModel } : {}),
      };
    };
  return rows;
}
