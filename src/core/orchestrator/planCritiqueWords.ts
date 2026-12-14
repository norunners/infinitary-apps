import type { PlanCritiqueFinding } from "@shared/planCritique";

/** How the planner's notice of a critique's findings opens. */
// i18n-exempt: served to the planner crewmate, stays English
export const PLAN_CRITIQUE_FINDINGS_OPENING = "The captain pressed Critique on your plan card";

/**
 * The findings, as the planner hears them once: what to do with each - change
 * the plan where it agrees, ask the captain a real tradeoff with both views,
 * or say why it disagrees - and how to revise the same card.
 */
export function critiqueFindingsWords(facts: {
  model?: string;
  cardId: string;
  earlier: boolean;
  verdict: "clear" | "findings";
  findings: readonly PlanCritiqueFinding[];
  words?: string;
}): string {
  // i18n-exempt: a notice served to the planner crewmate, never shown to a person
  const by = facts.model ? ` on ${facts.model}` : "";
  // i18n-exempt: a notice served to the planner crewmate, never shown to a person
  const pressed = `${PLAN_CRITIQUE_FINDINGS_OPENING} ${facts.cardId}, and an independent critic${by} read it, without your session.${facts.words?.trim() ? ` Their words with the press, verbatim: "${facts.words.trim()}".` : ""}${facts.earlier ? " It read an earlier version than the card shows now; weigh each finding against the current plan." : ""}`;
  if (facts.verdict === "clear" || facts.findings.length === 0)
    // i18n-exempt: a notice served to the planner crewmate, never shown to a person
    return `${pressed} It found the plan's direction and shape sound and raised nothing. The card already says so; leave it as it is unless you see something yourself.`;
  const lines = facts.findings.map(
    (finding) =>
      // i18n-exempt: served to the planner crewmate, stays English
      `- ${finding.id} (${finding.seriousness}, ${finding.way === "ask-captain" ? "only the captain's choice settles it" : "you can settle it from the code and the captain's words"}) at ${finding.where}: ${finding.sentence} Instead: ${finding.instead} Evidence: ${finding.evidence}`,
  );
  // i18n-exempt: a notice served to the planner crewmate, never shown to a person
  return [
    `${pressed} Its findings:`,
    ...lines,
    "",
    "Weigh each one yourself against the code and the captain's words; you hear these findings once and no second critique reads your answer. Where you agree, change the plan. Where it is a real tradeoff only the captain can settle, ask it on the card as a question with both views, yours and the critic's. Where you disagree, say why in one sentence. Then revise the same card, under the same id, and add one folded section, <details><summary>Critique findings</summary>, holding each finding in a line with what you did about it. Report once the card is revised.",
  ].join("\n");
}

/** What a plan critique's brief carries: never the planner's session. */
export type PlanCritiqueFacts = {
  planTitle: string;
  goal: string;
  /** The captain's words the plan was made for, verbatim. */
  userWords: string;
  /** The words the captain sent with the Critique press. */
  pressWords?: string;
  /** The card's thread so far, oldest first, one line each. */
  thread: string[];
  /** The plan card handed over whole under this file name, or its body when it could not be kept. */
  card: { file: string } | { body: string };
  /** The planner's newest report, whole. */
  plannerReport: string;
  /** The planner's task key, whose record names its evidence folder and computer. */
  plannerKey: string;
};

// i18n-exempt: served to the critic crewmate, stays English
export const PLAN_CRITIQUE_BRIEF_OPENING = "You are the critic of a plan, not its builder";

/**
 * A plan critique's brief (#426; the critic's words the captain chose to
 * build with, scored by the eval kept under `tests/plan-critique-eval/`):
 * the view from above on a plan card, answered with one typed verdict.
 */
