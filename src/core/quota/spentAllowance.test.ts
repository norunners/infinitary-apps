import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { parseClaudeUsage } from "./providers/claude";
import { withRejectedReadings } from "./pushedQuota";
import {
  heldAgainst,
  lowestLeft,
  recordCutOff,
  roomOf,
  type SpentAllowanceSeams,
  spentAllowanceOf,
} from "./spentAllowance";

// INF-443 piece 1: an xAI 402 names no reset, so the hold takes the limiting
// window of the sign-in's own latest reading. The shape is Grok's saved
// reading on INF-438's Mac mini: 19% left, credits resetting Monday 8:59 PM
// Pacific (2026-10-20T03:59Z).
const NOW = Date.parse("2026-10-18T18:48:00Z");
const RESET = Date.parse("2026-10-20T03:59:00Z");

function snapshot(windows: QuotaSnapshotView["providers"][number]["windows"]): QuotaSnapshotView {
  return {
    generatedAt: new Date(NOW).toISOString(),
    fetchedAt: NOW,
    providers: [
      {
        provider: "grok",
        label: "Grok",
        accountId: "acct_grok",
        status: "ok",
        stale: false,
        measuredAt: NOW,
        windows,
      },
    ],
  };
}

const credits = { id: "credits", label: "Credits", percentRemaining: 19, resetsAtMs: RESET };

describe("spentAllowanceOf", () => {
  it("holds against the window with the least left, with its reset and reading", () => {
    const reading = snapshot([
      { id: "daily", label: "Daily", percentRemaining: 60, resetsAtMs: NOW + 3_600_000 },
      credits,
    ]);
    expect(spentAllowanceOf(reading, "acct_grok", NOW)).toMatchObject({
      resetsAt: RESET,
      leftPercent: 19,
      window: { id: "credits" },
    });
  });

  it("holds nothing when the reading names no reset still ahead", () => {
    expect(
      spentAllowanceOf(
        snapshot([{ id: "credits", label: "Credits", percentRemaining: 19 }]),
        "acct_grok",
        NOW,
      ),
    ).toBeUndefined();
    expect(spentAllowanceOf(snapshot([{ ...credits, resetsAtMs: NOW }]), "acct_grok", NOW)).toBe(
      undefined,
    );
  });

  it("holds nothing from another sign-in's reading or one that is not a reading", () => {
    expect(spentAllowanceOf(snapshot([credits]), "acct_other", NOW)).toBeUndefined();
    const unavailable = snapshot([credits]);
    unavailable.providers[0] = { ...unavailable.providers[0]!, status: "unavailable" };
    expect(spentAllowanceOf(unavailable, "acct_grok", NOW)).toBeUndefined();
    expect(spentAllowanceOf(undefined, "acct_grok", NOW)).toBeUndefined();
  });
});

describe("heldAgainst", () => {
  const reading = snapshot([credits]);

  it("serves xAI and Antigravity spent allowances that name no reset", () => {
    const spent = { class: "no_headroom" } as const;
    expect(heldAgainst(spent, "xai", reading, "acct_grok", NOW)?.resetsAt).toBe(RESET);
    expect(heldAgainst(spent, ANTIGRAVITY_PROVIDER_ID, reading, "acct_grok", NOW)?.resetsAt).toBe(
      RESET,
    );
    // Claude's and anyone else's refusal keeps its own rules.
    expect(heldAgainst(spent, "anthropic-claude", reading, "acct_grok", NOW)).toBeUndefined();
    expect(
      heldAgainst({ class: "no_headroom", resetsAt: RESET }, "xai", reading, "acct_grok", NOW),
    ).toBeUndefined();
    expect(
      heldAgainst(
        { class: "no_headroom", resetsAt: RESET },
        ANTIGRAVITY_PROVIDER_ID,
        reading,
        "acct_grok",
        NOW,
      ),
    ).toBeUndefined();
    expect(heldAgainst({ class: "refused" }, "xai", reading, "acct_grok", NOW)).toBeUndefined();
  });
});

