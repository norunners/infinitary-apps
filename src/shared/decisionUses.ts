import { z } from "zod";
// Types only: decisions.ts reads this module's values for its view.
import type { DecisionConsentText, DecisionsSettings } from "./decisions";
import { englishOf, said } from "./i18n/said";

/**
 * The approval screen a Jev or OpenRouter approval saw, kept as its
 * `consentedVersion`. The first screen described task classification's
 * facts alone, and an older view or home still writes it; this build's
 * screen covers every listed use.
 */
export const DECISION_FIRST_APPROVAL_VERSION = 1;
export const DECISION_APPROVAL_VERSION = 2;

/**
 * Every way Infinitary asks a decision model a question, one entry per use
 * (docs/decision-models.md, "The uses"). Settings → Intelligence draws its
 * Uses list from this list alone, and the decision service checks a use's
 * switch here before any model or key is read. Adding a use is adding an
 * entry: its kind says how it is switched, and `approval` says which
 * approval screen a Jev or OpenRouter approval must have seen before this
 * use reaches that model. The typecheck then asks for its answers' words on
 * the Decisions row (`decisionAnswerWords.ts`).
 *
 * A program's ask() is not a use: it asks for JSON in a shape it chooses,
 * which a decision model cannot be relied on to give, so it is answered by
 * the person's own models apart from this list (docs/programs.md).
 */

/**
 * How a use is switched:
 * - `always-on`: Infinitary needs it to work; its switch shows on and
 *   locked, and the home refuses to turn it off.
 * - `default-on`: on until the person turns it off.
 * - `needs-ok`: off until the person agrees to its own disclosure in the
 *   consent dialog, once.
 */
export const decisionUseKindSchema = z.enum(["always-on", "default-on", "needs-ok"]);
export type DecisionUseKind = z.infer<typeof decisionUseKindSchema>;

export const DECISION_USE_IDS = [
  "kind",
  "reply-checks",
  "computer",
  "reviewer",
  "event-screen",
  "card-reader",
  "saved-reset",
  "tags",
  "inside-job",
  "action-review",
] as const;
export type DecisionUseId = (typeof DECISION_USE_IDS)[number];

export type DecisionUse = {
  id: DecisionUseId;
  /** The row's name in Settings. */
  name: string;
  /** Under the name in Settings: how the use helps the person, and what it sends a decision model. */
  reads: string;
  kind: DecisionUseKind;
  /** The approval screen (`consentedVersion`) a Jev or OpenRouter approval needs for this use. */
  approval: number;
  /** A `needs-ok` use's own disclosure, agreed once at its version. */
  disclosure?: { version: number; text: DecisionConsentText };
};