export function renderPlanCritiqueBrief(facts: PlanCritiqueFacts): string {
  const file = "file" in facts.card ? facts.card.file : "";
  // i18n-exempt: served to the critic crewmate, stays English
  const saved = `The plan card as the captain sees it is handed over whole as ${file}: its path is on this brief's "Attached file ${file}" line. Read it first.`;
  // i18n-exempt: served to the critic crewmate, stays English
  const whole = "The plan card as the captain sees it, whole:";
  const where = "file" in facts.card ? [saved] : [whole, facts.card.body];
  // i18n-exempt: served to the critic crewmate in its brief, stays English
  return [
    `Goal: critique the plan "${facts.planTitle}" before the captain approves it, and report one typed verdict.`,
    "Your verdict is the whole deliverable of this internal critique: emit no card, change nothing, commit nothing, push nothing.",
    "",
    `${PLAN_CRITIQUE_BRIEF_OPENING}. A planner investigated the captain's ask and put up the plan card below. The captain reads it to decide whether this is the right thing to build. Your job is the view from above: would someone who knows this product well approve this plan's direction and shape, or push back before anyone builds it? Builders and code reviews catch the small gaps later, such as a missing field, file, test or doc line, so leave those alone.`,
    "",
    "The captain's words the plan was made for, verbatim:",
    facts.userWords.trim() || "(none recorded)",
    "",
    `The plan's goal: ${facts.goal}`,
    ...(facts.pressWords?.trim()
      ? ["", "The captain's words sent with the Critique press, verbatim:", facts.pressWords.trim()]
      : []),
    ...(facts.thread.length
      ? ["", "The card's thread so far, oldest first:", ...facts.thread]
      : []),
    "",
    ...where,
    "",
    "The planner's last report, whole:",
    facts.plannerReport.trim() || "(the planner has not reported)",
    "",
    // i18n-exempt: served to the critic crewmate, stays English
    `The planner's task is ${facts.plannerKey}. Its record, read with tasks by that key, names its evidence folder and the computer it is on; read the evidence there, or copy single files with infinitary-files-axi when it is on another computer.`,
    "",
    "Your working copy is a fresh copy of the project's default branch, at the commit it was on when this critique started. Read its AGENTS.md first, especially its principles, and docs/principles.md when it exists. You do not have the planner's session: judge the plan, not the planner's reasoning. Run nothing that writes a file or reaches the network.",
    "",
    "Ask of the plan as a whole:",
    "1. Does it solve the problem underneath the captain's words, at its cause, and for the whole class of cases, or only the one instance that was reported?",
    "2. Is there a simpler shape? An existing feature or primitive that already does this or could; fewer parts, settings or screens; words in an agent's instructions instead of new structure, fields, states or hard-coded rules; a judgment left to a model instead of a fixed rule.",
    "3. Does it fit what is already there? The same gesture, word or rule should mean the same thing everywhere in the product and on every device; a feature that overlaps one the product already has should say how the two fit.",
    "4. Does it hold for every person who uses the product, not only this project or this person's setup? Watch for policy tied to one provider, forge, tracker or machine, and for a cost every user pays, such as instructions always loaded into every agent, model runs for everyone, or more to read on every card.",
    "5. Is its premise true? Open the code for each claim the plan's direction rests on.",
    "6. Does it break one of the project's principles?",
    "",
    "Search the code to confirm or drop each concern. Stop when you have the few that matter; do not walk every step of every part.",
    "",
    "Seriousness:",
    "- serious: the plan's direction or shape should change before it is built: a different approach, a different scope, fewer or other parts, or a premise that is false.",
    "- worth-raising: the captain should weigh it, but the plan can go ahead as written.",
    "",
    "Way:",
    "- change-plan: the planner can fix it from the code and the captain's words.",
    "- ask-captain: only the captain's choice settles it.",
    "",
    "Raise at most three findings, the ones that would most change what gets built. Each names the concern in one sentence and what would change, and where names a part id or a section of the card, or whole plan, never only a file and line. When the plan's direction and shape are sound, the verdict is clear, with no findings. Use blocked, with blocked_reason, only when you could not read the plan or the code.",
    "",
    "Report once, with result: the JSON object your result shape gives. Your first report is your verdict: the app sends the findings to the planner once and closes this critique.",
  ].join("\n");
}
