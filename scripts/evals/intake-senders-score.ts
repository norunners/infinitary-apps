import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { EvalRun } from "./approvalHandoff.ts";
import { openModuleRunner } from "../moduleRunner.ts";

const { values } = parseArgs({ options: { out: { type: "string" }, responses: { type: "string" } } });
if (!values.out || !values.responses) throw new Error("Name --out and --responses");
const responses = JSON.parse(readFileSync(values.responses, "utf8")) as Record<string, EvalRun>;
const runner = await openModuleRunner();
try {
  const scorer = await runner.import<typeof import("./intakeSendersScore.ts")>(
    "scripts/evals/intakeSendersScore.ts",
  );
  const scores = scorer.scoreIntakeSenderResponses(responses);
  if (scores.length === 0) throw new Error("No intake sender cases matched the responses file");
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "intake-senders-scores.json"), JSON.stringify(scores, null, 2));
  for (const { id, failures } of scores) {
    console.log(`${failures.length ? "fail" : "pass"} ${id}${failures.length ? `: ${failures.join("; ")}` : ""}`);
  }
  if (scores.some((s) => s.failures.length > 0)) process.exitCode = 1;
} finally {
  await runner.close();
}
