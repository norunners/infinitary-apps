import type { TaskDetail } from "../../src/shared/tasks";

/**
 * A task's detail as the read's own clock leaves it: an open task's `time`
 * ends at the moment of each read (docs/task-record.md, "Where a task's time
 * went"), so a stretch reaching that end reads as running, and each lane's
 * total, which its stretches already give, is left out. Two reads of an open
 * task that nothing changed between compare equal this way.
 */
export function withoutReadClock(detail: TaskDetail) {
  const { time, ...rest } = detail;
  if (!time) return rest;
  const end = (to: number) => (time.open && to === time.to ? "running" : to);
  return {
    ...rest,
    time: {
      from: time.from,
      to: end(time.to),
      open: time.open,
      lanes: time.lanes.map(({ lane, spans }) => ({
        lane,
        spans: spans.map((span) => ({ from: span.from, to: end(span.to) })),
      })),
    },
  };
}
