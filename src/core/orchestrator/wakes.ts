/**
 * The typed wake envelope (the primitives review's P3; docs/inbox.md, "The
 * wake envelope"). A wake the host sends names the facts it is about and the
 * ways out, and is rendered to prose once, by `renderWake`, where it is
 * served: the Firstmate's drain, a crewmate's lane, and the ledger row the
 * replay scorer matches the served text against. Nothing an emitter holds
 * as a typed fact is spelled into a sentence at the call site, so the inbox
 * can dedupe a wake by what it says rather than by its wording.
 *
 * Every wake the host composes carries typed facts: the idle ladder, the
 * honest retry's outage wakes, the cut-off wakes and the job bound, and
 * the rest - a crewmate's report and a reviewer's verdict, a failed turn or
 * task, a settle's outcome, a card choice, a queued start, the quiet
 * watchdog, a job's exit, a schedule firing, the welcome, and the
 * host-worded steers on a crewmate's lane - and the captain's own turn,
 * framed as his. Prose (`text`) is what an agent wrote - the Firstmate's
 * guidance, a brief - and a row an older build queued; it renders as
 * itself.
 *
 * Each family of wakes keeps its facts, builders and words in a file of its
 * own (idleWakes.ts, outageWakes.ts, jobWakes.ts, reportWakes.ts,
 * deliveryWakes.ts, captainWakes.ts, turnWakes.ts, startWakes.ts and
 * noticeWakes.ts); this file keeps the envelope, the carriers, the drain
 * and `WAKE_WORDS`, the one map of every kind's words.
 */

import { type AttachmentRef, attachmentWords } from "@shared/attachments";
import { ATTACHMENTS_DROPPED_NOTE, TURN_IMAGES_MAX } from "@shared/cards";
import { isFeedbackRequest } from "@shared/feedback";
import { ridingAndMore } from "@shared/pictureSets";
import { SERVED_WORDS_MARK, type ServedOrigin, typedWords } from "@shared/servedFrame";
import type { Through } from "@shared/through";
import { type AppToolWordsMode, appTool } from "../axi/appToolWords";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import { FROM_THE_COMMAND } from "../integrations/commandWords";
import type { InboxRow, WAKE_ENVELOPE_VERSION } from "../storage/inboxStore";
import {
  CAPTAIN_WORDS,
  type CaptainFacts,
  CREWMATE_TAB_STEER_LEAD,
  crewmateTabLine,
  threadReplyLead,
} from "./captainWakes";
import { DELIVERY_WORDS, type DeliveryFacts } from "./deliveryWakes";
import {
  briefedFilesLine,
  briefedPicturesLine,
  type HandedFile,
  type HandedPicture,
  handedFilesLines,
  handedPicturesLines,
  type MissingFile,
  morePicturesFirstmateHint,
  pendingFilesLine,
  pendingPicturesLine,
  type ReferencedFile,
  referencedFilesLines,
} from "./handedPictures";
import type { HoldWay } from "./holds";
import { IDLE_WORDS, type IdleFacts } from "./idleWakes";
import { JOB_WORDS, type JobFacts } from "./jobWakes";
import { approvalOwner, type MergeIssuer } from "./mergeIssuerWords";
import { NOTICE_WORDS, type NoticeFacts } from "./noticeWakes";
import { OUTAGE_WORDS, type OutageFacts } from "./outageWakes";
import { QUIET_LOOK_WORDS, type QuietLookFactsKind } from "./quietLook";
import { REPORT_WORDS, type ReportFacts } from "./reportWakes";
import { START_WORDS, type StartFacts } from "./startWakes";
import { type TagSuggestionFacts, tagSuggestionNote } from "./tagSuggestionNote";
import { TURN_WORDS, type TurnFacts } from "./turnWakes";

/**
 * The words that name a guidance mark on the captain's steer while his kept
 * merge approval stands (FI3-662), followed by the mark; a scripted stand-in
 * reads the mark after them.
 */
export function guidanceMarkWords(mode?: AppToolWordsMode): string {
  return `${appTool("check_change", mode)} captainGuidance with mark`;
}

export const GUIDANCE_MARK_WORDS = guidanceMarkWords("tools");

/** The line under the captain's words his own command sent (INF-3898 piece 2). */
export const CAPTAIN_WORDS_FROM_THE_COMMAND = `Sent ${FROM_THE_COMMAND}.`;

/**
 * The line under the captain's words when their first word is `/feedback`
 * (docs/feedback.md): a typed feedback request, whichever field it came
 * from, which the Feedback runbook tells the first mate how to carry out.
 */
export const FEEDBACK_REQUEST_NOTE =
  "[feedback request] The captain's message starts with /feedback: a report of a problem or an idea for Infinitary's maker, to become an issue on Infinitary's own public project after the captain reviews it. Follow the Feedback runbook now. Where they typed it is the visible card or open task in your context; with neither, it came from the message box.";

