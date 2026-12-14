import { z } from "zod";
import { servedNumber } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";

/**
 * What a card's footer click carries beside its choice (docs/card-evidence.md,
 * "What a click carries"): the answers its body's questions and its one field
 * give, the question definitions the frame read, and what the shell says about
 * the click itself. `./cards` re-exports all of it. Nothing here imports the
 * card's own shape, so `cardSchema` builds on these schemas with no import
 * cycle.
 */

/** The named questions one card body's answers may carry. */
export const CARD_MAX_ANSWERS = 256;
/** The values one answer may carry (a checkbox group, a multiple select). */
export const CARD_MAX_ANSWER_VALUES = 256;
/** A question's name, as a control's `name` or `inf.stage` gives it. */
export const CARD_ANSWER_NAME_MAX = 200;
/**
 * One value or one label of an answer. The frame's reading is the shell's
 * draft and is bounded per value; what a footer click may SEND is
 * CARD_ANSWERS_MAX_BYTES on the whole set.
 */
export const CARD_ANSWER_TEXT_MAX = 16_384;
/**
 * The most a footer click's answers may weigh as JSON. Footer answers are
 * the shell's own reading of every question, not a frame action value
 * (`ACTION_VALUE_MAX_BYTES` in `./plugins/bridge`), so the two are not the
 * same bound. An engineering envelope for a full answer set, the same size
 * as the question definitions that ride the same click, not a measured
 * optimum. Past it the chrome refuses the click rather than cut the
 * captain's picks. A literal here because this module loads in plain Node.
 */
export const CARD_ANSWERS_MAX_BYTES = 64 * 1024;
/** What the captain sees when a footer click or a reply's answers exceed the bound. */
export const CARD_ANSWERS_TOO_LONG =
  "These answers are too long to send. Shorten them and try again.";
/** What the core says when a footer click's answers exceed the bound. */
export const CARD_ANSWERS_BOUND_REFUSAL = `The card's answers must be JSON no larger than ${servedNumber(CARD_ANSWERS_MAX_BYTES)} bytes.`;
/**
 * The most the captain may write in a question's Something else field
 * (FI3-1002): the field's own `maxlength`, and the bound on `written`.
 */
export const CARD_WRITTEN_MAX = 500;

/**
 * The answer a card's one field rides a footer click as (INF-680; the
 * field and its Chat button, INF-924): the words the captain wrote under
 * the card before he clicked a choice, marked written in. An author may not
 * name a control of its own this (`cardLint`).
 */
export const ANYTHING_ELSE_ANSWER = "anything_else";
/** What the card's one field says while it is empty (the captain's words, INF-924). */
export const CARD_REPLY_HINT = m.cardReplyHint();
/**
 * The button at the right edge of a card's choices that sends the field as a
 * reply, worded once when this module loads: the window calls `m.cardChat()`
 * as it draws, so the button follows a language change.
 */
export const CARD_CHAT_LABEL = m.cardChat();
/** What leads the words a past card's field sent with its choice. */
export const PAST_CARD_WORDS_LEAD = m.cardPastSentLead();
/** Why a card's choices wait while a file or picture is attached to its field. */
export const CARD_FILES_FIRST = "Send the file as a reply first";
/** A reply is one message, not a document: longer is refused at the boundary. */
export const CARD_REPLY_MAX_CHARS = 4_000;
export const ANYTHING_ELSE_MAX_CHARS = CARD_REPLY_MAX_CHARS;

/**
 * One question a card body asks with its own form (inline decisions,
 * contract 4.22; docs/card-authoring.md "Questions in the body"), as the
 * frame bridge reads it: its name, the value or values picked (none when
 * nothing is), each pick's label (aligned with `values`: a picked option's
 * bound `<label>` text, or its value when no words are bound to it, so an
 * option is never read as a typed answer; empty for a typed value; present
 * when at least one pick is an option, and absent on answers saved before
 * options were labelled by value), and
 * whether the pick differs from the state the author wrote. `json` marks a
 * snapshot staged with `inf.stage`, whose one value is JSON text. `written`
 * is what the captain wrote under the question's Something else row
 * (`data-inf-write-in`, FI3-1002): an answer of the captain's own, none of
 * the options, so `values` never holds that row and an answer with words
 * is always `changed`. The answers reach the author with a footer click or
 * an author-directed reply.
 */
