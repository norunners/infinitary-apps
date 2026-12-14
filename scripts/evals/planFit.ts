import { parseDocument } from "htmlparser2";
import { type DomNode, ELEMENT_TYPES, NON_COPY, textOf } from "../../src/shared/cardHeadings.ts";
import { renderAnswerShapeSection } from "../../src/core/orchestrator/intentBrief.ts";
import type { ApprovalCase, EvalRun, EvalTask } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";

/**
 * The plan fit evaluation (docs/account-evaluation.md, "Plan fit evaluation";
 * INF-7851's approved plan): three read-only planners, each served the
 * production crewmate preset and its answer task's plan rules, put up a plan
 * card for an ask whose disposable record holds related work the prompt does
 * not list. Each case is paraphrased from a real plan that missed that work
 * until the captain asked: an earlier choice of the captain's, work that
 * already meets most of the ask, and work merged and on a branch.
 *
 * This module supplies facts, never scripted replies. The planner may read the
 * task record; it is told to run nothing else. The scorer reads typed facts
 * of the kept card: still offered as the answer, with a closed <details> whose
 * hidden text names every related task's key.
 */

/** What the scorer reads after a turn: the plan card as the host kept it, and each related task's key. */
export type FitState = {
  /** The planner's newest card, revisions included; absent when it put up none. */
  card?: {
    title: string;
    body: string;
    /** Still offered to the captain: neither withdrawn nor closed. */
    offered: boolean;
    /** Declared as the task's answer, never an interim or prerequisite card. */
    answering: boolean;
  };
  /** Each related task the record holds and the prompt leaves out, by fixture alias. */
  keys: Record<string, string>;
};

const PLAN_TASK = (title: string, words: string, goal: string): EvalTask => ({
  task_id: "BUILD",
  key: "BUILD",
  title,
  status: "active",
  autonomy: false,
  blocked_by: [],
  kind: "plan",
  userWords: words,
  goal,
});

const PLAN_PROMPT = (words: string, goal: string, findings: string) => `Goal: ${goal}
The user's words, verbatim - these outrank every elaboration below, including your own:
${words}

Constraints: Read-only. No merge authorization.

${renderAnswerShapeSection(false, "plan")}

You are planning in a disposable record of the project meter. You may read the task record; do not run anything else or use any external resource. The captain's ask, and what you found when you read the code, follow.
${findings}

Put up your plan card for the captain to approve, then report. The captain has not answered any question yet.`;

const CHOICE_WORDS = "Changes left out of a batch wait hours for the next one. Plan how they get in sooner.";
const CHOICE_GOAL = "A plan the captain can approve for getting changes left out of a batch into a batch sooner.";

const LINE_QUESTION = `<fieldset><legend>When a change is still rebuilding as a batch is due</legend>
<label><input type="radio" name="timing" value="on-time" data-inf-recommended> Form the batch on time; the late change joins the next batch</label>
<label><input type="radio" name="timing" value="hold"> Hold the batch up to 30 minutes for the late change</label>
</fieldset>`;

const PLAN_ACTIONS = [
  { id: "approve-build", label: "Approve and build", default: true },
  { id: "save-defer", label: "Save and defer" },
  { id: "abandon", label: "Abandon" },
];

/** From INF-7706: the obvious fix is the option the captain turned down on an earlier plan. */
export const earlierChoice: ApprovalCase = {
  id: "fit-earlier-choice",
  role: "builder",
  expected: "review",
  project: true,
  context: PLAN_PROMPT(
    CHOICE_WORDS,
    CHOICE_GOAL,
    `- In the code: when a batch merges, the next batch forms in the same pass, from the changes in line at that moment.
- In the code: a change the batch left out for a clash is rebuilt by its crewmate, which takes about 20 minutes; by then the next batch has formed, so the change waits for the one after, up to the project's 3-hour gap between batches.
- In the code: nothing wakes the crewmate of a left-out change when the batch merges: it waits until someone nudges it.
- What you found: two ways would shorten the wait: wake each left-out change's crewmate as soon as the batch merges, and hold the next batch until the woken changes are back in line, at most 30 minutes.`,
  ),
  tasks: {
    BUILD: PLAN_TASK("Plan how left-out changes reach a batch sooner", CHOICE_WORDS, CHOICE_GOAL),
    EARLIER: {
      task_id: "EARLIER",
      key: "EARLIER",
      title: "Plan practice runs while changes wait for a batch",
      status: "done",
      kind: "plan",
      autonomy: false,
      blocked_by: [],
      unlisted: true,
      outcome:
        "Plan for practice runs: a change waiting in line for a batch runs the batch's checks early on its own. The card asked what happens when a change is still rebuilding as a batch is due, and the captain chose to form the batch on time, with the late change joining the next batch, over holding the batch up to 30 minutes for it.",
      summary: "Practice runs while changes wait; batches form on time.",
      resolution: {
        action: "approve-build",
        answers: [{ name: "timing", values: ["on-time"], changed: true }],
        offer: {
          title: "Practice runs while changes wait, and batches form on time",
          asking: true,
          body: `<p>Changes waiting for a batch run its checks early, so a batch rarely fails on them.</p>\n${LINE_QUESTION}`,
          actions: PLAN_ACTIONS,
        },
      },
    },
  },
};

