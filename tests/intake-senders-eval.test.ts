import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { intakeHost } from "../scripts/evals/intakeHost";
import { evaluation } from "../scripts/evals/intakeSenders";
import { evaluationLimits, planAllowances, promptBytes } from "../scripts/evals/runner";
import { scratchDir } from "./helpers/scratchDirs";

// Real git for each sender's disposable project and its release tags (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 20_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

describe("thank-you sender evaluation preparation", () => {
  // Intent: INF-10453 - at 9 requests INF-10405's runs cut three of the four thank-you senders before
  // their report on both runtimes. Each sender asks for 16, the most a builder case may, and the
  // module's run ceiling holds all four at that allowance in the tools arm, whose prompts are larger.
  it("plans every thank-you sender its full 16 requests within the module's run ceiling", async () => {
    const root = scratchDir("intake-senders-plan-");
    const measured: { role: "builder" | "firstmate"; bytes: number; maxCalls?: number }[] = [];
    for (const test of evaluation.cases) {
      const host = await intakeHost(
        test,
        join(root, test.id),
        { provider: "openai-codex", id: "fixture" },
        [],
      );
      try {
        measured.push({ role: test.role, bytes: promptBytes(host), maxCalls: test.maxCalls });
      } finally {
        await host.close();
      }
    }
    const plan = planAllowances(measured, evaluationLimits(evaluation));
    expect(plan.map((row) => row.calls)).toEqual([16, 16, 16, 16]);
  });
});