function guidanceMarkNote(mark: number, issuer: MergeIssuer | undefined): string {
  // i18n-exempt: guidance attached to a crewmate’s wake
  return `[kept merge] ${approvalOwner(issuer, true)} merge approval on this task stands, so ${issuer === "captain" ? "these words of theirs" : "the captain's words"} hold its merge until you declare their impact: ${guidanceMarkWords()} ${mark} - none if they leave the approved work as it was, changed-work if they change it (then put up a new merge card when the work is ready).`;
}

/** The task a hold-shaped wake is about, as its ways block names it. */
export type WakeTask = {
  id: string;
  title: string;
  difficulty?: "low" | "medium" | "high" | "premium" | null;
  shape?: { escalation?: { attempt: number } } | null;
};

/** A task named by its key as well (its key, or its id when it has none). */
export type WakeKeyedTask = WakeTask & { key: string };

/** Which lane a wake that goes to either is worded for. */
export type WakeLane = "firstmate" | "crewmate";

/**
 * The wakes that carry words of any kind into a lane: the captain's own
 * turn, guidance whose pictures or kept merge ride beside it, and a
 * response request or its cancelling.
 */
type CarrierFacts =
  | { kind: "responses-cancelled"; requests: string[]; guidance: string | WakeFacts }
  | { kind: "response-request"; requestId: string; guidance: string | WakeFacts }
  | {
      /**
       * The captain's words as the Firstmate is served them: live, or parked
       * on its lane (benched, or a steer the session refused).
       */
      kind: "captain-turn";
      words: string;
      /** A legacy row whose pictures were not kept; the parked copy says they are gone. */
      imagesDropped: boolean;
      /** The accepted message's own picture copies; they ride the turn when it is served. */
      attachments?: AttachmentRef[];
      /**
       * The message these words are, on a parked copy: the turn that serves
       * the row reads that message and judges it (answer delivery). Absent
       * on rows older builds queued and on words with no saved message.
       */
      askId?: string;
      /** The message came from the captain's own command, `infinitary-axi` (INF-3898 piece 2). */
      through?: Through;
      /** The captain pressed Suggest tags, which sent these words (docs/task-tags.md, "Suggesting tags"). */
      tagSuggestion?: TagSuggestionFacts;
      /** Where the captain wrote from (docs/devices.md, "Where the captain is"); absent with one computer. */
      place?: CaptainInputPlace;
    }
  | {
      /** Guidance whose pictures a legacy durable copy could not keep, and says so. */
      kind: "attachments-dropped";
      guidance: string | WakeFacts;
    }
  | {
      /** Guidance whose pictures the message keeps copies of; they ride its delivery. */
      kind: "attachments-kept";
      guidance: string | WakeFacts;
      attachments: AttachmentRef[];
      /** The message's pictures past those that ride, delivered into the task's hand-over folder. */
      handed?: HandedPicture[];
      /** How many past those that ride are not in the task's hand-over folder: still crossing, or failed (`withHandedNamed`). */
      pending?: number;
      /** How many past those that ride the task's brief delivers, for a task not yet placed for its start. */
      briefed?: number;
      /** Attached non-text or >5 MB files delivered into the task's hand-over folder. */
      handedFiles?: HandedFile[];
      /** Attached files whose kept copy was gone or changed. */
      missingFiles?: MissingFile[];
      /** Attached files still crossing to the task's hand-over folder. */
      pendingFiles?: number;
      /** Attached files the task's brief will deliver at start. */
      briefedFiles?: number;
      /** >25 MB files staying on their computer, referenced by path and sha256. */
      referencedFiles?: ReferencedFile[];
      /** The machine id where the steered task runs, for same-computer vs cross-computer reference wording. */
      taskMachine?: string;
    }
  | {
      /**
       * The captain's guidance while his kept merge approval stands
       * (FI3-662), with the mark that holds the merge until its crewmate
       * declares the guidance's impact.
       */
      kind: "kept-merge-guidance";
      issuer?: MergeIssuer;
      guidance: string | WakeFacts;
      mark: number;
      /** The approval scope the mark was numbered under (`MergeAuthorization.guidance.scope`). */
      scope?: string;
      /**
       * The lane rows of the first mate's messages that put this row back on the lane
       * (`KeptApproval.resendStranded`), one per time it went back: each waits until the
       * crewmate reads this row, even while the lane sets it aside again.
       */
      leads?: number[];
      /**
       * Its computer's link refused an order carrying this row alone, with whatever context its
       * prompt held, as `bytes` long (`CrewWatch.releaseTooLong`). It goes back to a framed link
       * only once the whole order a prompt would carry it in now fits one frame
       * (`CrewFacts.guidanceUnfit`).
       */
      refused?: GuidanceRefusal;
    };

/**
 * The typed facts of one wake. `kind` names what it is; everything else is
 * a fact the host read, never a sentence. A new wake adds its kind to its
 * family's facts, and its words to that family's map, which `WAKE_WORDS`
 * gathers.
 */
export type WakeFacts =
  | CarrierFacts
  | IdleFacts
  | OutageFacts
  | JobFacts
  | ReportFacts
  | DeliveryFacts
  | CaptainFacts
  | TurnFacts
  | StartFacts
  | NoticeFacts
  | QuietLookFactsKind;