export const cardAnswerSchema = z.strictObject({
  name: z.string().min(1).max(CARD_ANSWER_NAME_MAX),
  values: z.array(z.string().max(CARD_ANSWER_TEXT_MAX)).max(CARD_MAX_ANSWER_VALUES),
  labels: z.array(z.string().max(CARD_ANSWER_TEXT_MAX)).max(CARD_MAX_ANSWER_VALUES).optional(),
  changed: z.boolean(),
  json: z.literal(true).optional(),
  // The Something else field holds itself to CARD_WRITTEN_MAX; the words
  // the card's field sends with a choice are the longest written there is.
  written: z.string().min(1).max(ANYTHING_ELSE_MAX_CHARS).optional(),
  // A question the captain may skip and left untouched (INF-4425,
  // `card-answer-skipped.md`): `values` and `labels` hold the Default the
  // skip sent, as the card proposed it, never a pick of the captain's.
  skipped: z.literal(true).optional(),
});
export type CardAnswer = z.infer<typeof cardAnswerSchema>;
export const cardAnswersSchema = z.array(cardAnswerSchema).max(CARD_MAX_ANSWERS);

/**
 * The answers with the card's field's words joined as one more answer, the
 * captain's own and so changed; words of only whitespace add nothing. A
 * body control of the same name gives way to the field.
 */
export function withAnythingElse(answers: readonly CardAnswer[], words: string): CardAnswer[] {
  const rest = answers.filter((answer) => answer.name !== ANYTHING_ELSE_ANSWER);
  const written = words.trim();
  return written
    ? [...rest, { name: ANYTHING_ELSE_ANSWER, values: [], changed: true, written }]
    : rest;
}

export function anythingElseOf(answers: readonly CardAnswer[] | undefined): string | undefined {
  return answers?.find((answer) => answer.name === ANYTHING_ELSE_ANSWER)?.written;
}

/** The answers' JSON size, which a footer click may not take past CARD_ANSWERS_MAX_BYTES. */
export function cardAnswersBytes(answers: readonly CardAnswer[]): number {
  return new TextEncoder().encode(JSON.stringify(answers)).byteLength;
}

/**
 * The longest question wording or option label a definition keeps, as the
 * frame bridge reads label text (`words`, 500 characters). A longer one is
 * cut there and the definition says so (`label-truncated`).
 */
export const CARD_QUESTION_LABEL_MAX = 500;
/**
 * The most a footer click's question definitions may weigh as JSON: an
 * engineering envelope for optional evidence, not a measured optimum. Past
 * it the shell sends none and says why (`too-large`); the answers still go.
 */
export const CARD_QUESTIONS_MAX_BYTES = 64 * 1024;

/**
 * What a question a card body asks lets the captain give, read from its
 * controls: one pick, a set of picks, words, or a value the body's own
 * script or a hidden field holds (`opaque`, never proof of a visible choice).
 */
export const CARD_QUESTION_KINDS = ["single", "multiple", "text", "opaque"] as const;

/** What keeps a question definition from being a whole reading of the question. */
export const CARD_QUESTION_GAPS = [
  // No wording is bound to the question itself (an option's label labels the option).
  "no-prompt",
  // The controls sit in different labelled containers, so no one wording is theirs.
  "conflicting-prompt",
  // The wording or an option label ran past CARD_QUESTION_LABEL_MAX.
  "label-truncated",
  // Two options share a value, so a picked value names neither for sure.
  "duplicate-values",
  // One name spans different kinds of control.
  "mixed-controls",
  // A hidden field or a staged snapshot: a setting, not a visible choice.
  "opaque",
] as const;

export const cardQuestionOptionSchema = z.strictObject({
  /** The control's authored value: the option's id. */
  value: z.string().max(CARD_ANSWER_TEXT_MAX),
  /** The words bound to the option, when any are. */
  label: z.string().max(CARD_QUESTION_LABEL_MAX).nullable(),
  authoredDefault: z.boolean(),
  disabled: z.boolean(),
  /** Laid out with no box: in the body, but not on screen. */
  hidden: z.boolean(),
});
export type CardQuestionOption = z.infer<typeof cardQuestionOptionSchema>;

/**
 * One question a card body asked with its own form, as the frame bridge read
 * it at the footer click that sent its answer: frame-reported evidence of
 * what was offered, never the answer itself (that is the `CardAnswer` of the
 * same name) and never a judgment of what the question means. The wording is
 * the one explicitly bound to the question - a fieldset's `legend`, a
 * group's `aria-labelledby` or `aria-label`, a lone field's `<label>` - or
 * null with the gap that says why; the nearest paragraph is never guessed.
 */
