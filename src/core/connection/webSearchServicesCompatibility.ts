import { isSearchService, type WebSearchView } from "@shared/webSearch";
import { contractChange, listsChange } from "./contractChanges";

/**
 * Search services a person adds with their own key (`web-search-services.md`).
 * A view from before the change reads the Web search list's row ids as a
 * closed set, so one added service would leave its Web search list unreadable
 * there; its key's Secrets entry is `secretConsumersFor`'s.
 */
export const WEB_SEARCH_SERVICES = contractChange("web-search-services");

const WEB_SEARCH_VIEWS = new Set(["inf:settings:web-search:get", "inf:settings:web-search:set"]);

/**
 * An answer as a view without the change reads it: the Web search list
 * without the added services' rows or what may be added.
 */
export function webSearchServicesFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (listsChange(changes, WEB_SEARCH_SERVICES) || !value || typeof value !== "object")
    return value;
  if (!WEB_SEARCH_VIEWS.has(channel)) return value;
  const view = value as WebSearchView;
  if (!Array.isArray(view.rows)) return value;
  const { addable: _addable, ...rest } = view;
  return { ...rest, rows: view.rows.filter((row) => !isSearchService(row.id)) };
}
