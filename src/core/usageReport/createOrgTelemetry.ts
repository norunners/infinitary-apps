import { companyUsageDestinations } from "./companyDestination";
import { OrgTelemetry, type OrgTelemetryOptions } from "./orgTelemetry";

/**
 * The organization's signals on one computer (docs/usage-report.md, "Errors,
 * the heartbeat and kept batches"), built by this one function on every
 * computer: the home's `homeOrgTelemetry` and the work mode's `startHelper`
 * both call it, with every option that carries a rule required.
 *
 * Each computer reads its own administrator's managed Claude Code setup and
 * sends its own errors and heartbeat there. The home also sends every
 * task's usage, so its company setup is the usage report's whole source,
 * the person's own setup included; a computer that runs work reads only
 * the managed setup, since the home alone keeps the usage ledger.
 */
export function createOrgTelemetry(
  options: Omit<OrgTelemetryOptions, "managed" | "refreshManaged"> & {
    /** A development stand-in for the managed tier's settings file (`standIns.managedClaudeSettings`). */
    managedSettings: string | undefined;
  },
): { telemetry: OrgTelemetry; company: ReturnType<typeof companyUsageDestinations> } {
  const { managedSettings, ...owner } = options;
  let telemetry: OrgTelemetry | undefined;
  const company = companyUsageDestinations({
    ...(managedSettings ? { managedSettings } : {}),
    // The ledger's usage is the home's to send (one record).
    ...(options.computer === "work" ? { managedOnly: true as const } : {}),
    keptRefusal: () => telemetry?.refusal(),
  });
  telemetry = new OrgTelemetry({
    ...owner,
    managed: () => company.managed(),
    refreshManaged: () => company.refresh(),
  });
  return { telemetry, company };
}
