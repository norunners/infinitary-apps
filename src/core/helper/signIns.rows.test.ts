import type { AccountView } from "@shared/accounts";
import { describe, expect, it } from "vitest";
import { rowsForHome } from "./signIns";

/**
 * A computer that runs work tells its home each Claude account's login and
 * each account's Use on only when the home lists the contract change that
 * reads it (`claude-login-on-account-rows`, `account-use-on`), so an older
 * home's stricter reader never meets a field it does not know. A plan's
 * kind is never sent (`account-use-on`).
 */

const SEAT: AccountView = {
  id: "seat",
  providerId: "anthropic-claude",
  kind: "subscription_oauth",
  label: "dev@example.com",
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: 1,
  claudeLogin: "terminal",
  useOn: ["proj_acme"],
};

describe("rowsForHome", () => {
  it("reports a Kiro sign-in only to a home that reads it", () => {
    const account = { ...SEAT, providerId: "kiro" };
    expect(rowsForHome([account], [])).toEqual([]);
    expect(rowsForHome([account], ["kiro-accounts"])).toMatchObject([{ providerId: "kiro" }]);
  });

  it("keeps the login and Use on for a home that lists both changes", () => {
    const [row] = rowsForHome([SEAT], ["claude-login-on-account-rows", "account-use-on"]);
    expect(row).toEqual(SEAT);
  });

  it("drops Use on for a home that lists only the login change", () => {
    const [row] = rowsForHome([SEAT], ["claude-login-on-account-rows"]);
    expect(row).not.toHaveProperty("useOn");
    expect(row?.claudeLogin).toBe("terminal");
  });

  // INF-8661 part 3: a model held for usage credits there holds the task
  // there only at a home that reads the hold (`model-holds-on-rows`).
  it("keeps the models held on credits only for a home that lists that change", () => {
    const held = { ...SEAT, modelHolds: [{ model: "claude-fable-5-2", since: 1, resetsAt: 2 }] };
    expect(rowsForHome([held], ["model-holds-on-rows"])[0]?.modelHolds).toEqual(held.modelHolds);
    expect(rowsForHome([held], ["claude-plan-side-on-rows"])[0]).not.toHaveProperty("modelHolds");
  });

  it("drops both for a home that lists no changes", () => {
    const [row] = rowsForHome([SEAT], null);
    expect(row).not.toHaveProperty("useOn");
    expect(row).not.toHaveProperty("claudeLogin");
    expect(row?.label).toBe("dev@example.com");
  });

  it("never sends a plan's kind, even to a home that once read it", () => {
    const [row] = rowsForHome(
      [{ ...SEAT, planSide: "work" }],
      ["claude-login-on-account-rows", "claude-plan-side-on-rows", "account-use-on"],
    );
    expect(row).not.toHaveProperty("planSide");
  });
});