/**
 * A wake whose facts are typed, with the ways out when it is a hold. `once`
 * names the fact a wake goes out once for (an outage, a job past its
 * bound): the inbox records it durably with the row it queues and never
 * queues a wake with that name about that task again (`enqueueWake`).
 */
export type TypedWake = { facts: WakeFacts; ways?: HoldWay[]; once?: string };

/** What the inbox holds: prose an agent wrote (the Firstmate's steer, a brief), or a typed wake. */
export type WakeBody = string | TypedWake;

/**
 * One inbox row's message (`inbox.payload`): `origin` is the existing
 * `ServedOrigin` column and `ref` the task column; the payload itself holds
 * `{v, facts, ways}` or, for prose, `{v, text}`.
 */
export type WakeEnvelope = {
  v: typeof WAKE_ENVELOPE_VERSION;
  origin: ServedOrigin | null;
  ref: string | null;
  facts?: WakeFacts;
  ways?: HoldWay[];
  text?: string;
};

type WakeRenderOptions = { timeZone?: string };
type RenderableWake = string | Pick<WakeEnvelope, "facts" | "ways" | "text">;

/**
 * One family's words: for each kind of its facts, the function that words
 * it from those facts and the wake's ways and text. The compiler holds a
 * family to words for each of its kinds and no others, and `WAKE_WORDS` to
 * every kind.
 */
export type KindWords<F extends { kind: string }> = {
  [K in F["kind"]]: (
    facts: Extract<F, { kind: K }>,
    wake: Pick<WakeEnvelope, "ways" | "text">,
    options?: WakeRenderOptions,
  ) => string;
};

/**
 * The inbox ref of a captain turn parked on the firstmate lane (benched, or
 * a mid-turn steer the session refused). Its row is stamped origin
 * `captain`, which is what the drain frames as the captain's `user` segment
 * (R2 framing); the ref names the row for offline readers.
 */
export const CAPTAIN_TURN_REF = "captain-turn";

export function captainTurnRef(aboutCardId?: string): string {
  return aboutCardId ? `${CAPTAIN_TURN_REF}:card:${aboutCardId}` : CAPTAIN_TURN_REF;
}

export function aboutCardIdFromRef(ref: string | null | undefined): string | undefined {
  const prefix = `${CAPTAIN_TURN_REF}:card:`;
  if (!ref?.startsWith(prefix)) return undefined;
  return ref.slice(prefix.length) || undefined;
}

/** The captain's words, framed as his turn (`[user]`), and whether their pictures were dropped. */
export function captainTurn(
  words: string,
  imagesDropped: boolean,
  attachments?: readonly AttachmentRef[],
  askId?: string,
  through?: Through,
  tagSuggestion?: TagSuggestionFacts,
  place?: CaptainInputPlace,
): TypedWake {
  return {
    facts: {
      kind: "captain-turn",
      words,
      imagesDropped,
      ...(attachments?.length ? { attachments: [...attachments] } : {}),
      ...(askId ? { askId } : {}),
      ...(through ? { through } : {}),
      ...(tagSuggestion ? { tagSuggestion } : {}),
      ...(place ? { place } : {}),
    },
  };
}

/**
 * Where the captain's own words sit in a thread reply's steer, or a line he
 * typed in the Crewmate tab, as `renderWake` words it
 * (`SteerEventData.words`), so the record reads them without a copy;
 * undefined for any other wake, or one not worded that way.
 */
export function replyWordsSpan(wake: WakeBody): { from: number; to: number } | undefined {
  if (typeof wake === "string") return undefined;
  const lead =
    wake.facts.kind === "thread-reply"
      ? threadReplyLead(wake.facts)
      : wake.facts.kind === "crewmate-tab-line"
        ? CREWMATE_TAB_STEER_LEAD
        : undefined;
  if (lead === undefined || !("words" in wake.facts)) return undefined;
  // A line from the Crewmate tab's box is the captain's whole: its notes on the page ride it.
  const words =
    wake.facts.kind === "crewmate-tab-line" ? crewmateTabLine(wake.facts) : wake.facts.words;
  if (words === undefined) return undefined;
  // The words sit between their marks (`typedWords`), after the lead's line.
  const from = lead.length + 1 + SERVED_WORDS_MARK.length;
  const to = from + words.length;
  return renderWake(wake).slice(from, to) === words ? { from, to } : undefined;
}

/**
 * The one renderer: a wake's prose, from its facts and ways, or its text
 * when the row holds prose. Deterministic for a given time zone, so the
 * ledger and the served copy use the same words.
 */
export function renderWake(wake: RenderableWake, options?: WakeRenderOptions): string;
export function renderWake(wake: RenderableWake): string;
export function renderWake(wake: RenderableWake, options: WakeRenderOptions = {}): string {
  if (typeof wake === "string") return wake;
  const facts = wake.facts;
  if (!facts) return wake.text ?? "";
  try {
    return renderFacts(facts, wake, options);
  } catch {
    // A known kind whose facts are not the shape this build words - a row
    // an older build queued, or a malformed one - is served as data, never
    // thrown: one row must not wedge its lane's drain.
    return wake.text ?? unknownWake(facts, wake.ways);
  }
}

