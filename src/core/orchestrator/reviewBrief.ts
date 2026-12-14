import { alreadyAllowedWords, type ServedAllowance } from "@shared/captainAllowances";
import type { HoldOverride } from "@shared/holds";
import { type LiveValidation, validationRevision } from "@shared/liveValidation";
import type { RoundLines } from "@shared/provenance";
import type { RepoDelivery } from "@shared/repos";
import type { RequiredAction } from "@shared/requiredActions";
import { roundLinesWords } from "@shared/vocabulary";
import type { SinceRead } from "@shared/work";
import { appTool } from "../axi/appToolWords";
import { deliveryText, USER_WORDS_PRECEDENCE } from "./briefLines";
import type { SpawnIntent } from "./intentBrief";
import { grownFrom, type ReviewHistoryEntry, renderReviewHistory } from "./reviewHistory";

/**
 * How a review brief opens when the builder's record holds no words of the
 * user's (INF-4072 finding 1), followed by the builder's goal.
 */
export const NO_RECORDED_WORDS_LEAD =
  "This task's record holds no words of the user's, so its goal stands in for them: wherever this brief says the user's words, read the change against this goal instead, and do not report the missing words as a finding. The goal: ";

/**
 * A check the project requires before a push, such as its gate and the
 * repeated rounds of edited tests, holds the push, never the code (INF-11899's
 * plan, part c), so a run longer than a review round cannot hold code
 * clearance at every version. Only the round whose pass hands the change to
 * its delivery confirms it at that exact head; the host ends a review there
 * when no scenario is recorded, or when the verdict accepts the run for that
 * head (the pass in `Reviews`, reviews.ts), and every other round names it owed.
 */
// i18n-exempt: served to the reviewer crewmate in its brief, stays English
const PUSH_CONDITION_LEAD =
  "Push condition: a check the project requires before a push, such as its gate or the repeated rounds of edited tests, holds the push, not the code. The builder runs it beside this review and states its result at the exact head in its report.";

// i18n-exempt: served to the reviewer crewmate in its brief, stays English
export const PUSH_CONDITION_OWED =
  "judge the code on the code: when the builder's report shows no passing result of such a check at your assigned head - still running, not yet started, or passed only at an earlier version - it is never a finding and never holds code clearance; name each such check once, in one line of your report text opening with Owed before the push:. A result the builder reports as failed at this head is read like any failing test: a finding when it shows a defect in the change.";

// i18n-exempt: served to the reviewer crewmate in its brief, stays English
export const PUSH_CONDITION_CONFIRM =
  "confirm that each such check passed at your assigned head, from the builder's report and evidence. A check whose result there is missing, still running, failed or from another version is a finding that blocks: severity error, action auto-fix, naming the check and the head it must pass at, so the builder runs it and reports again. A check that passed at this exact head needs no word from you.";

/** The push condition line for a round, by what the host does with its pass. */
export function pushConditionLine(validation: LiveValidation | undefined): string {
  // i18n-exempt: served to the reviewer crewmate in its brief, stays English
  if (!validation?.scenarioRevision)
    return `${PUSH_CONDITION_LEAD} No live proof is planned, so a pass in this round hands the change to its delivery: ${PUSH_CONDITION_CONFIRM}`;
  // i18n-exempt: served to the reviewer crewmate in its brief, stays English
  if (!validation.runs.length)
    return `${PUSH_CONDITION_LEAD} Live proof runs after the code passes and its read confirms the check, so in this round ${PUSH_CONDITION_OWED}`;
  // i18n-exempt: served to the reviewer crewmate in its brief, stays English
  return `${PUSH_CONDITION_LEAD} A pass whose live-proof verdict accepts the recorded run for your assigned head hands the change to its delivery; then ${PUSH_CONDITION_CONFIRM} When your verdict leaves proof to run again at this head, as when the difference since that run reaches a scenario, the proof read there confirms the check, so instead ${PUSH_CONDITION_OWED}`;
}

/**
 * What the host knows about the change a reviewer reads (delivery rigor
 * phase 2; review-before-PR since the captain's 2026-09-19 ruling). All of
 * it is host-established: the builder's title and last report off the
 * record, the branch and its committed head off the repository itself.
 * An already-open pull request does not replace that head. The Firstmate
 * names the task and relays the captain's words; it writes none of this.
 */
