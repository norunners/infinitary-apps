import type { FmEvent } from "@shared/events";
import type { ManagedPolicy } from "@shared/managedPolicy";
import type { BackendId } from "@shared/providers";
import type { UsageWorkKind } from "@shared/usage";
import type { ProcessGone } from "../host";
import type { AppPaths } from "../paths";
import type { AppDatabase } from "../storage/db";
import { type HomeUsageFacts, homeUsage } from "../storage/homeUsage";
import { FIRSTMATE_USAGE_TASK_ID } from "../storage/usageStore";
import { createOrgTelemetry } from "./createOrgTelemetry";
import { usageReportRoutes } from "./usageConnection";

/**
 * The home's usage report and the organization's errors, heartbeat and kept
 * batches (docs/usage-report.md), as `createServices` wires them. The owner
 * is made before the session factories it watches; the ledger, which also
 * names each task's kind of work, after them, through `usage`.
 */
export function homeOrgTelemetry<Task extends { key: string; accountId: string | null }>(home: {
  paths: AppPaths;
  host: {
    app: { version: string };
    processesGone?: (hear: (gone: ProcessGone) => void) => void;
  };
  policy: { current(): ManagedPolicy; subscribe(heard: () => void): () => void };
  runNote: { endedUnexpectedly: boolean };
  tasks: { get(taskId: string): Task | undefined };
  standIns: { managedClaudeSettings?: string };
  /** The harness an account is served through (`AccountVault.backendIdOf`). */
  backendOf?: (accountId: string) => BackendId | undefined;
}) {
  const { tasks } = home;
  let workKindOf: (taskId: string) => UsageWorkKind | null = () => null;
  const { telemetry, company } = createOrgTelemetry({
    dataDir: home.paths.userData,
    version: home.host.app.version,
    computer: "home",
    policy: () => home.policy.current(),
    lastRunEndedUnexpectedly: home.runNote.endedUnexpectedly,
    roleOf: (owner) =>
      owner === FIRSTMATE_USAGE_TASK_ID ? "firstmate" : tasks.get(owner) ? "crewmate" : "other",
    workKindOf: (owner) => workKindOf(owner),
    taskKeyOf: (owner) => tasks.get(owner)?.key ?? null,
    // A task whose session no factory here opened, such as one on a
    // computer that runs work, is named by the account its record holds.
    harnessOf: (owner) => {
      const account = tasks.get(owner)?.accountId;
      return account ? home.backendOf?.(account) : undefined;
    },
    managedSettings: home.standIns.managedClaudeSettings,
  });
  home.host.processesGone?.((gone) => telemetry.processGone(gone));
  return {
    telemetry,
    /**
     * The usage ledger, reporting to the company setup and the person's
     * connection and keeping the managed setup's batches; the owner hears
     * every broadcast event beside the report and starts here.
     */
    usage(
      db: AppDatabase,
      transcriptOf: (task: Task) => { path: string | null },
      events: { attachUsageReport(hear: (event: FmEvent) => void): void },
      facts: Pick<HomeUsageFacts, "appLimit" | "projectLimit" | "records">,
    ) {
      const usageRoutes = usageReportRoutes(
        home.paths,
        (id) => tasks.get(id),
        transcriptOf,
        company,
        // The report leaves from this computer, the one that keeps the ledger, so its own policy decides.
        {
          locked: () => home.policy.current().effective.disableUsageConnection,
          subscribe: (heard) => home.policy.subscribe(heard),
        },
      );
      const usage = homeUsage(db, {
        ...facts,
        isTask: (taskId) => tasks.get(taskId) !== undefined,
        hearEvents: (hear) =>
          events.attachUsageReport((event) => {
            hear(event);
            telemetry.heard(event);
          }),
        keepReport: (signal, body) => telemetry.keep(signal, body),
        ...usageRoutes.facts,
      });
      workKindOf = (taskId) => usage.usageStore.workKind(taskId);
      void telemetry.start();
      return { ...usage, usageRoutes };
    },
  };
}