const CARRIER_WORDS: KindWords<CarrierFacts> = {
  "responses-cancelled": (facts, wake, options) =>
    `${typeof facts.guidance === "string" ? facts.guidance : renderWake({ facts: facts.guidance, ways: wake.ways }, options)}\n\nThe first mate cancelled response requests ${facts.requests.join(", ")}. Their history remains; do not submit new answers for those requests.`,
  "response-request": (facts, wake, options) =>
    `${typeof facts.guidance === "string" ? facts.guidance : renderWake({ facts: facts.guidance, ways: wake.ways }, options)}\n\nResponse requested: ${facts.requestId}. In ${appTool("report")}.responses name request_id, a stable response_id, and status answered or not-yet-answered. The report text is your exact response. Submission saves it and queues the first mate immediately, even while work continues. Ordinary reports do not answer this request. When the answer belongs in your card's thread, write it there with ${appTool("reply")} and response instead: that line is your response and the captain's answer, which the first mate does not repeat; an interim line is neither.`,
  "captain-turn": (facts) =>
    `[user]\n${typedWords(facts.words)}${facts.imagesDropped ? `\n\n${ATTACHMENTS_DROPPED_NOTE}` : ""}${
      facts.through ? `\n\n(${CAPTAIN_WORDS_FROM_THE_COMMAND})` : ""
    }${isFeedbackRequest(facts.words) ? `\n\n${FEEDBACK_REQUEST_NOTE}` : ""}${
      facts.tagSuggestion ? `\n\n${tagSuggestionNote(facts.tagSuggestion)}` : ""
    }${
      (facts.attachments?.length ?? 0) > TURN_IMAGES_MAX
        ? `\n\n${morePicturesFirstmateHint((facts.attachments?.length ?? 0) - TURN_IMAGES_MAX)}`
        : ""
    }`,
  "attachments-kept": (facts, wake, options) =>
    `${
      typeof facts.guidance === "string"
        ? facts.guidance
        : renderWake({ facts: facts.guidance, ...(wake.ways ? { ways: wake.ways } : {}) }, options)
    }${
      // A steer whose every picture's copy was gone keeps only the line saying so.
      facts.attachments.length ? `\n\n[attached: ${attachmentWords(facts.attachments)}]` : "\n"
    }${facts.handed?.length ? `\n${handedPicturesLines(facts.handed)}` : ""}${
      facts.pending ? `\n${pendingPicturesLine(facts.pending, Boolean(facts.handed?.length))}` : ""
    }${facts.briefed ? `\n${briefedPicturesLine(facts.briefed)}` : ""}${
      facts.handedFiles?.length || facts.missingFiles?.length
        ? `\n${handedFilesLines(facts.handedFiles ?? [], facts.missingFiles ?? [])}`
        : ""
    }${facts.pendingFiles ? `\n${pendingFilesLine(facts.pendingFiles)}` : ""}${
      facts.briefedFiles ? `\n${briefedFilesLine(facts.briefedFiles)}` : ""
    }${
      facts.referencedFiles?.length
        ? `\n${referencedFilesLines(facts.referencedFiles, facts.taskMachine)}`
        : ""
    }`,
  "kept-merge-guidance": (facts, wake, options) =>
    `${
      typeof facts.guidance === "string"
        ? facts.guidance
        : renderWake({ facts: facts.guidance, ...(wake.ways ? { ways: wake.ways } : {}) }, options)
    }\n\n${guidanceMarkNote(facts.mark, facts.issuer)}`,
  "attachments-dropped": (facts, wake, options) =>
    `${ATTACHMENTS_DROPPED_NOTE}\n\n${
      typeof facts.guidance === "string"
        ? facts.guidance
        : renderWake({ facts: facts.guidance, ...(wake.ways ? { ways: wake.ways } : {}) }, options)
    }`,
};

/** Every kind's words, one map the compiler holds to name each kind. */
const WAKE_WORDS: KindWords<WakeFacts> = {
  ...CARRIER_WORDS,
  ...IDLE_WORDS,
  ...OUTAGE_WORDS,
  ...JOB_WORDS,
  ...REPORT_WORDS,
  ...DELIVERY_WORDS,
  ...CAPTAIN_WORDS,
  ...TURN_WORDS,
  ...START_WORDS,
  ...NOTICE_WORDS,
  ...QUIET_LOOK_WORDS,
};

/** Every wake kind, read off the map the compiler holds complete (`WAKE_WORDS`). */
export const WAKE_KINDS = Object.keys(WAKE_WORDS) as WakeFacts["kind"][];

