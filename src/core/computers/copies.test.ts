import { describe, expect, it } from "vitest";
import { DeviceOutOfReachError } from "../connection/connection";
import { type ComputerCopiesSide, retireCopy } from "./copies";

/**
 * Review finding (INF-11366's plan, part copy-shape): a save cut off by the
 * link says nothing about the copy, so the rule throws and the next contact
 * tries again; only a save the computer itself refused keeps the copy, which
 * the feed then names for the person to discard.
 */
function sideWhoseKeep(fails: Error): { side: ComputerCopiesSide; retired: string[] } {
  const retired: string[] = [];
  const side = {
    keep: async () => {
      throw fails;
    },
    take: async () => {},
    retire: async (taskId: string) => {
      retired.push(taskId);
    },
  } as unknown as ComputerCopiesSide;
  return { side, retired };
}

describe("the copy rule when the save fails", () => {
  it("throws for a save the link cut off, keeping nothing and removing nothing", async () => {
    const lost = new DeviceOutOfReachError("The connection to that computer went mid-request.");
    const { side, retired } = sideWhoseKeep(lost);

    await expect(retireCopy(side, "t-footer", { home: async () => "/home/repo" })).rejects.toBe(
      lost,
    );
    expect(retired).toEqual([]);
  });

  it("keeps the copy, with the computer's reason, for a save the computer refused", async () => {
    const { side, retired } = sideWhoseKeep(
      new Error("cannot lock ref 'refs/infinitary/kept/t-footer'"),
    );

    expect(await retireCopy(side, "t-footer", { home: async () => "/home/repo" })).toEqual({
      outcome: "kept",
      reason: "cannot lock ref 'refs/infinitary/kept/t-footer'",
    });
    expect(retired).toEqual([]);
  });
});