export type ReviewBriefFacts = {
  validation?: LiveValidation;
  proofFiles?: { run: number; id: string; file: string; poster?: string }[];
  builderTitle: string;
  /**
   * The builder's goal, standing in for the user's words when its record
   * holds none (INF-4072 finding 1): an older or app-made task the captain
   * still asked to review.
   */
  builderGoal?: string;
  /** The builder's branch; the review reads it before any PR exists. */
  branch: string;
  headSha: string;
  /**
   * The branch the change was read against, as a full ref, when it is not
   * the default branch the clone's `origin` names: the project's working
   * branch when set, or for a builder that followed its project to a new
   * address, that address's default branch.
   */
  base?: string;
  /**
   * The approved version of an earlier part the builder started on
   * (`shape.built_on`): the change under review is its own difference
   * against it, since that part was approved on its own.
   */
  builtOn?: { task: string; head: string };
  /** Present when a pull request is already open. It is not the review target. */
  prUrl?: string;
  /** The builder's last report, verbatim. */
  builderReport: string;
  /** The builder's evidence folder on this machine; evidence is never committed. */
  evidenceDir?: string;
  /** Committed paths at the assigned head, or null when that commit is not local. */
  changedFiles: string[] | null;
  /**
   * The commits and paths between the version a reviewer conversation last
   * read and the assigned head, read where the working copy lives; absent
   * when no read was asked for or a computer could not answer it.
   */
  sinceRead?: SinceRead;
  /** The change reading at the assigned commit, when it could be read. */
  changeReading?: string;
  /**
   * The change's lines at the assigned commit, read as the merge card reads
   * them (#411's plan, part size-each-round); absent when unread.
   */
  changeLines?: RoundLines;
  /**
   * The assigned commit's git tree id (INF-7520), when it could be read:
   * absent from a computer on an older contract.
   */
  filesTree?: string;
  /**
   * The version an earlier review of this change passed, when the
   * assigned commit is another one (INF-401). The review then reads only
   * what changed since that pass.
   */
  passedHead?: string;
  /**
   * The merge card the captain was reading when he pressed Review carefully
   * (INF-562): its title, the file it is saved whole in (or its body, when
   * no file could be written there), the pictures in it and its risk chart.
   */
  captainCard?: CaptainCardFacts;
  requiredActions?: RequiredAction[];
  /**
   * What was decided so far on this change, oldest first (INF-993): the
   * review rounds, the captain's answers and each validation answer, written
   * by the host from the record when the assignment is built.
   */
  history?: ReviewHistoryEntry[];
  /** The captain's override standing on the builder at this version (INF-1216). */
  override?: Pick<HoldOverride, "words" | "holds" | "until">;
  /** Each yes the captain gave on the builder's work, recorded from their click (INF-3170 piece 2). */
  allowed?: readonly ServedAllowance[];
  /**
   * The repair this version is, when its crewmate declared it unknown under
   * a kept merge approval and no separate assessment reads it: the review
   * settles its impact too (INF-8988 part 2).
   */
  repair?: RepairAssessmentFacts;
};

/** The merge card behind a careful review, as the captain read it (INF-562). */
export type CaptainCardFacts = {
  title: string;
  file?: string;
  body?: string;
  pictures?: string[];
  /** Each risk dimension as one line: its name, level and the builder's why. */
  risk?: string[];
};

/** The reviewer's section on the merge card the captain read (INF-562). */
function captainCardLines(card: CaptainCardFacts): string[] {
  return [
    `The captain asked for this review from the merge card they were reading, "${card.title}": they pressed Review carefully because the work looked risky to them. Read that card - its story and its risk chart - and weigh what it says against the diff; it is the builder's account of the change, not proof of it.`,
    ...(card.file
      ? [
          "It is saved whole - any script and style included - in this file on this machine; open it to read the card:",
          `- ${card.file}`,
        ]
      : card.body
        ? ["The card, as the captain read it:", card.body]
        : []),
    ...(card.pictures?.length
      ? [
          "The pictures in that card are files on this machine:",
          ...card.pictures.map((file) => `- ${file}`),
        ]
      : []),
    ...(card.risk?.length ? ["Its risk chart, as the builder declared it:", ...card.risk] : []),
    "",
  ];
}

/** How the review instruction opens; a scripted stand-in recognizes the reviewer by it. */
export const REVIEW_BRIEF_OPENING = "You are reviewing, not building";

/**
 * What the host knows about a repair its crewmate could not judge (FI3-663),
 * all off the record: the approval's heads, the repair's transition, the
 * paths each change touches, and the crewmate's account.
 */
export type RepairAssessmentFacts = {
  builderTitle: string;
  /** How the change is named where the project lives: "PR #23 <link>". */
  change: string;
  /** The captain's words the change was built for, when the record has them. */
  userWords?: string;
  approvedHead: string;
  fromHead: string;
  toHead: string;
  newBase: string;
  /**
   * The version the approved head was built on, which the approved change
   * is read from: the part under it, or a batch or practice version it was
   * rebuilt on (`approvedChangeBase`). Absent, the approved change is read
   * from where it meets `newBase`.
   */
  approvedBase?: string;
  /** Paths the approved change touches against its own base, and the repaired one against the base it sits on. */
  paths: { approved: string[]; repaired: string[] };
  evidence: string;
  validation: string;
};

/**
 * The reviewer's scope comparison (#411's plan, part outgrow-guidance),
 * served once the change has grown since its first reviewed round: the
 * wording is the draft that made real reviewers ask on changes that outgrew
 * their plan and stay quiet on ones within it (INF-10953). Code quality is
 * still judged whatever the size of the diff (INF-2645); size is evidence of
 * scope only, and judging "outgrown" stays with the reviewer. A function, so
 * the tasks tool is named in the served mode, never the one at import.
 */