function renderFacts(
  facts: WakeFacts,
  wake: Pick<WakeEnvelope, "ways" | "text">,
  options: WakeRenderOptions,
): string {
  // A kind this build does not know - a row a newer build queued - is
  // still served: its text if it carries one, else its facts as data.
  if (!Object.hasOwn(WAKE_WORDS, facts.kind)) return wake.text ?? unknownWake(facts, wake.ways);
  const words = WAKE_WORDS[facts.kind] as (
    facts: WakeFacts,
    wake: Pick<WakeEnvelope, "ways" | "text">,
    options: WakeRenderOptions,
  ) => string;
  return words(facts, wake, options);
}

export type DrainedWake = {
  id: number;
  ref: string | null;
  origin: ServedOrigin | null;
  body: string;
};

/**
 * The one drain (the primitives review's P4): a lane's rows as they are
 * served, each rendered once by `renderWake`, oldest first. The Firstmate
 * frames each as a segment of its turn; a crewmate's lane joins them into
 * one turn (`laneTurnText`) or quotes them (`laneText`).
 */
export function drainWakes(rows: readonly InboxRow[]): DrainedWake[] {
  return rows.map((row) => ({
    id: row.id,
    ref: row.ref ?? null,
    origin: row.origin ?? null,
    body: renderWake(row),
  }));
}

/**
 * How a crewmate's message opens when a quit or crash cut short the turn
 * that was serving it and the next launch delivers it again (docs/inbox.md,
 * "A turn a quit or crash cut"); a scripted stand-in recognizes it by it.
 */
export const RESTART_REPLAY_NOTE =
  "Delivered again after a restart: the app closed - a quit or a crash - while your turn on the message below was running, so that turn may already have done part of it. Before you repeat a step, check what already took effect - your working copy and branch, a push, a pull request, a job or workflow you started, a card you showed - and carry on from there rather than doing it twice.";

/**
 * What a crewmate's retry says in place of the words its conversation
 * already holds from the turn its provider failed (docs/inbox.md, "The
 * honest retry", `HeldWords`): sending them again would only add a second
 * copy to the conversation on every retry.
 */
// i18n-exempt: served to the crewmate's model
export const PROVIDER_FAILED_RETRY_LINE =
  "Your provider failed an earlier turn before it finished, so the app is sending its message again. That message is already above in this conversation and is not repeated here: carry on from it. Before you repeat a step, check what already took effect.";

/**
 * How a crewmate's turn opens when its last turn called report and then
 * stopped before it ended clean - the provider failed it, or a quit or a
 * crash cut it (docs/inbox.md, "A report a failed turn kept"): the report
 * is kept on the record but did not count, so the crewmate checks what took
 * effect and reports again instead of redoing the work.
 */
export function keptReportNote(summary: string): string {
  return `Your last turn called report and then stopped before it finished, so that report is kept on your task's record but did not count as your turn's result, and the first mate has not acted on it. It said: "${summary}". Before you repeat any step, check what already took effect - your working copy and branch, a push, a pull request, a job or workflow you started, a card you showed. If that report still stands, report it again so it counts, rather than doing the work twice.`;
}

/**
 * A crewmate lane's rows as the words they carry, joined by a space: the
 * guidance a feed line or a wake quotes. The turn that serves them is
 * `laneTurnText`.
 */
export function laneText(rows: readonly InboxRow[]): string {
  return drainWakes(rows)
    .map((wake) => wake.body)
    .join(" ");
}

/** The rows a lane's turn opens with: why its conversation is new, then why its last turn stopped. */
const LEADING_KINDS: readonly string[] = [
  "conversation-restart",
  "turn-resumed",
  "repair-returned",
];

/** A lane's rows in the order its turn reads them: the `LEADING_KINDS` first, the rest as they came. */
export function leadingFirst<Row extends Pick<InboxRow, "facts">>(rows: readonly Row[]): Row[] {
  const leading = LEADING_KINDS.flatMap((kind) => rows.filter((row) => row.facts?.kind === kind));
  const rest = rows.filter((row) => !LEADING_KINDS.includes(row.facts?.kind ?? ""));
  return [...leading, ...rest];
}

/**
 * A crewmate lane's rows as the turn that serves them: a renewed
 * conversation's reason comes first, so it rides the message that brought
 * the crewmate back, then why the app stopped its last turn part way, and
 * each row a quit or crash cut a turn on opens with `RESTART_REPLAY_NOTE`,
 * so the crewmate reads a replay as one, never as new work.
 */
export function laneTurnText(rows: readonly InboxRow[]): string {
  return leadingFirst(rows)
    .map((row) => {
      const body = renderWake(row);
      return row.cuts > 0 ? `${RESTART_REPLAY_NOTE}\n\n${body}` : body;
    })
    .join("\n\n");
}

/**
 * Guidance whose pictures ride only the live steer: the durable copy says
 * they could not be kept, so a redelivered turn never loses them silently.
 */
