import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DECLINED_FINDINGS, REVIEW_NEW_HEAD_NEXT } from "../src/core/orchestrator/reportWakes";
import { renderWake, type WakeFacts } from "../src/core/orchestrator/wakes";
import {
  crewmateOwesCompletionRefusal,
  NOTE_NAMES_TASK_REFUSAL,
  steerNotAnswerRefusal,
} from "../src/core/pi/cardLint";
import { OLLAMA_MIN_CONTEXT } from "../src/core/pi/ollamaProfile";
import { LOCAL_CONTEXT_RESERVE, localInputFits } from "../src/core/pi/ollamaStream";
import { buildFirstmateSystemPrompt, FIRSTMATE_PROMPT_CORE } from "../src/core/pi/piResources";
import { piToolsOf } from "../src/core/pi/toolSpec";
import {
  CARD_REPLY,
  FIRSTMATE_CARD_AUTHORING,
  FIRSTMATE_HANDOFF,
} from "../src/core/prompts/cardContract";
import { FIRSTMATE_GUIDES, type FirstmateGuideName } from "../src/core/prompts/firstmateGuides";
import { Runbooks } from "../src/core/runbooks/runbooks";
import { openInMemoryDatabase } from "../src/core/storage/db";
import { SettingsStore } from "../src/core/storage/settingsStore";
import { firstmateTools } from "./helpers/firstmateTools";
import {
  FIRSTMATE_BUDGET,
  FIRSTMATE_PROMISED_CONVERSATION,
  fixedTokens,
  overLine,
  RAISED_HARD_LINE_FACTOR,
  roomAtHardLine,
} from "./helpers/promptBudget";
import { intentsWithoutSentence, type ProtectedIntent } from "./helpers/protectedSentences";

/**
 * The fixed part of every Firstmate request: the served prompt, the
 * sequences served after it and the tool list. A model reads all of it
 * before the first word of conversation, on every ask, so its size is what
 * a small window pays first (FI3-539 measured 19,742 of the 20,480 tokens a
 * 32K local seat was then allowed; the fixed part crossed that line three
 * times in two days, one sentence at a time).
 *
 * Contract v4.59 (FI3-541) cut it by saying each rule once. Two things keep
 * it cut: a budget in the app's own count, and a ledger that holds every
 * rule the trim took out of one text to the text that still says it.
 */

/** A Firstmate tool as each seat is offered it. */
type ServedTool = { name: string; description: string; parameters: Schema };
type Schema = { description?: string; properties?: Record<string, Schema> };

/**
 * The bundled runbooks as a fresh install has them on: the first mate is served their guide
 * index after its prompt and reads each guide whole when its moment comes (INF-10098).
 */
const books = new Runbooks(
  join(__dirname, "../resources/runbooks"),
  new SettingsStore(openInMemoryDatabase()),
);
/** The Common workflows guide, as the first mate's read of the sequences guide answers it. */
const sequencesGuide = () => books.firstmateGuide("sequences").text;

async function fixedContext(includeRunbooks = true) {
  const tools = piToolsOf(await firstmateTools());
  return {
    systemPrompt: includeRunbooks
      ? `${buildFirstmateSystemPrompt()}\n\n${books.firstmate().text}`
      : buildFirstmateSystemPrompt(),
    tools,
    served: tools as unknown as ServedTool[],
  };
}

/** A conversation of a given size, in the count the app's check gives a message. */
function conversation(tokens: number): Parameters<typeof localInputFits>[0]["messages"][number] {
  return { role: "user", content: "x".repeat(tokens * 4), timestamp: 0 };
}

/**
 * The budget for the fixed part is derived rather than kept by hand
 * (INF-416 piece H, findings P1 and P2; tests/helpers/promptBudget.ts): the
 * smallest local window's floor, minus the reserve, minus the conversation
 * that window promised, raised by 1,024 tokens. It is not a
 * second number a revision raises.
 */
const PROMISED_CONVERSATION = FIRSTMATE_PROMISED_CONVERSATION;
const FIXED_CONTEXT_BOUNDARY = FIRSTMATE_BUDGET;

describe("the Firstmate's fixed context (contract v4.59)", () => {
  it("stays under its hard line by the app's own count", async () => {
    // 65,536 - 12,288 - 31,428, leaving 31,428 of the 64K window's
    // conversation. The pin is the derivation, not a ceiling kept beside it.
    expect(PROMISED_CONVERSATION).toBe(31_428);
    expect(FIXED_CONTEXT_BOUNDARY).toBe(21_820);
    // INF-2930: it fails only past the hard line; the prompt-budget check on
    // main holds the budget and files the trim.
    const tokens = fixedTokens(await fixedContext(false));
    expect(
      overLine(
        "First mate",
        FIXED_CONTEXT_BOUNDARY,
        [{ label: "core", tokens }],
        RAISED_HARD_LINE_FACTOR,
      ),
    ).toEqual([]);
  });

  it("names a prototype only where it sends the ask to a plan (FI3-872)", async () => {
    const { systemPrompt, tools } = await fixedContext();
    const mentions = `${systemPrompt}\n${sequencesGuide()}\n${JSON.stringify(tools)}`
      .replace(/\s+/g, " ")
      .split(/(?<=\.)\s+/)
      .filter((sentence) => /prototype/i.test(sentence));
    expect(mentions).toEqual([
      expect.stringContaining("is a plan with a playable preview"),
      expect.stringContaining("it is this plan with a playable preview as the card"),
    ]);
  });

  it("leaves the smallest local window room for a working conversation", async () => {
    const { systemPrompt, tools } = await fixedContext(false);
    const fits = (tokens: number) =>
      localInputFits({ systemPrompt, tools, messages: [conversation(tokens)] }, OLLAMA_MIN_CONTEXT);
    // The app's own pre-send check on the window it requires of a local
    // model. INF-2930: a fixed part up to the hard line still leaves the
    // conversation the room that line leaves, less than the promised one
    // while an overrun waits for its trim.
    expect(fits(roomAtHardLine(FIXED_CONTEXT_BOUNDARY, RAISED_HARD_LINE_FACTOR))).toBe(true);
    // The boundary leaves exactly that conversation, no separately kept slack.
    expect(OLLAMA_MIN_CONTEXT - LOCAL_CONTEXT_RESERVE - FIXED_CONTEXT_BOUNDARY).toBe(31_428);
    // The check is the real one: it refuses what cannot fit.
    const room = OLLAMA_MIN_CONTEXT - LOCAL_CONTEXT_RESERVE - fixedTokens({ systemPrompt, tools });
    expect(fits(room)).toBe(true);
    expect(fits(room + 1)).toBe(false);
  });
});