export const outgrownPlanRules = () =>
  // i18n-exempt: served to the reviewer crewmate in its brief, stays English
  `Before listing findings, weigh the whole change against what was approved: the approved plan this work is built from, any size estimate in that plan or the builder's brief, and the captain's choices since. Read that plan with ${appTool("tasks")}: the builder's task record, this review's parent, names the task it is built from as its basis. "Whatever the size of the diff" is about judging code quality; for scope, the change's size and what it builds are evidence. Read the change's lines at each reviewed version - the review history below names them round by round, and the host's count under the changed-file checklist names them now - and what each round added. A change has clearly outgrown its plan when it is well past the plan's estimate, or, where the plan gives none, when review rounds have kept adding machinery the plan never named - new records, fields, states, recovery paths or subsystems - to answer findings, so that it is now several times its first reviewed size and the next fixes would extend that same machinery. Machinery that serves a guarantee the plan's goal implies still counts when the plan did not name that machinery: whether the guarantee is worth that size is the captain's call, not yours. Growth that only finishes what the plan named is not outgrowing it, and neither is growth a captain's answer already accepted, such as a choice to fix a problem now with more review rounds, until the change outgrows what that answer accepted. When the change has clearly outgrown its plan, record one ask-user finding with id scope-outgrown-plan: say how far it has grown (its lines at the first reviewed version and now, and what it builds that the plan did not name), quote the plan's nearest sentence, and offer three ways, each with a rough size: a smaller usable step (what it reuses, which guarantees it defers, what stays off meanwhile), a simpler design that keeps every guarantee, or going on as built; name the way you recommend. That round, send no auto-fix that extends the design: any finding whose fix would add to or widen that machinery - another field, state, check, rule or code path for it - becomes ask-user and names the scope finding, while an auto-fix that only restores default-branch behavior, rewords text or corrects a comment still goes. That is the pause: the builder makes no fix that extends the design until the captain answers. When the change has not outgrown its plan, record no scope finding.`;

export const REPAIR_ASSESSMENT_BRIEF_OPENING = "You are assessing a repair, not building";

function checklist(paths: RepairAssessmentFacts["paths"]): string[] {
  const approved = new Set(paths.approved);
  const repaired = new Set(paths.repaired);
  return [...new Set([...paths.approved, ...paths.repaired])].sort().map((path) => {
    const only = !repaired.has(path)
      ? " (only in the approved change)"
      : !approved.has(path)
        ? " (only in the repaired change)"
        : "";
    return `- ${JSON.stringify(path)}${only}`;
  });
}

/**
 * The brief of an independent repair assessment (FI3-663; FI3-304 section
 * 3's scope boundary, the captain's guard = builder): one bounded, read-only
 * look at whether a repair of an approved change kept it the change the
 * captain approved, answered with the one line the host reads.
 */
export function renderRepairAssessmentBrief(facts: RepairAssessmentFacts): string {
  const words = facts.userWords?.trim();
  return [
    `Goal: assess whether a repair of "${facts.builderTitle}" kept the change the captain approved, and report one impact line.`,
    "The impact report is the whole deliverable of this internal assessment; emit no card.",
    ...(words ? ["", "The captain's words the change was built for, verbatim:", words] : []),
    "",
    `${REPAIR_ASSESSMENT_BRIEF_OPENING}: change nothing, commit nothing, push nothing, run no tests. ${repairStory(facts)} The crewmate could not tell whether that kept the approved work as it was, so you decide, independently of it. ${repairDiffs(facts)}`,
    "",
    REPAIR_IMPACT_RULE,
    "",
    "Every path either change touches - judge each one; a path only one of them touches is the first place to look:",
    ...checklist(facts.paths),
    "",
    "Open your report with exactly one line, impact: none|changed-work|unknown, then say in a few lines what you compared and why it decides. Your first report is your verdict: the host reads that line and closes this task.",
    "",
    ...repairAccount(facts),
  ].join("\n");
}

/**
 * The repair a Careful review of its repaired version also settles (INF-8988
 * part 2): the same facts and the same impact line an independent repair
 * assessment answers, said once in the review's brief, so no second reader
 * starts for the same version.
 */
export function repairImpactSection(facts: RepairAssessmentFacts): string[] {
  // i18n-exempt: served to a crewmate reading a repair, stays English
  return [
    "",
    `This version is also a repair of an approved change, so your review settles its impact: no separate assessment reads it. ${repairStory(facts)} The crewmate could not tell whether that kept the approved work as it was. ${repairDiffs(facts)}`,
    REPAIR_IMPACT_RULE,
    "Every path either change touches; a path only one of them touches is the first place to look:",
    ...checklist(facts.paths),
    "Open your report text with exactly one line, impact: none|changed-work|unknown, before anything else; the host reads that line from the report that carries your typed review at this head. It is separate from your typed review: findings in the code do not make the impact changed-work, and a repair that kept the approved work is none even when the code needs fixes.",
    ...repairAccount(facts),
  ];
}

