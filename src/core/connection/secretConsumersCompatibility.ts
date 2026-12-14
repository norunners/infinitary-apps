import type { SecretConsumer, SecretsView } from "@shared/secrets";
import { type ContractChangeName, contractChange, listsChange } from "./contractChanges";
import { WEB_SEARCH_SERVICES } from "./webSearchServicesCompatibility";

/** A native decision model's key kept in Secrets (`decision-model-keys.md`). */
export const DECISION_MODEL_KEYS = contractChange("decision-model-keys");

/**
 * Each Secrets `consumer` a later change added, by that change. A view from
 * before it reads `consumer` as a closed set, so one such entry would leave
 * its whole Secrets page unreadable there.
 */
const LATER_CONSUMERS: readonly (readonly [SecretConsumer, ContractChangeName])[] = [
  ["web-search", WEB_SEARCH_SERVICES],
  ["decision-models", DECISION_MODEL_KEYS],
];

const SECRETS_VIEWS = new Set(["inf:secrets:view", "inf:secrets:entry", "inf:secrets:action"]);

/**
 * A Secrets answer as a view reads it: each entry whose consumer came with a
 * change the view does not list goes without its `consumer`, which that view
 * shows as a key kept for a sign-in (`usage-connection.md`).
 */
export function secretConsumersFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (!SECRETS_VIEWS.has(channel) || !value || typeof value !== "object") return value;
  const unread = new Set(
    LATER_CONSUMERS.filter(([, change]) => !listsChange(changes, change)).map(
      ([consumer]) => consumer,
    ),
  );
  const view = value as SecretsView;
  if (unread.size === 0 || !Array.isArray(view.entries)) return value;
  return {
    ...view,
    entries: view.entries.map((entry) => {
      if (!entry.consumer || !unread.has(entry.consumer)) return entry;
      const { consumer: _consumer, unnamed: _unnamed, ...rest } = entry;
      return rest;
    }),
  };
}