/**
 * Where a rule the trim removed from one text is still said. `rule` names
 * what the removed sentence governed; `home` is the text it is still served
 * in - the Firstmate's fixed context, a guide it reads whole when the
 * guide's moment comes (INF-10098), the wake it arises on, the refusal
 * that answers the call breaking it - and
 * `says` the words that carry it there.
 */
type Home =
  | "prompt"
  | "core"
  | "authoring"
  | "replies"
  | "handoff"
  | "sequences"
  | { guide: FirstmateGuideName }
  | { wake: keyof typeof WAKES }
  | { refusal: keyof typeof REFUSALS }
  | { tool: string; parameter?: string };

const BUILDER = { id: "t1", title: "Fix the pin" };
const REVIEW = { id: "r1", title: "Review: Fix the pin" };
const verdictFacts = (): WakeFacts => ({
  kind: "review-verdict",
  task: REVIEW,
  builder: BUILDER,
  crewmate: "crewmate 2",
  verdict: "findings",
  excerpt: "verdict: findings",
  cards: [],
});

/** The wakes a ledger rule lives on, as the host serves them (FI3-566 cut C, INF-490). */
const WAKES = {
  findings: verdictFacts(),
  // Session audit finding E: the fixer preamble now reaches the builder directly.
  "builder findings": {
    kind: "review-handoff",
    from: REVIEW.id,
    head: "0123456789abcdef0123456789abcdef01234567",
    stage: "fix",
    excerpt: "The read races its flush.",
    findings: ["F1 error await the flush - auto-fix"],
  },
  "builder report": {
    kind: "report",
    task: BUILDER,
    crewmate: "crewmate 1",
    excerpt: "Fixed F1.",
    filed: [],
    cards: [],
    review: { key: "FI3-9", verdict: "findings", head: "0123456789ab", returned: "returned" },
  },
  "reviewer acknowledgment": {
    kind: "review-unstated",
    task: REVIEW,
    builder: BUILDER,
    crewmate: "crewmate 2",
    excerpt: "Standing by.",
  },
  pass: {
    kind: "review-handoff",
    from: "FI3-9",
    head: "0123456789abcdef0123456789abcdef01234567",
    stage: "ship",
    excerpt: "verdict: pass",
  },
  // INF-490: the wakes that carry what the core no longer repeats.
  "captain start": {
    kind: "captain-start",
    task: { ...BUILDER, key: "FI3-8" },
    move: "start",
    at: 0,
  },
  "captain queue": {
    kind: "captain-start",
    task: { ...BUILDER, key: "FI3-8" },
    move: "queue",
    at: 0,
  },
  // INF-9500's plan, part queued-start-go: the ready sweep's first start asks for the go.
  "ready start": { kind: "ready-start", task: { ...BUILDER, key: "FI3-8" }, at: 0 },
  "ci cap": { kind: "ci-cap", task: BUILDER, rounds: 3, cap: 3, head: "0123456789ab" },
  // INF-6987's approved plan, piece P: the one ask to confirm the directions
  // saved before heard marks were kept.
  "directions to confirm": { kind: "directions-to-confirm", directions: ["d:squash-merges"] },
} satisfies Record<string, WakeFacts>;

/**
 * The refusals that hold an enforced rule, served when a call breaks it
 * (INF-490: a rule the host enforces is said once, as its refusal's text).
 */
const REFUSALS = {
  "a note naming a task": NOTE_NAMES_TASK_REFUSAL,
  "a second card beside a crewmate's": steerNotAnswerRefusal(BUILDER.id, {
    id: "card-t1",
    title: "Fixed the pin",
  }),
  "a merge card its crewmate owes": crewmateOwesCompletionRefusal(BUILDER.id),
};

