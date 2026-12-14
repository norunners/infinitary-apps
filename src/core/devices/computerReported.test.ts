import { describe, expect, it } from "vitest";
import { type ComputerReportedSteps, computerReported } from "./computerReported";

// INF-11366's plan, part 2 (gap 9): a computer's report re-checks the
// quota-reset gates, as a reading of the home's own does, rather than
// leaving a task there waiting for the next tick.
describe("a computer that runs work saying its sign-ins", () => {
  const world = () => {
    const heard: string[] = [];
    const now = Date.parse("2026-12-10T17:00:00.000Z");
    const steps: ComputerReportedSteps = {
      lastSaid: () => ({ quota: null }),
      observe: (deviceId) => heard.push(`observe ${deviceId}`),
      credits: (deviceId) => heard.push(`credits ${deviceId}`),
      presentWork: () => heard.push("present"),
      reconcileCutOffs: () => heard.push("cut-offs"),
      setupChanged: (deviceId) => heard.push(`setup ${deviceId}`),
      placementChanged: (deviceId) => heard.push(`placement ${deviceId}`),
      spentRead: async (deviceId) => {
        heard.push(`spent ${deviceId}`);
      },
      syncCards: () => heard.push("cards"),
      sweepGates: async (at) => {
        heard.push(`gates ${new Date(at).toISOString()}`);
      },
      modelNews: async () => {
        heard.push("model news");
      },
      now: () => now,
    };
    return { heard, reported: computerReported(steps) };
  };

  it("checks every quota-reset gate and the model news once per report, at the home's clock", () => {
    const { heard, reported } = world();
    reported("dev-mac-mini");
    reported("dev-mac-mini");
    expect(heard.filter((line) => line.startsWith("gates"))).toEqual([
      "gates 2026-12-10T17:00:00.000Z",
      "gates 2026-12-10T17:00:00.000Z",
    ]);
    expect(heard.filter((line) => line === "model news")).toHaveLength(2);
  });
});
