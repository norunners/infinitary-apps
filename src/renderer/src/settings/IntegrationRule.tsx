import * as m from "@shared/i18n/messages.generated";
import {
  INTEGRATION_RULE_WORDS,
  type IntegrationActionView,
  type IntegrationView,
} from "@shared/integrations";
import { Button } from "../design";

/**
 * An action's rule as Settings draws it: where the connection's place asks
 * itself (`IntegrationView.asker`, docs/integrations.md "The rules"), Always
 * allowed reads as that place asking, such as Google asks.
 */
export function ruleWords(rule: IntegrationActionView["rule"], asker?: string): string {
  return asker && rule === "allow"
    ? m.settingsIntegrationsRuleAsker({ asker })
    : INTEGRATION_RULE_WORDS[rule];
}

/** The line over such a connection's actions: Infinitary does not ask there, the place does. */
export function AskerLine({ integration }: { integration: IntegrationView }) {
  if (!integration.asker) return null;
  return (
    <p className="fm-integrations-asker-line" data-integration-asker-line={integration.id}>
      {m.settingsIntegrationsAskerLine({ asker: integration.asker })}
    </p>
  );
}

/** An action's rule button: a press moves it between Asks you and Always allowed. */
export function ActionRule({
  action,
  asker,
  onRule,
}: {
  action: IntegrationActionView;
  asker?: string;
  onRule: (name: string, allowed: boolean) => void;
}) {
  const words = ruleWords(action.rule, asker);
  return (
    <Button
      variant="ghost"
      size="sm"
      className="fm-forges-state fm-integration-rule"
      data-integration-rule={action.rule}
      aria-label={`${action.label}: ${words}`}
      off={!action.enabled}
      note={
        !action.enabled
          ? m.settingsIntegrationsRuleOff()
          : asker
            ? m.settingsIntegrationsRuleNoteAsker({ asker })
            : m.settingsIntegrationsRuleNote()
      }
      onClick={() => action.enabled && onRule(action.name, action.rule !== "allow")}
    >
      {words}
    </Button>
  );
}
