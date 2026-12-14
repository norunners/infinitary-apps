import { HomeKeyMismatchError, PairRefusedError } from "@core/devices/dial";
import type { JoinOutcome } from "@shared/devices";

export type JoinRefusal = Exclude<JoinOutcome, { ok: true }>["refused"];

/** A claim's refusal as the window hears it: a malformed request is one it cannot mend. */
export function heard<T>(claimed: T | { ok: false; refused: JoinRefusal | "malformed" }):
  | T
  | {
      ok: false;
      refused: JoinRefusal;
    } {
  if (typeof claimed === "object" && claimed !== null && "refused" in claimed)
    return {
      ok: false,
      refused: claimed.refused === "malformed" ? "other" : claimed.refused,
    };
  return claimed;
}

export function joinRefusal(error: unknown): JoinRefusal {
  if (error instanceof HomeKeyMismatchError) return "not-that-mac";
  if (error instanceof PairRefusedError) {
    switch (error.refused) {
      case "used":
      case "expired":
      case "unknown":
      case "kind":
        return error.refused;
      default:
        return "other";
    }
  }
  return "unreachable";
}
