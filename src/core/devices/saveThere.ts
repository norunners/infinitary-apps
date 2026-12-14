import { workOrders } from "@shared/work";
import { UPDATE_RETURN_MS, WORK_RELEASE_ORDER, WORK_SAVE_ORDER } from "@shared/workUpdate";
import { WORK_UPDATE_SAVE_PAST_LET_GO, WORK_UPDATE_SAVING } from "../connection/cardCompatibility";
import { DeviceOutOfReachError } from "../connection/connection";
import { listsChange } from "../connection/contractChanges";
import type { CrewUpdates, SaveThere } from "../orchestrator/crewUpdates";
import type { WorkDevices } from "../placed/workDevices";
import type { ComputersOptions } from "./computersOptions";

type SaveLink = Pick<WorkDevices, "ask" | "inReach" | "onWorkDevice" | "version">;

/**
 * How long a save waits before asking again a computer that still reads in
 * reach after its connection refused the ask: that connection is closing,
 * and its close is heard on a later turn.
 */
const ASK_AGAIN_MS = 100;

/**
 * A computer's crew pauses for its update and carries on after (docs/helper.md,
 * "Updated by its home"); one that saves its own work stops each turn there
 * where nothing is lost ("Saving its work before an update").
 */
export function pauseTasksFor(
  work: SaveLink,
  updates: Pick<CrewUpdates, "pauseForUpdate">,
): NonNullable<ComputersOptions["pauseTasks"]> {
  return (deviceId, { caughtUp, ...pause }) => {
    const there = saveThereFor(work, deviceId, undefined, caughtUp);
    return updates.pauseForUpdate(deviceId, {
      ...pause,
      ...(there ? { there } : {}),
      ...(caughtUp ? { caughtUp } : {}),
    });
  };
}

/**
 * The save a computer that runs work does itself before its home updates it
 * (docs/helper.md, "Saving its work before an update"), when it is in reach
 * and lists `work-update-saving`; undefined for any other, whose turns its
 * home cuts instead. Once `caughtUp` reads true for the connection a drop
 * brought back, the update it saved for is not needed, and the save ends there.
 */
export function saveThereFor(
  work: SaveLink,
  deviceId: string,
  returnMs = UPDATE_RETURN_MS,
  caughtUp?: () => boolean,
): SaveThere | undefined {
  if (!work.inReach(deviceId) || !listsChange(work.version(deviceId)?.changes, WORK_UPDATE_SAVING))
    return undefined;
  const answer = (raw: unknown) => workOrders[WORK_SAVE_ORDER].response.parse(raw);
  return {
    // An older computer's save may wait on events it let go of (INF-11578).
    ...(listsChange(work.version(deviceId)?.changes, WORK_UPDATE_SAVE_PAST_LET_GO)
      ? {}
      : { mayWaitPastTurns: true }),
    // A drop while it saves is waited out for as long as an update has to
    // come back, and the same save asked again there: it joins the first,
    // which went on there meanwhile.
    save: async (signal) => {
      for (;;) {
        signal.throwIfAborted();
        try {
          return answer(await abortable(work.ask(deviceId, WORK_SAVE_ORDER, []), signal));
        } catch (caught) {
          if (!(caught instanceof DeviceOutOfReachError)) throw caught;
          await back(work, deviceId, signal, returnMs);
          if (caughtUp?.()) return { stopped: [] };
        }
      }
    },
    release: async () => {
      try {
        return workOrders[WORK_RELEASE_ORDER].response.parse(
          await work.ask(deviceId, WORK_RELEASE_ORDER, []),
        );
      } catch {
        // Out of reach, or updated since: it lets the save go by itself.
        return undefined;
      }
    },
  };
}

/**
 * Asks a computer's save there again while its update's copy moves, so its
 * wait for the update starts over (`WORK_SAVE_ORDER`: a second ask joins the
 * first). Nothing is asked of one that does not save its own work, and an
 * ask that fails leaves it to let the save go by itself.
 */
export function askSaveAgain(work: SaveLink, deviceId: string): void {
  if (!work.inReach(deviceId) || !listsChange(work.version(deviceId)?.changes, WORK_UPDATE_SAVING))
    return;
  void work.ask(deviceId, WORK_SAVE_ORDER, []).catch(() => undefined);
}

/**
 * Resolves once the computer is in reach again; rejects after `returnMs`, or
 * once `signal` aborts. One that still reads in reach is asked again after
 * `ASK_AGAIN_MS`, never at once, so the save never spins before its
 * connection's close is heard.
 */
function back(
  work: SaveLink,
  deviceId: string,
  signal: AbortSignal,
  returnMs: number,
): Promise<void> {
  const closing = work.inReach(deviceId);
  return new Promise((resolve, reject) => {
    const done = (settle: () => void) => {
      clearTimeout(timer);
      stop();
      signal.removeEventListener("abort", aborted);
      settle();
    };
    const aborted = () => done(() => reject(signal.reason));
    const timer = closing
      ? setTimeout(() => done(resolve), ASK_AGAIN_MS)
      : setTimeout(() => done(() => reject(new DeviceOutOfReachError())), returnMs);
    const stop = work.onWorkDevice((contact) => {
      if (contact.deviceId === deviceId && contact.contact === "in-reach") done(resolve);
    });
    signal.addEventListener("abort", aborted, { once: true });
  });
}

/** The ask, or the signal's reason once it aborts first; the order still runs there. */
function abortable<T>(asked: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    signal.addEventListener("abort", aborted, { once: true });
    asked.then(
      (value) => {
        signal.removeEventListener("abort", aborted);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", aborted);
        reject(error);
      },
    );
  });
}
