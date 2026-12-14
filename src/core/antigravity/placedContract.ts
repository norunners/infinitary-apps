import * as m from "@shared/i18n/messages.generated";
import { PLACED_EVENTS_MAX_PER_REQUEST, type PlacedEventRecord } from "@shared/work";
import { contractChange } from "../connection/contractChanges";

export const ANTIGRAVITY_ON_COMPUTERS = contractChange("antigravity-on-computers");

type PendingEvents = {
  state: { kept: number };
  through: number;
  outbox: readonly PlacedEventRecord[];
};

function pending({ outbox, through, state }: PendingEvents): PlacedEventRecord[] {
  return outbox.filter((record) => record.seq > Math.max(through, state.kept));
}

/**
 * The next events to send, only those on disk here (`synced`). An older home
 * can keep the compatible prefix, but cannot acknowledge across a gap.
 */
export function eventsForHome(
  queue: PendingEvents & { synced: number },
  takesAntigravity: boolean,
): PlacedEventRecord[] {
  const batch = pending(queue)
    .filter((record) => record.seq <= queue.synced)
    .slice(0, PLACED_EVENTS_MAX_PER_REQUEST);
  if (takesAntigravity) return batch;
  const firstUnknown = batch.findIndex(comesFromAntigravity);
  return firstUnknown === -1 ? batch : batch.slice(0, firstUnknown);
}

function comesFromAntigravity({ event }: PlacedEventRecord): boolean {
  return event.type === "turn_ended" && event.state?.backend === "antigravity";
}

/** A save waits for every event, including the end it asks a running turn to send. */
export function checkAntigravitySave(
  held: Iterable<
    PendingEvents & { backend: string | null; state: { running?: unknown }; removed: boolean }
  >,
): void {
  for (const each of held) {
    if (each.removed) continue;
    if (
      (each.backend === "antigravity" && each.state.running) ||
      pending(each).some(comesFromAntigravity)
    ) {
      throw new Error(m.commandHomeUpdate());
    }
  }
}
