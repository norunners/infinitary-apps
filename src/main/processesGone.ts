import type { ProcessGone } from "@core/host";
import type { App, Details, RenderProcessGoneDetails } from "electron";

/**
 * Hears every process of the app's own that ends: each window's, overlay's
 * and task browser's renderer (`render-process-gone`) and each utility, GPU
 * or other child process (`child-process-gone`), which Electron reports on
 * the app for every one of them, in the app and in the work mode alike.
 * Whether an end counts as a crash is the listener's rule
 * (`OrgTelemetry.processGone`).
 */
export function followProcessesGone(
  target: Pick<App, "on">,
  hear: (gone: ProcessGone) => void,
): void {
  const renderer = (_event: unknown, _contents: unknown, details: RenderProcessGoneDetails) =>
    hear({ type: "renderer", reason: details.reason, exitCode: details.exitCode });
  const child = (_event: unknown, details: Details) =>
    hear({
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      ...((details.name ?? details.serviceName)
        ? { name: details.name ?? details.serviceName }
        : {}),
    });
  target.on("render-process-gone", renderer);
  target.on("child-process-gone", child);
}
