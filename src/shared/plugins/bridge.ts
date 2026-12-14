import { z } from "zod";
import {
  CARD_MAX_ANSWERS,
  CARD_WRITTEN_MAX,
  type CardAnswer,
  type CardQuestion,
  type CardQuestionsGap,
  type CardWidth,
  cardAnswerSchema,
  cardQuestionsGapSchema,
} from "../cards";
import type { MoveKey } from "../keyboard";
import { offeredKeySchema } from "../keyboardOffer";
import { KNOWLEDGE_ID_EXACT } from "../knowledge";
import { FRAME_LINK_HREF_MAX } from "../linkify";
import { TASK_KEY_EXACT } from "../taskKeys";
import { mediatedFetchRequestSchema } from "./fetch";
import type { ReadTransfer } from "./readTransfer";

/** A key that takes a question's option or moves past it: the number keys 1 to 9 and Enter. */
export type QuestionKey = "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "Enter";

/**
 * The messages between a plugin frame and its host (docs/ui-plugins.md):
 * what a frame may send, checked here before the host acts, and what the
 * host sends back. The script every frame runs, and the pin its CSP hash
 * rides, are in ./frameScript.ts.
 */

export const FRAME_BRIDGE_VERSION = 2;

/** The host will not accept an action value larger than this (proposal 5.2). */
export const ACTION_VALUE_MAX_BYTES = 4_096;
/** Subscriptions one mount may hold at once. */
export const FRAME_MAX_SUBSCRIPTIONS = 32;
/** Requests one mount may have unanswered at once. */
export const FRAME_MAX_IN_FLIGHT = 16;
/**
 * The pictures one `image` message may name. A card has no count cap on its
 * pictures, so this bounds the envelope, not an author.
 */
export const FRAME_MAX_PICTURES = 1_024;
/** A picture's src in an `image` message: room for a `data:` picture past the 8 MB file cap. */
export const FRAME_PICTURE_SRC_MAX = 16 * 1024 * 1024;
/**
 * The words one `find-text` message carries: the words a card page shows,
 * handed out for finding in the shown card (docs/keyboard.md, "Finding in the
 * shown card"). Room for a body far past the longest card written; a longer
 * page is read up to here.
 */
export const FRAME_FIND_TEXT_MAX = 16 * 1024 * 1024;
/** A picture's alt in an `image` message. */
export const FRAME_PICTURE_ALT_MAX = 4_096;
/** A picture's `where` in an `image` message: a column's header or a heading, never a passage. */
export const FRAME_PICTURE_WHERE_MAX = 60;
/**
 * How much state one part of a body hands over when it opens full screen
 * (`inf.expand`), as JSON in UTF-8 bytes: a place and a choice, never data.
 */
export const FRAME_EXPAND_STATE_MAX = 4_096;
/**
 * Where a verified demo recording is served (`CARD_MEDIA_HOST` of the frame
 * scheme, `@shared/cardPictures`), written out because `../csp` imports this
 * module; `bridge.test.ts` holds the two equal.
 */
export const FRAME_DEMO_SOURCE = "app-frame://media/";
/** A demo's served recording name in a `demo` message: `app-frame://media/<64-char task>-<32 hex>.mp4` fits. */
export const FRAME_DEMO_SRC_MAX = 256;
/** A demo's caption in a `demo` message. */
export const FRAME_DEMO_CAPTION_MAX = 4_096;
/** A kept proof log's served name in a `log` message: `app-frame://logs/<64-char task>-<64 hex>.json` fits. */
export const FRAME_LOG_SRC_MAX = 256;
/** A proof log's name in a `log` message: the words of the line that opened it, which the bridge clips. */
export const FRAME_LOG_NAME_MAX = 512;
/**
 * How a diagram travels in an `image` message (INF-3107): the frame writes
 * the drawing as it stands into one SVG picture of its own, which the host
 * shows as any picture - a picture runs no script and loads nothing.
 */
export const DRAWING_SOURCE_PREFIX = "data:image/svg+xml;charset=utf-8,";
/**
 * The look a diagram's drawn elements carry out of the card, each read off
 * the card as it stands and written on the element: what paints a shape or
 * a label, and what places and sets a label's type.
 */
