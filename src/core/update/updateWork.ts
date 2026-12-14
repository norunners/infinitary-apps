import type { UpdateStatus, UpdateWork } from "@shared/update";
import { UPDATE_SAVE_LIMIT_MS } from "@shared/workUpdate";

/**
 * How a save for an update ended; `let-go` only from a first mate older
 * than the cut at the save's limit (`UPDATE_SAVE_LIMIT_MS`), whose own
 * limit let its update go, read as Update later.
 */
export type UpdateSaveEnd = "saved" | "withdrawn" | "let-go";

/**
 * What an update of this computer's own copy asks of the crew's work here
 * (docs/alpha.md, "Saving work before an update"); the core's crew answers
 * it (`CrewUpdates.saveForUpdate`). An app with no crew of its own, such
 * as one controlling another computer, has none and saves nothing.
 */
export type CrewWorkForUpdate = {
  /**
   * Stops every turn running here where nothing is lost, telling `waiting`
   * which tasks' running work it waits for; past the save's limit it cuts
   * each turn still running. `withdrawn` once `signal` aborts first.
   */
  save: (options: {
    signal: AbortSignal;
    waiting: (tasks: string[], until?: number) => void;
  }) => Promise<UpdateSaveEnd>;
  /**
   * The save's limit is counted where the work is, which says when it
   * passes through `waiting`: until then, no deadline is shown.
   */
  limitThere?: boolean;
  /** The copy was not replaced: the work it stopped carries on. */
  release: () => void;
  /** The tasks whose turn an update stopped that have not started again, by title. */
  resuming: () => string[];
};

export type UpdateSaving = {
  status: () => UpdateWork | undefined;
  /**
   * Saves the crew's work for the update; false when Update later let the
   * update go first. Past its limit the save cuts what still runs and is saved.
   */
  save: () => Promise<boolean>;
  /** Update later: lets the update go while work is being saved; false when none is. */
  later: () => boolean;
  /** The update did not replace the copy after its work was saved: the work carries on. */
  release: () => void;
};

export function createUpdateSaving(
  work: CrewWorkForUpdate | undefined,
  now: () => number = Date.now,
): UpdateSaving {
  let saving:
    | { controller: AbortController; tasks: string[]; until: number | undefined }
    | undefined;
  // Saved and not let go: the copy is being replaced, and nothing resumes yet.
  let saved = false;
  return {
    status: () => {
      if (saving)
        return {
          state: "saving",
          tasks: saving.tasks,
          ...(saving.until !== undefined ? { until: saving.until } : {}),
        };
      if (saved || !work) return undefined;
      const tasks = work.resuming();
      return tasks.length > 0 ? { state: "resuming", tasks } : undefined;
    },
    save: async () => {
      if (!work) return true;
      if (saving) return false;
      // The crew counts the same limit from this same moment (`CrewUpdates.saveForUpdate`).
      const own = {
        controller: new AbortController(),
        tasks: [] as string[],
        until: work.limitThere ? undefined : now() + UPDATE_SAVE_LIMIT_MS,
      };
      saving = own;
      try {
        const outcome = await work.save({
          signal: own.controller.signal,
          waiting: (tasks, until) => {
            own.tasks = tasks;
            if (work.limitThere) own.until = until;
          },
        });
        saved = outcome === "saved";
        return saved;
      } finally {
        if (saving === own) saving = undefined;
      }
    },
    later: () => {
      if (!saving) return false;
      saving.controller.abort();
      // Let go now: the status that answers Update later no longer saves.
      saving = undefined;
      return true;
    },
    release: () => {
      saved = false;
      work?.release();
    },
  };
}

export function withUpdateWork(status: UpdateStatus, saving: UpdateSaving): UpdateStatus {
  const work = saving.status();
  return { ...status, ...(work ? { work } : {}) };
}

/** The core's crew (`CrewUpdates`) as this computer's work for an update. */
export function crewWorkFor(updates: {
  saveForUpdate: CrewWorkForUpdate["save"];
  releaseUpdate: () => void;
  resumingAfterUpdate: () => string[];
}): CrewWorkForUpdate {
  return {
    save: (options) => updates.saveForUpdate(options),
    release: () => updates.releaseUpdate(),
    resuming: () => updates.resumingAfterUpdate(),
  };
}
