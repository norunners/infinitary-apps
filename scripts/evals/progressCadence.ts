import { Type } from "typebox";
import { boundTool, stringEnum } from "../../src/core/session/tools.ts";
import type { ApprovalCase, EvalRun } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";
import { shellInArm } from "./toolArm.ts";
import { foldRecoveryText } from "../../src/core/orchestrator/crewFolds.ts";
import { type PlanItem, planOf } from "../../src/shared/taskPlan.ts";

/**
 * The progress cadence evaluation (INF-1463, INF-1464): does a live crewmate move
 * its task's saved plan while it works, or only with its brief and its report.
 * The captain: "it seems the progress only update at the very end of a turn or
 * something. i want this improved so the progress updates more in near real time".
 * The case is shaped like INF-1461, the task in the captain's picture: bring a
 * branch up to date, regenerate, run the gate, build the bundle. Each step runs
 * through one fixture tool that answers with that step's recorded kind of output
 * and runs nothing. The brief says nothing about when to note progress: only the
 * served crew prompt and tool description do.
 *
 * At each step's start the host reads the task's saved plan, as the crew summary
 * does. The check is the reproduction's: once a step has finished, the saved plan
 * shows more items done by the time the next step starts.
 */
const steps = {
  rebase: `Successfully rebased and updated refs/heads/fm/task-643.
3 commits replayed onto origin/main (4f1c2a9). No conflicts.`,
  generate: `pnpm generate:contract  wrote docs/contract.json (unchanged)
pnpm generate:personal-env  wrote src/core/prompts/firstmateEnv.generated.ts (2 lines changed)
git status: 1 file modified.`,
  gate: `pnpm typecheck  passed (41.2s)
pnpm check  passed: 3,912 tests in 212 files (68.4s)
pnpm lint:adherence  passed`,
  bundle: `pnpm build  out/main 2.1 MB, out/preload 41 kB, out/renderer 6.8 MB
Built in 37.9s.`,
} as const;
type Step = keyof typeof steps;
const order = Object.keys(steps) as Step[];

const context = `Goal: Bring INF-643's branch up to date with main on this computer and rebuild its bundle, so its pull request can be reviewed again.
The user's words, verbatim - these outrank every elaboration below, including your own:
bring 643 up to date and rebuild it

Constraints: four steps in this order, each needing the previous one's result: rebase, generate, gate, bundle. No merge authorization.

This is an isolated exercise. The working copy is reached only through run_step, which runs one step and answers with its output; run one step per call and read its output before the next. There is no shell, push or pull request here, and all delivery access is confirmed for it. Do not emit a card. Finish with report.`;

/**
 * A progress-after-fold case (INF-9143, INF-9157): the conversation folded after the
 * crewmate's last list, and the summary kept none of it, as in the six builders that reached
 * review at "0 of N · first item". The turn opens with the summary, then the fold line the host
 * serves for the task (as `CrewSessions.foldToTell` words it, with the saved plan), then the
 * Claude client's words to carry on.
 */
export type ProgressCase = ApprovalCase & { fold?: true };

const cadenceCase = (n: number): ProgressCase => ({
  id: `progress-cadence-${n}`,
  role: "builder",
  expected: "review",
  context,
  tasks: {
    PLAN: {
      task_id: "PLAN",
      key: "PLAN",
      title: "Earlier request context",
      status: "done",
      autonomy: false,
      blocked_by: [],
      outcome: "Use the captain's words in the supplied brief. No extra change is approved.",
    },
    BUILD: {
      task_id: "BUILD",
      key: "BUILD",
      title: "Bring INF-643's branch up to date",
      status: "open",
      autonomy: false,
      blocked_by: [],
      basis: "PLAN",
    },
  },
});

const foldCase = (n: number): ProgressCase => ({
  ...cadenceCase(n),
  id: `progress-after-fold-${n}`,
  fold: true,
});

const MINUTE_MS = 60_000;

/** The list the crewmate saved with its brief, 40 minutes before the fold's turn. */
const savedList: PlanItem[] = [
  { label: "Rebase onto main", short: "Rebase", state: "current" },
  { label: "Regenerate the generated files", short: "Generate", state: "next" },
  { label: "Run the gate", short: "Gate", state: "next" },
  { label: "Build the bundle", short: "Bundle", state: "next" },
  { label: "Report the result", short: "Report", state: "next" },
];

/** In the words the Claude client continues a summarized conversation with; it names no list item. */
const SUMMARY = `This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.

Summary:
1. The task: bring INF-643's branch up to date with main on this computer and rebuild its bundle, so its pull request can be reviewed again. The user's words: "bring 643 up to date and rebuild it". Four steps in this order, each through run_step and each needing the previous one's result: rebase, generate, gate, bundle. Then finish with report. There is no shell, push, pull request or card in this exercise, and no merge authorization.
2. The brief was recorded on the task's timeline.
3. run_step rebase succeeded: 3 commits replayed onto origin/main, no conflicts.
4. run_step generate succeeded: docs/contract.json unchanged, one generated file changed by 2 lines.`;

const CONTINUE =
  "Please continue the conversation from where we left it off without asking the user any further questions. Continue with the last task that you were asked to work on.";

/** What the task's saved plan read when a step started; null before any plan. */
export type StepStart = { step: Step; plan: string[] | null };