export const DRAWING_LOOK = [
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "paint-order",
  "opacity",
  "color",
  "stop-color",
  "stop-opacity",
  "visibility",
  "display",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "letter-spacing",
  "text-anchor",
  "dominant-baseline",
  "text-decoration",
] as const;
/** The same for words a diagram flows inside a `foreignObject`: their type, color and box. */
export const DRAWING_WORDS_LOOK = [
  "color",
  "background-color",
  "opacity",
  "visibility",
  "display",
  "box-sizing",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-transform",
  "text-decoration",
  "white-space",
  "overflow-wrap",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-style",
  "border-right-style",
  "border-bottom-style",
  "border-left-style",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "border-radius",
  "flex-direction",
  "flex-wrap",
  "align-items",
  "justify-content",
  "gap",
  "list-style-type",
] as const;
/** The words a `draft` message may put in the message box: the start of one sentence. */
export const FRAME_DRAFT_MAX = 500;

/**
 * The pictures a group's strip shows - the lead and five thumbnails - so
 * the first one its "+N" tile counts is at this index (the frame stylesheet's
 * `.inf-pictures` rules).
 */
export const PICTURE_STRIP_SHOWN = 6;

/**
 * The pill the app draws on a question's option marked `data-inf-current`:
 * what the code does now, beside the author's Recommended (INF-3598). The
 * frame script tags the option and the frame stylesheet draws these words.
 */
export const AS_BUILT_WORDS = "As built";

/**
 * The pill the app draws, in place of Recommended, on the marked option of a
 * question the captain may skip (INF-4425): not required, on a decision that
 * is not a preview. A skip sends that option, and the record says so
 * (`cardAnswerLines`).
 */
export const DEFAULT_WORDS = "Default";

const correlationId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const fmMarker = z.literal(FRAME_BRIDGE_VERSION);

/** The store operations a frame may ask for; the slice is always the host's to bind. */
export const FRAME_STORE_OPS = ["get", "set", "delete", "list"] as const;
/** The longest key (and prefix) a store request may carry, as the store itself bounds it. */
export const FRAME_STORE_KEY_MAX = 128;
/** The longest data address a `data` request may carry: a minted name's address fits well inside. */
export const FRAME_DATA_SRC_MAX = 256;

/**
 * The verbs a frame may ask of the host. Each is answered by exactly one
 * `response` carrying the request's `id`. `subscribe` names a read and its
 * args; the host validates both against the mount's declaration and the
 * catalog before it accepts.
 */
export const frameRequestSchema = z.discriminatedUnion("verb", [
  z.object({
    verb: z.literal("subscribe"),
    sub: correlationId,
    read: z.string().min(1).max(64),
    args: z.record(z.string(), z.unknown()).default({}),
  }),
  z.object({ verb: z.literal("unsubscribe"), sub: correlationId }),
  z.object({
    verb: z.literal("action"),
    action: z.string().min(1).max(200),
    value: z.unknown().optional(),
  }),
  z.object({
    verb: z.literal("fetch"),
    alias: z.string().min(1).max(32),
    request: mediatedFetchRequestSchema,
  }),
  z.object({
    verb: z.literal("store"),
    op: z.enum(FRAME_STORE_OPS),
    key: z.string().min(1).max(FRAME_STORE_KEY_MAX).optional(),
    value: z.unknown().optional(),
    prefix: z.string().max(FRAME_STORE_KEY_MAX).optional(),
  }),
  // A card's own data file by the address its body names
  // (docs/card-authoring.md, "Data by reference"): the host answers its text.
  z.object({ verb: z.literal("data"), src: z.string().min(1).max(FRAME_DATA_SRC_MAX) }),
]);
export type FrameRequest = z.infer<typeof frameRequestSchema>;

/**
 * One picture of an `image` message, as the frame saw it: its resolved src,
 * its alt, and its natural size (0 while it has not decoded). Which sources
 * the host will show is its own call (`viewablePictures`).
 */
