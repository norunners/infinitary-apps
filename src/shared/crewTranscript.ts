import { z } from "zod";
import { sentLineFields, sentPicturesSchema } from "./attachments.ts";
import * as m from "./i18n/messages.generated.ts";
import { planItemStateSchema } from "./taskPlan";

/**
 * The task card's Crewmate tab (docs/task-card-tabs.md, "The Crewmate tab"):
 * the crewmate's own session read as a CLI agent's transcript, in Claude
 * Code's shape - the captain's choice on FI3-1419 - with a composer under it
 * whose line is a captain steer on the crewmate's own lane.
 *
 * The transcript is read, never stored: the core builds it at each read from
 * the sessions the app keeps for the task, through the one session reader,
 * and from the task's own record for who sent each line it was told. What it
 * never carries: the crewmate's thinking, a system prompt, sign-ins, usage or
 * token counts. Every string in it is redacted as an Observe line is.
 */

/** The tab's name on the strip: the captain's own word for it. */
export const CREWMATE_TAB_LABEL = m.taskTabCrewmate();

/** How much of a tool's result its fold opens to. */
export const CREW_RESULT_TEXT_MAX = 8_000;
/** How much of a longer text a line carries: the crewmate's words, a report, a line it was sent. */
export const CREW_TEXT_MAX = 20_000;
/** The longest a call's target or description reads; a longer one ends in an ellipsis. */
export const CREW_CALL_TEXT_MAX = 160;
/**
 * The most lines one transcript carries; the earlier ones are counted, not
 * sent. The tab draws only the lines near its visible box, so this bounds
 * what one read carries across, not what the tab can draw.
 */
export const CREW_TRANSCRIPT_LINES_MAX = 10_000;
/** The most lines of a diff a line carries; the rest are counted. */
export const CREW_DIFF_LINES_MAX = 80;

/**
 * A picture a tool's result holds, by where it sits in the crewmate's
 * sessions; the picture itself is read on its own when shown
 * (`inf:tasks:crewmate:picture`), never carried in the transcript.
 */
export const crewPictureRefSchema = z.object({
  ref: z.string(),
  mimeType: z.string(),
});
export type CrewPictureRef = z.infer<typeof crewPictureRefSchema>;

/** A result's whole text, read when its fold opens: cut at `CREW_RESULT_TEXT_MAX`. */
export const crewResultTextSchema = z.object({
  text: z.string(),
  /** How many characters past the cut were left out. */
  cut: z.number().int().nonnegative(),
});
export type CrewResultText = z.infer<typeof crewResultTextSchema>;

/** One picture, read: its type and its bytes as base64. */
export const crewPictureSchema = z.object({
  mimeType: z.string(),
  data: z.string(),
});
export type CrewPicture = z.infer<typeof crewPictureSchema>;

/**
 * What a tool call answered, folded under its call to a count. The whole
 * text is read on its own when the fold opens (`inf:tasks:crewmate:result`),
 * so a long session's transcript stays small.
 */
export const crewResultSchema = z.object({
  /** Where the result sits in the crewmate's sessions, to read its whole text. */
  ref: z.string(),
  /** How many lines the whole result held. */
  lines: z.number().int().nonnegative(),
  /** Its first line, cut at `CREW_CALL_TEXT_MAX`. */
  preview: z.string(),
  error: z.boolean(),
  pictures: z.array(crewPictureRefSchema),
});
export type CrewResult = z.infer<typeof crewResultSchema>;

export const crewDiffLineSchema = z.object({
  kind: z.enum(["context", "removed", "added", "gap"]),
  text: z.string(),
});
export type CrewDiffLine = z.infer<typeof crewDiffLineSchema>;

/** What an edit or a write changed, drawn from the call's own arguments. */
export const crewDiffSchema = z.object({
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  lines: z.array(crewDiffLineSchema),
  /** Lines past `CREW_DIFF_LINES_MAX`, left out. */
  more: z.number().int().nonnegative(),
});
export type CrewDiff = z.infer<typeof crewDiffSchema>;