export const cardQuestionSchema = z.strictObject({
  name: z.string().min(1).max(CARD_ANSWER_NAME_MAX),
  kind: z.enum(CARD_QUESTION_KINDS),
  /** The control type the author used, kept for a reader that wants it. */
  control: z.enum([
    "radio",
    "checkbox",
    "select",
    "select-multiple",
    "text",
    "textarea",
    "hidden",
    "staged",
    "mixed",
  ]),
  prompt: z.string().max(CARD_QUESTION_LABEL_MAX).nullable(),
  promptBasis: z.enum(["legend", "labelledby", "aria-label", "label"]).nullable(),
  /** In display order; empty for words and opaque values. */
  options: z.array(cardQuestionOptionSchema).max(CARD_MAX_ANSWER_VALUES),
  /**
   * Where the proposal came from: the author's own checked/selected/filled
   * state, a single select's first option the browser picks by itself
   * (`implicit-first`, not the author's recommendation), or none.
   */
  defaultBasis: z.enum(["authored", "implicit-first", "none"]),
  required: z.boolean(),
  gaps: z.array(z.enum(CARD_QUESTION_GAPS)).max(CARD_QUESTION_GAPS.length),
  /** A visible question with its wording and every option read whole. */
  complete: z.boolean(),
  /**
   * The question also offered a Something else row (`data-inf-write-in`,
   * FI3-1002), which `options` leaves out: the captain could write an
   * answer of their own. Absent when it offered none.
   */
  writeIn: z.literal(true).optional(),
});
export type CardQuestion = z.infer<typeof cardQuestionSchema>;
export const cardQuestionsSchema = z.array(cardQuestionSchema).max(CARD_MAX_ANSWERS);

/** The definitions' JSON size, which a click may not take past CARD_QUESTIONS_MAX_BYTES. */
export function cardQuestionsBytes(questions: readonly CardQuestion[]): number {
  return new TextEncoder().encode(JSON.stringify(questions)).byteLength;
}

/**
 * Why a click carried no question definitions: the reading was not the
 * mounted frame's own at the click, or the definitions were past their
 * bound, or they could not be read as definitions.
 */
export const cardQuestionsGapSchema = z.enum(["no-fresh-reading", "too-large", "invalid"]);
export type CardQuestionsGap = z.infer<typeof cardQuestionsGapSchema>;

/**
 * What the shell says about a click beside it (`inf:cards:act`, `close` and
 * `reply`): the gesture's own id, minted when the captain clicked, and the
 * lifecycle and offer of the card it had mounted at that moment - read then,
 * never looked up again after an await. The core normally only records it
 * (docs/card-evidence.md); a durable action's confirmation or a merge with
 * declared requirements refuses a stale, remounted or unreadable offer.
 * `reading` says where the
 * footer's answers came from: the mounted frame's fresh reading, the shell's
 * last draft when the frame could not answer, or no form at all.
 */
/**
 * What pressed a card's button, as the window heard it (INF-4175): a pointer
 * and which (`mouse`, `pen` or `touch`); the focused button's own key
 * (`Enter` or `Space`); or a window command that presses it, by its key
 * (`key` with the `command` and the `keys` it had installed then, such as
 * ⌘1) or chosen in command search. The window sends none when it could not
 * tell, so a missing input is unknown, never guessed.
 */
export const cardPressInputSchema = z.strictObject({
  kind: z.enum(["pointer", "key", "command-search"]),
  pointer: z.enum(["mouse", "pen", "touch"]).optional(),
  key: z.enum(["Enter", "Space"]).optional(),
  command: z.string().max(64).optional(),
  keys: z.array(z.string().max(32)).max(8).optional(),
});
export type CardPressInput = z.infer<typeof cardPressInputSchema>;

export const cardSubmissionSchema = z.strictObject({
  id: z.string().min(8).max(64),
  lifecycleId: z.string().max(64).optional(),
  offerId: z.string().max(64).optional(),
  reading: z.enum(["fresh", "fallback", "none"]).optional(),
  /** The card showed another offer by the time the reading came back. */
  remounted: z.literal(true).optional(),
  questions: cardQuestionsSchema.optional(),
  questionsGap: cardQuestionsGapSchema.optional(),
  /** What pressed the button, on an action or a note's own button (`card-press-input.md`). */
  input: cardPressInputSchema.optional(),
});
export type CardSubmission = z.infer<typeof cardSubmissionSchema>;