export const framePictureSchema = z.object({
  src: z.string().min(1).max(FRAME_PICTURE_SRC_MAX),
  alt: z.string().max(FRAME_PICTURE_ALT_MAX),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  /**
   * Where the part the picture is in starts in the body (`data-inf-target`), when the host marked
   * the body's parts: what a place marked in the viewer is a note on.
   */
  part: z.number().int().nonnegative().optional(),
  /** Which of that part's pictures this is, counted from 1; absent when the picture is the part. */
  of: z.number().int().positive().optional(),
  /**
   * What the card calls the picture's place: the header cell above its table column, else the
   * nearest heading before it (INF-7148). Absent when the card names neither.
   */
  where: z.string().min(1).max(FRAME_PICTURE_WHERE_MAX).optional(),
});
export type FramePicture = z.infer<typeof framePictureSchema>;

/** A `demo` message's fields, as the host hands them on (`FrameMountSpec.onDemo`). */
export type FrameDemo = {
  src: string;
  poster: FramePicture;
  caption: string;
  durationMs: number;
  play: boolean;
  /** Whether the host marked the recording as keeping a sound track (`data-inf-demo-sound`); absent, silent. */
  sound?: boolean;
};

/** A `sound` message's fields, as the host hands them on (`FrameMountSpec.onSound`). */
export type FrameSound = { src: string; caption: string; durationMs: number };

/** What a `log` message carries to the host: a kept proof log the log reader opens. */
export type FrameLog = { src: string; name: string; bytes: number };

const answerCount = z.number().int().nonnegative().max(CARD_MAX_ANSWERS);

/**
 * The form's state as one `answers` message reports it: the count the
 * chrome shows (`answered` of `of`, `changed` of them differing from the
 * author's proposal, `picked` of them the captain's own - changed, or chosen
 * where the author only recommended) and the answers, the shell's draft.
 */
/**
 * One answer as a frame reads it: a Something else field holds at most
 * `CARD_WRITTEN_MAX`. Only the app's own Anything else? box, which is host
 * chrome, writes more (`withAnythingElse`).
 */
export const frameAnswerSchema = cardAnswerSchema.extend({
  written: z.string().min(1).max(CARD_WRITTEN_MAX).optional(),
});
export type FrameAnswer = z.infer<typeof frameAnswerSchema>;

export const frameAnswersSchema = z.object({
  answered: answerCount,
  of: answerCount,
  changed: answerCount,
  picked: answerCount,
  /** The questions the captain may skip and has left untouched, each sending its Default (INF-4425). */
  defaults: answerCount.optional(),
  /** Named questions with a control the frame can step to. */
  steps: answerCount.optional(),
  answers: z.array(frameAnswerSchema).max(CARD_MAX_ANSWERS),
});
/**
 * A reading of the form. The one a footer click asked for (`collect`) also
 * carries what each question offered (`CardQuestion`), or why it could not;
 * the host validates the definitions on their own, so definitions it cannot
 * read never cost the answers.
 */
export type FrameAnswers = z.infer<typeof frameAnswersSchema> & {
  questions?: CardQuestion[];
  questionsGap?: CardQuestionsGap;
};

/**
 * A knowledge entry a card body names, as the bridge links it: its id, the
 * words its reference is read by, and the mark its standing takes - `ok`
 * for a finding checked with evidence, `warn` for one to recheck or with
 * differing evidence, `none` for the rest.
 */
export type FrameEntryRef = { id: string; label: string; tone: "ok" | "warn" | "none" };

/** What the pointer or the keyboard did on a linked task key (FI3-594). */
export const FRAME_TASK_GESTURES = ["rest", "leave", "open"] as const;
export type FrameTaskGesture = (typeof FRAME_TASK_GESTURES)[number];

/**
 * Which part of a linked key a gesture was on (#311): its project part,
 * `INF` of `INF-9854`, or its number part. A closed value beside the key:
 * the window resolves the task and its project from the key itself.
 */
export const FRAME_TASK_KEY_PARTS = ["project", "number"] as const;
export type FrameTaskKeyPart = (typeof FRAME_TASK_KEY_PARTS)[number];

/**
 * A gesture on a linked key, as the window hears it: `rest` with the key's
 * box in the frame's viewport, `leave`, or `open`, and the part it was on.
 */
