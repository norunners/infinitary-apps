import type { QuotaSnapshotView } from "@shared/quota";
import type { LimitRefusal } from "@shared/signIns";
import type { Computer } from "../computers/computers";
import type { CustomTokenConnection } from "./readerless";

/**
 * One computer's accounts as the first mate's allowance line reads them,
 * the home's own and each computer that runs work's alike (`allowanceLine`).
 */
export type AllowanceAt = {
  /** After an account's subject, naming the computer it is on: "on Mac mini"; absent for the home. */
  where?: string;
  allowance: QuotaSnapshotView | null | undefined;
  /** Each account refused for its limit while that computer's run lasts (`OwnAllowance.refusedForLimit`). */
  limitRefused: readonly LimitRefusal[];
  /** Its enabled custom connections with a token command and no allowance reader (`readerlessOf`). */
  readerless: readonly CustomTokenConnection[];
};

/**
 * What each computer that runs work last said of its accounts, read through
 * the computer port (`Computer.signIns.now`), for the first mate's
 * allowance line: one that has said nothing since the home started is left
 * out.
 */
export function allowanceOfComputers(
  computers: readonly Pick<Computer, "place" | "signIns">[],
): AllowanceAt[] {
  return computers.flatMap((computer) => {
    const now = computer.signIns.now();
    if (!now) return [];
    return [
      {
        ...(computer.place ? { where: computer.place.where } : {}),
        allowance: now.allowance,
        limitRefused: now.limitRefused ?? [],
        readerless: now.readerless ?? [],
      },
    ];
  });
}
