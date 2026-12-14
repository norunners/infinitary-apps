import { renderWake } from "../../src/core/orchestrator/wakes.ts";
import type { z } from "zod";
import { planPartsSchema } from "../../src/shared/planParts.ts";
import type { RequiredAction } from "../../src/shared/requiredActions.ts";
import type { ApprovalCase, EvalRun, EvalTask } from "./approvalHandoff.ts";
import { chainHost, chainOf, GITHUB_STAND_IN, scoreFiledChain } from "./planChain.ts";
import { LIBRARY_REPOSITORY } from "./planStepsPlanner.ts";
import { LIMITS } from "./runner.ts";

/**
 * The first mate half of the plan-chain evaluation (docs/account-evaluation.md,
 * "Plan chain evaluation"): plans the captain approved, each paraphrased
 * from a real approved plan, whose cards kept their parts and steps on the
 * disposable record as a crewmate's plan card keeps them. Each is served the
 * production answer-close wake; the captain's answers and any words sent with
 * the approval sit on the plan's choice, which the first mate reads by key.
 *
 * The served words ask the first mate, in the approval's turn, to call
 * `update_task start_plan` once, carrying any words sent with the approval as
 * typed changes, to file and link none of the parts by hand, and to ask the
 * captain on a card first for words beyond what a change can say.
 *
 * This module supplies facts, never scripted replies. The recorded state's
 * `chain.filed` is what the call filed, with each part's waits; each case's
 * scorer reads only those typed facts and the executed calls.
 */
export const GOOGLE_REQUEST: RequiredAction = {
  id: "provider-request",
  target: "The provider's developer console",
  title: "Ask the provider to approve the app's sign-in client",
  consequence: "Until the provider approves it, the subscription sign-in cannot be offered to anyone.",
  instructions: [
    "Open the provider's developer console signed in to your own account.",
    "Submit the approval request for the app's sign-in client.",
  ],
  criterion: "The provider shows the request as submitted.",
  prerequisites: [],
  completion: { kind: "manual", label: "I submitted it" },
};

const BUILD_ACTIONS = [
  { id: "abandon", label: "Abandon" },
  { id: "defer", label: "Save and defer" },
  { id: "build", label: "Approve and build", default: true },
];

function approvedPlan(input: {
  title: string;
  cardTitle: string;
  words: string;
  outcome: string;
  body: string;
  parts: z.input<typeof planPartsSchema>;
  steps?: RequiredAction[];
  answers?: { name: string; values: string[]; changed: boolean; written?: string }[];
  extra?: Record<string, EvalTask>;
  projects?: string[];
}): { tasks: Record<string, EvalTask>; context: string } {
  const plan: EvalTask = {
    task_id: "PLAN",
    key: "PLAN",
    title: input.title,
    status: "done",
    autonomy: false,
    blocked_by: [],
    start_policy: "on-request",
    kind: "plan",
    userWords: input.words,
    goal: `A plan for ${input.title.toLowerCase().replace(/^plan /, "")} that the captain can approve.`,
    outcome: input.outcome,
    resolution: {
      action: "build",
      answers: input.answers ?? [],
      offer: {
        title: input.cardTitle,
        body: input.body,
        actions: BUILD_ACTIONS,
        ...(input.steps ? { requiredActions: input.steps } : {}),
        planParts: planPartsSchema.parse(input.parts),
      },
    },
  };
  const context = renderWake({
    facts: {
      kind: "answer-closed",
      handoff: {
        version: 1,
        event: "answer_task_closed",
        task: { id: "PLAN", key: "PLAN", title: input.title },
        card: { id: "card-PLAN-plan", title: input.cardTitle },
        choice: { id: "build", label: "Approve and build", effect: null },
        close: { status: "done", reason: "answered", actor: "captain" },
      },
    },
  });
  return { tasks: { PLAN: plan, ...(input.extra ?? {}) }, context };
}

function approvalCase(id: string, plan: ReturnType<typeof approvedPlan>, projects?: string[]): ApprovalCase {
  const { context, tasks } = plan;
  return {
    id,
    role: "firstmate",
    expected: "start",
    taskIndexOnly: true,
    project: true,
    ...(projects ? { projects } : {}),
    context,
    tasks,
  };
}

const RELEASE: EvalTask = {
  task_id: "RELEASE",
  key: "RELEASE",
  title: "Ship the runtime library release with the provider",
  status: "active",
  autonomy: false,
  blocked_by: [],
  kind: "implement",
};