export type FrameTaskPoint = {
  gesture: FrameTaskGesture;
  key: string;
  part: FrameTaskKeyPart;
  box?: FrameBox;
};

/** A box in a frame's own viewport, as the frame measured it. */
export const frameBoxSchema = z.object({
  top: z.number().finite(),
  right: z.number().finite(),
  bottom: z.number().finite(),
  left: z.number().finite(),
});
export type FrameBox = z.infer<typeof frameBoxSchema>;

export const frameAnnotationTargetSchema = z.object({
  start: z.number().int().nonnegative(),
  kind: z.string().min(1).max(32),
  excerpt: z.string().max(240),
  span: z
    .object({
      start: z.number().int().nonnegative(),
      end: z.number().int().nonnegative(),
      endPart: z.number().int().nonnegative().optional(),
    })
    .refine((s) => s.endPart !== undefined || s.end > s.start)
    .optional(),
});
export type FrameAnnotationTarget = z.infer<typeof frameAnnotationTargetSchema>;

export const frameMessageSchema = z.discriminatedUnion("type", [
  z.object({
    fm: fmMarker,
    type: z.literal("annotate"),
    document: z.string(),
    target: frameAnnotationTargetSchema,
    box: frameBoxSchema,
    focus: z.boolean(),
    /** Picked by keys in visual mode: after Queue, focus goes back to the words, not Point at. */
    keys: z.boolean().optional(),
  }),
  z.object({ fm: fmMarker, type: z.literal("point-exit"), document: z.string() }),
  /** Visual mode ended in the frame (docs/keyboard.md, "Selecting words by keys"). */
  z.object({ fm: fmMarker, type: z.literal("visual-exit"), document: z.string() }),
  /** Visual or cursor mode moved in the document, for the host to keep in sight and sync state. */
  z.object({
    fm: fmMarker,
    type: z.literal("visual-moved"),
    document: z.string(),
    top: z.number().finite().nonnegative().max(1_000_000),
    height: z.number().finite().nonnegative().max(1_000_000),
    mode: z.enum(["cursor", "visual"]).optional(),
    options: z.number().int().nonnegative().max(9).optional(),
    field: z.boolean().optional(),
    focus: z.enum(["frame", "buttons", "card"]).optional(),
    carry: z.boolean().optional(),
  }),
  z.object({ fm: fmMarker, type: z.literal("selection-cleared"), document: z.string() }),
  z.object({ fm: fmMarker, type: z.literal("pointer-down"), document: z.string() }),
  z.object({
    fm: fmMarker,
    type: z.literal("revealed"),
    document: z.string(),
    seq: correlationId,
    offerId: z.string().min(1).max(64),
    top: z.number().finite().nonnegative().max(1_000_000).optional(),
    height: z.number().finite().nonnegative().max(1_000_000).optional(),
    /** The pictures the revealed part's picture opens with, when the host asked for them (`picture`). */
    index: z.number().int().nonnegative().optional(),
    pictures: z.array(framePictureSchema).min(1).max(FRAME_MAX_PICTURES).optional(),
  }),
  /**
   * Where a step through the body's questions went (docs/keyboard.md, "Moving
   * between a card's questions"): the box of the question it landed on, or
   * `end` when it stepped past the last one. `seq` answers the host's
   * `question` of that number; without it, the step was the body's own
   * Enter or Shift+Enter on a question.
   */
  z.object({
    fm: fmMarker,
    type: z.literal("questioned"),
    document: z.string(),
    seq: correlationId.optional(),
    top: z.number().finite().nonnegative().max(1_000_000).optional(),
    height: z.number().finite().nonnegative().max(1_000_000).optional(),
    end: z.boolean().optional(),
  }),
  /**
   * The words the page shows, in reading order, answering the host's
   * `find-read` of that number (docs/keyboard.md, "Finding in the shown card").
   */
  z.object({
    fm: fmMarker,
    type: z.literal("find-text"),
    document: z.string(),
    seq: correlationId,
    text: z.string().max(FRAME_FIND_TEXT_MAX),
  }),
  /**
   * The matches of the host's `find-mark` of that number are drawn: the
   * current one's box in the document, absent when none is current there.
   */
  z.object({
    fm: fmMarker,
    type: z.literal("found"),
    document: z.string(),
    seq: correlationId,
    /** The `find-mark` this answers, so a late answer never stands for a newer one. */
    mark: correlationId,
    top: z.number().finite().nonnegative().max(1_000_000).optional(),
    height: z.number().finite().nonnegative().max(1_000_000).optional(),
  }),
  z.object({
    fm: fmMarker,
    type: z.literal("ready"),
    document: z.string().optional(),
    reuseReads: z.boolean().optional(),
  }),
  z.object({ fm: fmMarker, type: z.literal("request"), id: correlationId }).loose(),
  z.object({
    fm: fmMarker,
    type: z.literal("resize"),
    height: z.number().finite().nonnegative(),
    document: z.string().optional(),
    width: z.number().finite().nonnegative().optional(),
    initialized: z.boolean().optional(),
    live: z.boolean().optional(),
    /** A held page's drawing: its scripts and animations wait for `activate`. */
    held: z.boolean().optional(),
  }),
  z.object({
    fm: fmMarker,
    type: z.literal("link"),
    href: z.string().min(1).max(FRAME_LINK_HREF_MAX),
  }),
  /** A press on a `data-inf-draft` control: the start of an ask, for the message box. */
  z.object({
    fm: fmMarker,
    type: z.literal("draft"),
    document: z.string(),
    text: z
      .string()
      .min(1)
      .max(FRAME_DRAFT_MAX)
      .regex(/^[^\r\n]*$/),
  }),
  z.object({
    fm: fmMarker,
    type: z.literal("image"),
    index: z.number().int().nonnegative(),
    pictures: z.array(framePictureSchema).min(1).max(FRAME_MAX_PICTURES),
    /**
     * The body's own script asked for this drawing (`inf.picture`), rather
     * than a press landing on it: a playable preview's drawings open only so.
     */
    asked: z.literal(true).optional(),
  }),
  /**
   * A part of the body asked to open full screen (`inf.expand`), or, in the
   * full-screen copy, said where it stands now: which `[data-inf-expand]`
   * element it is, and its own state as JSON, handed back on close.
   */
  z.object({
    fm: fmMarker,
    type: z.literal("expand"),
    index: z.number().int().nonnegative(),
    state: z
      .string()
      .refine((text) => new TextEncoder().encode(text).length <= FRAME_EXPAND_STATE_MAX),
  }),
  z.object({
    fm: fmMarker,
    type: z.literal("demo"),
    /** The recording's served name, as the body's `data-inf-demo` writes it. */
    src: z.string().min(1).max(FRAME_DEMO_SRC_MAX),
    poster: framePictureSchema,
    caption: z.string().max(FRAME_DEMO_CAPTION_MAX),
    /** The length the host wrote on the figure; the player reads the real one. */
    durationMs: z.number().int().nonnegative(),
    /** The Play button (true) or the poster (false), which opens it paused. */
    play: z.boolean(),
    /** The host's mark that the recording keeps a sound track; absent from an older frame, silent. */
    sound: z.boolean().optional(),
  }),
  /** A press on a sound clip's Listen button, for the card's sound strip (docs/card-authoring.md "Sound clips"). */
  z.object({
    fm: fmMarker,
    type: z.literal("sound"),
    /** The clip's served name, as the body's `data-inf-sound` writes it. */
    src: z.string().min(1).max(FRAME_DEMO_SRC_MAX),
    caption: z.string().max(FRAME_DEMO_CAPTION_MAX),
    /** The length the host wrote on the figure; the strip reads the real one. */
    durationMs: z.number().int().nonnegative(),
  }),
  /** A press on a `data-inf-log` line: a kept proof log, for the log reader (docs/card-authoring.md "Proof logs"). */
  z.object({
    fm: fmMarker,
    type: z.literal("log"),
    /** The log's served name, as the body's `data-inf-log` writes it. */
    src: z.string().min(1).max(FRAME_LOG_SRC_MAX),
    name: z.string().max(FRAME_LOG_NAME_MAX),
    /** The size the host wrote on the line; the reader shows what it reads. */
    bytes: z.number().int().nonnegative(),
  }),
  z.object({ fm: fmMarker, type: z.literal("interaction"), document: z.string() }),
  /** The frame's own window gained or lost the window's focus. */
  z.object({
    fm: fmMarker,
    type: z.literal("focused"),
    document: z.string(),
    focused: z.boolean(),
  }),
  /** A press began in the frame's own window. */
  z.object({ fm: fmMarker, type: z.literal("pressed"), document: z.string() }),
  z.object({ fm: fmMarker, type: z.literal("key"), document: z.string(), press: offeredKeySchema }),
  z.object({ fm: fmMarker, type: z.literal("typing"), document: z.string(), typing: z.boolean() }),
  /**
   * The send key heard in the frame, offered back after the body's handlers;
   * `asks` when it rested on a named question nothing used it on
   * (docs/keyboard.md, "Moving between a card's questions").
   */
  z.object({
    fm: fmMarker,
    type: z.literal("send"),
    document: z.string(),
    asks: z.boolean(),
    press: offeredKeySchema,
  }),
  /** Whether focus in the frame rests on a named question. */
  z.object({ fm: fmMarker, type: z.literal("asking"), document: z.string(), asking: z.boolean() }),
  /** An Escape nothing in a card body used: the body asks to be left for its card. */
  z.object({ fm: fmMarker, type: z.literal("escape"), document: z.string() }),
  z.object({
    fm: fmMarker,
    type: z.literal("task"),
    document: z.string(),
    gesture: z.enum(FRAME_TASK_GESTURES),
    key: z.string().regex(TASK_KEY_EXACT),
    /** The part the gesture was on; a frame from a build before #311 sends none, read as `number`. */
    part: z.enum(FRAME_TASK_KEY_PARTS).optional(),
    /** Where the key sits in the frame's viewport; only a `rest` carries it. */
    box: frameBoxSchema.optional(),
  }),
  /** A click or Enter on a linked knowledge reference: open its entry. */
  z.object({
    fm: fmMarker,
    type: z.literal("entry"),
    document: z.string(),
    id: z.string().regex(KNOWLEDGE_ID_EXACT),
  }),
  z.object({ fm: fmMarker, type: z.literal("pong"), seq: correlationId }),
  frameAnswersSchema.extend({
    fm: fmMarker,
    type: z.literal("answers"),
    /** Present when the reading answers the host's `collect` of that number. */
    seq: correlationId.optional(),
    /** A collect's question definitions, as the frame read them; validated by the host. */
    questions: z.unknown().optional(),
    questionsGap: cardQuestionsGapSchema.optional(),
  }),
]);
export type FrameMessage = z.infer<typeof frameMessageSchema>;