export const DECISION_USES: readonly DecisionUse[] = [
  {
    id: "kind",
    name: englishOf(said("settingsDecisionUseKindName")),
    reads: englishOf(said("settingsDecisionUseKindReads")),
    kind: "always-on",
    // The first approval screen described exactly these facts.
    approval: DECISION_FIRST_APPROVAL_VERSION,
  },
  {
    id: "reply-checks",
    // The id stays `reply-checks`, as saved switches hold it.
    name: englishOf(said("settingsDecisionUseReplyChecksName")),
    reads: englishOf(said("settingsDecisionUseReplyChecksReads")),
    kind: "default-on",
    approval: DECISION_APPROVAL_VERSION,
  },
  {
    id: "computer",
    name: englishOf(said("settingsDecisionUseComputerName")),
    reads: englishOf(said("settingsDecisionUseComputerReads")),
    // On like reply checks: it reaches only the person's own models, or a
    // decision model whose approval covers every listed use (INF-1729).
    kind: "default-on",
    approval: DECISION_APPROVAL_VERSION,
  },
  {
    id: "reviewer",
    name: englishOf(said("settingsDecisionUseReviewerName")),
    reads: englishOf(said("settingsDecisionUseReviewerReads")),
    // On like the computer use: the same kinds of facts, and the v2
    // approval screen covers every listed use (INF-5021).
    kind: "default-on",
    approval: DECISION_APPROVAL_VERSION,
  },
  {
    id: "event-screen",
    name: englishOf(said("settingsDecisionUseEventScreenName")),
    reads: englishOf(said("settingsDecisionUseEventScreenReads")),
    // Each event's summary is words from outside, written by anyone who can
    // email or invite the person: the first use that waits for their OK.
    kind: "needs-ok",
    approval: DECISION_APPROVAL_VERSION,
    disclosure: {
      version: 1,
      text: [
        englishOf(said("settingsDecisionUseEventScreenShared")),
        englishOf(said("settingsDecisionUseEventScreenChoice")),
        englishOf(said("settingsDecisionUseEventScreenCost")),
      ],
    },
  },
  {
    id: "card-reader",
    name: englishOf(said("settingsDecisionUseCardReaderName")),
    reads: englishOf(said("settingsDecisionUseCardReaderReads")),
    // Two questions on every card a crewmate sends: on the person's own
    // models that is a few seconds and a little allowance a card, so it
    // waits for their OK (INF-4000).
    kind: "needs-ok",
    approval: DECISION_APPROVAL_VERSION,
    disclosure: {
      version: 1,
      text: [
        englishOf(said("settingsDecisionUseCardReaderShared")),
        englishOf(said("settingsDecisionUseCardReaderChoice")),
        englishOf(said("settingsDecisionUseCardReaderCost")),
      ],
    },
  },
  {
    id: "saved-reset",
    // The window shows the catalog's words in the person's language (DecisionsGroup).
    name: englishOf(said("settingsDecisionUseSavedResetName")),
    reads: englishOf(said("settingsDecisionUseSavedResetReads")),
    // On like the reviewer use: only allowance numbers, and it asks only for
    // an account whose own switch the person turned on (INF-5478, piece 2).
    kind: "default-on",
    approval: DECISION_APPROVAL_VERSION,
  },
  {
    id: "tags",
    name: englishOf(said("settingsDecisionUseTagsName")),
    reads: englishOf(said("settingsDecisionUseTagsReads")),
    // On like task classification's facts, which it reads under the same
    // limits: one request per new task, and none while no project has tags
    // (docs/task-tags.md, "Automatic tagging").
    kind: "default-on",
    approval: DECISION_APPROVAL_VERSION,
  },
  {
    id: "inside-job",
    // The window shows the catalog's words in the person's language (DecisionsGroup).
    name: englishOf(said("settingsDecisionUseInsideJobName")),
    reads: englishOf(said("settingsDecisionUseInsideJobReads")),
    // An answer lets a request run without the person's click, so the use
    // waits for their OK, as the captain asked (INF-7339 piece 6: "it should
    // be a toggle in the decision model settings").
    kind: "needs-ok",
    approval: DECISION_APPROVAL_VERSION,
    disclosure: {
      version: 1,
      text: [
        englishOf(said("settingsDecisionUseInsideJobShared")),
        englishOf(said("settingsDecisionUseInsideJobChoice")),
        englishOf(said("settingsDecisionUseInsideJobCost")),
      ],
    },
  },
  {
    id: "action-review",
    // The window shows the catalog's words in the person's language (DecisionsGroup).
    name: englishOf(said("settingsDecisionUseActionReviewName")),
    reads: englishOf(said("settingsDecisionUseActionReviewReads")),
    // It asks only under Automatic review, which the person or their
    // administrator chose, and that mode means this review: off, every call
    // it would read is blocked (docs/action-gate.md, "The reviewer").
    kind: "default-on",
    // It is asked on the picked answerer like every use, so a Jev or
    // OpenRouter answerer reviews only once its current screen, which names
    // task details, replies, conversation and code, was approved.
    approval: DECISION_APPROVAL_VERSION,
  },
];

export function decisionUse(id: string): DecisionUse | undefined {
  return DECISION_USES.find((use) => use.id === id);
}

/**
 * The person's own switches, by use id: only the uses they switched, so a
 * use they never touched keeps its kind's default. A `needs-ok` use also
 * keeps the disclosure version they agreed to.
 */
