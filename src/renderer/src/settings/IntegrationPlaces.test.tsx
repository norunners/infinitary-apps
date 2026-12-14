import { formatDate } from "@shared/i18n/format";
import {
  settingsIntegrationsPlaceKept,
  settingsIntegrationsPlaceKeptAllowed,
  settingsIntegrationsPlaceKeptAsks,
  settingsIntegrationsRuleAsker,
} from "@shared/i18n/messages.generated";
import { INTEGRATION_RULE_WORDS, type IntegrationActionView } from "@shared/integrations";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActionPlaceKept } from "./IntegrationPlaces";

/**
 * INF-9048: Settings -> Integrations shows under an action that Gmail stopped
 * asking, and once the action is Always allowed it says sends go with no
 * question, since Gmail keeps the choice and Infinitary no longer asks.
 */

const SEND: IntegrationActionView = {
  name: "send_message",
  label: "Send a message",
  effect: "sends",
  enabled: true,
  rule: "ask",
};
const KEPT = { asker: "Gmail", label: "Always allow this tool", at: Date.UTC(2026, 11, 4, 17) };
const said = { asker: "Gmail", choice: "Always allow this tool", date: "" };

function text(action: IntegrationActionView, asker?: string): string {
  return renderToStaticMarkup(<ActionPlaceKept action={action} asker={asker} />)
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");
}

describe("the Always choice a place keeps, under its action in Settings", () => {
  it("says Gmail stopped asking and Infinitary still asks while the action is Asks you, and that sends go unasked once it is Always allowed", () => {
    const date = formatDate(KEPT.at, { dateStyle: "medium" });
    const asks = text({ ...SEND, placeKept: KEPT });
    expect(asks).toContain(settingsIntegrationsPlaceKept({ asker: "Gmail" }));
    expect(asks).toContain(settingsIntegrationsPlaceKeptAsks({ ...said, date }));

    const allowed = text({ ...SEND, rule: "allow", placeKept: KEPT });
    expect(allowed).toContain(
      settingsIntegrationsPlaceKeptAllowed({ ...said, date, rule: INTEGRATION_RULE_WORDS.allow }),
    );
    expect(allowed).not.toContain(settingsIntegrationsPlaceKeptAsks({ ...said, date }));
  });

  // INF-10361: on a connection whose place asks itself, Always allowed reads as that place
  // asking, so the line under a kept choice names the rule as Settings draws it.
  it("names the rule as Google asks on a connection where Google asks itself", () => {
    const date = formatDate(KEPT.at, { dateStyle: "medium" });
    const allowed = text({ ...SEND, rule: "allow", placeKept: KEPT }, "Google");
    expect(allowed).toContain(
      settingsIntegrationsPlaceKeptAllowed({
        ...said,
        date,
        rule: settingsIntegrationsRuleAsker({ asker: "Google" }),
      }),
    );
  });

  it("shows nothing under an action no place keeps a choice for", () => {
    expect(renderToStaticMarkup(<ActionPlaceKept action={SEND} />)).toBe("");
  });
});
