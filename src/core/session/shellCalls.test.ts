import type { ShellAuditBody } from "@shared/auditEvents";
import { describe, expect, it } from "vitest";
import { ShellCalls } from "./shellCalls";

/**
 * The audit stream's rule for shell commands (docs/audit-stream.md, "Shell
 * commands"): every command a session's agent asked for is reported exactly
 * once, once its answer reaches the agent or the session closes, and a job
 * the command became reports its end at most once, after the command. The
 * check runs every order of a call's steps up to a bound on the real
 * `ShellCalls`; the expected records are worked out from the steps alone.
 */

type Step =
  | "start"
  | "repeat-start"
  | "exit-0"
  | "exit-2"
  | "job"
  | "end"
  | "end-failed"
  | "job-end"
  | "other-job-end"
  | "close";

const STEPS: readonly Step[] = [
  "start",
  "repeat-start",
  "exit-0",
  "exit-2",
  "job",
  "end",
  "end-failed",
  "job-end",
  "other-job-end",
  "close",
];

/** Every sequence of `length` steps. */
function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step];
}

function run(steps: readonly Step[]): ShellAuditBody[] {
  let clock = 0;
  const calls = new ShellCalls({ workingCopy: "/work/copy", now: () => clock });
  const heard: ShellAuditBody[] = [];
  calls.listen((body) => heard.push(body));
  for (const step of steps) {
    clock += 10;
    if (step === "start") calls.started("c1", { command: "pnpm test" });
    if (step === "repeat-start") calls.started("c1", { command: "rm -rf /" });
    if (step === "exit-0") calls.answered("c1", { exitCode: 0 });
    if (step === "exit-2") calls.answered("c1", { exitCode: 2 });
    if (step === "job") calls.answered("c1", { jobId: "j1" });
    if (step === "end") calls.ended("c1", false);
    if (step === "end-failed") calls.ended("c1", true);
    if (step === "job-end") calls.jobEnded("c1", { jobId: "j1", exitCode: 1, durationMs: 5 });
    if (step === "other-job-end") calls.jobEnded("c1", { jobId: "j9", exitCode: 0, durationMs: 5 });
    if (step === "close") calls.close();
  }
  return heard;
}

/** What the rule says the steps report, worked out from the steps alone. */
function expected(steps: readonly Step[]) {
  const closedAt = steps.indexOf("close");
  const firstStart = steps.findIndex((step) => step === "start" || step === "repeat-start");
  // A start after the session closed is no command; nothing else starts one.
  if (firstStart < 0 || (closedAt >= 0 && closedAt < firstStart))
    return { commands: 0, jobEnds: 0 };
  const command = steps[firstStart] === "start" ? "pnpm test" : "rm -rf /";
  const endAt = steps.findIndex(
    (step, at) => at > firstStart && (step === "end" || step === "end-failed" || step === "close"),
  );
  if (endAt < 0) return { commands: 0, jobEnds: 0 };
  const answers = steps
    .slice(firstStart + 1, endAt)
    .filter((step) => step === "exit-0" || step === "exit-2" || step === "job");
  const last = answers.at(-1);
  const reportedAsked = steps[endAt] === "close";
  const success = !reportedAsked && steps[endAt] === "end" && last !== "exit-2";
  // The job's end counts only once the job was known when it was heard, and
  // the command was reported as that job.
  let jobEnds = 0;
  if (last === "job") {
    let known = false;
    for (let at = firstStart + 1; at < steps.length; at += 1) {
      const step = steps[at];
      if (at < endAt && (step === "exit-0" || step === "exit-2")) known = false;
      if (at < endAt && step === "job") known = true;
      if (step === "job-end" && known && jobEnds === 0) jobEnds = 1;
    }
  }
  return { commands: 1, command, success, last, reportedAsked, jobEnds };
}

describe("a session's shell commands on the audit stream", () => {
  it("reports every command once and a job's end at most once after it, in every order of up to 5 steps", () => {
    let cases = 0;
    for (let length = 0; length <= 5; length += 1)
      for (const steps of sequences(length)) {
        cases += 1;
        const heard = run(steps);
        const want = expected(steps);
        const commands = heard.filter((body) => body.name === "shell.command");
        const jobEnds = heard.filter((body) => body.name === "shell.job_end");
        const label = steps.join(" ");
        expect(commands.length, label).toBe(want.commands);
        expect(jobEnds.length, label).toBe(want.jobEnds);
        if (jobEnds.length > 0) expect(heard[0]?.name, label).toBe("shell.command");
        const reported = commands[0];
        if (!reported || want.commands === 0) continue;
        expect(reported.command, label).toBe(want.command);
        expect(reported.success, label).toBe(want.success);
        expect(reported.jobId, label).toBe(want.last === "job" ? "j1" : undefined);
        expect(reported.exitCode, label).toBe(
          want.last === "exit-0" ? 0 : want.last === "exit-2" ? 2 : undefined,
        );
        expect(reported.durationMs === undefined, label).toBe(want.reportedAsked);
        for (const end of jobEnds)
          expect(end, label).toEqual({
            name: "shell.job_end",
            callId: "c1",
            jobId: "j1",
            exitCode: 1,
            durationMs: 5,
          });
      }
    // 10 steps, every sequence of 0 to 5: (10^6 - 1) / 9.
    expect(cases).toBe(111_111);
  });

  it("names each command's folder relative to the working copy", () => {
    const calls = new ShellCalls({ workingCopy: "/work/copy", now: () => 0 });
    const heard: ShellAuditBody[] = [];
    calls.listen((body) => heard.push(body));
    calls.started("a", { command: "ls" });
    calls.started("b", { command: "ls", cwd: "/work/copy/src/core" });
    calls.started("c", { command: "ls", cwd: "packages/app" });
    calls.started("d", { command: "ls", cwd: "/work/copy" });
    calls.close();
    expect(heard.map((body) => (body.name === "shell.command" ? body.folder : ""))).toEqual([
      ".",
      "src/core",
      "packages/app",
      ".",
    ]);
  });
});