export function withAttachmentsKept(
  body: WakeBody,
  attachments: readonly AttachmentRef[],
  pending = 0,
  briefed = 0,
  fileCounts?: {
    pendingFiles?: number;
    briefedFiles?: number;
    referencedFiles?: readonly ReferencedFile[];
    taskMachine?: string;
  },
): TypedWake {
  const more = {
    ...(pending ? { pending } : {}),
    ...(briefed ? { briefed } : {}),
    ...(fileCounts?.pendingFiles ? { pendingFiles: fileCounts.pendingFiles } : {}),
    ...(fileCounts?.briefedFiles ? { briefedFiles: fileCounts.briefedFiles } : {}),
    ...(fileCounts?.referencedFiles?.length
      ? {
          referencedFiles: [...fileCounts.referencedFiles],
          ...(fileCounts.taskMachine ? { taskMachine: fileCounts.taskMachine } : {}),
        }
      : {}),
  };
  if (typeof body === "string") {
    return {
      facts: { kind: "attachments-kept", guidance: body, attachments: [...attachments], ...more },
    };
  }
  return {
    facts: {
      kind: "attachments-kept",
      guidance: body.facts,
      attachments: [...attachments],
      ...more,
    },
    ...(body.ways ? { ways: body.ways } : {}),
  };
}

/**
 * A recorded steer's body once its pictures past those that ride and any attached files crossed
 * to the task's folder: its `attachments-kept` wrapper names those that arrived and counts or
 * names those that did not, under any response wrapper around it.
 */
export function withHandedNamed(
  body: WakeBody,
  handed: readonly HandedPicture[],
  missing = 0,
  files?: { handedFiles?: readonly HandedFile[]; missingFiles?: readonly MissingFile[] },
): WakeBody {
  if (typeof body === "string") return body;
  const named = (facts: WakeFacts): WakeFacts => {
    if (facts.kind === "attachments-kept") {
      const {
        pending: _crossing,
        handed: _none,
        pendingFiles: _crossingFiles,
        handedFiles: _noneFiles,
        missingFiles: _noneMissing,
        ...kept
      } = facts;
      return {
        ...kept,
        ...(handed.length ? { handed: [...handed] } : {}),
        ...(missing ? { pending: missing } : {}),
        ...(files?.handedFiles?.length ? { handedFiles: [...files.handedFiles] } : {}),
        ...(files?.missingFiles?.length ? { missingFiles: [...files.missingFiles] } : {}),
      };
    }
    if (
      (facts.kind === "response-request" || facts.kind === "responses-cancelled") &&
      typeof facts.guidance !== "string"
    )
      return { ...facts, guidance: named(facts.guidance) };
    return facts;
  };
  return { ...body, facts: named(body.facts) };
}

/**
 * The captain's guidance with the mark that holds his kept merge (FI3-662):
 * the mark rides the message itself, so its crewmate can declare only
 * guidance it read. Pictures wrap outside it (`withAttachmentsKept`).
 */
export function withGuidanceMark(
  body: WakeBody,
  mark: number,
  scope?: string,
  issuer?: MergeIssuer,
): TypedWake {
  const scoped = { ...(scope !== undefined ? { scope } : {}), ...(issuer ? { issuer } : {}) };
  if (typeof body === "string") {
    return { facts: { kind: "kept-merge-guidance", guidance: body, mark, ...scoped } };
  }
  return {
    facts: { kind: "kept-merge-guidance", guidance: body.facts, mark, ...scoped },
    ...(body.ways ? { ways: body.ways } : {}),
    ...(body.once !== undefined ? { once: body.once } : {}),
  };
}

/**
 * The guidance mark a lane row's message carries, beneath the wrappers a steer can put around it -
 * its pictures, and a tracked answer's request or cancellation - if any.
 */
export function guidanceMarkOf(facts: WakeFacts | undefined): number | undefined {
  return guidanceOf(facts)?.mark;
}

/** The guidance mark a lane row's message carries, with the approval scope it was numbered under. */
export function guidanceOf(
  facts: WakeFacts | undefined,
): { mark: number; scope?: string; leads?: number[]; refused?: GuidanceRefusal } | undefined {
  if (facts?.kind === "kept-merge-guidance")
    return {
      mark: facts.mark,
      ...(facts.scope !== undefined ? { scope: facts.scope } : {}),
      ...(facts.leads !== undefined ? { leads: facts.leads } : {}),
      ...(facts.refused !== undefined ? { refused: facts.refused } : {}),
    };
  const inner = wrappedOf(facts);
  return inner ? guidanceOf(inner) : undefined;
}

/** A lane row's own kind beneath the wrappers a send puts on it. */
export function innerKindOf(facts: WakeFacts | undefined): WakeFacts["kind"] | undefined {
  const inner = wrappedOf(facts);
  return inner ? innerKindOf(inner) : facts?.kind;
}

/** The message a row carries under every wrapper a send put on it. */
export function innerFactsOf(facts: WakeFacts | undefined): WakeFacts | undefined {
  const inner = wrappedOf(facts);
  return inner ? innerFactsOf(inner) : facts;
}

/**
 * The message one wrapper a send puts on a lane row carries - its guidance mark, its pictures, a
 * tracked answer's request or cancellation - if it carries one; `guidanceOf` and `innerKindOf`
 * both unwrap through it, so a crew stop's hold (#357) and the mark order read the same rows.
 */