const LEDGER: { rule: string; home: Home; says: string }[] = [
  // FI3-566 cut C moves the reviewed-work steps out of the core; INF-1876
  // makes the review an operation at any care, what each care asks the care
  // runbook's.
  {
    rule: "a review is commissioned when the builder's report or the captain asks for one",
    home: { guide: "delivery" },
    says: "when a builder's report or the captain asks for one, spawn_crewmate with review_of naming that task and the user's words",
  },
  {
    rule: "what each care asks is the care guidance's, never a hold of the host's",
    home: { guide: "delivery" },
    says: "what each care asks is the care guidance's, never a hold of the host's",
  },
  {
    rule: "every fix and review steer carries the captain's latest decision",
    home: { guide: "delivery" },
    says: "Carry the latest captain decision into every fix and review steer; a genuinely new, materially different problem is still reviewable.",
  },
  {
    rule: "every auto-fix finding reaches the builder verbatim, with the fixer preamble",
    home: { wake: "builder findings" },
    says: "double-check each finding is legitimate before changing code, identify all sibling sites of the broken invariant, repair the whole defect class with one small correction rather than new machinery, retrace normal callers, never resolve a finding by reverting the author's intentional change, never implement a finding the captain declined or undo a fix the captain chose merely to satisfy an earlier goal, and verify each is resolved.",
  },
  {
    rule: "info findings never block",
    home: { wake: "findings" },
    says: "Info findings never block and need no steer.",
  },
  {
    // INF-4338's direction D: the reviewer raises the card, the first mate none.
    rule: "an ask-user finding is its reviewer's to put to the captain",
    home: { wake: "findings" },
    says: "An ask-user finding is its reviewer's to put to the captain on its own Review finding card, whose answer the host sends to the builder: raise no card for it.",
  },
  {
    // INF-125 also binds a pending review to current proof/state, not just code.
    rule: "new code or proof facts are re-reviewed with the declined findings ignored",
    home: { wake: "builder report" },
    says: `${REVIEW_NEW_HEAD_NEXT.returned} ${DECLINED_FINDINGS}`,
  },
  {
    rule: "an idle reviewer is never steered for a stand-by or a status",
    home: { wake: "reviewer acknowledgment" },
    says: "an idle reviewer needs no stand-by and no status",
  },
  {
    rule: "the host owns routine re-review handoffs",
    home: { wake: "builder report" },
    says: "The host returned this report to that reviewer, which reads it next and records a verdict.",
  },
  {
    rule: "after a pass the builder follows its brief's delivery",
    home: { wake: "pass" },
    says: "Follow your brief's delivery for the reviewed version, then show its completion card.",
  },
  // FI3-566 removes repeats from the captain-approved sequences seed.
  {
    rule: "a continuation waits on its origin before it starts when ready",
    home: { guide: "follow-ups" },
    says: "first link_tasks blocks from origin to filing, then set update_task start_policy when-ready",
  },
  {
    rule: "a merge with no task gets one plain-reply ask",
    home: "core",
    says: "Only a merge with no task may be asked for once, with a plain-reply button.",
  },
  {
    rule: "the core keeps parent creation explicit",
    home: "core",
    says: "the parent is create_task",
  },
  // Taken out of the core, where a tool's own words already say it.
  {
    rule: "a spawn returns at once and its results arrive later",
    home: { tool: "spawn_crewmate" },
    says: "Returns the task id immediately; the crewmate's results arrive later as [fm-op] messages, so end your turn.",
  },
  {
    rule: "what a spawn's intent carries",
    home: { tool: "spawn_crewmate" },
    says: "Pass a goal, the user's verbatim words, typed constraints and an optional delivery note;",
  },
  {
    rule: "the waits that queue a spawn",
    home: { tool: "spawn_crewmate", parameter: "start_after" },
    says: "Queue this work instead of starting it now, until one of these",
  },
  {
    rule: "blockers queue a spawn",
    home: { tool: "spawn_crewmate", parameter: "blocked_by" },
    says: "must close before this work starts; queues it instead of starting now",
  },
  {
    rule: "a spawn under a larger task names its parent",
    home: { tool: "spawn_crewmate", parameter: "parent" },
    says: "Parent task id or key; this work inherits its project",
  },
  {
    rule: "a personal_ui spawn passes no repo_id and names the surface it changes",
    home: { tool: "spawn_crewmate" },
    says: "the host binds the personal workspace itself (no repo_id) and the crewmate builds in place, so name an existing surface's id in the goal for a change",
  },
  {
    rule: "lessons and the captain's panels use personal_ui",
    home: { tool: "spawn_crewmate" },
    says: "Lessons and the user's own panels on the rails use personal_ui true",
  },
  // The captain's step titles: each task field is said once, where it lives.
  {
    rule: "a task's title says what it does, not its place in a plan",
    home: { tool: "create_task", parameter: "title" },
    says: 'Sentence-case title saying what it does (max 64 chars), e.g. "Ship the bridge to alpha", not its place in a plan',
  },
  {
    rule: "INF-1366: a goal names only the asked-for change; preservation is a constraint, not a current-behavior claim",
    home: { tool: "spawn_crewmate", parameter: "goal" },
    says: "One plain sentence: only the asked-for change. Preserve via constraints: “leave ... as it is”, not how it works now.",
  },
  {
    rule: "a planned task carries the user's words verbatim",
    home: { tool: "spawn_crewmate", parameter: "user_words" },
    says: "The captain's verbatim words for this task or the ask it is a step of; outrank every elaboration downstream; else omit",
  },
  {
    rule: "a created task waits on request until it is started",
    home: { tool: "create_task", parameter: "start_policy" },
    says: "on-request (the default): no crewmate starts on it until update_task start_now",
  },
  {
    rule: "update_task edits, moves and drops a task",
    home: { tool: "update_task" },
    says: "Drop with drop true and reason",
  },
  {
    rule: "link_tasks records typed edges and refuses a cycle as text",
    home: { tool: "link_tasks" },
    says: "a cycle is refused as text",
  },
  // INF-2714, the captain's direction A: an answer is the first mate's own card.
  {
    rule: "an answer names its tasks in its words and related, never as its task",
    home: "core",
    says: "An answer names it only in words and related.",
  },
  {
    rule: "a note naming a task as its own is refused, apart from a review relay",
    home: { refusal: "a note naming a task" },
    says: "a note is your own card: drop task_id, name the tasks it is about in its words and pass their ids or keys in related",
  },
  {
    rule: "an overlapping card is revised in place, a distinct finding is a new card",
    home: { tool: "emit_card" },
    says: "Reuse an open card's id to revise it in place when new information augments or overlaps it; a distinct finding is a new card",
  },
  {
    rule: "an effect is the host's, an effect-free choice returns",
    home: { tool: "emit_card" },
    says: "An action's effect is what the host does on the click; with no effect the click returns to you as a message.",
  },
  {
    rule: "what cannot be grounded goes to a crewmate, never to imagination",
    home: "core",
    says: "is crewmate work. Spawn an investigation with the read-only constraint when no changes are needed",
  },
  {
    rule: "basis names the task whose report is the spec",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "basis: The task (id or key) whose report specifies this work, or whose reproduction it fixes. Name it only when that task carries it",
  },
  {
    rule: "premium only on the user's words or premium click",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: 'premium_ask: True only when the user asked for premium or the best model in words, or clicked your "Try a premium model" action. Never your own judgment.',
  },
  {
    rule: "a model override only when the user named a model",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "Only when named by the user; it wins when available; otherwise the task waits for a computer serving it. Omit for normal routing.",
  },
  {
    rule: "a model named for a task, filed or started, keeps that task (INF-849)",
    home: { tool: "update_task" },
    says: "When the user names a model, pass override_model_id (start_now starts it): it keeps its key and links; never drop it to spawn a replacement.",
  },
  {
    rule: "work the captain did not ask for is declared internal, the captain's own ask never is; work an automation leads to is marked for it (INF-7712)",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "internal_step: True when the captain did not ask for this work: a sequence step, a helper another task needs, a crewmate's request, or work you start unasked. Its drop or finish puts no note up; a merge or release still does. A step's answer goes to the next step, and once that step has started you close it with settle_task done, why answered. Omit it when the captain asked for this result - by message or card choice: that stays theirs to close. Work you file answering an automation, or a report or notice of work one led to, with no words of theirs, is marked for you; pass false only for a run's one answer to them, such as a briefing.",
  },
  {
    rule: "the same internal-step rule on a planned step",
    home: "sequences",
    says: "An answer I ask for myself is never an internal step",
  },
  {
    rule: "an internal step is declared when it is created",
    home: "sequences",
    says: "Each step you add yourself is an internal step: say so when you create it (internal_step)",
  },
  {
    rule: "a parent's children do its work",
    home: { tool: "create_task", parameter: "start_policy" },
    says: "Leave a parent on request: its children do its work",
  },
  {
    rule: "a parent completes with its last step",
    home: "sequences",
    says: "The parent completes when its last step merges",
  },
  {
    rule: "a delivery ask leaves the repository's default as it was",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "delivery_ask: Only when the user asked in words for this task to ship as a pull request or stay local. The repository default is unchanged.",
  },
  {
    rule: "an autonomy ask only on the user's words",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "autonomy_ask: Only when the user said in words whether this task merges its green work itself (true) or asks first (false).",
  },
  {
    // INF-3171: the captain's question under its plan card - "do we have first
    // mate instruction asking first mate to prefer passing original user words
    // for such requirements?" - answered with one standing rule; INF-3173's
    // follow-up makes the words preferred, refined only when they are unclear.
    rule: "a captain requirement prefers their own quoted words, reworded only when unclear",
    home: "core",
    says: "When a goal, constraint, message to a crewmate or standing direction carries a requirement of the captain's - a number, a limit or what it applies to - prefer their own words for it, in quotes; reword it only where their words would leave the requirement unclear, never as a habit.",
  },
  {
    rule: "what an escalation spawn carries over",
    home: { guide: "escalation" },
    says: "spawn_crewmate again with escalate_from naming that task, their words verbatim as user_words, and the original goal",
  },
  {
    rule: "who merges a reviewed task once it passes and is green",
    home: "core",
    says: "Green: the crewmate's merge card decides, never you; the app merges from it with autonomy on.",
  },
  {
    rule: "a note is a durable directive, never an intention or progress",
    home: { tool: "record_knowledge" },
    says: "A direction is an imperative directive, not an observation.",
  },
  {
    rule: "an existing note is revised, never duplicated",
    home: { tool: "record_knowledge" },
    says: "Revise an existing direction, never duplicate it. Skip trivia, raw dumps, task progress and TODOs.",
  },
  {
    rule: "an intention is a schedule or a queued task",
    home: { tool: "record_knowledge" },
    says: "Intentions belong in schedule_prompt or a queued task.",
  },
  {
    rule: "a removal names its surface by id",
    home: { tool: "personalize" },
    says: "Name a surface by id from your-surfaces",
  },
  {
    rule: "where an added panel may come from",
    home: { tool: "install_plugin" },
    says: "from npm (a package, optionally @version), a git address (optionally #tag, branch or commit), or a folder on this computer",
  },
  {
    rule: "a filing left for the captain's Start carries one line on its Backlog row (#690's plan, part 2)",
    home: { tool: "update_task", parameter: "verdict" },
    says: "One line for a filing left for the captain's Start: why it waits for their Start and what waiting costs. The captain reads it on its Backlog row.",
  },
  // Taken out of a tool's text, where the core already says it.
  {
    rule: "idle crew stays resumable until explicitly settled (WI-11, INF-1279)",
    home: "core",
    says: "An idle crewmate stays resumable until you settle it.",
  },
  {
    rule: "crew_status outranks memory",
    home: "core",
    says: "Current context and crew_status outrank transcripts for fleet state.",
  },
  {
    rule: "a red check is diagnosed before it is fixed",
    home: "core",
    says: "Read PR ci from its report or crew_status. Not green: failed-step/log diagnosis;",
  },
  {
    rule: "a located project is set up, then used",
    home: "core",
    says: "locate_project, then app_change project-setup, then proceed",
  },
  {
    rule: "theme and panel placement are app_change, a new panel is crewmate work",
    home: "core",
    says: "is one app_change call (theme or panel)",
  },
  {
    rule: "the Firstmate authors no card about an added panel",
    home: "core",
    says: "the host asks the captain on its card, so author none",
  },
  {
    rule: "removing an added panel is personalize",
    home: { tool: "personalize" },
    says: "takes an added panel away. Saved data stays if another panel shares it.",
  },
  {
    rule: "where a card's task id comes from",
    home: "core",
    says: "Find it first: the about line, the crew and open cards in the context block, crew_status, or the tasks query, which reads the backlog.",
  },
  {
    // Shared cards (INF-2214): the first mate writes on the crewmate's card itself.
    rule: "a carded task is written on, never answered beside",
    home: { refusal: "a second card beside a crewmate's" },
    says: "write on that card instead of a second one beside it. Read it with tasks card, then emit_card with id card-t1",
  },
  {
    rule: "every action closes the card, and a revision is asked by reply",
    home: { tool: "emit_card" },
    says: "every action closes the card, and changes come by reply, never a revise button",
  },
  {
    rule: "the host sizes a card from its body, and a hint only widens",
    home: { tool: "emit_card", parameter: "width" },
    says: "pass it only to require more room; it only widens",
  },
  // Taken out of a tool's text at 19,710 (FI3-1268), where the core or the
  // tool's own parameter already says it.
  {
    rule: "the tasks a card mentions link to it",
    home: { tool: "emit_card", parameter: "related" },
    says: "Tasks it mentions, by id or key; each one's record links to it",
  },
  {
    rule: "an escalation never follows a crewmate's own report or an operational wake",
    home: "core",
    says: "Never on an operational wake, and never from a crewmate's own account of itself",
  },
  // Taken out of the core at 19,616 (FI3-1805), where a tool or the core's
  // own rules already say it.
  {
    rule: "an escalation spawn replaces the rejected attempt a tier up",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "The host stops that attempt, keeps its branch and report, and runs this one a tier up.",
  },
  {
    rule: "a crewmate's card is a thread with that crewmate",
    home: "core",
    says: "What the captain types under a crewmate's card reaches that crewmate directly",
  },
  {
    rule: "the fleet is the Firstmate's to operate",
    home: "core",
    says: "operate - fleet and self management: repositories, schedules, notes, and the captain's own surfaces. Do it now with your tools",
  },
  // Taken out of the authoring text, where its neighbours already say it.
  {
    rule: "a card body loads nothing",
    home: "authoring",
    says: "rendered in a sandboxed frame with the app stylesheet; no network",
  },
  {
    rule: "flowing text in a figure is foreignObject",
    home: { guide: "figures" },
    says: "text elements do not wrap, so shorten labels or use foreignObject for flowing text",
  },
  {
    rule: "each figure lights its own element",
    home: { guide: "figures" },
    says: "one accent per figure, not per card",
  },
  {
    rule: "the open body is the answer, figures and questions; the rest folds under a named expand",
    home: "authoring",
    says: "the rest - reasons, steps, caveats, a builder's spec, evidence, paths - folds in <details> whose <summary> names it",
  },
  // INF-416 piece H: the handoff no longer restates the core's read-by-key rule.
  {
    rule: "on approval, read the saved plan by key before filing",
    home: "core",
    says: "Read saved plans with tasks by key and create accepted work yourself",
  },
  // The same piece: update_task no longer restates the separate basis-then-start call.
  {
    rule: "a missing basis is set, and read back, before a separate start",
    home: { guide: "plans" },
    says: "call update_task basis first, read success, then call update_task start_now separately",
  },
  // INF-490: an enforced rule is said once, as its refusal; a rule a wake or
  // a tool already says leaves the core.
  {
    rule: "a merge decision on a crewmate's task is its merge card",
    home: { refusal: "a merge card its crewmate owes" },
    says: "a crewmate's merge card is the one merge decision for each of its pull requests",
  },
  {
    rule: "released needs independently verified delivery",
    home: { tool: "settle_task" },
    says: "released (you independently verified its delivery through an external release; evidence names it)",
  },
  {
    rule: "the captain's Start applies his directions, then starts",
    home: { wake: "captain start" },
    says: "Apply every standing direction that bears on it with update_task (merging, delivery, care, model, runs_on), passing direction with each direction's id, then update_task start_now. Never decline their Start",
  },
  {
    rule: "a task the captain queued gets its directions and no start",
    home: { wake: "captain queue" },
    says: "Do not start it: the host starts it when its wait ends.",
  },
  {
    rule: "a queued task's first start gets the directions, held only on a direction about when",
    home: { wake: "ready start" },
    says: "Hold it only when a direction says when such work starts: update_task start_policy on-request with that reason, or link it to the task it waits on.",
  },
  // INF-547's closing sentence: settle_task and the core no longer restate each other.
  {
    rule: "a settle names the task id from crew_status",
    home: { tool: "settle_task" },
    says: "Use crew_status to pick the task id; never guess among several matches.",
  },
  {
    rule: "a settle refused for open children runs its ways out, keeping them planned on the captain's choice",
    home: "core",
    says: "a merge that keeps a task's open children planned is settle merge with proceed_with_open",
  },
  {
    rule: "proceed_with_open settles and keeps open children planned",
    home: { tool: "settle_task", parameter: "proceed_with_open" },
    says: "Settle and keep open children planned, after the captain chose",
  },
  // INF-799 piece 3: the program shapes took the guide's repeats of a tool,
  // the handoff or its own preamble.
  {
    rule: "a queued update adds prerequisites and removes none",
    home: { tool: "update_task", parameter: "blocked_by" },
    says: "Adds any not yet linked; never removes.",
  },
  {
    rule: "the queue starts approved pieces as their prerequisites clear",
    home: "handoff",
    says: "Acceptance queues approved plan pieces (when-ready); the host starts each as its prerequisites clear.",
  },
  {
    rule: "autonomy is read to report who merges",
    home: "handoff",
    says: "read the task’s current fact",
  },
  {
    rule: "a piece's basis is the approved answer whatever its kind",
    home: { guide: "plans" },
    says: "naming the answer's task as basis - the chosen plan or investigation",
  },
  {
    rule: "a step's crewmate gets the captain's words verbatim, outranking its line",
    home: { tool: "spawn_crewmate", parameter: "user_words" },
    says: "The captain's verbatim words for this task or the ask it is a step of; outrank every elaboration downstream; else omit",
  },
  {
    rule: "the project line reaches its crewmate word for word",
    home: "sequences",
    says: "A step's line from this document reaches its crewmate word for word",
  },
  {
    rule: "a project setup uses the settings the captain submits",
    home: "handoff",
    says: "Actual submissions override proposal defaults",
  },
  {
    rule: "the first mate chooses no tier or model for a lookup",
    home: "core",
    says: "You choose no model and no reasoning class; you report facts and the host routes.",
  },
  {
    rule: "a panel is removed only on the captain's own ask",
    home: { tool: "personalize" },
    says: "Remove a surface, only on the captain's own turn",
  },
  {
    rule: "a skipped plan is declared on the direct build",
    home: { tool: "spawn_crewmate", parameter: "shape" },
    says: "skipped_plan_because: For a direct build without a chosen basis",
  },
  // INF-1272 makes room for the quit rule by saying two rules once.
  {
    rule: "an emote never stands in for a required card or work",
    home: "core",
    says: "use it only as fitting visual acknowledgement, never instead of a required card or action",
  },
  {
    rule: "lifecycle control goes through interrupt_crewmate, never a steer",
    home: { tool: "interrupt_crewmate" },
    says: "Never send lifecycle instructions as steer text.",
  },
  // INF-1316 brings main back inside the budget: personalize's description drops what the core says.
  {
    rule: "a surface removed with personalize is answered by its feed line, never a card",
    home: "core",
    says: "removing a surface is one personalize call, a lasting instruction for the panels built for the captain is one app_change direction scoped to the personal workspace, and the feed line is the whole answer - no card.",
  },
  // INF-1386 brings main back inside the budget: settle_task's description drops what the core says.
  {
    rule: "closing the captain's settle card keeps its idle task, which stays resumable",
    home: "core",
    says: "nothing parks or returns on its own, and closing a card is keep.",
  },
  // INF-1656 brings main back inside the budget: INF-1623 said its revision answer in two texts,
  // and each now keeps only the part its contract revision named it the home of.
  {
    rule: "every revision while answering carries its own answer as reply",
    home: "replies",
    says: "emit_card with SAME id and answer as reply on every revision while answering",
  },
  {
    rule: "a revision's answer says what changed where",
    home: { tool: "emit_card", parameter: "reply" },
    says: "saying what changed where",
  },
  // INF-2225 fits shared cards beside main's card origin words: each rule below
  // was said twice, and keeps the one home named here.
  {
    rule: "only a card's own author closes it",
    home: { tool: "close_card" },
    says: "Withdraw a card of YOUR OWN",
  },
  {
    rule: "an open card's id revises it in place",
    home: { tool: "emit_card" },
    says: "Reuse an open card's id to revise it in place",
  },
  {
    rule: "a card body is a raw HTML fragment",
    home: { tool: "emit_card" },
    says: "body is a raw HTML fragment",
  },
  {
    rule: "a card names a task as its own only when its buttons act on it",
    home: { tool: "emit_card" },
    says: "Pass task_id only when the buttons act on that task",
  },
  {
    rule: "a filing answering one of several read wakes names it",
    home: { tool: "create_task", parameter: "origin" },
    says: "the one answered, by automation id, card id or reporting task key",
  },
  {
    rule: "what each priority number means",
    home: { tool: "create_task", parameter: "priority" },
    says: "0 urgent, 1 high, 2 normal (default), 3 low",
  },
  {
    rule: "a drop names its reason",
    home: { tool: "update_task" },
    says: "Drop with drop true and reason",
  },
  {
    rule: "a duplicate's flag names both cards",
    home: { tool: "flag_duplicate" },
    says: "pass the duplicate's card id and the id of the earlier card it repeats",
  },
  // The trim that restored the core's budget moved these field rules out of tool text into the
  // guides read at their moment (docs/orchestrator-contract.md, "How a trim works").
  {
    rule: "a wait on another task's end is a link_tasks blocks, never a hold beside it",
    home: { guide: "delivery" },
    says: "A wait on another task's end, or on the captain's go for it, is a link_tasks blocks from that task alone, never a hold beside it",
  },
  {
    rule: "a hold's wake and lift rules",
    home: { guide: "delivery" },
    says: "Any turn, on_event or on_update ends it sooner, telling the task what arrived. null lifts it",
  },
  {
    rule: "a side-effect task whose waits close with nothing merged is linked, dropped or started on the captain's word",
    home: { guide: "outside-actions" },
    says: "link the work that ships it, drop it, or start_now on the captain's word, which its goal may already record; ask only when it does not.",
  },
  {
    rule: "a side-effect task's tag moment waits for the project's tags",
    home: { guide: "outside-actions" },
    says: "tag keeps it unstarted until one of the project's tags, matching moment_tag when given, holds each merge its blocked_by shipped",
  },
  {
    rule: "an approved plan's start_plan changes name declared parts and steps",
    home: { guide: "start-plan" },
    says: "each {id of a declared part (the plan's plan_parts in a tasks key read) or step, drop?: true,",
  },
  // The trim after merge_from moved spawn_crewmate's into and review_of rules into the
  // delivery guide, and dropped skipped_plan_because's copy of the sequences guide's tests.
  {
    rule: "a branch the captain names is one where the project lives, never a batch's or the task's own",
    home: { guide: "delivery" },
    says: "it must be a branch where the project lives, never infinitary-batch/ or the task's own branch, and never on the personal workspace.",
  },
  {
    rule: "a change going into another branch opens its own pull request and merges alone",
    home: { guide: "delivery" },
    says: "A change going into a branch other than the project's own opens its own pull request and merges alone at the captain's click, even on a batched project.",
  },
  {
    rule: "a branch named for all of a project's work is its working branch",
    home: { guide: "delivery" },
    says: "When the captain names a branch for all of a project's work, offer the project's workingBranch instead.",
  },
  {
    rule: "a review runs in its builder's project and on its builder's computer",
    home: { guide: "delivery" },
    says: "review_of: pass the user's original words and same repo_id. It runs on its builder's computer: omit runs_on_ask.",
  },
  {
    rule: "the plan is skipped only for one nameable place, no changed rule and a result checkable by looking",
    home: "sequences",
    says: "Skip the plan only when you can name one place the change touches, no rule, state transition, or meaning changes, and the result is checkable by looking.",
  },
];

