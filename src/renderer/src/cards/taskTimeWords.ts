import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { TaskTimeLane } from "@shared/taskTime";

/** A lane's name on the Timeline tab (the design skill's TaskRecord, "The Timeline tab"). */
export function laneWords(lane: TaskTimeLane): string {
  switch (lane) {
    case "working":
      return m.taskTimeLaneWorking();
    case "checks":
      return m.taskTimeLaneChecks();
    case "review":
      return m.taskTimeLaneReview();
    case "waiting-on-you":
      return m.taskTimeLaneWaitingOnYou();
    case "waiting-in-line":
      return m.taskTimeLaneWaitingInLine();
    case "merging":
      return m.taskTimeLaneMerging();
    case "nothing-recorded":
      return m.taskTimeLaneNothingRecorded();
  }
}

/**
 * A length of time in whole minutes, rounded down: `0m`, `under 1m`, `35m`,
 * `3h 12m`, `2d 4h`. A lane's total and a stretch read the same way.
 */
export function timeWords(ms: number): string {
  if (ms <= 0) return m.taskTimeMinutes({ minutes: formatNumber(0) });
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return m.taskTimeUnderMinute();
  if (minutes < 60) return m.taskTimeMinutes({ minutes: formatNumber(minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return m.taskTimeHoursMinutes({
      hours: formatNumber(hours),
      minutes: formatNumber(minutes % 60),
    });
  return m.taskTimeDaysHours({
    days: formatNumber(Math.floor(hours / 24)),
    hours: formatNumber(hours % 24),
  });
}