/**
 * Why the host refused a request, in a closed vocabulary the template can
 * branch on. Messages are for people; codes are the contract.
 */
export const FRAME_ERROR_CODES = [
  "bad_request",
  "read_not_declared",
  "read_unknown",
  "bad_args",
  "too_many_subscriptions",
  "too_many_in_flight",
  "subscription_unknown",
  "action_not_declared",
  "value_too_large",
  "capability_not_granted",
  "read_failed",
  "fetch_failed",
  "store_failed",
  "data_failed",
] as const;
export type FrameErrorCode = (typeof FRAME_ERROR_CODES)[number];

export type FrameError = { code: FrameErrorCode; message: string };

/**
 * An answer to one request: its correlation id and the document that asked.
 * Each document numbers its requests from 1, so the bridge in any other
 * document of the mount ignores it.
 */
type FrameResponse = {
  fm: typeof FRAME_BRIDGE_VERSION;
  type: "response";
  id: number;
  document?: string;
};

/**
 * Where a step through a card body's questions went: the box of the question
 * it landed on in the document, `end` past the last one, or nothing when the
 * body asks no question a step can go to.
 */
export type FrameQuestioned =
  | { top: number; height: number }
  | { end: true }
  | Record<string, never>;

export type HostMessage =
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "annotate-selection"; document: string }
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "annotation";
      document: string;
      mode: boolean;
      queued: FrameAnnotationTarget[];
      current?: FrameAnnotationTarget;
      focus?: boolean;
      /** Clears the frame's selection once its note is queued. */
      clear?: boolean;
    }
  /**
   * Starts cursor or visual mode in the body (`on`), leaves visual back to
   * the cursor (`leaveToCursor`), or ends it (`on: false`). `top` is the top
   * of the visible part in the document, and `page` how far a page moves.
   */
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "visual";
      document: string;
      on: boolean;
      mode?: "cursor" | "visual";
      vim?: boolean;
      leaveToCursor?: boolean;
      atWordsEnd?: boolean;
      top?: number;
      page?: number;
      initialMove?: string;
    }
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "cursor-key";
      document: string;
      key: string;
      shift?: boolean;
      repeat?: boolean;
      top: number;
      page: number;
    }
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "cursor-scroll";
      document: string;
      top: number;
      page: number;
    }
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "cursor-question";
      document: string;
      step: 1 | -1;
      fromButtons?: boolean;
      top: number;
      page: number;
    }
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "reveal";
      document: string;
      seq: number;
      offerId: string;
      start: number;
      keyboard: boolean;
      span?: { start: number; end: number; endPart?: number };
      /**
       * Answer with the pictures a picture of the part opens with: 0 for the part itself, or
       * which of its pictures counted from 1 (a note's place, `NotePlace.picture`).
       */
      picture?: number;
    }
  /** Hand out the words the page shows for finding in the card (`find-text`); never the words looked for. */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "find-read"; document: string; seq: number }
  /**
   * Where the matches are in the words of the `find-read` of the same number,
   * as `[start, end]` offsets, and which one is current (-1 for none here):
   * the bridge draws them and opens the folded section holding the current
   * one. No spans clears every match.
   */
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "find-mark";
      document: string;
      seq: number;
      /** This mark's own number, which its `found` answer carries back. */
      mark: number;
      spans: [number, number][];
      current: number;
    }
  /**
   * The document may report its drawing. `latePictures`: the host's pictures can arrive long after the body,
   * so the drawing waits only for the fonts its layout asked for, never for the page's load (INF-1562).
   */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "initialize"; document: string; latePictures?: true }
  | (FrameResponse & { ok: true; result?: unknown })
  | (FrameResponse & { ok: false; error: FrameError })
  | ({ fm: typeof FRAME_BRIDGE_VERSION; type: "data"; sub: number } & ReadTransfer)
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "data"; sub: number; error: FrameError }
  /**
   * Dark or Light, and with it the rule that lays the window's color theme over the document's color sheet
   * (docs/themes.md): the theme's tokens, or the base's own. A host that sends no rule leaves the sheet as it is.
   */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "theme"; theme: "dark" | "light"; colors?: string }
  /** The card is shown: a held page releases its scripts and animations. */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "activate" }
  /**
   * The card's shown size; `maximized` while the card is maximized, saying
   * whether the host reads its body as prose or as a preview (`isPreviewBody`),
   * where the card stylesheet centers the body in the window (docs/renderer.md,
   * "Maximized cards").
   */
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "width";
      width: CardWidth;
      maximized?: "reading" | "preview";
    }
  /** The box the card's chrome holds over the document's top right, in CSS pixels. */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "inset"; width: number; height: number }
  /**
   * A phone's Text Size reached a shown page (docs/ios.md, "Text size"): the factor its type tokens are the Mac's sizes
   * times, which only a phone's own rule reads. The Mac never sends it.
   */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "text-scale"; scale: number }
  /**
   * The finger pressing the page moved on a phone's screen farther than a press may, as the phone's own scroller or
   * swipe moves the whole page with it: the bridge does nothing of its own for that press (`FRAME_PRESS_SCRIPT`). The
   * Mac never sends it.
   */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "press-moved" }
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "state"; state: unknown }
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "store"; key: string }
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "ping"; seq: number }
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "form";
      fill: CardAnswer[] | null;
      readOnly?: true;
    }
  /**
   * Another window changed these answers of the card's draft (docs/card-authoring.md,
   * "Unsent picks follow you"): the bridge applies them by name to the body on screen,
   * leaving the question that holds focus in a focused document as it is.
   */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "fill"; answers: CardAnswer[] }
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "collect"; seq: number; focusUnpicked?: boolean }
  /**
   * A step through the body's questions (docs/keyboard.md, "Moving between a
   * card's questions"): `step` 1 the next, -1 the previous; `unpicked` the
   * next with no answer yet; `wrap` goes round past either end; `restart`
   * starts outside the questions: next at the first, previous at the last. `keyboard` moves focus there.
   */
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "question";
      seq: number;
      step: 1 | -1;
      unpicked: boolean;
      wrap: boolean;
      restart: boolean;
      keyboard: boolean;
    }
  /**
   * The keys the host hears from this document: its pictures, and an Escape that leaves it.
   * `expand`: the host opens a part full screen when the part asks (`inf.expand`).
   * `sound`: the host plays a sound clip in the card's strip, so the bridge draws its Listen button.
   * `addresses`: the document is a card's body, whose addresses written as words the bridge links (INF-7045).
   */
  | {
      fm: typeof FRAME_BRIDGE_VERSION;
      type: "keys";
      pictures: boolean;
      escape: boolean;
      expand?: true;
      sound?: true;
      addresses?: true;
    }
  /** A part that opened full screen is back: its state as the full-screen copy left it, as JSON. */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "expanded"; index: number; state: string }
  /** The host just gave the frame focus back: the element that last had it takes it again. */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "focus" }
  /**
   * A movement command's key (docs/keyboard.md, "Moving by a key of your
   * own"): pressed on the focused element, and done the browser's way when
   * nothing there used it.
   */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "move"; key: MoveKey }
  /**
   * A question's key the phone heard but its web view did not deliver
   * (docs/ios.md, "Cards on the phone"): pressed on the focused question
   * control for the bridge's own question keys.
   */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "question-key"; key: QuestionKey; shift: boolean }
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "tasks"; keys: string[] }
  /** The linked key a rest elsewhere in the window lights (INF-237), or null: the bridge marks `data-inf-lit` on each split key with it (`[data-inf-key]`) and on each lone link an author wrote to it. */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "lit"; key: string | null }
  /** The knowledge entries the body names that the window reads, with each reference's words. */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "entries"; entries: FrameEntryRef[] }
  /** The document's markup anew: the bridge rewrites only what differs, in place. */
  | { fm: typeof FRAME_BRIDGE_VERSION; type: "markup"; html: string };

