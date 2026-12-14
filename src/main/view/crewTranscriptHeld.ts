import { contractChange, listsChange } from "@core/connection/contractChanges";

/** A Crewmate tab read that names the revision its reader holds (`crewmate-transcript-held.md`). */
export const CREWMATE_TRANSCRIPT_HELD = contractChange("crewmate-transcript-held");

/**
 * A Crewmate tab read as a home can take it: one that does not list the change
 * refuses a second argument, so the read goes with the task alone and the home
 * answers the whole transcript, which the window's read drops as unchanged.
 */
export function crewTranscriptArgsFor(
  channel: string,
  rawArgs: unknown[],
  homeChanges: readonly string[] | null,
): unknown[] {
  if (channel !== "inf:tasks:crewmate" || rawArgs.length < 2) return rawArgs;
  return listsChange(homeChanges, CREWMATE_TRANSCRIPT_HELD) ? rawArgs : rawArgs.slice(0, 1);
}