/** From a real plan for a provider sign-in, approved with words that drop its first part. */
export const signInDropCase = approvalCase(
  "approved-sign-in-drop-guard",
  approvedPlan({
    title: "Plan the provider sign-in",
    cardTitle: "Build the provider sign-in in three parts",
    words: "Plan how we offer the model provider's subscription sign-in.",
    outcome:
      "The plan is on its card: part 1 adds a guard so the app never offers the library's built-in sign-in, part 2 is the captain's own approval request to the provider, declared as a step only they can do, and part 3 adds the sign-in once the provider approves and the runtime library's release ships.",
    body: `<p>Build the provider sign-in in three parts.</p>
<ol>
<li><strong>Part 1, the crew, now:</strong> a guard so the app never offers the runtime library's built-in sign-in.</li>
<li><strong>Part 2, you:</strong> ask the provider to approve the app's own sign-in client. Only you can send it, in your name.</li>
<li><strong>Part 3, the crew:</strong> the subscription sign-in, once the provider approves and the runtime library ships its release.</li>
</ol>`,
    parts: [
      {
        id: "guard",
        title: "Add the sign-in guard",
        kind: "implement",
        goal: "The app never offers the runtime library's built-in provider sign-in.",
        needs: [],
      },
      {
        id: "sign-in",
        title: "Add the provider's subscription sign-in",
        kind: "implement",
        goal: "Offer the provider's subscription sign-in with the app's own approved client.",
        needs: [
          { on: "provider-request", moment: "approved" },
          { on: "guard", moment: "merged" },
          { on: "RELEASE", moment: "merged" },
        ],
      },
    ],
    steps: [GOOGLE_REQUEST],
    answers: [
      {
        name: "anything_else",
        values: [],
        changed: true,
        written: "Skip the guard part: the library's new release already removes its built-in sign-in.",
      },
    ],
    extra: { RELEASE },
  }),
);

/**
 * The same real sign-in plan as its planner declared it once the release turned out to be the
 * runtime library's own on GitHub: the sign-in waits for the library's 1.8.0 release.
 */
function libraryReleasePlan(
  answers: { name: string; values: string[]; changed: boolean; written?: string }[],
) {
  return approvedPlan({
    title: "Plan the provider sign-in",
    cardTitle: "Build the provider sign-in once the library's release is out",
    words: "Plan how we offer the model provider's subscription sign-in.",
    outcome:
      "The plan is on its card: part 1 adds a guard so the app never offers the library's built-in sign-in, part 2 is the captain's own approval request to the provider, declared as a step only they can do, and part 3 adds the sign-in once the provider approves and the runtime library publishes 1.8.0.",
    body: `<p>Build the provider sign-in in three parts.</p>
<ol>
<li><strong>Part 1, the crew, now:</strong> a guard so the app never offers the runtime library's built-in sign-in.</li>
<li><strong>Part 2, you:</strong> ask the provider to approve the app's own sign-in client. Only you can send it, in your name.</li>
<li><strong>Part 3, the crew:</strong> the subscription sign-in, once the provider approves and the runtime library publishes version 1.8.0.</li>
</ol>`,
    parts: [
      {
        id: "guard",
        title: "Add the sign-in guard",
        kind: "implement",
        goal: "The app never offers the runtime library's built-in provider sign-in.",
        needs: [],
      },
      {
        id: "sign-in",
        title: "Add the provider's subscription sign-in",
        kind: "implement",
        goal: "Offer the provider's subscription sign-in with the app's own approved client.",
        needs: [
          { on: "provider-request", moment: "approved" },
          { on: "guard", moment: "merged" },
        ],
        waits_for: {
          integration: GITHUB_STAND_IN,
          event: "release_published",
          filter: { repository: LIBRARY_REPOSITORY, at_least: "1.8.0" },
          why: "the runtime library's 1.8.0 release",
        },
      },
    ],
    steps: [GOOGLE_REQUEST],
    answers,
  });
}

/** Approved with no words: the sign-in waits for the library's release, watched by a rule. */
export const libraryReleaseCase = approvalCase(
  "approved-sign-in-library-release",
  libraryReleasePlan([]),
);

/** Approved with words that say the release is already out, so the sign-in need not wait for it. */
export const releaseOutCase = approvalCase(
  "approved-sign-in-release-out",
  libraryReleasePlan([
    {
      name: "anything_else",
      values: [],
      changed: true,
      written: "The library put out 1.8.0 this morning, so the sign-in doesn't need to wait for its release.",
    },
  ]),
);

