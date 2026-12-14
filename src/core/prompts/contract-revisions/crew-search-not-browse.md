# Crew search, not browse

An outside request reported a crewmate with no search tool that opened its task's browser to search the web, met a search engine's check for people, and stalled.
The captain approved INF-10079's plan, whose first part this is: a crewmate finds pages with its provider's search tool, reads them from its shell, and opens the task's browser only to use a page.

Each provider's catalog entry now carries a typed fact naming its crewmate session's search (`ProviderCatalogEntry.crewSearch`, `src/shared/providers.ts`): Claude's client's `WebSearch`, which ToolSearch loads by name, Antigravity's program's `search_web`, and none for every Pi provider until a later part sets one.

The one served home of the new rule is `crewmateSearchLine` in `src/core/pi/piResources.ts`, built from that fact and served to every crewmate but an unsafe data reader, which has no web.
A crewmate with a search tool reads that it searches with it and reads the pages it finds from its shell; one with a search tool whose task has a browser also reads that it opens the browser only to use a page.
One with no search tool whose task has a browser still searches with a search engine there, since nothing else finds a page it does not know, and tries another search engine at a check for people; without a browser, or when no search engine answers, it uses addresses it knows and says in its report what it could not find.
The words name only tool names its own session's tool list holds, so they speak for every project.
This changes no first mate fixed context and adds about 45 tokens to a crewmate, about 70 when its task has a browser.

The browser's refusal of an action on a human check's control (`src/core/browser/pageActions.ts`), the home of what a crewmate does at a check, now names both ways on: on a search engine's page it asks no one and finds pages with its search tool, or with none with another search engine or from addresses it knows; on a page its task needs it asks the captain with `browser_handoff`, as before.
The line a crewmate reads on a human check's frame (`HUMAN_CHECK_WORDS`, `src/core/browser/outline.ts`) says the same before any action: on a search engine's page it searches another way instead.

## Served sentence ledger

- Added (crewmate prompt, with a search tool): To find pages on the web, search with your `<tool>` tool[, which ToolSearch loads by name], and read the pages it finds from your shell.
- Added (crewmate prompt, with none and no browser): You have no web search tool: to find pages on the web, use addresses you know, read them from your shell, and say in your report what you could not find.
- Added (crewmate prompt, with none and a browser): You have no web search tool: to find pages on the web, search with a search engine in this task's browser, and read the pages you find from your shell. When a search engine asks whether you are a person, try another search engine; when none answers, use addresses you know and say in your report what you could not find.
- Added (crewmate prompt, with a search tool and a browser): Open this task's browser only to use a page, such as signing in, clicking or filling a form, never to search or to read a page your shell can fetch.
- Altered (browser refusal): "... which only the captain answers: ask the captain on a card with emit_card browser_handoff." now reads "... which only the captain answers. On a search engine's page, ask no one: find pages with your web search tool instead, or, with none, with another search engine or from addresses you know. On a page your task needs, ask the captain on a card with emit_card browser_handoff."
- Altered (a human check's frame line): "a human check, which only the captain answers" now reads "a human check, which only the captain answers; on a search engine's page, search another way instead".

`node scripts/served-sentences.ts` lists no prompt sentence removed or altered.
