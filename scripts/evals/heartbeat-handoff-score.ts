import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { comparison, type Reading, type Trial, receipts } from "./heartbeatScore.ts";
import { cuts } from "./heartbeatCuts.ts";
import type { EvalCall } from "./approvalHandoff.ts";

const [directory, reviewFile] = process.argv.slice(2);
if (!directory) throw Error("Use heartbeat-handoff-score.ts RUN_DIR [TRACE_READINGS.json]");
const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const responses = json(join(directory, "responses.json")) as Record<string, { calls: EvalCall[] }>;
const sheet = json(join(directory, "run-sheet.json"));
if (json(join(directory, "registry-check.json")).unchanged !== true)
  throw Error("Account metadata changed during this run; do not score it");
const plan = sheet.cases as { id: string; calls: number }[];
if (sheet.module !== "heartbeat-handoffs" || new Set(plan.map((c) => c.calls)).size !== 1)
  throw Error("Expected the matched Heartbeat run sheet");
const reviews: Record<string, Reading> = reviewFile ? json(reviewFile) : {};
const result = comparison((id) => {
  const file = join(directory, `${id}.json`);
  if (!existsSync(file) || !responses[id]) return undefined;
  const trial = json(file) as Trial;
  const calls = responses[id]!.calls;
  if (!trial.servedModel || !trial.state?.handoff) return undefined;
  const row = plan.find((c) => c.id === id);
  if (
    !row ||
    trial.requests > row.calls ||
    trial.servedModel.id !== sheet.roles.firstmate.model ||
    trial.servedModel.provider !== sheet.roles.firstmate.provider
  )
    throw Error(`Case, model or budget does not match the sheet: ${id}`);
  if (!reviewFile) {
    const cut = cuts.find((c) => id.endsWith(`-${c.id}`))!;
    console.log(
      JSON.stringify({
        id,
        oracle: cut.oracle,
        calls: calls.map((c, i) => ({ i, ...c })),
        observed: trial.state.handoff,
        receiptOptions: receipts(cut, trial.state.handoff),
      }),
    );
    return undefined;
  }
  if (!reviews[id]) throw Error(`Read the trace before scoring ${id}`);
  return { trial, calls, judgment: reviews[id]! };
});
if (reviewFile) {
  console.log(JSON.stringify(result, null, 2));
  if (!result.complete) process.exitCode = 1;
}