/**
 * The protected sentences (docs/testing.md, "The protected sentences"): the
 * served words that decide consent, what reaches the captain, merges, tests,
 * private data and deleted files. Changing or removing an entry, or the
 * served words it names, waits for the captain's approval.
 */
const PROTECTED: { intent: ProtectedIntent; rule: string; home: Home; says: string }[] = [
  {
    intent: "consent",
    rule: "a direction saved before heard marks is no yes until the captain ticks it",
    home: { wake: "directions to confirm" },
    says: "Until the captain is heard, each stays an instruction, and no check approval or visible validation effect rests on it.",
  },
  {
    intent: "what reaches the captain",
    rule: "a policy edit asks the captain only what is unclear",
    home: { tool: "update_task" },
    says: "Ask only unclear task/scope/consent; refusals name blockers.",
  },
  {
    intent: "consent",
    rule: "a Keychain or signing command against real material asks first",
    home: { tool: "spawn_crewmate" },
    says: "Before security, codesign or any Keychain command against real keychains or a project's own signing material, ask for consent on a card;",
  },
  {
    intent: "consent",
    rule: "a goal or its constraints add no confirmation ask the captain's words already gave (INF-9858)",
    home: { tool: "spawn_crewmate", parameter: "constraints" },
    says: "Add no ask, here or in the goal, for a confirmation the captain's words already gave.",
  },
  {
    intent: "consent",
    rule: "an added panel needs the captain's consent card",
    home: { tool: "install_plugin" },
    says: "only the captain's consent card adds it.",
  },
  {
    intent: "consent",
    rule: "an approval authorizes only the approved work",
    home: "handoff",
    says: "It authorizes no credential command, permission change, merge, or repair outside the approved work;",
  },
  {
    intent: "what reaches the captain",
    rule: "a card only for a captain decision or a fact the captain needs",
    home: "core",
    says: "A card is allowed only when work cannot move forward without a captain decision, or the captain cannot move forward without seeing that fact.",
  },
  {
    intent: "what reaches the captain",
    rule: "the captain is left only what the fleet cannot do",
    home: "prompt",
    says: "Whatever reaches the captain - a question, option or step - leaves them only what the fleet cannot do: choose what they want, give consent the app holds for their click, sign in, enter a password, approval or signing material, or reach a device the fleet cannot.",
  },
  {
    intent: "what reaches the captain",
    rule: "when in doubt, ask the captain only what only they can decide",
    home: "core",
    says: "WHEN IN DOUBT: read the record or delegate a read, and ask the captain only what only they can decide.",
  },
  {
    intent: "merges",
    rule: "the crewmate's merge card decides a green change, never the first mate",
    home: "core",
    says: "Green: the crewmate's merge card decides, never you;",
  },
  {
    intent: "merges",
    rule: "merge consent is never inferred",
    home: "core",
    says: "never infer merge consent.",
  },
  {
    intent: "merges",
    rule: "approval, saved answers and passing checks never grant a merge",
    home: "handoff",
    says: "Implementation approval, plan closure, saved answers and passing validation never grant merge permission.",
  },
  {
    intent: "merges",
    rule: "with autonomy off only the captain's click or words merge",
    home: "handoff",
    says: "merging needs the captain’s merge card click or explicit merge words; checks are verification, never consent.",
  },
  {
    intent: "tests",
    rule: "a red check is diagnosed before it is fixed or rerun",
    home: "core",
    says: "Not green: failed-step/log diagnosis; own regression repair; evidenced flake reserve one failed-job rerun;",
  },
  {
    intent: "private data",
    rule: "a secret is kept through Secrets, never asked for in another tool",
    home: { tool: "ask_secret" },
    says: "Never ask for one in another tool: a crewmate moves it (bring-secrets skill).",
  },
  {
    intent: "private data",
    rule: "a crewmate is told never to put a secret in a command line",
    home: { tool: "spawn_crewmate" },
    says: "never put a secret in a command line;",
  },
  {
    intent: "deleted files",
    rule: "destruction waits for the captain's choice",
    home: "core",
    says: "never confirm destruction without the captain's choice.",
  },
  {
    intent: "deleted files",
    rule: "a discard drops unwanted work and never results",
    home: { tool: "settle_task" },
    says: "discard removes unwanted work unmerged; never discard results.",
  },
  {
    intent: "deleted files",
    rule: "discarding unmerged work is confirmed only when the card says what is lost",
    home: { tool: "emit_card" },
    says: "settle discard drops the worktree unmerged; confirm true only when the body already says there are unmerged commits or uncommitted edits",
  },
  {
    intent: "deleted files",
    rule: "removing a project, panel or outside folder needs the captain's typed words",
    home: { tool: "app_change" },
    says: "project-remove, panel-remove, integration-remove, delete-outside,",
  },
];

