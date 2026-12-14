import { formatServedLocalTime } from "../prompts/timeZone";
import type { TaskRecord } from "../storage/taskRecords";

/**
 * A time the first mate set on a task, in the words its own reads serve
 * (#1162): an unstarted task's `start_after` `at_time`, or a started task's
 * `update_task` `hold`, in the captain's time zone with the reason it was
 * given. The screens' queue line names only when the wait began, so without
 * these words the first mate could not check the time it set against the
 * time it meant. A crewmate's check-back is its own timed wait, which
 * `crew_status` names as `checkBack`, and a wait for an outside event has no
 * time, so neither is one.
 */
export function servedHoldWords(
  record: Pick<TaskRecord, "status" | "gate" | "delivery">,
  zone?: string,
): string | undefined {
  const gate = record.gate;
  if (gate?.kind !== "at-time" || gate.until === undefined) return undefined;
  if (record.status !== "open" && record.status !== "active") return undefined;
  if (record.status === "active" && record.delivery?.checkBack?.until === gate.until)
    return undefined;
  const reason = gate.reason?.trim();
  // i18n-exempt: served only to the first mate's and crewmates' models, which read English
  return `${record.status === "open" ? "starts" : "held until"} ${formatServedLocalTime(gate.until, zone)}${reason ? `: ${reason}` : ""}`;
}