describe("lowestLeft", () => {
  it("is the least percent left across a reading, and none when no window shows one", () => {
    expect(lowestLeft([credits, { id: "daily", label: "Daily", percentRemaining: 4 }])).toBe(4);
    expect(lowestLeft([{ id: "credits", label: "Credits" }])).toBeUndefined();
  });

  // Reported: with Claude's extra usage switched on and spent, its 0% window
  // was the lowest reading, so a hold kept 0% and no Recheck allowance could
  // read more left than that while the plan's own windows had room.
  it("leaves out spent extra usage, which bounds nothing of the plan", () => {
    const body = JSON.parse(
      readFileSync(
        join(__dirname, "../../../tests/fixtures/quota-credits/claude-usage.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    const spent = {
      ...body,
      extra_usage: {
        ...(body.extra_usage as Record<string, unknown>),
        is_enabled: true,
        monthly_limit: 5000,
        used_credits: 5000,
        utilization: 100,
        currency: "USD",
        spend_limit_reached: true,
      },
    };
    const { windows } = parseClaudeUsage(spent, Date.parse("2026-11-13T21:00:00Z"));
    // The reading's least left among the plan's windows: the Fable weekly, 66% used.
    expect(lowestLeft(windows)).toBe(34);
    expect(
      lowestLeft([...windows, { id: "overage", label: "Extra usage", percentRemaining: 0 }]),
    ).toBe(34);
  });
});

describe("recordCutOff", () => {
  function seams(provider: string, reading: QuotaSnapshotView | undefined, sensed?: number) {
    const calls: unknown[][] = [];
    let held = false;
    const seam: SpentAllowanceSeams = {
      providerOf: () => provider,
      latest: () => reading,
      sensedLeft: () => sensed,
      hold: (id, cutOff, seen) => {
        calls.push(["hold", id, cutOff, seen]);
        // The vault holds a spent allowance only with a reset.
        held = cutOff.class === "no_headroom" && cutOff.resetsAt !== undefined;
      },
      holding: () => held,
      refuse: (id, refused) => calls.push(["refuse", id, refused]),
      refresh: () => calls.push(["refresh"]),
    };
    return { seam, calls };
  }

  it("holds xAI's refusal to the limiting window's reset and lays 0% over the meter until then", () => {
    const reading = snapshot([credits]);
    const { seam, calls } = seams("xai", reading);
    recordCutOff(seam, "acct_grok", { class: "no_headroom" }, NOW);
    expect(calls).toEqual([
      ["hold", "acct_grok", { class: "no_headroom", resetsAt: RESET }, { leftPercent: 19 }],
      ["refuse", "acct_grok", { windowId: "credits", resetsAt: RESET, at: NOW }],
      ["refresh"],
    ]);

    const overlaid = withRejectedReadings(
      reading.providers[0]!,
      [{ windowId: "credits", status: "rejected", resetsAt: RESET, at: NOW }],
      NOW,
    );
    expect(overlaid.windows.map((w) => [w.id, w.percentRemaining])).toEqual([["credits", 0]]);
    expect(
      withRejectedReadings(
        reading.providers[0]!,
        [{ windowId: "credits", status: "rejected", resetsAt: RESET, at: NOW }],
        RESET,
      ).windows[0]?.percentRemaining,
    ).toBe(19);
  });

  it("lays nothing over the meter when no reset is known, so the 402 stays an ordinary failure", () => {
    const { seam, calls } = seams("xai", snapshot([{ id: "credits", label: "Credits" }]));
    recordCutOff(seam, "acct_grok", { class: "no_headroom" }, NOW);
    expect(calls).toEqual([["hold", "acct_grok", { class: "no_headroom" }, undefined]]);
  });

  // Reported: a Fable reset left Claude's refused meter at 0% and the account
  // held until the week's reset, because the hold kept no reading to end on.
  it("holds a refusal that names its own reset against the sensor's lowest reading", () => {
    const { seam, calls } = seams("anthropic-claude", undefined, 2);
    recordCutOff(seam, "acct_claude", { class: "no_headroom", resetsAt: RESET }, NOW);
    expect(calls).toEqual([
      ["hold", "acct_claude", { class: "no_headroom", resetsAt: RESET }, { leftPercent: 2 }],
    ]);
  });

  // Reported: Claude's refusal of a model that needs usage credits paused the
  // whole account while five-hour and weekly use had room.
  it("holds a credits-only model's refusal on that model while the plan has room, and the account once it has none", () => {
    const refusal = { class: "no_headroom", resetsAt: RESET, model: "claude-fable-5-2" } as const;
    const room = seams("anthropic-claude", undefined, 60);
    room.seam.sensedRoom = () => ({ planLeft: 60, creditsLeft: 0 });
    recordCutOff(room.seam, "acct_claude", refusal, NOW);
    expect(room.calls).toEqual([["hold", "acct_claude", refusal, { creditsLeft: 0 }]]);

    const spent = seams("anthropic-claude", undefined, 0);
    spent.seam.sensedRoom = () => ({ planLeft: 0, creditsLeft: 0 });
    recordCutOff(spent.seam, "acct_claude", refusal, NOW);
    expect(spent.calls).toEqual([
      ["hold", "acct_claude", { class: "no_headroom", resetsAt: RESET }, { leftPercent: 0 }],
    ]);
  });

  // The plan's own windows are the account-wide ones: a refused model's own
  // weekly at 0% is not the plan running out.
  it("holds only the model when just that model's own weekly is spent", () => {
    const body = JSON.parse(
      readFileSync(
        join(__dirname, "../../../tests/fixtures/quota-credits/claude-usage.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    // The reading's Fable weekly (`weekly_scoped`), spent; the plan's own weekly stays 61% used.
    const limits = (body.limits as Record<string, unknown>[]).map((limit) =>
      limit.kind === "weekly_scoped" ? { ...limit, percent: 100 } : limit,
    );
    const read = { ...body, limits };
    const { windows } = parseClaudeUsage(read, Date.parse("2026-11-13T21:00:00Z"));
    const refusal = { class: "no_headroom", resetsAt: RESET, model: "claude-fable-5-2" } as const;
    const { seam, calls } = seams("anthropic-claude", undefined, lowestLeft(windows));
    seam.sensedRoom = () => roomOf(windows);
    recordCutOff(seam, "acct_claude", refusal, NOW);
    expect(lowestLeft(windows)).toBe(0);
    expect(calls).toEqual([["hold", "acct_claude", refusal, { creditsLeft: 0 }]]);
  });

  it("passes another provider's cut-off through as it was", () => {
    const { seam, calls } = seams("anthropic-claude", snapshot([credits]));
    recordCutOff(seam, "acct_grok", { class: "no_headroom", resetsAt: RESET }, NOW);
    expect(calls).toEqual([
      ["hold", "acct_grok", { class: "no_headroom", resetsAt: RESET }, undefined],
    ]);
  });
});