describe("every rule the trim took out of one text is still served (contract v4.59)", () => {
  const flat = (text: string) => text.replace(/\s+/g, " ");

  async function servedText() {
    const { systemPrompt, served } = await fixedContext();
    return (home: Home): string => {
      if (home === "prompt") return systemPrompt;
      if (home === "core") return FIRSTMATE_PROMPT_CORE;
      if (home === "authoring") return FIRSTMATE_CARD_AUTHORING;
      if (home === "replies") return CARD_REPLY;
      if (home === "handoff") return FIRSTMATE_HANDOFF;
      if (home === "sequences") return sequencesGuide();
      if ("guide" in home) return FIRSTMATE_GUIDES[home.guide];
      if ("wake" in home) return renderWake({ facts: WAKES[home.wake] });
      if ("refusal" in home) return REFUSALS[home.refusal];
      const tool = served.find((candidate) => candidate.name === home.tool);
      if (!tool) throw new Error(`the Firstmate holds no ${home.tool}`);
      if (!home.parameter) return tool.description;
      const parameter = tool.parameters.properties?.[home.parameter];
      if (!parameter?.description) {
        throw new Error(`${home.tool}.${home.parameter} has no description`);
      }
      return parameter.description;
    };
  }

  it("says each one in the home the ledger names", async () => {
    const textOf = await servedText();
    const missing = LEDGER.filter(({ home, says }) => !flat(textOf(home)).includes(says)).map(
      ({ rule }) => rule,
    );
    expect(missing, "a rule the Firstmate is no longer told").toEqual([]);
  });

  it("serves each home's text whole to the seat", async () => {
    // The ledger's homes are what the model reads: the served prompt carries
    // the core, the authoring and card-reply texts, and every tool arrives with its words.
    const { systemPrompt, served } = await fixedContext();
    expect(systemPrompt).toContain(FIRSTMATE_PROMPT_CORE);
    expect(systemPrompt).toContain(FIRSTMATE_CARD_AUTHORING);
    expect(systemPrompt).toContain(CARD_REPLY);
    expect(systemPrompt).toContain(FIRSTMATE_HANDOFF);
    // The sequences home is the guide its index line names, read whole when it is needed.
    expect(systemPrompt).toMatch(/^- sequences \(/m);
    const tools = new Set(served.map((tool) => tool.name));
    for (const { home } of [...LEDGER, ...PROTECTED]) {
      if (typeof home !== "string" && "tool" in home) expect(tools, home.tool).toContain(home.tool);
      // A guide's home is served by the read the core's GUIDES line names it for.
      if (typeof home !== "string" && "guide" in home)
        expect(flat(FIRSTMATE_PROMPT_CORE.slice(FIRSTMATE_PROMPT_CORE.indexOf("GUIDES")))).toMatch(
          new RegExp(`\\b${home.guide}\\b`),
        );
    }
  });

  it("serves each protected sentence word for word in the home it names (INF-6559 part 4)", async () => {
    const textOf = await servedText();
    const missing = PROTECTED.filter(({ home, says }) => !flat(textOf(home)).includes(says)).map(
      ({ intent, rule }) => `${intent}: ${rule}`,
    );
    expect(missing, "a protected sentence the Firstmate is no longer told").toEqual([]);
  });

  it("keeps a protected sentence for each intent", () => {
    expect(intentsWithoutSentence(PROTECTED)).toEqual([]);
  });
});

describe("what an empty blocked_by declares has one home (INF-461)", () => {
  // INF-416 piece I said it once, on create_task's blocked_by; piece K said it
  // again on update_task's and in the refusal. The captain chose the one home
  // again (INF-460): update_task's parameter and the refusal point there.
  it("is said only on create_task's blocked_by, and update_task's points there", async () => {
    const { systemPrompt, served } = await fixedContext();
    const texts: { where: string; text: string }[] = [{ where: "prompt", text: systemPrompt }];
    const walk = (where: string, schema: Schema) => {
      if (schema.description) texts.push({ where, text: schema.description });
      for (const [name, inner] of Object.entries(schema.properties ?? {})) {
        walk(`${where}.${name}`, inner);
      }
    };
    // Every text served about a tool that takes prerequisites.
    for (const tool of served.filter((candidate) => candidate.parameters.properties?.blocked_by)) {
      texts.push({ where: tool.name, text: tool.description });
      walk(tool.name, { properties: tool.parameters.properties });
    }
    expect(texts.filter(({ text }) => text.includes("[]")).map(({ where }) => where)).toEqual([
      "create_task.blocked_by",
    ]);
    const update = served.find((tool) => tool.name === "update_task");
    expect(update?.parameters.properties?.blocked_by?.description).toContain(
      "As create_task's blocked_by",
    );
  });
});
