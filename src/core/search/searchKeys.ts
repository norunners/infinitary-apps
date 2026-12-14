import { randomUUID } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import type { SecretConsumer } from "@shared/secrets";
import {
  isSearchService,
  type SearchService,
  WEB_SEARCH_SOURCE_NAMES,
  type WebSearchAddProblem,
} from "@shared/webSearch";
import type { IntegrationKeys } from "../integrations/secrets";
import type { SecretBroker } from "../secrets/brokers";
import { canonical, sha256 } from "../secrets/custody";
import type { SettingsStore } from "../storage/settingsStore";
import { type KeyedOutcome, keyedSearch } from "./keyedSearch";

/** The broker every search with a person's key goes through (docs/secrets.md, "App sign-ins"). */
export const WEB_SEARCH_BROKER = "web-search";

/** The Secrets owner of the services' keys, which Settings → Secrets names. */
const WEB_SEARCH_CONSUMER = "web-search" satisfies SecretConsumer;

export type SearchKeysDeps = {
  keys: IntegrationKeys;
  settings: Pick<
    SettingsStore,
    | "getWebSearchKeys"
    | "readWebSearchKeys"
    | "addWebSearchService"
    | "removeWebSearchService"
    | "markWebSearchKey"
  >;
  /** Where each service is asked (`keyedServiceUrl`). */
  urls: Record<SearchService, string>;
  fetch?: typeof fetch;
};

export type SearchKeys = {
  /** Whether this run keeps Secrets at all, so a key can be added. */
  canKeep(): boolean;
  /** Keeps the key in Secrets and adds the service after the others. */
  add(
    service: SearchService,
    key: string,
  ): Promise<{ added: true } | { added: false; problem: WebSearchAddProblem }>;
  /** Removes the service and forgets its key. */
  remove(service: SearchService): Promise<void>;
  /** One search on an added service with its key; never throws. */
  search(service: SearchService, query: string, signal?: AbortSignal): Promise<KeyedOutcome>;
};

/**
 * The keys of the search services a person adds (docs/web-search.md,
 * "Services you add"): each kept in Secrets as a hidden entry of the
 * `web-search` consumer, which the crew's catalog never lists, and spent
 * only through this broker, which sends it to that service's own address
 * alone. Adding the service with its key is the person's consent to that
 * use, as signing in is to a sign-in's, so a search asks nothing; Secrets'
 * Use history lists the newest ones and counts older ones by day
 * (docs/secrets.md, "History"). The settings keep only the reference.
 */
export function searchKeys(deps: SearchKeysDeps): SearchKeys {
  deps.keys.registerBroker(searchBroker(deps));
  return {
    canKeep: () => deps.keys.shown(),
    async add(service, key) {
      const value = key.trim();
      if (!value) return { added: false, problem: "empty" };
      if (!deps.keys.shown()) return { added: false, problem: "no-secrets" };
      const ref = await deps.keys.keepHidden({
        label: m.settingsWebSearchKeyLabel({ service: WEB_SEARCH_SOURCE_NAMES[service] }),
        value: Buffer.from(value, "utf8"),
        consumer: WEB_SEARCH_CONSUMER,
      });
      if (!ref) return { added: false, problem: "secrets-locked" };
      let replaced: string | undefined;
      try {
        replaced = deps.settings.addWebSearchService(service, ref);
      } catch (caught) {
        await deps.keys.forgetHidden(ref).catch(() => false);
        throw caught;
      }
      if (replaced) await deps.keys.forgetHidden(replaced).catch(() => false);
      return { added: true };
    },
    async remove(service) {
      const ref = deps.settings.removeWebSearchService(service);
      // A forget refused now leaves the entry unnamed: Secrets forgets it when it next opens.
      if (ref) await deps.keys.forgetHidden(ref).catch(() => false);
    },
    async search(service, query, signal) {
      const ref = deps.settings.getWebSearchKeys().find((each) => each.service === service)?.ref;
      // i18n-exempt: served to a crewmate model
      if (!ref) return { searched: false, sources: [], failure: "it is not added" };
      const used = await deps.keys.use({
        id: randomUUID(),
        reason: m.settingsWebSearchUseReason({ service: WEB_SEARCH_SOURCE_NAMES[service] }),
        broker: WEB_SEARCH_BROKER,
        input: { service, query },
      });
      if (signal?.aborted) return { searched: false, sources: [] };
      if (used.state !== "completed" || !isOutcome(used.result))
        // i18n-exempt: served to a crewmate model
        return { searched: false, sources: [], failure: "its key could not be read from Secrets" };
      const outcome = used.result;
      // Only an answer about the key changes the row: a limit or a failure says nothing of it.
      if (outcome.refused) deps.settings.markWebSearchKey(service, ref, true);
      else if (outcome.searched) deps.settings.markWebSearchKey(service, ref, false);
      return outcome;
    },
  };
}

function isOutcome(value: unknown): value is KeyedOutcome {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as KeyedOutcome).searched === "boolean" &&
    Array.isArray((value as KeyedOutcome).sources)
  );
}

/**
 * One search with an added service's key, its value applied inside Secrets.
 * It binds the service and the query; the journal keeps only their digest.
 */
function searchBroker(deps: SearchKeysDeps): SecretBroker {
  return {
    id: WEB_SEARCH_BROKER,
    signIn: true,
    keeps: {
      consumer: WEB_SEARCH_CONSUMER,
      named: () => deps.settings.readWebSearchKeys()?.map((each) => each.ref),
    },
    async prepare(input) {
      const asked = input && typeof input === "object" && !Array.isArray(input) ? input : undefined;
      const service = asked?.service;
      const query = asked?.query;
      if (typeof service !== "string" || typeof query !== "string" || !query.trim())
        return undefined;
      if (!isSearchService(service as never)) return undefined;
      const which = service as SearchService;
      const ref = deps.settings.getWebSearchKeys().find((each) => each.service === which)?.ref;
      if (!ref) return undefined;
      const url = deps.urls[which];
      const name = WEB_SEARCH_SOURCE_NAMES[which];
      return {
        facts: {
          broker: WEB_SEARCH_BROKER,
          label: m.settingsWebSearchHeading(),
          destination: new URL(url).origin,
          operation: m.settingsWebSearchUseOperation({ service: name }),
          inputDigest: sha256(canonical({ service: which, query })),
          read: true,
          result: m.settingsWebSearchUseResult(),
          secrets: { key: ref },
        },
        async run(values) {
          const key = values.key;
          // i18n-exempt: never shown; the broker turns a failed run into its own outcome.
          if (!key) throw new Error("Credential unavailable.");
          return keyedSearch(
            which,
            { url, query, key: key.toString("utf8") },
            deps.fetch ? { fetch: deps.fetch } : {},
          );
        },
      };
    },
  };
}