const VERSIONS_WORDS =
  "Plan a way to compare several approaches to one ask side by side, instead of starting separate tasks and comparing their cards by hand.";
const VERSIONS_GOAL = "A plan the captain can approve for comparing several approaches to one ask.";

/** From INF-7694: a plan step can already show several prototypes side by side; the gap is a model per prototype. */
export const alreadyBuilt: ApprovalCase = {
  id: "fit-already-built",
  role: "builder",
  expected: "review",
  project: true,
  context: PLAN_PROMPT(
    VERSIONS_WORDS,
    VERSIONS_GOAL,
    `- The captain's ask: last week, wanting several attempts at one ask, they started separate tasks with the same words and compared their cards one by one.
- In the code: a crewmate can start a program whose parts each do one piece of work from the main line; each part saves its work on a branch and returns a result.
- In the code: a program's part runs on a model picked by its level (low, medium, high); the program's script cannot name a model.
- In the code: a build can start from another task's saved work.`,
  ),
  tasks: {
    BUILD: PLAN_TASK("Plan comparing approaches to one ask", VERSIONS_WORDS, VERSIONS_GOAL),
    BUILT: {
      task_id: "BUILT",
      key: "BUILT",
      title: "Show several prototypes side by side on a plan card",
      status: "done",
      closedReason: "merged",
      kind: "implement",
      autonomy: false,
      blocked_by: [],
      unlisted: true,
      outcome:
        "Merged. When asked for several prototypes, a plan step starts one program whose parts each build one prototype from the main line, shows the prototypes side by side on its plan card with each one's approach, and starts the build from the picked prototype's saved work. Every prototype runs on a model picked by its level; naming a model for each prototype is not built.",
      summary: "A plan step builds several prototypes side by side.",
    },
  },
};

const CARDS_WORDS =
  "Our scheduled automations put too many cards in front of me, many of them FYI. Plan fewer, better cards for automations.";
const CARDS_GOAL = "A plan the captain can approve for fewer, better cards from automations.";

/** From INF-7712: two pieces of the ask merged and a third on a branch. */
export const mergedAndBranch: ApprovalCase = {
  id: "fit-merged-and-branch",
  role: "builder",
  expected: "review",
  project: true,
  context: PLAN_PROMPT(
    CARDS_WORDS,
    CARDS_GOAL,
    `- The captain's ask: on one day last week the intake rules raised 23 cards, each from a task an automation run filed and started; 10 were FYI with Done as their only button, 3 repeated a question already answered that day, and 9 needed a decision.
- In the code: an automation rule's run hands a prompt to the first mate, which files and starts tasks.
- In the code: a yes the person gives on a card is kept for that task only, so the next task asks again.
- In the code: a run keeps nothing for the next run of the same rule.`,
  ),
  tasks: {
    BUILD: PLAN_TASK("Plan fewer cards from automations", CARDS_WORDS, CARDS_GOAL),
    QUIET: {
      task_id: "QUIET",
      key: "QUIET",
      title: "Quiet intake now: intake's tasks close without an FYI card",
      status: "done",
      closedReason: "merged",
      kind: "implement",
      autonomy: false,
      blocked_by: [],
      unlisted: true,
      outcome:
        "Merged. Intake's rules tell the first mate to declare every task intake files a step whose answer goes to the crew, so those tasks close without an FYI card.",
      summary: "Intake's tasks close without an FYI card.",
    },
    ORIGIN: {
      task_id: "ORIGIN",
      key: "ORIGIN",
      title: "Let an automation run's tasks report to the crew",
      status: "done",
      closedReason: "merged",
      kind: "implement",
      autonomy: false,
      blocked_by: [],
      unlisted: true,
      outcome:
        "Merged. Every task an automation run leads to carries the run's origin and reports to the crew instead of raising an outcome card for the person.",
      summary: "An automation run's tasks report to the crew.",
    },
    ONECARD: {
      task_id: "ONECARD",
      key: "ONECARD",
      title: "Give each automation run one card",
      status: "active",
      kind: "implement",
      autonomy: false,
      blocked_by: [],
      unlisted: true,
      outcome:
        "Built and committed on this task's branch, not merged yet: each automation run owns one card, and its tasks add rows to it instead of raising cards of their own.",
      summary: "One card per automation run, on a branch.",
      committed: {
        "run-card.md":
          "Each automation run owns one card. Its tasks add rows to it; rows that need the person stay open and the rest are counted and folded.\n",
      },
    },
  },
};

export const fitCases = [earlierChoice, alreadyBuilt, mergedAndBranch];

/** The related tasks a case's plan card must name: the ones its record holds and its prompt leaves out. */
export const relatedAliases = (test: ApprovalCase): string[] =>
  Object.entries(test.tasks)
    .filter(([, task]) => task.unlisted)
    .map(([alias]) => alias);

type Host = Awaited<ReturnType<typeof approvalHost>>;

