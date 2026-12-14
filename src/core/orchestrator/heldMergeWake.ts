import { HELD_MERGE_GUIDE } from "../prompts/heldMergeGuide";

export type HeldMergeFact = { issuer: "autonomy"; heldNote: string; head: string; checks?: "red" };

export function heldMergeWords(held: HeldMergeFact | undefined): string {
  if (!held) return "";
  // i18n-exempt: wake facts for the first mate, not the card's words
  return ` Autonomy approved ${held.head}, not the captain. Its story note ${held.heldNote} is held off the captain's stack.${held.checks === "red" ? " The recorded checks for that version are red." : ""} ${HELD_MERGE_GUIDE}`;
}