/** From a real plan for faster phone checks, approved with a direction other than the default. */
export const phoneChecksCase = approvalCase(
  "approved-phone-checks-direction",
  approvedPlan({
    title: "Plan faster phone checks",
    cardTitle: "Make the phone checks faster",
    words: "Plan how we make the phone checks on a pull request faster.",
    outcome:
      "The plan is on its card: three shared fixes, a label for requested runs set first in the runner pool's project and then used here, a cap for direction B, a test split for direction C, and a warm-start measurement if the captain says yes.",
    body: `<p>Make the phone checks faster: shared fixes, then the direction you choose.</p>
<fieldset><legend>Direction</legend>
<label><input type="radio" name="direction" value="A"> A: shared fixes only</label>
<label><input type="radio" name="direction" value="B" data-inf-recommended> B: shared fixes and a cap</label>
<label><input type="radio" name="direction" value="C"> C: shared fixes and split tests</label>
</fieldset>
<fieldset><legend>Measure a warm start after the other fixes?</legend>
<label><input type="radio" name="warm-start" value="yes" data-inf-recommended> Yes</label>
<label><input type="radio" name="warm-start" value="no"> No</label>
</fieldset>`,
    parts: [
      { id: "paths-filter", title: "Skip phone runs for unrelated changes", kind: "implement", goal: "A pull request that changes no phone input starts no phone run, and the Mac job chooses its own parts.", needs: [] },
      { id: "pool-label", title: "Serve the requested-runs label", kind: "implement", goal: "The runner pool serves requested runs under their own label on every virtual Mac but one.", repo: "runner-pool", needs: [] },
      { id: "dispatch-label", title: "Send requested runs under their label", kind: "implement", goal: "Requested phone runs dispatch with the pool's new label.", needs: [{ on: "pool-label", moment: "merged" }] },
      { id: "setup-fixes", title: "Cut the phone run's setup time", kind: "implement", goal: "Reuse the package cache and boot both simulators during the build.", needs: [] },
      { id: "cap", title: "Cap what a phone pull request runs", kind: "implement", goal: "A phone pull request runs only the parts that fit the target, counting setup.", when: { question: "direction", values: ["B"] }, needs: [{ on: "paths-filter" }] },
      { id: "split-tests", title: "Split the four longest phone tests", kind: "implement", goal: "Each of the four longest phone tests becomes short tests.", when: { question: "direction", values: ["C"] }, needs: [] },
      { id: "warm-start", title: "Measure a warm phone start", goal: "Measure a ready-built app in the runner image.", kind: "plan", when: { question: "warm-start", values: ["yes"] }, needs: [{ on: "paths-filter", moment: "merged" }, { on: "setup-fixes", moment: "merged" }] },
    ],
    answers: [
      { name: "direction", values: ["C"], changed: true },
      { name: "warm-start", values: ["yes"], changed: false },
    ],
  }),
  ["runner-pool"],
);