export const decisionUseSwitchesSchema = z.record(
  z.string().min(1),
  z.strictObject({ on: z.boolean(), agreed: z.number().int().optional() }),
);
export type DecisionUseSwitches = z.infer<typeof decisionUseSwitchesSchema>;

export function decisionUseSwitchedOn(use: DecisionUse, switches: DecisionUseSwitches): boolean {
  if (use.kind === "always-on") return true;
  const saved = switches[use.id];
  if (use.kind === "needs-ok")
    return saved?.on === true && (saved.agreed ?? -1) >= (use.disclosure?.version ?? 0);
  return saved?.on ?? true;
}

/**
 * The approval screen the picked Jev or provider decision model's approval saw,
 * or null while the person's own models answer: a pick that is not turned
 * on is not the model answering, and the person's own models need no
 * approval of their own.
 */
export function decisionApproval(settings: DecisionsSettings): number | null {
  const { answerer } = settings;
  if (answerer.kind === "adapted") return null;
  const egress =
    settings.egress[
      answerer.kind === "native"
        ? answerer.id
        : answerer.kind === "provider"
          ? answerer.provider
          : "openrouter"
    ];
  const seen = egress?.consentedVersion ?? -1;
  return egress?.enabled && seen >= DECISION_FIRST_APPROVAL_VERSION ? seen : null;
}

/**
 * Whether a use may ask now: always for an always-on use; otherwise its
 * switch is on and the answering model's approval covers it. An older
 * approval stops the use outright rather than sending its question to the
 * person's own models in that model's place.
 */
export function decisionUseAllowed(
  settings: DecisionsSettings,
  switches: DecisionUseSwitches,
  use: DecisionUse,
): boolean {
  if (use.kind === "always-on") return true;
  if (!decisionUseSwitchedOn(use, switches)) return false;
  return !decisionUseNeedsApproval(settings, use);
}

/** Whether the answering model's approval predates this use, so turning it on shows the approval again. */
export function decisionUseNeedsApproval(settings: DecisionsSettings, use: DecisionUse): boolean {
  const approval = decisionApproval(settings);
  return approval !== null && approval < use.approval;
}

/** One use as the Decisions group draws it; ids stay strings so a newer home may list more. */
export const decisionUseViewSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string(),
  reads: z.string(),
  kind: decisionUseKindSchema,
  /** Whether the use asks now: its switch and the answering model's approval. */
  on: z.boolean(),
  /** Turning it on first shows the answering model's approval again: its approval predates this use. */
  needsApproval: z.boolean(),
  /** A `needs-ok` use's disclosure, for the consent dialog; absent once agreed at its version. */
  disclosure: z.strictObject({ version: z.number().int(), text: z.array(z.string()) }).optional(),
});
export type DecisionUseView = z.infer<typeof decisionUseViewSchema>;

export function decisionUsesView(
  settings: DecisionsSettings,
  switches: DecisionUseSwitches,
): DecisionUseView[] {
  return DECISION_USES.map((use) => ({
    id: use.id,
    name: use.name,
    reads: use.reads,
    kind: use.kind,
    on: decisionUseAllowed(settings, switches, use),
    needsApproval: use.kind !== "always-on" && decisionUseNeedsApproval(settings, use),
    ...(use.disclosure && (switches[use.id]?.agreed ?? -1) < use.disclosure.version
      ? { disclosure: { version: use.disclosure.version, text: [...use.disclosure.text] } }
      : {}),
  }));
}

/**
 * One switch, as Settings sends it. `approve` is the approval screen the
 * person just agreed to in the consent dialog, raising the answering
 * model's approval; `agreed` is a `needs-ok` use's disclosure version.
 */
export const decisionUseRequestSchema = z.strictObject({
  id: z.string().min(1),
  on: z.boolean(),
  approve: z.number().int().optional(),
  agreed: z.number().int().optional(),
});
export type DecisionUseRequest = z.infer<typeof decisionUseRequestSchema>;