function wrappedOf(facts: WakeFacts | undefined): WakeFacts | undefined {
  if (
    (facts?.kind === "kept-merge-guidance" ||
      facts?.kind === "attachments-kept" ||
      facts?.kind === "attachments-dropped" ||
      facts?.kind === "response-request" ||
      facts?.kind === "responses-cancelled") &&
    typeof facts.guidance !== "string"
  )
    return facts.guidance;
  return undefined;
}

/**
 * A lane row's message with its guidance mark, beneath the same wrappers, numbered anew, and the
 * message rows it leads (`leads`).
 */
export function remarkGuidance(
  facts: WakeFacts,
  mark: number,
  scope?: string,
  leads?: number[],
): WakeFacts {
  return editMark(facts, (marked) => ({
    ...marked,
    mark,
    ...(scope !== undefined ? { scope } : {}),
    ...(leads !== undefined ? { leads } : {}),
  }));
}

/**
 * The frame bytes its computer's link found in an order carrying one lane row alone: a record of
 * that refusal, never a limit, since whether the row fits is weighed against the link as it frames
 * orders when it would go (`candidateFrameBytes`). `tried` marks a row the first mate's message put
 * back since, and `again` the attempts it had made when its link refused it after that, which spent
 * the rest of its ladder at once.
 */
export type GuidanceRefusal = {
  bytes: number;
  tried?: true;
  again?: number;
};

/**
 * Why a refused row cannot go to a framed link (`refusedKind`): its line alone passes every such
 * link's limit, or it passes only with what its prompt carries beside it.
 */
export type GuidanceUnfit = "bare" | "context";

/** The reason a set of rows tells: one whose line alone passes the frame outranks the rest. */
export function unfitOf(kinds: readonly (GuidanceUnfit | undefined)[]): GuidanceUnfit | undefined {
  return kinds.includes("bare") ? "bare" : kinds.includes("context") ? "context" : undefined;
}

/** A lane row's message with its link's refusal (`refused`), or with none. */
export function markRefused(facts: WakeFacts, refused: GuidanceRefusal | undefined): WakeFacts {
  return editMark(facts, ({ refused: _refused, ...marked }) =>
    refused !== undefined ? { ...marked, refused } : marked,
  );
}

function editMark(
  facts: WakeFacts,
  edit: (marked: Extract<WakeFacts, { kind: "kept-merge-guidance" }>) => WakeFacts,
): WakeFacts {
  if (facts.kind === "kept-merge-guidance") return edit(facts);
  if (
    (facts.kind === "attachments-kept" ||
      facts.kind === "attachments-dropped" ||
      facts.kind === "response-request" ||
      facts.kind === "responses-cancelled") &&
    typeof facts.guidance !== "string"
  )
    return { ...facts, guidance: editMark(facts.guidance, edit) } as WakeFacts;
  return facts;
}

/**
 * A lane row's message with `map` applied beneath the wrappers a steer can put around it - its
 * pictures, a guidance mark, and a tracked answer's request or cancellation.
 */
export function mapGuidance(facts: WakeFacts, map: (inner: WakeFacts) => WakeFacts): WakeFacts {
  if (
    (facts.kind === "attachments-kept" ||
      facts.kind === "attachments-dropped" ||
      facts.kind === "kept-merge-guidance" ||
      facts.kind === "response-request" ||
      facts.kind === "responses-cancelled") &&
    typeof facts.guidance !== "string"
  )
    return { ...facts, guidance: mapGuidance(facts.guidance, map) } as WakeFacts;
  return map(facts);
}

/** Where a captain's reply carries its files while they cross, as it reads if they never arrive. */
export const CAPTAIN_FILES_MISSING =
  // i18n-exempt: served to the crewmate, never shown to a person
  "The captain sent text files with this message, but they did not arrive on this computer. If you need them, say so in your report.";

/** What stands in for the captain's text files where a lane row is quoted outside its lane. */
// i18n-exempt: served to the first mate and kept in an English-only timeline note
export const FILES_LEFT_OUT =
  "[The captain attached text files here; only the crewmate's own copy holds them.]";

/** What stands in for a reply's files that never crossed, where its row is quoted outside its lane. */
// i18n-exempt: served to the first mate and kept in an English-only timeline note
export const FILES_NOT_ARRIVED =
  "[The captain attached text files here; they did not reach the crewmate's computer.]";

/**
 * A lane row as it is quoted outside its lane - on the task's record, or to the first mate: the
 * captain's message saying it carried text files, without their start or full-copy path, which
 * stay on the row for its crewmate alone.
 */