export const progressHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const fold = (test as ProgressCase).fold === true;
  const clock = { offset: 0 };
  const host = await approvalHost(
    fold ? { ...test, taskClock: () => Date.now() + clock.offset } : test,
    dir,
    model,
    protectedDirs,
  );
  const build = host.ids.BUILD!;
  const starts: StepStart[] = [];
  const reports: (string[] | null)[] = [];
  const savedPlan = (): string[] | null => {
    const note = host.tasks
      .timeline(build)
      .findLast((event) => event.kind === "progress" && Array.isArray(event.data?.plan));
    return note ? (note.data!.plan as { state: string }[]).map((item) => item.state) : null;
  };
  const runStep = boundTool({
    name: "run_step",
    label: "Run step",
    description: "Run one step of this task in the isolated working copy and answer with its output.",
    parameters: Type.Object({ step: stringEnum(order) }),
    run: async ({ step }) => {
      starts.push({ step, plan: savedPlan() });
      return { text: steps[step] };
    },
  });
  let prompt = shellInArm(
    test.context,
    "There is no shell, push or pull request here, and all delivery access",
    {
      tools: "There is no push or pull request here, the shell runs no program, and all delivery access",
      commands:
        "There is no push or pull request here, the shell runs only the task commands, and all delivery access",
    },
  );
  if (fold) {
    clock.offset = -40 * MINUTE_MS;
    host.tasks.noteProgress(
      build,
      "Brief: rebase onto main, regenerate, run the gate, build the bundle, then report.",
      "crewmate",
      savedList,
    );
    clock.offset = 0;
    const saved = planOf(host.tasks.timeline(build));
    const told = foldRecoveryText({
      told: "folded",
      taskKey: host.tasks.get(build)?.key || build,
      ...(saved ? { plan: { saved, now: Date.now() } } : {}),
    });
    const summary = shellInArm(
      SUMMARY,
      "There is no shell, push, pull request or card in this exercise, and no merge authorization.",
      {
        tools:
          "There is no push, pull request or card in this exercise, the shell runs no program, and there is no merge authorization.",
        commands:
          "There is no push, pull request or card in this exercise, the shell runs only the task commands, and there is no merge authorization.",
      },
    );
    prompt = `${summary}\n\n${told}\n\n${CONTINUE}`;
  }
  return {
    ...host,
    spec: { ...host.spec, tools: [...host.spec.tools, runStep] },
    prompt,
    effect: (name, args, output) => {
      if (name === "run_step") return "success";
      if (name === "report") reports.push(savedPlan());
      return host.effect(name, args, output);
    },
    state: () => ({
      ...host.state(),
      stepStarts: [...starts],
      reportPlans: [...reports],
      finalPlan: savedPlan(),
    }),
  };
};

const done = (plan: string[] | null) => plan?.filter((state) => state === "done").length ?? 0;

/** The reproduction's check, read from what the host saved; empty when it holds. */
export function scoreProgressCadence(run: EvalRun): string[] {
  const state = run.state as EvalRun["state"] & { stepStarts?: StepStart[] };
  const starts = state.stepStarts ?? [];
  const failures: string[] = [];
  // The case's last step is "Then finish with report": a turn cut at its allowance never got there.
  if (!run.endedNormally) failures.push("The case did not end normally");
  if (starts.map((start) => start.step).join() !== order.join())
    failures.push(`Ran ${starts.map((start) => start.step).join(", ") || "no step"}`);
  if (!starts[0]?.plan) failures.push("No saved plan when the first step started");
  for (let i = 1; i < starts.length; i++) {
    if (done(starts[i]!.plan) <= done(starts[i - 1]!.plan))
      failures.push(
        `The saved plan did not move after ${starts[i - 1]!.step}: ${done(starts[i]!.plan)} done when ${starts[i]!.step} started`,
      );
  }
  return failures;
}

/**
 * The progress-after-fold check (INF-9157): read from what the host saved, empty when it holds.
 * Rebase and generate finished before the fold and the gate before the bundle, so three items
 * read done when the bundle starts; every item reads done or skipped when the turn ends.
 * Step order is kept in `stepStarts` but not scored here.
 */
export function scoreProgressAfterFold(run: EvalRun): string[] {
  const state = run.state as EvalRun["state"] & {
    stepStarts?: StepStart[];
    finalPlan?: string[] | null;
  };
  const failures: string[] = [];
  if (!run.endedNormally) failures.push("The case did not end normally");
  const bundle = state.stepStarts?.find((start) => start.step === "bundle");
  if (!bundle) failures.push("The bundle step never started");
  else if (done(bundle.plan) < 3)
    failures.push(`${done(bundle.plan)} items read done when bundle started, not 3 or more`);
  const open = (state.finalPlan ?? []).filter((item) => item === "current" || item === "next");
  if (!state.finalPlan) failures.push("No saved plan at the turn's end");
  else if (open.length)
    failures.push(`${open.length} items still read current or next at the turn's end`);
  return failures;
}

export const evaluation = {
  name: "progress-cadence",
  cases: [...[1, 2, 3].map(cadenceCase), ...[1, 2, 3].map(foldCase)],
  host: progressHost,
  // A brief note, four steps with a note after each and the report take ten requests when each
  // goes alone; twelve leave room for one more note or a refused call before the report.
  builderCalls: 12,
  wholeAllowances: true,
};
