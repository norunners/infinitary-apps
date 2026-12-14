import { isBatchCheckName } from "@shared/batches";
import { failsAllowed, isRedCheckState } from "@shared/checkSnapshot";
import type { MergeWait, TaskDelivery } from "../storage/taskRecordTypes";
import { candidateHead, keptMergeRests } from "./mergeAuthorization";

/**
 * Where a task's standing kept merge stopped, in the host's own typed facts: the wait its
 * newest run stopped on, the version it stopped at, and, for a checks stop, the names of the
 * change's own checks the host's reading of that version found red. Never a crewmate's words:
 * on Dec 11 a crewmate's "every check at that version passed" hid one cancelled check that
 * kept its approved change out of every batch (INF-12323).
 */
export type KeptMergeStop = { on: MergeWait; head: string; red: string[] };

/** The task's front kept approval's stop, or undefined while none stands or it has not stopped. */
export function keptMergeStop(
  delivery: TaskDelivery | null | undefined,
): KeptMergeStop | undefined {
  const kept = delivery?.mergeAuthorization;
  if (kept?.status !== "standing" || !kept.waiting) return undefined;
  const { on } = kept.waiting;
  const head = kept.waiting.head ?? candidateHead(kept);
  const reading = delivery?.checks;
  const red =
    on === "checks" && reading?.headSha === head
      ? [
          ...new Set(
            reading.items
              .filter(
                (item) =>
                  isRedCheckState(item.state) &&
                  !failsAllowed(item) &&
                  !isBatchCheckName(item.name),
              )
              .map((item) => item.name),
          ),
        ]
      : [];
  return { on, head, red };
}

/**
 * The stop an idle nudge names: only a kept merge that stopped, never one waiting in a line
 * (`queue`, `host-queue`) or resting on checks still running clean (`keptMergeRests`), which
 * moves on its own. The ladder still nudges such a task once its builder has a newer version
 * or owes a send-back, and that nudge asks it to finish as before.
 */
export function stoppedKeptMerge(
  delivery: TaskDelivery | null | undefined,
): KeptMergeStop | undefined {
  const stop = keptMergeStop(delivery);
  if (!stop || stop.on === "queue" || stop.on === "host-queue") return undefined;
  return keptMergeRests(delivery) ? undefined : stop;
}
