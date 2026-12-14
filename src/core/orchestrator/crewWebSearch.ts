import { ownSearchRow } from "@shared/webSearch";
import { contractChange } from "../connection/contractChanges";
import { LOCAL_MACHINE_ID, type SessionBinding } from "../session/session";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/** The routed `web_search` and the provider search switch, served there (`web-search-list.md`). */
const WEB_SEARCH_LIST = contractChange("web-search-list");
/** A computer that asks the home to search with a service the person added (`web-search-services.md`). */
const WEB_SEARCH_SERVICES = contractChange("web-search-services");

/**
 * The web search a crewmate session opening now is served, from the Web
 * search list as it stands (docs/web-search.md): its words, whether its
 * provider's own search stays, and the routed `web_search`, whose every call
 * reads the list again. Here the home runs it; on a computer that runs work
 * it runs there, beside the crewmate, which asks the home only the list
 * (`webSearchChoice`) and books what it spent here. An unsafe data reader,
 * and a computer without the change, keep what they had.
 */
export function crewWebSearch(
  options: Pick<CrewSupervisorOptions, "webSearch" | "machines">,
  taskId: string,
  crewmate: CrewmateSpec,
  binding: SessionBinding,
): Pick<
  CrewmateSpec,
  | "search"
  | "providerSearch"
  | "onWebSearch"
  | "webSearchChoice"
  | "onWebSearchUsage"
  | "onWebSearchService"
> {
  const service = options.webSearch;
  if (!service || crewmate.fenced) return {};
  const here = crewmate.machineId === LOCAL_MACHINE_ID;
  if (!here && !options.machines?.listsChange?.(crewmate.machineId, WEB_SEARCH_LIST)) return {};
  const model = crewmate.model;
  const servicesThere =
    !here && options.machines?.listsChange?.(crewmate.machineId, WEB_SEARCH_SERVICES) === true;
  const served = service.served(model?.provider, binding.backend, here, servicesThere);
  const own = ownSearchRow(model?.provider, binding.backend);
  const caller = {
    taskId,
    ...(own ? { own } : {}),
    ...(binding.accountId ? { accountId: binding.accountId } : {}),
    ...(model ? { model } : {}),
  };
  return {
    search: served.words,
    // Asked before each Claude WebSearch here; a computer that runs work reads
    // the row in the list it asks for (`inf:work:web-search-choice`).
    ...(!served.providerSearch
      ? { providerSearch: false as const }
      : own
        ? { providerSearch: () => service.allowed(own) }
        : {}),
    // Bound here so the session's tools name it; on a computer that runs
    // work the search it names is that computer's own.
    ...(served.routed
      ? {
          onWebSearch: async (input: { query: string }, signal?: AbortSignal) =>
            (await service.search(caller, input.query, signal)).text,
        }
      : {}),
    ...(!here && (served.routed || served.providerSearch)
      ? {
          webSearchChoice: () => service.answer(crewmate.machineId, taskId),
          onWebSearchUsage: (input) => service.book({ taskId, ...input }),
          ...(servicesThere
            ? {
                onWebSearchService: async (which, query) => {
                  const { searched, sources, limited, refused, failure } =
                    await service.searchService(taskId, which, query);
                  return {
                    searched,
                    sources,
                    ...(limited ? { limited } : {}),
                    ...(refused ? { refused } : {}),
                    ...(failure ? { failure } : {}),
                  };
                },
              }
            : {}),
        }
      : {}),
  };
}