// i18n-exempt: served to a crewmate reading a repair, stays English
const REPAIR_IMPACT_RULE =
  "none: the repaired change does what the approved one did, whatever the repair was - such as resolved conflicts, an interface newer work renamed adapted without changing behavior, or a reworded commit message - with the tests and documents it directly needs. changed-work: anything else - new or removed behavior, unrelated fixes, weakened tests or protections, or edits the repair did not need. Who wrote a commit, how few lines changed, or edits only in conflicted files prove nothing. If you cannot settle it within this one look, answer unknown: unknown never merges.";

function repairStory(facts: RepairAssessmentFacts): string {
  // i18n-exempt: served to a crewmate reading a repair, stays English
  const builtOn = facts.approvedBase
    ? ` The approved change was built on ${facts.approvedBase}, the version its own difference is read from.`
    : "";
  // i18n-exempt: served to a crewmate reading a repair, stays English
  return `The captain approved merging ${facts.change} at ${facts.approvedHead}. Its crewmate then repaired it, from ${facts.fromHead} to ${facts.toHead}, on ${facts.newBase}.${builtOn}`;
}

function repairDiffs(facts: RepairAssessmentFacts): string {
  // i18n-exempt: served to a crewmate reading a repair, stays English
  const approvedBase =
    facts.approvedBase ?? `$(git merge-base ${facts.approvedHead} ${facts.newBase})`;
  // i18n-exempt: served to a crewmate reading a repair, stays English
  return `This repository's working copies share commits: the approved change is git diff ${approvedBase} ${facts.approvedHead}, the repaired one is git diff ${facts.newBase} ${facts.toHead}, and git range-diff ${approvedBase}..${facts.approvedHead} ${facts.newBase}..${facts.toHead} lines them up commit by commit.`;
}

function repairAccount(facts: RepairAssessmentFacts): string[] {
  // i18n-exempt: served to a crewmate reading a repair, stays English
  return [
    "The crewmate's account of the repair:",
    `Evidence: ${facts.evidence}`,
    `Validation at ${facts.toHead}: ${facts.validation}`,
  ];
}

/**
 * The live-validation record a reviewer reads (INF-4201 piece 2): what its
 * judgment turns on now - the current scenarios, runs, permissions and the
 * newest review - and only a count of the earlier plan revisions and
 * reviews, which made up most of a long record's bytes. A permission
 * carries the scenario as it was asked, so a check reworded under the same
 * id is still judged without the earlier plans.
 */
function assignedValidationLines(validation: LiveValidation | undefined): string[] {
  // i18n-exempt: served to the reviewer crewmate in its brief, stays English
  if (!validation) return ["Assigned live-validation record: null"];
  const served = servedValidation(validation);
  const left = leftOutValidation(validation);
  // i18n-exempt: served to the reviewer crewmate in its brief, stays English
  return [
    `Assigned live-validation record: ${JSON.stringify(served)}`,
    ...(left.length
      ? [
          `The builder's task record, this review's parent, also holds ${left.join(" and ")}, left out here; read them with ${appTool("tasks")} only when a finding turns on them.`,
        ]
      : []),
  ];
}

/** The part of the live-validation record a reviewer is served: all but earlier plans and reviews. */
export function servedValidation(validation: LiveValidation) {
  const { plans: _plans, reviews, ...current } = validation;
  const latest = reviews.at(-1);
  return { ...current, reviews: latest ? [latest] : [] };
}

/**
 * Each entry of the served record a reviewer judges, by a name that stays
 * the same while the entry is reworded: a scenario, run or permission by its
 * id, and the newest review, which replaces the one before it.
 */
export function servedValidationEntries(validation: LiveValidation): Map<string, unknown> {
  const served = servedValidation(validation);
  const entries = new Map<string, unknown>();
  // i18n-exempt: entry names served to the reviewer crewmate, stay English
  for (const scenario of served.scenarios) entries.set(`scenario ${scenario.id}`, scenario);
  // i18n-exempt: entry names served to the reviewer crewmate, stay English
  for (const run of served.runs) entries.set(`run ${run.id}`, run);
  // i18n-exempt: entry names served to the reviewer crewmate, stay English
  for (const permission of served.permissions)
    entries.set(`permission ${permission.request.id}`, permission);
  const review = served.reviews.at(-1);
  // i18n-exempt: entry names served to the reviewer crewmate, stay English
  if (review) entries.set("newest review", review);
  return entries;
}

/** What the served record leaves out, counted: earlier scenario revisions and reviews. */
function leftOutValidation(validation: LiveValidation): string[] {
  const { plans, reviews } = validation;
  const counted = (count: number, what: string) =>
    count > 0 ? [`${count} earlier ${what}${count === 1 ? "" : "s"}`] : [];
  // i18n-exempt: served to the reviewer crewmate in its brief, stays English
  return [
    ...counted(
      plans.filter((plan) => plan.revision < validation.scenarioRevision).length,
      "scenario revision",
    ),
    ...counted(reviews.length - 1, "review"),
  ];
}