export const crewSenderSchema = z.enum(["captain", "firstmate", "app"]);
export type CrewSender = z.infer<typeof crewSenderSchema>;

const line = { id: z.string(), at: z.number() };

export const crewLineSchema = z.discriminatedUnion("kind", [
  /** The brief the crewmate ran from, folded to one line. */
  z.object({ kind: z.literal("brief"), ...line, text: z.string() }),
  /** The crewmate's own words. */
  z.object({ kind: z.literal("said"), ...line, text: z.string() }),
  /**
   * A call to a tool, in two lines: the tool, its target and the line the
   * crewmate wrote to say what it does; then its result, folded. Null
   * while the call has not answered.
   */
  z.object({
    kind: z.literal("tool"),
    ...line,
    name: z.string(),
    /** The call's main argument in one line: a path in the working copy, a command, a page. */
    target: z.string(),
    /** The one line the crewmate wrote with the call, or a plain reading when it wrote none. */
    reading: z.string(),
    result: crewResultSchema.nullable(),
    diff: crewDiffSchema.optional(),
  }),
  /** A line the crewmate was told, and by whom; queued until its session holds it. */
  z.object({
    kind: z.literal("sent"),
    ...line,
    from: crewSenderSchema,
    text: z.string(),
    queued: z.boolean(),
    /** A queued line the task closed before any turn took it: it never reached the crewmate. */
    undelivered: z.literal(true).optional(),
    /** How the captain sent it: typed here, or replied under a card. */
    via: z.enum(["crewmate-tab", "thread", "other"]).optional(),
    /** The pictures the captain sent with it, each read with `inf:pictures:sent`. */
    sent: sentPicturesSchema.optional(),
    /**
     * The text files the captain sent with it, by name and size, and their
     * words alone (`words`), which a view draws in place of `text`; `text`
     * then names the files after those words, never their previews.
     */
    ...sentLineFields,
  }),
  /** The plan it reported with a progress note. */
  z.object({
    kind: z.literal("plan"),
    ...line,
    text: z.string(),
    items: z.array(z.object({ label: z.string(), state: planItemStateSchema })),
  }),
  z.object({ kind: z.literal("report"), ...line, summary: z.string(), text: z.string() }),
  /** A card it put up; its id when the call named one. */
  z.object({
    kind: z.literal("card"),
    ...line,
    title: z.string(),
    cardId: z.string().nullable(),
  }),
  /** The pull request it opened. */
  z.object({ kind: z.literal("change"), ...line, title: z.string() }),
  z.object({ kind: z.literal("stopped"), ...line, by: crewSenderSchema }),
  z.object({ kind: z.literal("compacted"), ...line }),
  /** A turn the model could not finish, in its error's words. */
  z.object({ kind: z.literal("failed"), ...line, text: z.string() }),
]);
export type CrewLine = z.infer<typeof crewLineSchema>;
export type CrewLineKind = CrewLine["kind"];

export const crewTranscriptSchema = z.object({
  taskId: z.string(),
  /** Lines before the first one carried, left out past `CREW_TRANSCRIPT_LINES_MAX`. */
  earlier: z.number().int().nonnegative(),
  lines: z.array(crewLineSchema),
  /** Moves whenever the lines do, so a re-read that says the same thing is not delivered again. */
  revision: z.string(),
});
export type CrewTranscript = z.infer<typeof crewTranscriptSchema>;

/**
 * The answer to a read that named the revision its reader already holds,
 * when the transcript has not moved since: no lines cross, so a reader that
 * re-reads each second while the tab shows carries only this
 * (`crewmate-transcript-held.md`).
 */
export const crewTranscriptHeldSchema = z.object({
  taskId: z.string(),
  revision: z.string(),
  unchanged: z.literal(true),
});
export type CrewTranscriptHeld = z.infer<typeof crewTranscriptHeldSchema>;

