import { type DeviceView, deviceLabel, wordedDeviceLabel } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { UPDATE_SAVE_LIMIT_MS } from "@shared/workUpdate";
import { QUIT_SETTLE_MS } from "../orchestrator/crewRuntime";
import type { ComputersOptions, DeviceUpdateEvent } from "./computersOptions";

/** How saving a computer's crew's work before its update ended (`save`): `later` when Update later let it go. */
export type WorkSave = "saved" | "later";

/**
 * Nothing there was replaced once its crew's work was saved: Update later
 * let it go, or it already ran this Mac's version (`caught-up`).
 */
export class UpdateLetGo extends Error {
  constructor(readonly why: "later" | "caught-up") {
    // i18n-exempt: an internal signal the update route catches, never shown; its feed line is the catalog's.
    super("The update was let go before anything was replaced.");
    this.name = "UpdateLetGo";
  }
}

export type WorkSavesHost = Pick<ComputersOptions, "pauseTasks" | "now" | "schedule"> & {
  emitUpdate?: ((event: DeviceUpdateEvent) => void) | undefined;
  /** Runs `run` once after `ms`, answering how to cancel it, when the options give no schedule. */
  timer: (ms: number, run: () => void) => () => void;
  /** The list changed. */
  changed: () => void;
  /** Whether the computer's save is for a restart, whose minute is not the limit its row names. */
  restarting: (deviceId: string) => boolean;
  /** Whether the computer is being updated from this Mac now. */
  updating: (deviceId: string) => boolean;
};

/**
 * Each computer's crew's work saved before its update (docs/devices.md,
 * "Saving work before an update"), with Update later while it saves. Kept
 * only in memory.
 */
export class ComputerWorkSaves {
  /**
   * Computers whose crew's work is being saved before their update, each
   * with Update later's control, the tasks it waits for and when its limit passes.
   */
  private readonly saving = new Map<
    string,
    { controller: AbortController; tasks: string[]; until: number }
  >();

  constructor(private readonly host: WorkSavesHost) {}

  /**
   * Its crew's work is saved before anything there stops: once the
   * computer's own save says what it waits for, its row says Saving work,
   * naming those tasks and when the limit passes, and offers Update later.
   * One whose turns are cut instead says nothing of it. `later` once Update
   * later let the update go first. A save that could not finish - the
   * computer went out of reach and did not come back - is `lost`'s refusal.
   *
   * This computer counts the limit from the save's start, whatever version
   * the computer runs, even when it never hears its stop: past an update's
   * (`UPDATE_SAVE_LIMIT_MS`) it cuts each turn still running there through
   * `cut`, waits for them as a quit does (`QUIT_SETTLE_MS`), and is saved;
   * past a restart's (`RESTART_SAVE_MS`) it goes on. Once `caughtUp` reads
   * true the computer runs this Mac's version: it is saved.
   */
  async save(
    device: DeviceView,
    lost?: () => never,
    how: {
      limitMs?: number;
      atLimit?: "go-on" | "cut";
      caughtUp?: () => boolean;
    } = {},
  ): Promise<WorkSave> {
    const pause = this.host.pauseTasks;
    if (!pause) return "saved";
    const limitMs = how.limitMs ?? UPDATE_SAVE_LIMIT_MS;
    const own = {
      controller: new AbortController(),
      tasks: [] as string[],
      until: this.host.now() + limitMs,
    };
    const cutting = new AbortController();
    const schedule = this.host.schedule ?? this.host.timer;
    let open = true;
    let stopLimit = () => {};
    const limit = new Promise<"timed-out">((resolve) => {
      stopLimit = schedule(limitMs, () => {
        // A restart goes on as it is; an update cuts what still runs there.
        if (how.atLimit === "go-on") own.controller.abort();
        else cutting.abort();
        resolve("timed-out");
      });
    });
    try {
      const saving = pause(device.id, {
        ...(how.caughtUp ? { caughtUp: how.caughtUp } : {}),
        signal: own.controller.signal,
        waiting: (tasks) => {
          if (!open || own.controller.signal.aborted || cutting.signal.aborted) return;
          own.tasks = tasks;
          this.saving.set(device.id, own);
          this.host.changed();
        },
        cut: cutting.signal,
      });
      const outcome = await Promise.race([saving, limit]);
      if (outcome === "saved") return "saved";
      if (outcome === "withdrawn") return "later";
      if (how.atLimit === "go-on") {
        saving.catch(() => {});
        return "saved";
      }
      // The cut turns end within a quit's settle time; one whose end never
      // comes back from there is read as the pause once the update is over.
      let stopSettle = () => {};
      const settled = new Promise<"saved">((resolve) => {
        stopSettle = schedule(QUIT_SETTLE_MS, () => resolve("saved"));
      });
      try {
        const after = await Promise.race([saving, settled]);
        if (after === "withdrawn") return "later";
        return "saved";
      } finally {
        stopSettle();
        saving.catch(() => {});
        own.controller.abort();
      }
    } catch (caught) {
      console.warn(`[devices] could not save the work on ${deviceLabel(device)}:`, caught);
      if (how.caughtUp?.()) return "saved";
      if (lost) return lost();
      throw caught;
    } finally {
      stopLimit();
      open = false;
      if (this.saving.get(device.id) === own) {
        this.saving.delete(device.id);
        this.host.changed();
      }
    }
  }

  /**
   * Update later: lets a computer's update go while its crew's work is
   * being saved, so nothing there is replaced and its work carries on.
   * False when none is being saved.
   */
  later(deviceId: string): boolean {
    const saving = this.saving.get(deviceId);
    if (!saving) return false;
    saving.controller.abort();
    this.saving.delete(deviceId);
    this.host.changed();
    return true;
  }

  /** Update later let the update go before anything there stopped: the feed says so, once. */
  sayLetGo(device: DeviceView): void {
    this.host.emitUpdate?.({
      type: "device_update",
      deviceId: device.id,
      name: deviceLabel(device),
      stage: "done",
      text: m.devicesUpdateLetGo({ device: wordedDeviceLabel(device) }),
      tone: "info",
    });
    this.host.changed();
  }

  /**
   * What the crew's work is doing around the computer's update, for its row:
   * saving before it, naming the tasks it waits for, or resuming after it
   * until each turn it stopped has started again.
   */
  workOf(
    deviceId: string,
    resuming: ReadonlyMap<string, readonly string[]>,
  ): Pick<DeviceView, "updateWork"> {
    const saving = this.saving.get(deviceId);
    if (saving)
      return {
        updateWork: {
          state: "saving",
          tasks: saving.tasks,
          ...(this.host.restarting(deviceId) ? {} : { until: saving.until }),
        },
      };
    if (this.host.updating(deviceId)) return {};
    const tasks = resuming.get(deviceId) ?? [];
    return tasks.length > 0 ? { updateWork: { state: "resuming", tasks: [...tasks] } } : {};
  }
}