/** What `window.inf` (and `window.fm`) looks like from inside a frame; frame scripts type against this. */
export type FrameBridgeApi = {
  readonly version: typeof FRAME_BRIDGE_VERSION;
  readonly theme: "dark" | "light";
  /** The host's view state for this mount; null until the host pushes one. */
  readonly state: unknown;
  /** The view state the host pushed at this document's birth; null until it pushes one. */
  readonly birthState: unknown;
  onTheme: (listener: (theme: "dark" | "light") => void) => () => void;
  onState: (listener: (state: unknown) => void) => () => void;
  subscribe: <T = unknown>(
    read: string,
    args: Record<string, unknown> | undefined,
    onValue: (value: T) => void,
    onError?: (error: Error & { code: FrameErrorCode }) => void,
  ) => { ready: Promise<void>; unsubscribe: () => Promise<void> };
  /** Resolves to the host's answer, when the action has one (a card's id from `cards.emit`). */
  action: (id: string, value?: unknown) => Promise<unknown>;
  fetch: (alias: string, request: z.input<typeof mediatedFetchRequestSchema>) => Promise<unknown>;
  /** The mount's own store slice; the host binds which. Resolves to the store's answer. */
  store: (request: FrameStoreRequest) => Promise<FrameStoreAnswer>;
  onStore: (listener: (key: string) => void) => () => void;
  /**
   * Stages a JSON snapshot under `name` beside the body's form; `undefined`
   * unstages it. Local: it leaves the card only with a footer click.
   */
  stage: (name: string, value: unknown) => void;
};

export type FrameStoreRequest = {
  op: (typeof FRAME_STORE_OPS)[number];
  key?: string;
  value?: unknown;
  prefix?: string;
};

/** The store's answer as the bridge carries it (`personalStoreResponseSchema`). */
export type FrameStoreAnswer = {
  value?: unknown;
  entries?: { key: string; value: unknown; updatedAt: number }[];
};
