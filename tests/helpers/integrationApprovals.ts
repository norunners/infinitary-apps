import type { IntegrationsService } from "../../src/core/integrations";

/** INF-950: transport tests explicitly start with the captain's reads already allowed. */
export function allowIntegrationReads(service: IntegrationsService): void {
  for (const row of service.view().integrations)
    for (const action of row.actions)
      if (action.effect === "reads") service.setRule(row.id, action.name, true, row.runsRevision);
}

/**
 * The person sets every change of a connection whose place asks itself
 * (Google) to Asks you, as Settings' rule button does, so a test of the
 * approval card's flow meets it; such changes otherwise start at the place
 * asking alone (docs/integrations.md, "The rules").
 */
export function askChanges(service: IntegrationsService): void {
  for (const row of service.view().integrations)
    if (row.asker)
      for (const action of row.actions)
        if (action.effect === "changes")
          service.setRule(row.id, action.name, false, row.runsRevision);
}
