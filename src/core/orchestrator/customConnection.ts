import { parseAccountKey } from "../placed/accountKeys";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewCore } from "./crewCore";

/**
 * Whether a resumed task's custom connection is gone where the task runs:
 * here once this Mac no longer lists its binding; on a computer that runs
 * work only for a binding that computer names (a move clears it first),
 * once it said what it holds, so a computer not yet heard from since a
 * restart never reads as disconnected.
 */
export async function customConnectionGone(
  core: Pick<CrewCore, "options" | "facts">,
  record: Pick<TaskRecord, "id" | "accountId">,
): Promise<boolean> {
  const machine = core.facts.machineOf(record.id);
  const accounts = core.options.accounts;
  if (machine === LOCAL_MACHINE_ID)
    return !record.accountId || !accounts?.labelOf(record.accountId, null);
  const key = core.options.machines?.accountOf(machine, record.id);
  const bound = key ? parseAccountKey(key)?.accountId : undefined;
  if (bound === undefined) return false;
  const heard = await core.options.machines?.signInsOf(machine).catch(() => null);
  return heard != null && !accounts?.labelOf(bound, machine);
}