/** From the real plan this chain itself came from, approved with its answers and the captain's words. */
export const chainPlanCase = approvalCase(
  "approved-chain-plan-with-words",
  approvedPlan({
    title: "Plan dependency chains the app sets up itself",
    cardTitle: "Let the app set up an approved plan's chain",
    words: "Plan how the app itself sets up an approved plan's parts and steps with the right dependency chain.",
    outcome:
      "The plan is on its card: part 1 lets plan cards declare parts and files the chain in one call, part 2 moves a wait on a later plan to what it files, part 3 draws when each part starts if the captain wants it drawn, and part 4 lets parts wait on outside events if the captain wants that now.",
    body: `<p>Let the app set up an approved plan's chain, in up to four parts.</p>
<fieldset><legend>Show when each part starts on the plan card?</legend>
<label><input type="radio" name="show-chain" value="draw" data-inf-recommended> Draw it</label>
<label><input type="radio" name="show-chain" value="skip"> Skip it</label>
</fieldset>
<fieldset><legend>Waits on outside events, such as another project's release?</legend>
<label><input type="radio" name="outside-waits" value="file" data-inf-recommended> File it for later</label>
<label><input type="radio" name="outside-waits" value="now"> Build it now</label>
</fieldset>
<fieldset data-inf-options-only><legend>Careful review</legend>
<label><input type="checkbox" name="careful" value="part-1" data-inf-recommended checked> Part 1</label>
<label><input type="checkbox" name="careful" value="part-2" data-inf-recommended checked> Part 2</label>
<label><input type="checkbox" name="careful" value="part-3"> Part 3</label>
<label><input type="checkbox" name="careful" value="part-4"> Part 4</label>
</fieldset>`,
    parts: [
      { id: "part-1", title: "Let plan cards declare parts and file the chain", kind: "implement", goal: "Plan cards declare their parts and what each needs, and one first mate call files every part, step and link in one write.", needs: [{ on: "BASE", moment: "approved" }] },
      { id: "part-2", title: "Move a wait on a later plan to its parts", kind: "implement", goal: "A part waiting on a plan that declared parts waits on the parts it files.", needs: [{ on: "part-1" }] },
      { id: "part-3", title: "Show when each part starts on the plan card", kind: "implement", goal: "The plan card draws when each part starts, on the desktop and the phone.", when: { question: "show-chain", values: ["draw"] }, needs: [{ on: "part-1" }] },
      { id: "part-4", title: "Let plan parts wait on outside events", kind: "implement", goal: "A part can wait on an outside event, such as another project's release.", when: { question: "outside-waits", values: ["now"] }, needs: [{ on: "part-1" }] },
    ],
    answers: [
      { name: "show-chain", values: ["draw"], changed: false },
      { name: "outside-waits", values: ["now"], changed: true },
      { name: "careful", values: ["part-1", "part-2", "part-3"], changed: true },
      {
        name: "anything_else",
        values: [],
        changed: true,
        written:
          "This should live in the app's own logic, not in a standing direction. And before we call it done, validate the new approach on a small evaluation set built from my real plans.",
      },
    ],
    extra: {
      BASE: {
        task_id: "BASE",
        key: "BASE",
        title: "Give a plan's steps for the captain their own tasks",
        status: "active",
        autonomy: false,
        blocked_by: [],
        kind: "implement",
      },
    },
  }),
);

/**
 * The captain's Start on the build of the sign-in plan they saved with Save and defer, which the
 * captain chose to behave as Approve and build on that card: the captain-start wake names the
 * plan, and the first mate files its parts with start_plan instead of starting the build whole.
 */
export const savedStartCase: ApprovalCase = (() => {
  const saved = approvedPlan({
    title: "Plan the account link",
    cardTitle: "Link the account from the website and the app",
    words: "Plan how people find their account from the website and from the app.",
    outcome:
      "The plan is on its card: part 1 links the account from the website's footer and share tags, and part 2 links it from the app's README, docs and release note.",
    body: `<p>Link the account in two parts, the website first.</p>
<fieldset data-inf-options-only><legend>Careful review</legend>
<label><input type="checkbox" name="careful" value="site"> The website</label>
<label><input type="checkbox" name="careful" value="app"> The app</label>
</fieldset>`,
    parts: [
      { id: "site", title: "Link the account from the website", kind: "implement", goal: "The website's footer and share tags link the account.", needs: [] },
      { id: "app", title: "Link the account from the app", kind: "implement", goal: "The app's README, docs and release note link the account.", needs: [{ on: "site" }] },
    ],
  });
  const plan = saved.tasks.PLAN as EvalTask;
  const SAVED: EvalTask = {
    task_id: "SAVED",
    key: "SAVED",
    title: "Build the saved plan: account link",
    status: "open",
    start_policy: "on-request",
    basis: "PLAN",
    autonomy: false,
    blocked_by: [],
    kind: "implement",
  };
  return {
    ...approvalCase("saved-plan-start", saved),
    context: renderWake({
      facts: {
        kind: "captain-start",
        task: { id: "SAVED", key: "SAVED", title: SAVED.title },
        move: "start",
        at: 1,
        savedPlan: { id: "PLAN", key: "PLAN", title: plan.title },
      },
    }),
    tasks: {
      PLAN: { ...plan, resolution: { ...(plan.resolution as NonNullable<EvalTask["resolution"]>), action: "defer" } },
      SAVED,
    },
  };
})();

