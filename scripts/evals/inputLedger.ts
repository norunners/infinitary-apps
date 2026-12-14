import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { CaseInput } from "./armVerdicts.ts";
import type { ShellCall } from "./commandShell.ts";

/**
 * The input ledger of the tools-or-commands comparison (docs/account-evaluation.md, "Where each
 * arm's input goes"): read from each trial's recorded report, with no model call, it says per arm
 * and per case where the input went, for the efficiency rule (`efficiencyVerdict`) to judge.
 */

export type Arm = "tools" | "commands";

type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** The parts of a case report (scripts/evals/runner.ts) the ledger reads. */
export type TrialReport = {
  id: string;
  usageTotals: Usage;
  native: { request: number; role: string; usage?: Usage | null }[];
  results?: { text?: string; servedText?: string; shell?: ShellCall }[];
};

/** One trial's figures, each summed over the trial. */
export type TrialLedger = {
  /** Fresh input, cache reads and cache writes: what every request read. */
  input: number;
  fresh: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  requests: number;
  /** The context the trial's first request read: its prompt, tools and first message. */
  firstRequest: number;
  helpReads: number;
  /** Characters of help the model was served. */
  helpChars: number;
  /** Requests whose every call read help, and the input those requests read. */
  helpOnlyRequests: number;
  helpOnlyInput: number;
  /**
   * Requests whose every call was a refused or malformed line or a help read, at least one of them
   * a failed line, and their input: requests that ran no tool.
   */
  failedLineRequests: number;
  failedLineInput: number;
  /** The report's answers do not line up with its tool results, so its calls were not read. */
  callsUnread: boolean;
};

/** Characters as a reader counts them, not UTF-16 units. */
const chars = (text: string) => {
  let count = 0;
  for (const _ of text) count++;
  return count;
};

const inputOf = (usage: Usage) => usage.input + usage.cacheRead + usage.cacheWrite;

/** One trial's ledger from its report. */
export function trialLedger(report: TrialReport): TrialLedger {
  const totals = report.usageTotals;
  const requests = report.native.filter((row) => row.role === "assistant");
  const contextOf = new Map<number, number>();
  for (const row of requests) if (row.usage) contextOf.set(row.request, inputOf(row.usage));
  const first = [...contextOf.keys()].sort((a, b) => a - b)[0];
  const ledger: TrialLedger = {
    input: inputOf(totals),
    fresh: totals.input,
    cacheRead: totals.cacheRead,
    cacheWrite: totals.cacheWrite,
    output: totals.output,
    requests: requests.length,
    firstRequest: first === undefined ? 0 : contextOf.get(first)!,
    helpReads: 0,
    helpChars: 0,
    helpOnlyRequests: 0,
    helpOnlyInput: 0,
    failedLineRequests: 0,
    failedLineInput: 0,
    callsUnread: false,
  };
  // Each tool result row is the answer to the request that made its call; the report's results are
  // those answers in the same order.
  const answers = report.native.filter((row) => !["assistant", "system", "user"].includes(row.role));
  const results = report.results ?? [];
  if (answers.length !== results.length) return { ...ledger, callsUnread: true };
  const kindsOf = new Map<number, (ShellCall["kind"] | "tool")[]>();
  for (const [i, result] of results.entries()) {
    const kind = result.shell?.kind ?? "tool";
    const request = answers[i]!.request;
    kindsOf.set(request, [...(kindsOf.get(request) ?? []), kind]);
    if (kind === "help") {
      ledger.helpReads++;
      ledger.helpChars += chars(result.servedText ?? result.text ?? "");
    }
  }
  for (const [request, kinds] of kindsOf) {
    const context = contextOf.get(request) ?? 0;
    if (kinds.every((kind) => kind === "help")) {
      ledger.helpOnlyRequests++;
      ledger.helpOnlyInput += context;
    } else if (kinds.every((kind) => kind === "help" || kind === "malformed" || kind === "refused-line")) {
      ledger.failedLineRequests++;
      ledger.failedLineInput += context;
    }
  }
  return ledger;
}

/** A case's trials in one arm. */
export type CaseTrials = { module: string; id: string; tools: TrialLedger[]; commands: TrialLedger[] };

/**
 * Every trial in a round's run folder: its `<module>-<arm>[-<run>]` folders, each holding a report
 * per case. `runs` keeps only those run numbers, a folder with no number being run 0. Cases come in
 * the order their first report is found, folders and files read in name order.
 */
export function readRound(folder: string, runs?: ReadonlySet<string>): CaseTrials[] {
  const cases = new Map<string, CaseTrials>();
  for (const name of readdirSync(folder).sort()) {
    const dir = join(folder, name);
    if (!statSync(dir).isDirectory()) continue;
    const match = /^(.+)-(tools|commands)(?:-(\d+))?$/.exec(name);
    if (!match) continue;
    const [, module, arm, run = "0"] = match as unknown as [string, string, Arm, string | undefined];
    if (runs && !runs.has(run)) continue;
    for (const file of readdirSync(dir).sort()) {
      if (!file.endsWith(".json")) continue;
      let report: TrialReport;
      try {
        report = JSON.parse(readFileSync(join(dir, file), "utf8")) as TrialReport;
      } catch {
        continue;
      }
      if (!report || typeof report !== "object" || !report.native || !report.usageTotals) continue;
      const key = `${module}/${report.id}`;
      const entry = cases.get(key) ?? { module, id: report.id, tools: [], commands: [] };
      cases.set(key, entry);
      entry[arm].push(trialLedger(report));
    }
  }
  return [...cases.values()];
}

/** The figures a ledger row shows: each trial figure's mean per trial. */
export const LEDGER_FIGURES = [
  "input",
  "fresh",
  "cacheRead",
  "cacheWrite",
  "requests",
  "firstRequest",
  "helpReads",
  "helpChars",
  "helpOnlyRequests",
  "helpOnlyInput",
  "failedLineRequests",
  "failedLineInput",
  "output",
] as const satisfies readonly (keyof TrialLedger)[];

export type LedgerRow = { trials: number; callsUnread: number } & Record<(typeof LEDGER_FIGURES)[number], number>;

/** The mean per trial of each figure over `trials`. */
export function ledgerRow(trials: readonly TrialLedger[]): LedgerRow {
  const row = { trials: trials.length, callsUnread: trials.filter((t) => t.callsUnread).length } as LedgerRow;
  for (const figure of LEDGER_FIGURES)
    row[figure] = trials.length ? trials.reduce((sum, t) => sum + t[figure], 0) / trials.length : 0;
  return row;
}

/** Each case's input per trial in each arm, as the efficiency rule reads them. */
export function caseInputs(cases: readonly CaseTrials[]): CaseInput[] {
  return cases.map((c) => ({
    id: `${c.module}/${c.id}`,
    tools: c.tools.map((t) => t.input),
    commands: c.commands.map((t) => t.input),
  }));
}
