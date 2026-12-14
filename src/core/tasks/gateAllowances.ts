import { TaskService } from "./taskService";
import type { TaskWriter } from "./taskWriter";

/**
 * The captain's yes that lets one call the action gate stopped run once
 * (docs/action-gate.md, "The captain's yes"): a kept allowance whose `gate`
 * names that call's action key, used up by the call it lets through.
 */
export class GateAllowances {
  constructor(private readonly writer: TaskWriter) {}

  /** The card of the task's unused yes naming `key`, while the task is open, or undefined. */
  find(id: string, key: string): string | undefined {
    const record = this.writer.store.get(id);
    if (!record || TaskService.isClosed(record)) return undefined;
    return record.delivery?.captainAllowances?.find(
      (entry) => entry.gate === key && entry.gateUsed === undefined,
    )?.card;
  }

  /**
   * Use up the yes on `card` for its stopped call, once: false when it is
   * gone, taken back or already used, so two calls never run on one yes.
   */
  spend(id: string, card: string, key: string): boolean {
    let used = false;
    this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record || TaskService.isClosed(record)) return;
      const kept = record.delivery?.captainAllowances ?? [];
      const entry = kept.find((each) => each.card === card);
      if (!entry || entry.gate !== key || entry.gateUsed !== undefined) return;
      used = true;
      this.writer.writeDeliveryRecords(id, {
        captainAllowances: kept.map((each) =>
          each === entry ? { ...each, gateUsed: this.writer.now() } : each,
        ),
      });
    })();
    return used;
  }
}
