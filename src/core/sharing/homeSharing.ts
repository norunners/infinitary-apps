import type { CoreEventSink } from "../events";
import type { HostCapabilities } from "../host";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import type { SettingsStore } from "../storage/settingsStore";
import type { TaskService } from "../tasks/taskService";
import { createAppTelemetry } from "../telemetry";
import { SharingService } from "./sharingService";

/** The home's sharing service, started once at boot (docs/sharing.md). */
export function startHomeSharing({
  host,
  settings,
  emit,
  tasks,
  policy,
}: {
  host: Pick<HostCapabilities, "app">;
  settings: SettingsStore;
  emit: CoreEventSink;
  tasks: Pick<TaskService, "decisionBacklog" | "decisionBacklogCount">;
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">;
}): SharingService {
  // The two switches (roadmap 1.4, docs/sharing.md): the wire is built here
  // from the build-time ids and handed to the sharing service, the one
  // caller of it. Diagnostics - the allowlisted events of
  // src/shared/diagnostics.ts with the anonymous install ID - is on by
  // default, goes once the person has been told, and stops with the switch.
  const appTelemetry = createAppTelemetry({ version: host.app.version });
  const sharing = new SharingService({
    settings,
    emit,
    raw: appTelemetry.client,
    telemetryConfig: appTelemetry.body,
    destination: appTelemetry.destination,
    decisions: {
      list: (since, limit) => tasks.decisionBacklog(since, limit),
      count: (since) => tasks.decisionBacklogCount(since),
    },
    // Diagnostics leave from this computer, so its own policy alone decides.
    diagnosticsLocked: () => policy.current().effective.disableDiagnostics,
  });
  policy.subscribe(() => sharing.policyChanged());
  // The launch event, and whatever an earlier run left unsent.
  sharing.start();
  return sharing;
}