/**
 * The answer to a read that named a revision its reader holds, when the
 * transcript moved since: the transcript at `revision` is the held one's
 * lines that stay, then `lines`. `earlier` and `revision` are the new
 * transcript's own; `from` is the index in its lines of the first one
 * carried, so the lines before it are the held lines from `earlier` on,
 * counted from the held transcript's own `earlier` (`withTail`). `base` is
 * the revision it applies to (`crewmate-transcript-tails.md`).
 */
export const crewTranscriptTailSchema = z.object({
  taskId: z.string(),
  base: z.string(),
  earlier: z.number().int().nonnegative(),
  from: z.number().int().nonnegative(),
  lines: z.array(crewLineSchema),
  revision: z.string(),
});
export type CrewTranscriptTail = z.infer<typeof crewTranscriptTailSchema>;

export type CrewTranscriptRead = CrewTranscriptTail | CrewTranscript | CrewTranscriptHeld;

/**
 * The tail comes first: an object schema that strips unknown keys would
 * otherwise read it as a whole transcript. Naming the output keeps the
 * IPC declaration from inlining the full line schema for both alternatives.
 */
export const crewTranscriptReadSchema: z.ZodType<CrewTranscriptRead> = z.union([
  crewTranscriptTailSchema,
  crewTranscriptSchema,
  crewTranscriptHeldSchema,
]);

/** Whether a read answered that the transcript its reader holds still stands. */
export const transcriptHeld = (read: unknown): read is CrewTranscriptHeld =>
  typeof read === "object" && read !== null && (read as { unchanged?: unknown }).unchanged === true;

/** Whether a read answered with the lines from the first one that moved. */
export const transcriptTail = (read: unknown): read is CrewTranscriptTail =>
  typeof read === "object" &&
  read !== null &&
  typeof (read as { from?: unknown }).from === "number";

/**
 * The transcript a tail stands for, applied to the one its reader holds;
 * null when it does not fit that one, such as a tail of another base, so
 * the reader reads the whole transcript again.
 */
export function withTail(held: CrewTranscript, tail: CrewTranscriptTail): CrewTranscript | null {
  const shift = tail.earlier - held.earlier;
  if (
    tail.taskId !== held.taskId ||
    tail.base !== held.revision ||
    shift < 0 ||
    shift + tail.from > held.lines.length
  )
    return null;
  return {
    taskId: tail.taskId,
    earlier: tail.earlier,
    lines: [...held.lines.slice(shift, shift + tail.from), ...tail.lines],
    revision: tail.revision,
  };
}

/**
 * What a reader holds after a read that named `held`'s revision: `held`
 * itself when the answer says it still stands, the new transcript, or null
 * when a tail does not fit it.
 */
export function transcriptAfter(
  held: CrewTranscript,
  read: CrewTranscriptRead,
): CrewTranscript | null {
  if (transcriptHeld(read)) return read.revision === held.revision ? held : null;
  if (transcriptTail(read)) return withTail(held, read);
  return read;
}

/** The transcript of a task no crewmate has a session for yet. */
export const emptyTranscript = (taskId: string): CrewTranscript => ({
  taskId,
  earlier: 0,
  lines: [],
  revision: "",
});

/** The crewmate's running turn, which its session does not hold yet. */
export const crewLiveSchema = z.object({
  taskId: z.string(),
  /** What it is writing now. */
  text: z.string(),
  /** When its running turn began; null while none runs. */
  since: z.number().nullable(),
});
export type CrewLive = z.infer<typeof crewLiveSchema>;

/** What a line typed in the Crewmate tab answers: on its way, or refused in words. */
export const crewSendResultSchema = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), text: z.string() }),
]);
export type CrewSendResult = z.infer<typeof crewSendResultSchema>;