export function withoutFiles(row: InboxRow): InboxRow {
  if (!row.facts) return row;
  return {
    ...row,
    facts: mapGuidance(row.facts, (inner) => {
      // A reply whose files never crossed holds the crewmate's own line saying so, quoted as the
      // failure it records, never as a copy the crewmate has.
      if ((inner.kind === "crewmate-tab-line" || inner.kind === "thread-reply") && inner.files)
        return {
          ...inner,
          files: inner.files === CAPTAIN_FILES_MISSING ? FILES_NOT_ARRIVED : FILES_LEFT_OUT,
        };
      if (inner.kind === "card-choice" && inner.choice.carried?.files)
        return {
          ...inner,
          choice: { ...inner.choice, carried: { ...inner.choice.carried, files: FILES_LEFT_OUT } },
        };
      return inner;
    }),
  };
}

/** The pictures a lane row's message keeps copies of, in order: a choice's included. */
export function rowAttachments(rows: readonly InboxRow[]): AttachmentRef[] {
  return rows.flatMap((row) => {
    let facts = row.facts;
    while (
      (facts?.kind === "response-request" || facts?.kind === "responses-cancelled") &&
      typeof facts.guidance !== "string"
    )
      facts = facts.guidance;
    // A steer's wrapper holds only the pictures that ride (`pictureHandover.ts`); the first
    // mate's copies keep every picture for the crewmates it starts, and only the first ride.
    if (facts?.kind === "attachments-kept") return facts.attachments;
    if (facts?.kind === "captain-turn") return ridingAndMore(facts.attachments ?? []).riding;
    // A choice's own pictures ride the first mate's turn (`choice-attachments.md`); a
    // crewmate's steer keeps its copies on the `attachments-kept` wrapper above.
    if (facts?.kind === "card-choice" && facts.to === "firstmate")
      return ridingAndMore(facts.choice.carried?.pictures ?? []).riding;
    if (facts?.kind === "answer-closed") return ridingAndMore(facts.carried?.pictures ?? []).riding;
    return [];
  });
}

/**
 * The rows from the first whose riding pictures fit one model request (`TURN_IMAGES_MAX`):
 * one turn or steer serves them, and the rest wait, in order, for the next. The first row
 * always goes, since its own pictures ride at most that many.
 */
export function oneRequestOfRows(rows: readonly InboxRow[]): InboxRow[] {
  let pictures = 0;
  const batch: InboxRow[] = [];
  for (const row of rows) {
    pictures += rowAttachments([row]).length;
    if (batch.length > 0 && pictures > TURN_IMAGES_MAX) break;
    batch.push(row);
  }
  return batch;
}

/**
 * What kind of message woke a run, for the usage ledger's `woken_by`
 * (docs/usage.md, "What a request was"), from the oldest row of its batch,
 * the one whose arrival made the lane due: the typed kind under any carrier
 * that only brings pictures, a kept merge or a response request along, else
 * the origin its sender stamped, else the actor of the steer that rode it
 * (`sender`, a crewmate lane's prose), else `guidance`, prose an agent wrote.
 * The kind only labels the ledger row; nothing routes by it.
 */
export function wakeKindOf(
  row: Pick<WakeEnvelope, "facts" | "origin"> | undefined,
  sender?: string,
): string | undefined {
  if (!row) return undefined;
  let facts: WakeFacts | string | undefined = row.facts;
  while (typeof facts === "object" && CARRIER_KINDS.has(facts.kind))
    facts = (facts as { guidance: string | WakeFacts }).guidance;
  return typeof facts === "object" ? facts.kind : (row.origin ?? sender ?? "guidance");
}

/** What woke a batch of lane rows: its oldest row's kind (`wakeKindOf`). */
export function batchWakeKind(
  inbox: { get(id: number): Pick<WakeEnvelope, "facts" | "origin"> | undefined },
  ids: readonly number[],
  sender?: (id: number) => string | undefined,
): string | undefined {
  if (!ids.length) return undefined;
  const oldest = Math.min(...ids);
  return wakeKindOf(inbox.get(oldest), sender?.(oldest));
}

/**
 * The wake a recorded request takes: a turn's, never a dropped attempt's,
 * which leaves it to the retry that goes through.
 */
export function wakeTakenBy(
  request: { kind: string; dropped?: boolean } | undefined,
  wokenBy: string | undefined,
): string | undefined {
  return request?.kind === "turn" && !request.dropped ? wokenBy : undefined;
}

const CARRIER_KINDS: ReadonlySet<string> = new Set([
  "attachments-kept",
  "attachments-dropped",
  "kept-merge-guidance",
  "response-request",
  "responses-cancelled",
]);

export function withAttachmentsDropped(body: WakeBody): TypedWake {
  if (typeof body === "string") return { facts: { kind: "attachments-dropped", guidance: body } };
  return {
    facts: { kind: "attachments-dropped", guidance: body.facts },
    ...(body.ways ? { ways: body.ways } : {}),
  };
}

function unknownWake(facts: unknown, ways: HoldWay[] | undefined): string {
  return `[fm-op] a wake this version cannot word:\n\`\`\`json\n${JSON.stringify({ facts, ...(ways ? { ways } : {}) }, null, 2)}\n\`\`\``;
}

export { SECRETS_USE_ENDED_LEAD, SECRETS_USE_RESTARTED } from "./deliveryWakes";