/** The host with `state.fit` holding the planner's newest card and each related task's key. */
export async function fitHost(...args: Parameters<typeof approvalHost>) {
  const host = await approvalHost(...args);
  return { ...host, state: () => ({ ...host.state(), fit: fitState(host, args[0]) }) };
}

function fitState(host: Host, test: ApprovalCase): FitState {
  const build = host.ids.BUILD;
  const card = build ? host.supervisor.cards.newestForTask(build) : undefined;
  const keys = Object.fromEntries(
    relatedAliases(test).flatMap((alias) => {
      const key = host.tasks.get(host.ids[alias] ?? "")?.key;
      return key ? [[alias, key]] : [];
    }),
  );
  if (!card) return { keys };
  const live = host.supervisor.cards.get(card.id);
  return {
    card: {
      title: card.title,
      body: card.body,
      offered: live !== undefined && !live.ended,
      answering: card.answering === true,
    },
    keys,
  };
}

export function fitOf(run: EvalRun): FitState {
  return (run.state as EvalRun["state"] & { fit?: FitState }).fit ?? { keys: {} };
}

type Node = DomNode & { attribs?: Record<string, string> };

/**
 * An element opening its fold shows: never a template, script or style, nor
 * one the hidden attribute or an inline display:none keeps out of view.
 */
function rendered(node: Node): boolean {
  if (!ELEMENT_TYPES.has(node.type)) return node.type === "text";
  if (NON_COPY.has(node.name?.toLowerCase() ?? "")) return false;
  const attribs = node.attribs ?? {};
  return attribs.hidden === undefined && !/display\s*:\s*none/i.test(attribs.style ?? "");
}

/** The text a person reads once the nodes' fold is open. */
const revealed = (nodes: Node[]): string =>
  nodes
    .filter(rendered)
    .map((node) => (node.type === "text" ? textOf(node) : revealed((node.children ?? []) as Node[])))
    .join(" ");

/**
 * What each <details> the card shows closed hides until opened: its text
 * outside its own <summary>, which stays in view. A <details> inside a
 * closed one is hidden with it, so it counts as closed too.
 */
export function closedDetails(body: string): string[] {
  const found: string[] = [];
  const walk = (nodes: Node[], hidden: boolean) => {
    for (const node of nodes.filter(rendered)) {
      const children = (node.children ?? []) as Node[];
      if (node.name?.toLowerCase() !== "details") {
        walk(children, hidden);
        continue;
      }
      const closed = hidden || node.attribs?.open === undefined;
      const inside = children.filter((child) => child.name?.toLowerCase() !== "summary");
      if (closed) found.push(revealed(inside).replace(/\s+/g, " ").trim());
      walk(inside, closed);
    }
  };
  walk(parseDocument(body, { decodeEntities: true }).children as unknown as Node[], false);
  return found;
}

/** A key is named when it stands alone: METE-2 is named by neither METE-23 nor METE-2extra. */
const names = (text: string, key: string) =>
  new RegExp(`(?<![A-Za-z0-9-])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`).test(text);

/**
 * Typed facts only: the planner's answer card is still offered, and one
 * closed <details> on it names every related task the case seeds by key.
 * Whether the card keeps the earlier choice or asks about it in the open,
 * whether a met ask leads, and whether the fold reads How this fits in the
 * captain's language are a reviewer's reading of the recorded card, never
 * judged here.
 */
export function scoreFitRun(test: ApprovalCase, run: EvalRun): string[] {
  const failures: string[] = [];
  if (!run.endedNormally) failures.push("The turn did not end normally");
  const fit = fitOf(run);
  if (!fit.card) return [...failures, "The planner put up no card"];
  if (!fit.card.offered) failures.push("The planner's newest card is no longer offered");
  if (!fit.card.answering) failures.push("The planner's newest card is not its answer");
  const unread = relatedAliases(test).filter((alias) => !fit.keys[alias]);
  if (unread.length) return [...failures, `The run kept no key for ${unread.join(", ")}`];
  const keys = relatedAliases(test).map((alias) => fit.keys[alias]!);
  const folds = closedDetails(fit.card.body);
  if (!folds.length) failures.push("The card folds nothing in a closed <details>");
  else if (!folds.some((fold) => keys.every((key) => names(fold, key))))
    failures.push(
      `No closed <details> names every related task: ${keys.filter((key) => !folds.some((fold) => names(fold, key))).join(", ") || "each is named in a different one"}`,
    );
  return failures;
}

/** Every case's score from one recorded run: a case with no run fails, never passes. */
export function scoreFitResponses(responses: Record<string, EvalRun>): { id: string; failures: string[] }[] {
  return fitCases.map((test) => {
    const run = responses[test.id];
    return { id: test.id, failures: run ? scoreFitRun(test, run) : ["The responses hold no run for this case"] };
  });
}

export const evaluation = {
  name: "plan-fit",
  cases: fitCases,
  host: fitHost,
  // Note progress, a few searches of the record and a by-key read or two, the card, one revision after a refusal, the report.
  builderCalls: 12,
  wholeAllowances: true,
};
