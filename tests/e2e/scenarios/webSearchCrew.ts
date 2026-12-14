import type { Scenario } from "../mockProvider";
import { requestToolNames, sinceLastUser } from "../providerRequest";

/**
 * A crewmate that searches the web (docs/web-search.md): a commission whose
 * title carries WEB_SEARCH_CREW_MARKER searches twice with `web_search`
 * when it has the tool, then reports both answers; without the tool it
 * reports that it had none. The journey reads the answers from its report.
 */
export const WEB_SEARCH_CREW_MARKER = "find the showInactive docs";
export const WEB_SEARCH_QUERIES = ["electron showInactive", "electron showInactive focus"];
export const WEB_SEARCH_NO_TOOL_REPORT = "I had no web_search tool.";

export const webSearchCrew: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream || !body.includes(WEB_SEARCH_CREW_MARKER)) return undefined;
    const { user, results } = sinceLastUser(body);
    if (!user.includes(WEB_SEARCH_CREW_MARKER)) return { text: "Nothing new to do." };
    if (!requestToolNames(body).includes("web_search")) {
      if (results.length) return { text: "Reported." };
      return {
        calls: [
          { name: "report", args: { text: WEB_SEARCH_NO_TOOL_REPORT, summary: "No search tool." } },
        ],
      };
    }
    const query = WEB_SEARCH_QUERIES[results.length];
    if (query !== undefined) return { calls: [{ name: "web_search", args: { query } }] };
    if (results.length === WEB_SEARCH_QUERIES.length)
      return {
        calls: [
          {
            name: "report",
            args: { text: results.join("\n---\n"), summary: "Searched twice." },
          },
        ],
      };
    return { text: "Reported." };
  };
