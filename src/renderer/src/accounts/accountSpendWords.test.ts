import { describe, expect, it } from "vitest";
import { spendParts } from "./accountSpendWords";

// INF-9941's plan, part 1: a pay-per-use row says this month's estimated
// spend, counts replies with no price or no token counts without reading them
// as free, and says when a model on the connection has no price.
describe("a pay-per-use row's month", () => {
  const row = { accountId: "a", cost: 12.4, records: 9, unpriced: 3, uncounted: 1 };

  it("says nothing was recorded for an account the ledger has no reply from", () => {
    expect(spendParts(undefined)).toEqual(["Nothing recorded this month"]);
  });

  it("gives the known estimate beside the replies it could not price", () => {
    expect(spendParts(row)).toEqual([
      "About $12.40 this month, estimated",
      "3 replies had no price",
      "1 reply reported no tokens",
    ]);
  });

  it("keeps a spend under one cent from reading as free", () => {
    expect(spendParts({ ...row, cost: 0.0042, unpriced: 0, uncounted: 0 })).toEqual([
      "About $0.0042 this month, estimated",
    ]);
    expect(spendParts({ ...row, cost: 0, unpriced: 0, uncounted: 0 })).toEqual([
      "About $0.00 this month, estimated",
    ]);
  });

  it("gives no estimate, never zero, when no reply had a price", () => {
    expect(spendParts({ ...row, cost: null, unpriced: 8 })).toEqual([
      "No estimate this month",
      "8 replies had no price",
      "1 reply reported no tokens",
    ]);
  });

  it("names one model with no price, and counts several", () => {
    expect(spendParts(undefined, ["Local model"]).at(-1)).toBe("Local model has no price");
    expect(spendParts(undefined, ["One", "Two"]).at(-1)).toBe("2 models have no price");
  });
});
