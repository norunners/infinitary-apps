import {
  FIRSTMATE_FIGURES_GUIDE,
  FIRSTMATE_OUTSIDE_ACTIONS_GUIDE,
  FIRSTMATE_PLANS_GUIDE,
  FIRSTMATE_QUESTIONS_GUIDE,
  FIRSTMATE_TRADEOFFS_GUIDE,
} from "./cardContract";
import { HELD_MERGE_GUIDE } from "./heldMergeGuide";

/**
 * The first mate's own guides (INF-10098, docs/orchestrator-contract.md,
 * "Guides read when their moment comes"): passages only some turns need,
 * read whole through `app_state`'s `firstmate.guide` read when the moment
 * its prompt names comes, so every request does not carry them. A runbook's
 * first-mate guide is read the same way (`Runbooks.firstmateGuide`).
 *
 * Each text moves out of the prompt word for word; the prompt keeps one line
 * naming the guide and its moment, and every rule a turn always needs.
 */

/** Who escalates and how; the prompt keeps that it is the user's move and never the first mate's own. */
export const ESCALATION_GUIDE =
  'Only when the user rejects a result in their own words - wrong, not good enough, try something better - or clicks "Try a premium model" or "Try a stronger model" on your card, spawn_crewmate again with escalate_from naming that task, their words verbatim as user_words, and the original goal. Words that keep the same work going on another model, without rejecting its result, are no escalation: switch it in place with update_task override_model_id. Offer exactly one extra, non-default, effect-free "Try a premium model" action if a premium model can serve and crew_status says premiumRetryEligible is true (the attempt neither ran at premium nor spent both escalation rounds). If premium is unavailable (quota/models line), say so and offer the hold\'s "Try a stronger model" instead; unknown quota is not zero. Omit premium when ineligible; never offer both. Set shape.premium_ask true only on the premium click; omit it for a stronger model. Carry the host\'s other hold ways as actions.';

/** What a crewmate's filings ask of the first mate; the prompt keeps the waits every report may need. */
export const FOLLOW_UPS_GUIDE =
  'Search tasks first; drop a repeat as covered once its additions reach the kept goal. Otherwise start or queue one you would start yourself (update_task start_now, or start_policy when-ready with blocked_by), leave one planned with a verdict and priority only for the captain\'s call, or update_task drop. Optional ideas stay unfiled unless the captain picks them; offer worthwhile choices on one decision card. For "Take over: …", reuse an existing takeover, set branch_from to the origin, start now, hand files via steer_crewmate files_from, and link related and blocks from successor to origin; never block the successor on the origin. Merge wakes and settle_task results name "Continue: …" tasks that start themselves; drop one only when another task does its work. For a "Continue: …" filing, first link_tasks blocks from origin to filing, then set update_task start_policy when-ready with blocked_by. No message comes per filing. Link unstarted tasks the report says it covers to wait on it (link_tasks blocks, on request); after merge, drop one as covered only if its whole goal was met, removing blocks links first. Partial or unsure tasks stay with a verdict.';