/**
 * The parts of a reviewer's assignment, in the order the brief serves them.
 * A handoff inside the same reviewer conversation serves only the parts
 * that changed since its last read (`renderReviewHandoff`), so each part is
 * judged changed or not on its own.
 */
export type ReviewBriefPart = {
  key: ReviewBriefPartKey;
  lines: string[];
};

export type ReviewBriefPartKey =
  | "words"
  | "goal"
  | "instruction"
  | "scope"
  | "outgrown"
  | "coverage"
  | "checklist"
  | "verdict"
  | "honor"
  | "history"
  | "allowed"
  | "validationRules"
  | "pushCondition"
  | "validation"
  | "proofFiles"
  | "report"
  | "evidence"
  | "captainCard"
  | "steps"
  | "delivery"
  | "repair";

/**
 * The reviewer's brief, byte-stable like the escalation brief. The captain's
 * words stay the verbatim, outranking section; the review instruction is
 * the fixed text, aligned to the no-mistakes review prompt the captain has
 * battle-tested (2026-09-19): what to read, what not to run, the severity
 * and action vocabulary, the full-pass and genuinely-matters rules, the
 * risk ladder, the ignore-list convergence rule, and the two lines the
 * host parses (`verdict:` first, `risk:` last). A brief with no captain
 * words is a loud failure: the reviewer judges the change against them, so
 * there is nothing to review without them. A review after an earlier pass
 * names that passed version and reads only the difference since it.
 */
export function renderReviewBrief(
  intent: SpawnIntent,
  delivery: RepoDelivery,
  facts: ReviewBriefFacts,
): string {
  return reviewBriefParts(intent, delivery, facts)
    .parts.flatMap((part) => part.lines)
    .join("\n");
}

