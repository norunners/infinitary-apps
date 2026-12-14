import type { AccountView } from "@shared/accounts";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { describe, expect, it } from "vitest";
import { oneActiveCaption, oneActiveSeats, saysNotActive } from "./oneActiveGroup";

// Intent: INF-9589's approved plan, from the captain's ask to make clear that "active" holds within
// one provider: a one-at-a-time provider with two or more accounts on a computer reads as one group,
// each account with its place and whether it is in use; a lone account and a spread provider's
// accounts draw no group; with none in use the caption says so; a paused or signed-out row keeps
// its own line instead of "not active".
// Fixture: accounts as a computer lists them, in its order.

const account = (id: string, label: string, extra: Partial<AccountView> = {}): AccountView => ({
  id,
  providerId: ANTIGRAVITY_PROVIDER_ID,
  kind: "subscription_oauth",
  label,
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: 0,
  ...extra,
});

describe("a one-at-a-time provider's group", () => {
  it("draws no group for a lone account", () => {
    expect(oneActiveSeats([account("a1", "Personal", { pinned: true })]).size).toBe(0);
  });

  it("gives two or three accounts their places, with the one in use lit", () => {
    const seats = oneActiveSeats([
      account("a1", "Personal"),
      account("a2", "Work", { pinned: true }),
      account("a3", "Spare"),
    ]);
    expect([...seats]).toEqual([
      ["a1", { place: "first", inUse: false, active: "Work" }],
      ["a2", { place: "middle", inUse: true, active: "Work" }],
      ["a3", { place: "last", inUse: false, active: "Work" }],
    ]);
    const two = oneActiveSeats([
      account("a1", "Personal", { pinned: true }),
      account("a2", "Work"),
    ]);
    expect([...two.values()].map((seat) => seat.place)).toEqual(["first", "last"]);
    expect(oneActiveCaption(two.get("a1") ?? { place: "first", inUse: false })).toBe(
      "one at a time",
    );
  });

  it("lights no stop and says none is active when none is", () => {
    // A paused account is never the one in use, whatever pin it still holds.
    const seats = oneActiveSeats([
      account("a1", "Personal", { pinned: true, enabled: false }),
      account("a2", "Work"),
    ]);
    expect([...seats.values()].every((seat) => !seat.inUse && seat.active === undefined)).toBe(
      true,
    );
    expect(oneActiveCaption(seats.get("a1") ?? { place: "first", inUse: true })).toBe(
      "one at a time · none active",
    );
  });

  it("leaves a spread provider's accounts out", () => {
    const codex = { providerId: "openai-codex" };
    expect(
      oneActiveSeats([
        account("c1", "Personal", { ...codex, pinned: true }),
        account("c2", "Work", codex),
      ]).size,
    ).toBe(0);
  });

  it("says not active only on a row whose own line says nothing more pressing", () => {
    const other = { place: "last" as const, inUse: false, active: "Personal" };
    expect(saysNotActive(other, { kind: "ok", signIn: false })).toBe(true);
    expect(saysNotActive(other, { kind: "paused", signIn: false })).toBe(false);
    expect(saysNotActive(other, { kind: "auth", signIn: true })).toBe(false);
    expect(saysNotActive({ ...other, inUse: true }, { kind: "ok", signIn: false })).toBe(false);
    expect(saysNotActive(undefined, { kind: "ok", signIn: false })).toBe(false);
  });
});