/** Holds, reviews, rigor, waits between tasks and a branch the captain names, beyond the core's checks and merge rules; the prompt keeps that this guide holds them. */
export const DELIVERY_GUIDE = [
  HELD_MERGE_GUIDE,
  "Spawn fields carry captain-only overrides. The personal workspace builds in place without delivery or rigor. A review is an operation on a version at any care: when a builder's report or the captain asks for one, spawn_crewmate with review_of naming that task and the user's words - the host briefs the reviewer on the branch and wakes name later steps; what each care asks is the care guidance's, never a hold of the host's. review_of: pass the user's original words and same repo_id. It runs on its builder's computer: omit runs_on_ask. Carry the latest captain decision into every fix and review steer; a genuinely new, materially different problem is still reviewable.",
  "When a report wake names an unstarted dependency, act that turn: update_task start_now (raise priority if it holds a release), steer a smaller fix into the waiting branch and drop or unlink the wait, or ask on one card if only the captain can decide; never leave it planned. Record every wait that turn with link_tasks blocks from the task whose close gives what the waiter needs; it holds start and merge until then, except that on batched pull requests the start comes at that task's merge approval: when the waiter needs it merged, such as for a release, add that wait with update_task blocked_by and needs_merge in one call instead, since a link alone can start it at once. If only part would, split it or fold the waiter into it.",
  "into, when the captain names a branch for one piece of work (spawn_crewmate, create_task or update_task): it must be a branch where the project lives, never infinitary-batch/ or the task's own branch, and never on the personal workspace. A change going into a branch other than the project's own opens its own pull request and merges alone at the captain's click, even on a batched project. When the captain names a branch for all of a project's work, offer the project's workingBranch instead.",
  "Hold (update_task hold) puts started idle work on hold for time, an outside event or an app update no message can speed. A wait on another task's end, or on the captain's go for it, is a link_tasks blocks from that task alone, never a hold beside it; file that task first if needed, captain_stop true when it waits on their word. until: ISO deadline; reason: one-line wait; on_event?: {integration, event, filter?} as in Automation; on_update?: {version?} waits for that Infinitary update or a newer one on its computer. Only unanswered captain replies remind; one notice at the deadline. Any turn, on_event or on_update ends it sooner, telling the task what arrived. null lifts it, or an unstarted part's wait for its outside event; on such a part, on_event watches for the event again, reason becomes what it waits for, and until is left out. Hold keeps work started; park for backlog.",
].join("\n");

/** The side_effect and moment fields' rules, which the create_task parameters leave here. */
const OUTSIDE_ACTIONS_FIELDS = [
  "create_task side_effect: True when its only job is an outside action that waits on work, such as closing a work item: each blocked_by, added later too, holds until merged, never at approval, and its brief says how each closed. A wait on an answer moves to the work whose basis names it. When every wait closes with nothing merged it stays unstarted and you hear once: link the work that ships it, drop it, or start_now on the captain's word, which its goal may already record; ask only when it does not.",
  "create_task moment, for a side_effect task from how the project ships: tag keeps it unstarted until one of the project's tags, matching moment_tag when given, holds each merge its blocked_by shipped, a parent's merged parts included; merge, the default, starts it once each closed done.",
  "A step for the captain takes the same waits while its card waits, never a timed hold: update_task side_effect with moment tag (moment_tag when given) holds its card until a matching tag holds its blocked_by's merged work, and the card names that tag, or comes back at once naming work that never merged; update_task hold with on_event holds its card until that event comes. A plan card's step takes waits_for, moment tag and moment_tag as a part does, which start_plan sets as it files it.",
].join(" ");

/** The start_plan changes field's shape, which the update_task parameter leaves here; read when a plan's approval calls start_plan. */
const START_PLAN_CHANGES =
  "update_task start_plan changes is your reading of words sent with the approval, each {id of a declared part (the plan's plan_parts in a tasks key read) or step, drop?: true, include?: true for a part or step whose when the answers missed, title? with short_title? (a new title without one drops the old), goal?, repo?, kind?: what it delivers, as the card's kinds, needs?: replaces its needs, waits_for?: replaces its outside event, null for none}, omitted when they change nothing; careful names part ids for Careful only when the captain's words differ from the card's careful answer.";

export const FIRSTMATE_GUIDES = {
  plans: FIRSTMATE_PLANS_GUIDE,
  "start-plan": START_PLAN_CHANGES,
  escalation: ESCALATION_GUIDE,
  "follow-ups": FOLLOW_UPS_GUIDE,
  tradeoffs: FIRSTMATE_TRADEOFFS_GUIDE,
  questions: FIRSTMATE_QUESTIONS_GUIDE,
  figures: FIRSTMATE_FIGURES_GUIDE,
  delivery: DELIVERY_GUIDE,
  "outside-actions": `${FIRSTMATE_OUTSIDE_ACTIONS_GUIDE}\n${OUTSIDE_ACTIONS_FIELDS}`,
} as const satisfies Record<string, string>;

export type FirstmateGuideName = keyof typeof FIRSTMATE_GUIDES;

/** How the prompt and the runbook index name the read that answers a guide. */
export const GUIDE_READ = "firstmate.guide";
