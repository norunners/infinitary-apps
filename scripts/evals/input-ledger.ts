import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { efficiencyVerdict } from "./armVerdicts.ts";
import { caseInputs, LEDGER_FIGURES, type LedgerRow, ledgerRow, readRound } from "./inputLedger.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: "string" },
    json: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});
const usage = `Input ledger replay (docs/account-evaluation.md, "Where each arm's input goes"). Reads recorded
run folders and calls no model.
  node scripts/evals/input-ledger.ts [--runs 0,1,2] [--json] FOLDER...
  FOLDER   one runtime's round: the folder holding its <module>-<arm>[-<run>] run folders
  --runs   read only these run numbers; a run folder with no number is run 0
  --json   print the ledger and the efficiency rule's reading as JSON`;
if (values.help || positionals.length === 0) {
  console.log(usage);
  process.exit(values.help ? 0 : 2);
}
const runs = values.runs ? new Set(values.runs.split(",").map((run) => run.trim())) : undefined;

const LABELS: Record<(typeof LEDGER_FIGURES)[number], string> = {
  input: "input per trial",
  fresh: "  fresh input",
  cacheRead: "  cache reads",
  cacheWrite: "  cache writes",
  requests: "requests per trial",
  firstRequest: "first-request context",
  helpReads: "help reads",
  helpChars: "help characters read",
  helpOnlyRequests: "help-only requests",
  helpOnlyInput: "  their input",
  failedLineRequests: "failed-line requests",
  failedLineInput: "  their input",
  output: "output tokens",
};
const figure = (value: number) =>
  Math.abs(value) >= 100 || Number.isInteger(value) ? Math.round(value).toLocaleString("en-US") : value.toFixed(2);
const signed = (value: number) => `${value < 0 ? "-" : "+"}${figure(Math.abs(value))}`;

const readings = positionals.map((folder) => {
  const cases = readRound(resolve(folder), runs);
  const arms = {
    tools: ledgerRow(cases.flatMap((c) => c.tools)),
    commands: ledgerRow(cases.flatMap((c) => c.commands)),
  };
  const perCase = cases.map((c) => ({
    case: `${c.module}/${c.id}`,
    tools: ledgerRow(c.tools),
    commands: ledgerRow(c.commands),
  }));
  return { folder, arms, cases: perCase, efficiency: efficiencyVerdict(caseInputs(cases)) };
});

if (values.json) {
  console.log(JSON.stringify(readings, null, 2));
} else {
  for (const reading of readings) {
    const { arms, efficiency } = reading;
    console.log(`\n${reading.folder}`);
    console.log(`${"per trial".padEnd(24)}${"tools".padStart(12)}${"commands".padStart(12)}`);
    const line = (label: string, tools: LedgerRow, commands: LedgerRow, key: keyof LedgerRow) =>
      console.log(`${label.padEnd(24)}${figure(tools[key]).padStart(12)}${figure(commands[key]).padStart(12)}`);
    line("trials", arms.tools, arms.commands, "trials");
    for (const key of LEDGER_FIGURES) line(LABELS[key], arms.tools, arms.commands, key);
    if (arms.tools.callsUnread || arms.commands.callsUnread)
      line("trials whose calls were unread", arms.tools, arms.commands, "callsUnread");
    console.log(`\n${"case".padEnd(56)}${"trials".padStart(8)}${"tools in".padStart(11)}${"commands in".padStart(13)}${"help".padStart(7)}${"help-only".padStart(10)}${"failed".padStart(8)}`);
    for (const row of reading.cases)
      console.log(
        `${row.case.padEnd(56)}${`${row.tools.trials}/${row.commands.trials}`.padStart(8)}${figure(row.tools.input).padStart(11)}${figure(row.commands.input).padStart(13)}${figure(row.commands.helpReads).padStart(7)}${figure(row.commands.helpOnlyRequests).padStart(10)}${figure(row.commands.failedLineRequests).padStart(8)}`,
      );
    if (efficiency.cases < 2) console.log(`\nEfficiency: ${efficiency.verdict}. ${efficiency.reasons.join("; ")}`);
    else console.log(
      `\nEfficiency: ${efficiency.verdict}. Commands minus tools ${signed(efficiency.difference)} input per trial (95% interval ${signed(efficiency.interval[0])} to ${signed(efficiency.interval[1])}), ${efficiency.percent >= 0 ? "+" : ""}${efficiency.percent.toFixed(1)}%, over ${efficiency.cases} cases.`,
    );
    if (efficiency.unpaired.length) console.log(`Left out, no trial in one arm: ${efficiency.unpaired.join(", ")}`);
  }
}