/** The tab's words, owned here so the window and its journeys read the same ones. */
export const CREWMATE_WORDS = {
  get placeholderWorking() {
    return m.crewmatePlaceholderWorking();
  },
  get placeholderIdle() {
    return m.crewmatePlaceholderIdle();
  },
  /** The composer's field, by its accessible name. */
  get field() {
    return m.crewmateField();
  },
  /** Beside the field: where Enter sends it. */
  get sendsTo() {
    return m.crewmateSendsTo();
  },
  /** A typed line the crewmate's session does not hold yet. */
  get queued() {
    return m.crewmateQueued();
  },
  /** A typed line the task closed before its crewmate's session took it. */
  get undelivered() {
    return m.crewmateUndelivered();
  },
  /** The status line's words for each state. */
  get working() {
    return m.crewmateWorking();
  },
  get interruptHint() {
    return m.crewmateInterruptHint();
  },
  get stop() {
    return m.crewmateStop();
  },
  get stopping() {
    return m.crewmateStopping();
  },
  get idle() {
    return m.crewmateIdle();
  },
  get waiting() {
    return m.crewmateWaiting();
  },
  get paused() {
    return m.crewmatePaused();
  },
  get closed() {
    return m.crewmateClosed();
  },
  /** No copied session lines to read yet; the turn may already be running. */
  get empty() {
    return m.crewmateEmpty();
  },
  get unreadable() {
    return m.crewmateUnreadable();
  },
  /** A fold's buttons. */
  get open() {
    return m.crewmateOpen();
  },
  get fold() {
    return m.crewmateFold();
  },
  get brief() {
    return m.crewmateBrief();
  },
  /** Labels for a line someone else sent. */
  get firstmate() {
    return m.crewmateFirstmate();
  },
  get app() {
    return m.crewmateApp();
  },
  /** A call that has not answered: still running, or never answered; one that answered nothing. */
  get running() {
    return m.crewmateRunning();
  },
  get noResult() {
    return m.crewmateNoResult();
  },
  get noOutput() {
    return m.crewmateNoOutput();
  },
  /** What a fold opens to past its first line. */
  moreLines: (count: number) => m.crewmateMoreLines({ count }),
  cut: (count: number) => m.crewmateCut({ count }),
  /** A picture a call's result holds: shown small, larger on a press. */
  get picture() {
    return m.crewmatePicture();
  },
  get pictureLarger() {
    return m.crewmatePictureLarger();
  },
  get pictureSmaller() {
    return m.crewmatePictureSmaller();
  },
  stopped: {
    get captain() {
      return m.crewmateStoppedCaptain();
    },
    get firstmate() {
      return m.crewmateStoppedFirstmate();
    },
    get app() {
      return m.crewmateStoppedApp();
    },
  },
  get failed() {
    return m.crewmateFailed();
  },
  /** Blocks' labels. */
  get plan() {
    return m.crewmatePlan();
  },
  get progress() {
    return m.crewmateProgress();
  },
  get report() {
    return m.crewmateReport();
  },
  get card() {
    return m.crewmateCard();
  },
  get showCard() {
    return m.crewmateShowCard();
  },
  get change() {
    return m.crewmateChange();
  },
  get compacted() {
    return m.crewmateCompacted();
  },
  earlier: (count: number) => m.crewmateEarlier({ count }),
} as const;

/** A result's fold, as the line under its call reads it. */
export function resultCountWords(result: CrewResult): string {
  const lines = `${result.lines} ${result.lines === 1 ? "line" : "lines"}`;
  return result.error ? `Error · ${lines}` : lines;
}

/** A diff's summary, as the line under an edit reads it. */
export function diffWords(diff: CrewDiff): string {
  const added = diff.added > 0 ? `Added ${diff.added} ${diff.added === 1 ? "line" : "lines"}` : "";
  const removed =
    diff.removed > 0 ? `removed ${diff.removed} ${diff.removed === 1 ? "line" : "lines"}` : "";
  if (added && removed) return `${added}, ${removed}`;
  if (added) return added;
  if (removed) return `${removed.charAt(0).toUpperCase()}${removed.slice(1)}`;
  return "No change";
}

/** A running turn's age, as the status line reads it: `12s`, `4m 05s`, `1h 02m`. */
export function elapsedWords(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}
