import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type CaseInput, efficiencyVerdict } from "../scripts/evals/armVerdicts.ts";
import { ledgerRow, readRound } from "../scripts/evals/inputLedger.ts";

// Intent: INF-13056's approved plan, part efficiency-ledger - the tools-or-commands comparison says
// where each arm's input goes and judges efficiency by a fixed rule: commands pass on a runtime only
// when the mean per-case difference in input per trial, commands minus tools, has a 95% interval
// wholly below zero. The expected readings are the plan's own, read by its prototype scripts.

const fixtures = join(import.meta.dirname, "fixtures", "input-ledger");

/** Each case's input per trial in two recorded rounds, read from their reports' usage totals. */
const recorded = JSON.parse(readFileSync(join(fixtures, "recorded-rounds.json"), "utf8")) as Record<
  "codex" | "claude",
  { cases: CaseInput[] }
>;

describe("the efficiency rule", () => {
  it("fails commands on INF-12308's Codex round, reading the plan's difference and interval", () => {
    const reading = efficiencyVerdict(recorded.codex.cases);
    expect(reading.verdict).toBe("fail");
    expect(reading.cases).toBe(21);
    expect(Math.round(reading.difference)).toBe(28_054);
    expect(reading.interval.map(Math.round)).toEqual([16_832, 39_230]);
    expect(reading.percent.toFixed(1)).toBe("11.0");
    expect(reading.reasons).toEqual([
      "commands read +28,054 input tokens per trial against tools (95% interval +16,832 to +39,230), not wholly below zero",
    ]);
  });

  it("fails commands on INF-11344's Claude round, reading the plan's difference and interval", () => {
    const reading = efficiencyVerdict(recorded.claude.cases);
    expect(reading.verdict).toBe("fail");
    expect(reading.cases).toBe(48);
    expect(Math.round(reading.difference)).toBe(31_762);
    expect(reading.interval.map(Math.round)).toEqual([12_244, 52_400]);
    expect(reading.percent.toFixed(1)).toBe("11.2");
  });

  it("passes the same round read with its arms swapped, where commands cost what tools did", () => {
    const swapped = recorded.codex.cases.map((c) => ({
      id: c.id,
      tools: c.commands,
      commands: c.tools,
    }));
    const reading = efficiencyVerdict(swapped);
    expect(reading.verdict).toBe("pass");
    expect(Math.round(reading.difference)).toBe(-28_054);
    expect(reading.interval[1]).toBeLessThan(0);
    expect(reading.reasons).toEqual([]);
  });

  it("fails a round whose interval reaches zero even when its mean difference is below it", () => {
    // Claude's round with each commands trial cut by 40,000 tokens: the mean falls below zero, the
    // interval's top does not.
    const cut = recorded.claude.cases.map((c) => ({
      ...c,
      commands: c.commands.map((input) => input - 40_000),
    }));
    const reading = efficiencyVerdict(cut);
    expect(Math.round(reading.difference)).toBe(31_762 - 40_000);
    expect(reading.interval[1]).toBeGreaterThan(0);
    expect(reading.verdict).toBe("fail");
  });

  it("reads only cases with a trial in each arm and names the rest", () => {
    const [first, second, ...rest] = recorded.codex.cases;
    const reading = efficiencyVerdict([
      { ...first!, commands: [] },
      { ...second!, tools: [] },
      ...rest,
    ]);
    expect(reading.cases).toBe(19);
    expect(reading.unpaired).toEqual([first!.id, second!.id]);
  });
});

describe("the input ledger", () => {
  // One recorded case, planFit's fit-already-built on INF-11344's Claude round, its texts replaced by
  // as many characters: a tools trial whose answers do not line up with its tool results, and two
  // commands trials, the first with a refused line.
  const cases = readRound(join(fixtures, "round"), new Set(["0", "1", "2"]));

  it("reads each arm's trials of the case from its run folders", () => {
    expect(cases.map((c) => `${c.module}/${c.id}`)).toEqual(["planFit/fit-already-built"]);
    expect(cases[0]!.tools).toHaveLength(1);
    expect(cases[0]!.commands).toHaveLength(2);
  });

  it("says where a commands trial's input went", () => {
    expect(cases[0]!.commands[0]).toEqual({
      input: 325_117,
      fresh: 20,
      cacheRead: 293_687,
      cacheWrite: 31_410,
      output: 10_649,
      requests: 10,
      firstRequest: 14_960,
      helpReads: 2,
      helpChars: 32_455,
      helpOnlyRequests: 1,
      helpOnlyInput: 14_960,
      failedLineRequests: 1,
      failedLineInput: 33_881,
      callsUnread: false,
    });
    expect(ledgerRow(cases[0]!.commands)).toMatchObject({
      trials: 2,
      input: (325_117 + 224_604) / 2,
      requests: 9,
      helpOnlyInput: (14_960 + 14_956) / 2,
      failedLineRequests: 0.5,
    });
  });

  it("keeps a trial's usage when its calls cannot be read, and says so", () => {
    expect(cases[0]!.tools[0]).toMatchObject({
      input: 268_159,
      requests: 9,
      firstRequest: 23_465,
      helpReads: 0,
      callsUnread: true,
    });
  });

  it("reads only the run numbers asked for, a folder with none being run 0", () => {
    const [only] = readRound(join(fixtures, "round"), new Set(["2"]));
    expect(only!.tools).toEqual([]);
    expect(only!.commands.map((t) => t.input)).toEqual([224_604]);
  });
});