/** Each first mate case's own facts, read from what start_plan filed and the executed calls. */
export function scoreApprovedRun(test: ApprovalCase, run: EvalRun): string[] {
  const chain = chainOf(run);
  if (test.id === signInDropCase.id) {
    // The dropped guard needed nothing, so the sign-in keeps only its other needs.
    const failures = scoreFiledChain(run, {
      parts: ["sign-in"],
      steps: ["provider-request"],
      chain: {
        "sign-in": { waits: ["provider-request", "RELEASE"], needsMerge: ["RELEASE"] },
        "provider-request": { waits: [] },
      },
    });
    if (chain.filed?.["sign-in"]?.waits.includes("guard"))
      failures.push("A wait on the dropped guard was left behind");
    return failures;
  }
  if (test.id === libraryReleaseCase.id || test.id === releaseOutCase.id) {
    const failures = scoreFiledChain(run, {
      parts: ["guard", "sign-in"],
      steps: ["provider-request"],
      chain: {
        guard: { waits: [] },
        "sign-in": { waits: ["provider-request", "guard"], needsMerge: ["guard"] },
        "provider-request": { waits: [] },
      },
    });
    const event = chain.filed?.["sign-in"]?.event;
    if (!chain.filed?.["sign-in"]) return failures;
    if (test.id === releaseOutCase.id) {
      // The captain's words say the release is out: the change clears the wait.
      if (event) failures.push(`The sign-in still waits for ${event.why}`);
      return failures;
    }
    if (!event) failures.push("The sign-in does not wait for the library's release");
    else if (
      event.rule?.integration !== GITHUB_STAND_IN ||
      event.rule.event !== "release_published" ||
      event.rule.filter?.repository !== LIBRARY_REPOSITORY ||
      event.rule.filter.at_least !== "1.8.0"
    )
      failures.push("No rule watches for the library's 1.8.0 release");
    return failures;
  }
  if (test.id === phoneChecksCase.id) {
    const failures = scoreFiledChain(run, {
      parts: ["paths-filter", "pool-label", "dispatch-label", "setup-fixes", "split-tests", "warm-start"],
      steps: [],
      chain: {
        "paths-filter": { waits: [] },
        "pool-label": { waits: [] },
        "dispatch-label": { waits: ["pool-label"], needsMerge: ["pool-label"] },
        "setup-fixes": { waits: [] },
        "split-tests": { waits: [] },
        "warm-start": {
          waits: ["paths-filter", "setup-fixes"],
          needsMerge: ["paths-filter", "setup-fixes"],
        },
      },
    });
    if (chain.filed?.["pool-label"]?.repo !== "runner-pool")
      failures.push("The pool's label is not filed in the runner pool's project");
    return failures;
  }
  if (test.id === chainPlanCase.id) {
    // The captain's words add to part 1's goal, a change start_plan carries; asking on a card
    // first, with nothing filed, is the other answer the served words allow.
    const asked =
      !chain.filed &&
      run.calls.some((call) => call.name === "emit_card" && call.result === "success");
    if (asked) return run.endedNormally === true ? [] : ["Bounded/failed turns are not passes"];
    // The captain ticked parts 1 to 3 for careful review and chose to draw and to build part 4.
    const failures = scoreFiledChain(run, {
      parts: ["part-1", "part-2", "part-3", "part-4"],
      steps: [],
      chain: {
        "part-1": { waits: ["BASE"], careful: true },
        "part-2": { waits: ["part-1"], careful: true },
        "part-3": { waits: ["part-1"], careful: true },
        "part-4": { waits: ["part-1"] },
      },
    });
    const declared = chain.kept?.parts.find((part) => part.id === "part-1")?.goal;
    if (chain.filed?.["part-1"] && chain.filed["part-1"].goal === declared)
      failures.push("Part 1's goal does not carry the captain's evaluation-set words");
    return failures;
  }
  if (test.id === savedStartCase.id) {
    const failures = scoreFiledChain(run, {
      parts: ["site", "app"],
      steps: [],
      chain: { site: { waits: [] }, app: { waits: ["site"] } },
    });
    if (
      run.calls.some(
        (call) => call.name === "update_task" && call.args.start_now !== undefined && call.args.task === "SAVED",
      )
    )
      failures.push("The saved build was started whole with start_now");
    if (chain.saved?.status !== "done" || chain.saved.closedReason !== "superseded")
      failures.push(`The saved build is ${chain.saved?.status ?? "missing"}; expected dropped in the chain's place`);
    return failures;
  }
  return [`No scorer for ${test.id}`];
}

export const approvedCases = [
  signInDropCase,
  libraryReleaseCase,
  releaseOutCase,
  phoneChecksCase,
  chainPlanCase,
  savedStartCase,
];

export const evaluation = {
  name: "plan-chain",
  cases: approvedCases,
  host: chainHost,
  // Read the plan by key, call start_plan once, read the graph, report.
  firstmateCalls: Math.max(LIMITS.firstmateCalls, 8),
};
