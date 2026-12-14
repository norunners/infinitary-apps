import type { IntegrationAnswer, IntegrationCaller } from "./binding";
import type { IntegrationRow } from "./connectionNames";
import type { IntegrationsServiceOptions } from "./serviceTypes";

/**
 * Saves a delivered file into the calling task's hand-over folder and
 * answers what the caller reads in its place: its name, type, size and
 * path, never its bytes. The file goes when its kind's words do
 * (`SavedOutsideData`), or with the task's folder at its close.
 */
export async function saveDeliveredFile(
  options: Pick<IntegrationsServiceOptions, "files" | "reads" | "now">,
  row: IntegrationRow,
  caller: IntegrationCaller,
  file: NonNullable<IntegrationAnswer["file"]>,
): Promise<string> {
  const files = options.files;
  if (caller.kind !== "task" || !files) throw new Error("only a task's crewmate can save a file.");
  const saved = await files.save(caller.taskId, file.name, file.bytes);
  const label = row.connection.fence ?? row.binding.fence;
  if (label && !row.connection.fence)
    options.reads?.saved?.(caller.taskId, saved.file, label, (options.now ?? Date.now)());
  return JSON.stringify({
    name: file.name,
    ...(file.type ? { type: file.type } : {}),
    size: file.bytes.length,
    path: saved.path,
  });
}