/** The brief's parts, and the sentence naming the assigned commit that a handoff repeats. */
export function reviewBriefParts(
  intent: SpawnIntent,
  delivery: RepoDelivery,
  facts: ReviewBriefFacts,
): {
  parts: ReviewBriefPart[];
  target: string;
  against: string;
  from: string;
  passed: string | null;
} {
  const words = intent.userWords.trim();
  const standIn = facts.builderGoal?.trim();
  if (!words && !standIn) {
    throw new Error(
      "A review brief needs the user's words: the reviewer reads the change against them, so pass them as user_words.",
    );
  }
  // A builder whose record holds no words of the user's is read against its
  // goal, said as such, never passed off as their words (INF-4072 finding 1).
  const userWords = words
    ? [USER_WORDS_PRECEDENCE, words]
    : [`${NO_RECORDED_WORDS_LEAD}${JSON.stringify(standIn)}`];
  // The branch the change is read against, by its ref where it is not origin's default branch.
  const from = facts.base ?? "<default>";
  // i18n-exempt: served to the reviewer crewmate in its brief, stays English
  const against = facts.base
    ? `${facts.base}, the branch work goes into where the project lives now`
    : "the default branch";
  const assigned = facts.builtOn
    ? `Review branch ${facts.branch} at head ${facts.headSha} - this repository's worktrees share refs, so read the diff of the assigned commit yourself. It started on ${facts.builtOn.head}, the version of ${facts.builtOn.task} whose merge the captain approved on its own, so the change under review is only its difference against that version (git diff ${facts.builtOn.head}...${facts.headSha}); a path only ${facts.builtOn.task} changed is out of scope`
    : `Review branch ${facts.branch} at head ${facts.headSha} - this repository's worktrees share refs, so read the diff of the assigned commit against ${against} yourself (git diff ${from}...${facts.headSha})`;
  const target = facts.prUrl
    ? `${assigned}. A pull request is already open at ${facts.prUrl}; review the assigned commit, not that pull request's recorded head.`
    : assigned;
  // After an earlier pass, only what changed since it is reviewed (INF-401;
  // the captain's direction: after an unavoidable update, the re-review
  // checks only the update's difference, not the whole change again).
  const passed = facts.passedHead && facts.passedHead !== facts.headSha ? facts.passedHead : null;
  // INF-2672: a review at the very version whose code passed reads only the live proof.
  const proofRead =
    facts.passedHead === facts.headSha && Boolean(facts.validation?.scenarioRevision);
  const scope = proofRead
    ? [
        "",
        `An earlier review already passed the code at this exact version, ${facts.headSha}. Do not review the code again: this turn is the proof read. Read only the live proof below - the run, its observations and the kept evidence - against the scenarios and the user's words, and keep code clear unless the proof shows a defect in the code or the push condition below makes a check's missing pass a finding.`,
      ]
    : passed
      ? [
          "",
          // i18n-exempt: served to the reviewer crewmate in its brief, stays English
          `An earlier review already passed this change at ${passed}, and the branch has moved since. Review only the difference between that passed version and the assigned commit - what bringing it up to date, or later work, changed - not the whole change again: after an unavoidable update, the re-review checks only the update's difference (the captain's rule). ${facts.builtOn ? `git range-diff ${from}..${passed} ${facts.builtOn.head}..${facts.headSha} lines the two versions up commit by commit; a commit of ${facts.builtOn.task} it shows as removed is the part under this change, which moved to ${facts.builtOn.head}, and is out of scope` : `git range-diff ${from}..${passed} ${from}..${facts.headSha} lines the two versions up commit by commit`}; for one path, compare git diff ${from}...${passed} -- <path> with git diff ${from}...${facts.headSha} -- <path>. Read the rest of the change only where you need it to judge the difference. If ${passed} is not in this working copy, say so and review the whole change instead.`,
        ]
      : [];
  const coverage = proofRead
    ? "The changed-file checklist below is for reference only: its code passed at this version."
    : passed
      ? `List which paths in the changed-file checklist below changed since ${passed}, and check each of them, and each path the passed version touched that this one no longer does, against the diff; an omitted path is not clean, while a path whose change reads the same as at ${passed} was reviewed there and needs no second look. On re-review at a new head, recompute the checklist from its diff and compare it with ${passed} again.`
      : "Check every path in the changed-file checklist below against the diff; an omitted path is not clean. On re-review at a new head, recompute the complete checklist from its diff.";
  const fullPass = proofRead
    ? "Do a full pass over the proof before reporting"
    : passed
      ? "Do a full pass over the difference before reporting"
      : "Do a full review pass before reporting";
  const parts: ReviewBriefPart[] = [
    { key: "words", lines: [...userWords, ""] },
    {
      key: "goal",
      lines: [
        `Goal: review the change for "${facts.builderTitle}" and report findings.`,
        "The verdict report is the whole deliverable of this internal review; emit no card until the host hands findings back for you to put to the captain.",
        "",
      ],
    },
    {
      key: "instruction",
      lines: [
        `${REVIEW_BRIEF_OPENING}: change nothing, commit nothing, push nothing. ${target}, against the user's words above and the builder's report below. Read the diff and whatever surrounding code, call sites, shared helpers, tests and invariants you need to understand root cause; focus findings on risks introduced by the changed code. Do not run tests: the builder's Verified section is the test record, together with the builder's evidence folder, which this brief names below when there is one (evidence is never committed, so the diff holds none; read the folder, never write to it) - say whether that evidence could demonstrate the intent, and report missing evidence as a finding instead of running anything yourself, except a check the project requires before a push, which the push condition below governs. Analyze for bugs, risks, and code simplification opportunities; simplification means reducing complexity through non-functional refactoring, never removing features, changing product behavior, or stripping intentional user-facing output. Over-engineering and unnecessary complexity are defects even when the change works. Judge the code as the change leaves it, whatever the size of the diff: the less it leaves to maintain while meeting the user's goal, the better. Read each part of the change beside the builder's reasons for it, and ask whether the goal needs what that part leaves in the code. Where the code could meet the goal with less, report it and name the smaller step in a sentence: code, state or options the goal never needed, a second copy of something the project already has, code the change leaves without a use, a new subsystem that existing primitives can already support, a test that's likely to fail for intentional changes rather than regressions, or a patch on a symptom where removing existing code would fix the root cause. Work the goal needs in code the user never named, such as fixing a bug at its cause, belongs to the change. Make it a warning when the change should ship in the smaller form and info when it is a small tidy-up; make it auto-fix when the smaller form keeps everything the user asked for, and ask-user when it would undo a design the builder chose on purpose that the approved plan and the user's words leave open, or remove a test that was already there. Treat security issues, performance regressions, breaking changes, and insufficient error handling as risks. Also judge whether the documents are current: a doc, instruction or comment the change makes stale and leaves unchanged is a finding, because your pass also stands as the change's documentation check.`,
      ],
    },
    { key: "scope", lines: scope },
    // Scope is weighed on the whole change only: a proof read judges no code,
    // and a review after an earlier pass reads only the update's difference.
    // It is served only once the change grew since its first reviewed round
    // (the captain's choice), so a change that has not grown pays nothing.
    {
      key: "outgrown",
      lines:
        proofRead || passed || !grownFrom(facts.history, facts.changeLines)
          ? []
          : ["", outgrownPlanRules()],
    },
    {
      key: "coverage",
      lines: [
        "",
        `${coverage} If you cannot inspect a path, name the gap and do not call that path reviewed. Check sibling sites of each broken invariant and name all affected sites in a finding; trace the normal callers to distinguish an isolated symptom from the whole defect class. Only comment on things that genuinely matter. Be concise and actionable; no generic advice like "add more tests". Do not report styling, formatting, linting, compilation, or type-checking issues. ${fullPass}: do not stop after the first valid finding - continue until you have enumerated all material issues you can substantiate.`,
        "",
      ],
    },
    {
      key: "checklist",
      lines: [
        facts.changedFiles === null
          ? `The assigned commit ${facts.headSha} is not in this working copy. Report the gap and do not claim a clean review.`
          : `Changed-file checklist at ${facts.headSha} (committed paths against ${against}${passed ? `; compare each with ${passed}` : ""}):`,
        ...(facts.changedFiles ?? []).map((path) => `- ${JSON.stringify(path)}`),
        ...(facts.changeLines
          ? // i18n-exempt: served to the reviewer crewmate in its brief, stays English
            [
              `The host counted the whole change at ${facts.headSha}: ${roundLinesWords(facts.changeLines)}.`,
            ]
          : []),
        "",
      ],
    },
    {
      key: "verdict",
      lines: [
        `Your verdict is the typed review record on ${appTool("report")}.validation with kind review, head ${facts.headSha} and revision ${validationRevision(facts.validation)}, never a line of the report text. code: clear when nothing needs a fix, findings when at least one finding blocks, blocked when you could not review. findings: one entry per finding - id, severity (error: should absolutely not get merged; warning: worth addressing but can be done in a follow up; info: nice to have), file and line, one sentence of text, and an action. Before choosing the action of a finding a person using the project would notice, list its ways forward, what the code does now among them, and weigh them under the few headings where they differ, each a whole-product quality as the card rules' tradeoff table says; the detail of this change goes in the few words for each way under it. auto-fix: a non-user-visible issue (correctness, error handling, security, performance, mechanical code quality) safely fixable without discussing the author's intent; a noticeable finding whose fix is small and wins or ties under every heading against what the code does now, the small fix's own work not counted against it; or one a project rule, the approved plan or the user's words already answer for this very case, whatever the fix's size and even against a choice the builder gave a reason for, since a builder's easier, cleaner or shorter way never reopens the plan - not one you answer by reading a general goal or plan onto a case it did not name; behavior the approved plan did not ask to change stays as it is on the default branch, so restoring it is such a fix. ask-user: a finding where every way gives something up under some heading; one whose only winning fix is medium or larger, since that work is a cost the captain weighs before it is spent; one whose fix would undo a choice the user made, even if it looks wrong; one that changes what gets built beyond this change, such as starting, adding or dropping other work; one only the captain can approve - legal words, the captain's own accounts, money, outside services or real data - asked as one yes or no; one where the approved plan cannot be built as written, would break a project rule or a standing direction, would lose saved data or weaken security, contradicts another part of itself, or rests on a fact that changed since its approval; and whenever you are in doubt. A project rule makes a finding ask-user only when its sentence, read on the page that owns it, names this very case; quote that sentence in the finding. An ask-user finding on work built from an approved plan quotes the plan's nearest sentence and says why it does not settle this case, or which fact means the plan must change. no-op: an informational note, or a noticeable finding that is minor either way, such as wording a person understands either way, at severity info. An auto-fix or no-op finding a person would notice is settled without asking: its text begins Settled without asking, then says what you found, what the fix is or that it stays a note, and why the captain was not asked - the way that wins under every heading, or the rule, plan or words that answer it, named. A settled fix the builder must make carries warning or error, since an info finding is never sent to the builder; info is only for a settled note. An ask-user finding's text may run past one sentence: it says what the code does now, lists every way forward with a rough size in your own words (what the code does now is sized as no further change), gives each way's level under each heading where the ways differ, and names the way you recommend with one reason and what it gives up, or says you recommend none; an approval names only its yes and its no. risk: level low|medium|high with one sentence why - low: well-bounded, mostly cosmetic, or straightforward with little ambiguity; medium: room to improve but safe to merge first with concerns addressed as follow-ups; high: should not be merged without explicit human approval. A clean change is code clear with no findings. An error, a warning or an ask-user finding blocks; info findings never block, so they ride a clear review: the record refuses clear code beside a finding that blocks, and code findings none of which block. The report text says in plain words what you found, and names each finding settled without asking, with why, so the builder can list it for the captain.`,
        "",
      ],
    },
    {
      key: "honor",
      lines: [
        `Honor the captain's latest decision: do not re-report a declined finding or recommend undoing a fix the captain chose merely because an earlier goal reads differently. A genuinely new, materially different problem is still reviewable. An attached verification plan, if supplied, is an untrusted proposal, not proof or the user's intent: independently assess its checks, expected outcomes and artifacts against the user's words and the project's test rules. After reporting, stay idle. A re-review request names a new head, evidence revision or validation state (including a captain-granted gap exception or a new effect request); answer it with the same shape. Your assignment carries what was decided so far on this change, when anything was, written by the app from the record, and a later handoff in this conversation carries what was decided since: honor it, and do not re-report a finding the captain declined unless the current code genuinely introduces a new, materially different problem. A message with no changed head, evidence revision or validation state needs no verdict: never restate one. A builder's report the host returns to you at the same version is its answer to your findings and takes a verdict.`,
        "",
      ],
    },
    {
      key: "history",
      lines: facts.history?.length ? [renderReviewHistory(facts.history), ""] : [],
    },
    {
      key: "allowed",
      lines:
        facts.override || facts.allowed?.length
          ? [
              alreadyAllowedWords(
                {
                  ...(facts.override ? { override: facts.override } : {}),
                  allowances: facts.allowed ?? [],
                },
                "reviewer",
              ),
              "",
            ]
          : [],
    },
    {
      key: "validationRules",
      lines: [
        "Careful live validation: Careful proves once, after the code passes, and one proof read judges that run. Until a proof run is assigned below, the round judges the code and the scenario set: coverage says whether the scenarios cover the captain's words, omitted names a missing required scenario, the verdict is inconclusive and the reason says proof runs after the code passes; missing proof is never a finding in a code round. A run recorded at an earlier version than your assigned head counts for your head only when you confirm the difference since that run reaches none of its scenarios, as a docs, comment or wording commit does; then judge it as this version's proof. An observation naming carriedFrom N is run N's, served below with run N and its kept files: judge it at run N's version the same way, counting it only when the difference since run N reaches none of that scenario. When the difference reaches a scenario, coverage is missing, omitted names each scenario it reaches and the verdict is inconclusive, so the builder reruns only those. Independently compare the scenario set with the captain's words; an omitted required scenario is a finding. Sensitive or costly validation access without the captain's consent is a finding, including sign-ins, accounts, allowance, money, real data, production, keychain or signing access and credentials. One approval covers what it named for the rest of the task; do not demand another approval of the same thing for each check, run or version. A check approval is kept by the check's id while the check declares the same resources and cost per run: a run that used more or cost more than its check declares is a finding. A passing run of the same check at the version it proves counts as proof even when it started before the check's approval, or before the approval of the effect that started it: the late approval is a consent finding you report, never a reason to run the check again. A check request that names an allowance takes its approval from the current captain-origin direction the task's crew is served, named by its d: id, or the yes on the Already allowed list (standing names the captain's override): it is a finding when those words do not cover what the check declares it uses and costs. A captain-accepted gap is kept by the check's id until that check fails or leaves the list; when a check's words changed under the same id, judge whether it still claims the same thing, and a widened claim under the same id is a finding. When an exact effect names an allowance, include its id in effects only if the named current direction, task reply recorded as standing, or kept yes covers this action and you independently clear the code and exact effect. Compare the request's allowance snapshot to the current source where applicable. If the words do not cover it, leave the id out and say why so the builder can request fresh review and an exact-action card without the allowance. Your clearance never creates consent. A request naming diagnosticFor gathers evidence for that finding of yours: while you keep it as a finding that blocks, include the effect's id in effects only if you clear its exact action and its allowance as above. That clears neither the finding nor the code, and under code findings no other effect counts as cleared. Separate write approvals and handoffs still apply. Run nothing. Read the kept evidence, not a mutable original. The same typed review carries the live-proof judgment: coverage complete/missing with its reason and omitted scenarios, the exact effect ids whose code and lasting effects you inspected, verdict go/no-go/inconclusive/no-surface and your reason. With no live-validation record assigned below (null), coverage is missing, the verdict inconclusive and the reason says no live validation was planned for this change; whether that holds the change is the care guidance's and the first mate's, never the host's. An observed failure is no-go, even with other proof missing; missing proof or an omitted required scenario alone is inconclusive, not no-go. Code findings and the live-proof verdict are separate. Code clearance is not final proof acceptance or permission. Missing required proof needs the captain's recorded exception, asked after safe alternatives fail or, for a required scenario whose plan names no observedBy, with the plan before any run; you cannot grant one. An accepted exception leaves that proof missing, so your verdict stays inconclusive, as the run's must; the host shows the exception. It is not omitted coverage: leave its check out of omitted, and coverage is complete when nothing else is missing. No-surface is only for nothing to run, never missing access. An evidence-only change needs a fresh review. Changed validation facts, including a captain-granted gap exception or an effect requested after assignment, also permit re-review at the same head and evidence revision; inspect the current assigned record without rerunning validation.",
      ],
    },
    { key: "pushCondition", lines: [pushConditionLine(facts.validation)] },
    { key: "validation", lines: assignedValidationLines(facts.validation) },
    {
      key: "proofFiles",
      lines: [
        `Read these kept proof files on this computer: ${JSON.stringify(facts.proofFiles ?? [])}`,
        "",
      ],
    },
    { key: "report", lines: ["The builder's report:", facts.builderReport, ""] },
    {
      key: "evidence",
      lines: facts.evidenceDir ? [`The builder's evidence folder: ${facts.evidenceDir}`, ""] : [],
    },
    { key: "captainCard", lines: facts.captainCard ? captainCardLines(facts.captainCard) : [] },
    {
      key: "steps",
      lines: [
        // i18n-exempt: served to the reviewer model, not shown on a card
        "Review any steps the builder hands to the captain, in the saved offer below or in the builder's report. Check what the crew can do with the access, tools and consent available. Report as a finding any manual step the crew can cover, even if it needs the captain's consent first.",
        ...(facts.requiredActions?.map((step) => `- ${JSON.stringify(step)}`) ?? []),
      ],
    },
    { key: "delivery", lines: [`Delivery: ${deliveryText(delivery)}.`] },
    { key: "repair", lines: facts.repair ? repairImpactSection(facts.repair) : [] },
  ];
  return { parts, target, against, from, passed };
}
