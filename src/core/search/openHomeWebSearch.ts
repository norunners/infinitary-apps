import type { SettingsStore } from "../storage/settingsStore";
import { exaFreeUrl } from "./exaSearch";
import { type HomeWebSearchOptions, homeWebSearch } from "./homeWebSearch";
import { keyedServiceUrl } from "./keyedSearch";
import { type SearchKeys, type SearchKeysDeps, searchKeys } from "./searchKeys";
import type { HomeWebSearch } from "./webSearchService";

/**
 * The home's web search beside `services.ts`, so that file stays under the
 * size line: the services the person adds with their own keys, kept in
 * Secrets, and the app's routed search from the Web search list
 * (docs/web-search.md).
 */
export function openHomeWebSearch(
  options: Omit<HomeWebSearchOptions, "choice" | "exaUrl" | "services" | "fetch"> & {
    keys: SearchKeysDeps["keys"];
    settings: SearchKeysDeps["settings"] & Pick<SettingsStore, "getWebSearch">;
    packaged: boolean;
  },
): { webSearchKeys: SearchKeys; webSearch: HomeWebSearch } {
  const { keys, settings, packaged, ...search } = options;
  const webSearchKeys = searchKeys({
    keys,
    settings,
    urls: {
      brave: keyedServiceUrl("brave", packaged),
      "exa-key": keyedServiceUrl("exa-key", packaged),
    },
  });
  const webSearch = homeWebSearch({
    ...search,
    services: webSearchKeys,
    choice: () => settings.getWebSearch(),
    exaUrl: exaFreeUrl(packaged),
  });
  return { webSearchKeys, webSearch };
}
