import { z } from "zod";
import {
  CARD_MEDIA_KINDS,
  CARD_MEDIA_PIECE_BYTES,
  CARD_SOUND_KINDS,
  CARD_TYPEFACE_KINDS,
} from "./cardPictures";
import { crewSpeedSchema, speedSelectionSchema } from "./crewSpeed";
import { cutOffSchema, fmEventSchema, turnFailedSchema } from "./events";
import { filesAnswerSchema, filesReadInputSchema } from "./files";
import { keptFilesKeepSchema } from "./keptFiles";
import { closeOrder } from "./leftoverPrograms";
import { personalVersionSchema } from "./personalSet";
import {
  PLACEMENT_FACTS_ORDER,
  placementFactsAnswerSchema,
  placementFactsRequestSchema,
} from "./placement";
import { privateSiteSchema } from "./privateSites";
import {
  PROJECT_FILE_CHANGES_KEPT,
  PROJECT_FILE_SETTING_KEYS,
  projectFileChangeSchema,
  projectSettingChangeSchema,
} from "./projectFiles";
import { reasoningSchema } from "./reasoning";
import { runbookSkillFilesSchema } from "./runbooks";
import { sourceIdentitySchema } from "./selfSource";
import { inputReadEventSchema, SESSION_IMAGES_MAX } from "./sessionOrders";
import { placedCompactionSchema } from "./summaryPoint";
import { heldSignInSchema, taskBrowserFactSchema, taskBrowserFrameSchema } from "./taskBrowser";
import { toolObservationSchema } from "./toolCompletion";
import { cardRefusalReasonSchema } from "./workCards";
import {
  bundledRefSchema,
  bundleSchema,
  checkedOutSchema,
  dispatchBaseSchema,
  keptWorkSchema,
  readableRefSchema,
  unpushedSchema,
} from "./workCopies";
import { asked, commitSchema, placedTaskIdSchema, workingCopyBaseSchema } from "./workIdentity";
import { secretWorkRequests } from "./workSecretRequests";
import { HANDOVER_FILE_NAME, workRequestsOfTools } from "./workTools";
import { updateSaveOrders } from "./workUpdate";

export { type PlacedCardAnswer, placedCardAnswerSchema, placedCardSchema } from "./workCards";
export { placedSecretsSchema } from "./workSecrets";
export { HANDOVER_FILE_NAME, type HandoverFile, handoverFileSchema } from "./workTools";

/**
 * A crewmate's conversation held on a computer that runs work (piece 8,
 * docs/helper.md "Holding a conversation"), as the shapes both sides of the
 * connection parse. Nothing here is a new kind of message: both directions
 * ride the connection's own `invoke` and `result` (src/shared/connection.ts).
 *
 * - **Work requests**, asked by the computer of its home: one per tool
 *   callback a crewmate's tools hand the host (a card, a report, a
 *   follow-up, ...), a card picture's bytes, a background job's end, and the
 *   numbered events of what the conversation did. They are core channels in
 *   `src/shared/ipc.ts` whose `reach` is `work`. Each carries the task and a
 *   `callId` the computer chose once; after a drop it asks again under the
 *   same `callId`, and the home answers a repeat from what it kept.
 * - **Orders**, asked by the home of the computer: open a conversation,
 *   prompt it, steer it, abort, detach or close it, list what the computer
 *   holds, and copy a conversation's record; and make, read, keep and
 *   retire the task's working copy there (piece 10, docs/helper.md "Its
 *   working copies"). Each that acts carries an `orderId` taken from
 *   something the home saved, and the computer answers a repeat without
 *   acting again.
 *
 * The crewmate's tools run on the computer, where its files are; only what a
 * tool hands the host crosses. The computer asks nothing until a home has
 * opened a conversation on it, so a home that never does never sees a work
 * request.
 */

/** A task id as the home mints it; it names a folder on the computer, so nothing else passes. */
export {
  placedTaskIdSchema,
  type WorkingCopyBase,
  workCallIdSchema,
  workingCopyBaseSchema,
} from "./workIdentity";

/**
 * The refs a source bundle may name its starting work by
 * (`inf:working-copy:source-ref`): a branch or a kept ref, in letters,
 * digits, `_`, `-` and `/`. A branch git takes with other characters, such
 * as `release/1.2`, crosses under a stand-in ref the sender makes.
 */
export const SOURCE_REF_FROM = /^refs\/(heads|infinitary\/kept|fm3000\/kept)\/[A-Za-z0-9_/-]+$/;

/**
 * An order's id, taken from what the home saved before it asked: the inbox
 * rows a prompt or steer delivers, the task event that asked to stop.
 */
export const workOrderIdSchema = z.string().min(1).max(4096);

/** The most events one `inf:work:events` request carries. */
export const PLACED_EVENTS_MAX_PER_REQUEST = 512;

/**
 * The most bytes one answer or order carries of a file that crosses in
 * pieces: a conversation's record (`inf:session:copy`), a git bundle
 * (`inf:working-copy:read`), a downloaded artifact (`inf:working-copy:artifact`).
 */
export const PLACED_COPY_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * The most files one `inf:session:copy` order names in `from`; a computer
 * refuses an order that names more, so the home's copy names past it only
 * what that computer still holds (`RecordCopy`).
 */
export const SESSION_COPY_FROM_MAX = 1024;

/** A card picture's or project font's bytes, base64: room for the card tool's 8 MiB cap. */
const PICTURE_DATA_MAX_CHARS = 11_200_000;

/** One piece of a demo recording, base64: room for `CARD_MEDIA_PIECE_BYTES`. */
const RECORDING_PIECE_MAX_CHARS = Math.ceil(CARD_MEDIA_PIECE_BYTES / 3) * 4;
/** A demo recording's whole size: the card tool's 16 MiB cap. */
const RECORDING_MAX_BYTES = 16 * 1024 * 1024;

/** Where a computer that runs work keeps its tasks' working copies (`WorkingCopies`). */
export function worktreesDirOf(dataDir: string): string {
  return `${dataDir}/worktrees`;
}

/**
 * Where a computer keeps one task's conversation, under the folder its
 * roster names (`tasksDir`), and its working copy, under the folder the
 * roster names for those (`worktreesDir`). The home writes the crewmate's
 * instructions with these paths, so the crewmate reads the folders it
 * actually has. Both sides are Macs, so the separator is a slash.
 */
export function placedTaskFolders(tasksDir: string, task: string, worktreesDir?: string) {
  const root = `${tasksDir}/${task}`;
  return {
    root,
    /**
     * The working copy: the task's own git worktree there, or an empty
     * folder of the conversation's on a computer that keeps none.
     */
    work: worktreesDir ? `${worktreesDir}/${task}` : `${root}/work`,
    /** The conversation's record, which the home copies at each turn's end. */
    sessions: `${root}/sessions`,
    /** The verified copies of the pictures its cards name. */
    cards: `${root}/cards`,
    cardBodies: `${root}/card-bodies`,
    sourceCards: `${root}/source-cards`,
    evidence: `${root}/evidence`,
    /** Bulk working material. Removed when the task closes, not after a week. */
    temp: `${root}/temp`,
  };
}

const modelRefSchema = z.object({ provider: z.string().min(1), id: z.string().min(1) });

const sessionImageSchema = z.object({
  mimeType: z.string().min(1).max(64),
  data: z.string().min(1).max(PICTURE_DATA_MAX_CHARS),
});

const controlProfileSchema = z.object({
  steer: z.enum(["native", "followup-queue"]),
  interruptGranularity: z.enum(["turn", "process"]),
  quotaEvents: z.boolean(),
  backgroundWork: z.enum(["host", "client"]),
  failureSignals: z.enum(["typed", "text"]),
});

/**
 * What a held conversation is now, as the computer last saw it: what the
 * home's stand-in for the session answers from without asking.
 */
export const placedStateSchema = z.object({
  sessionId: z.string(),
  backend: z.enum(["pi", "claude", "antigravity", "kiro"]),
  controlProfile: controlProfileSchema,
  streaming: z.boolean(),
  /** Where it resumes from on the computer: its record file, or its Claude session id. */
  resume: z.string().optional(),
  /**
   * Its record, by its path under the task's `sessions` folder: the name the
   * home's copy of it goes by (`inf:session:copy`).
   */
  record: z.string().min(1).max(1024).optional(),
  model: modelRefSchema.optional(),
  modelLabel: z.string().optional(),
  reasoning: reasoningSchema.optional(),
  /**
   * The session this one started over from, when an open renewed it, until
   * a turn of the new conversation finishes: a home that opens it before
   * then, here or again after a restart, has yet to tell the crewmate why.
   */
  renewal: z
    .object({ from: z.string(), changed: z.array(z.enum(["prompt", "instructions"])) })
    .optional(),
  /**
   * The computer's own account the conversation is bound to there, which its
   * usage and a cut-off it meets belong to; never one of the home's. Absent
   * when it is bound to none of the computer's accounts (Claude on that
   * user's login, with no account of Firstmate's there), or from a computer
   * older than this.
   */
  accountId: z.string().min(1).max(256).optional(),
  /** The home's personal set it read as it opened (`inf:session:personal`); absent when none. */
  personal: personalVersionSchema.optional(),
});
export type PlacedState = z.infer<typeof placedStateSchema>;

/**
 * What the home opens a conversation with. The binding crosses as a
 * description, and the computer resolves it with its own sign-ins; the
 * instructions are the home's, written with the computer's folders; `tools`
 * names the crewmate tools to bind, each to callbacks that ask the home.
 */
export const placedSpecSchema = z.object({
  /** Home build identity only; each computer resolves its own source path. */
  homeSource: sourceIdentitySchema.optional(),
  /** Resolve the home’s saved speed before each request; eligibility stays on this computer. */
  speed: z.boolean().optional(),
  binding: z.object({
    backend: z.enum(["pi", "claude", "antigravity", "kiro"]),
    accountId: z.string().min(1).max(256).optional(),
    provider: z.string().min(1).max(256).optional(),
    /**
     * The task's project, for that computer's accounts' Use on
     * (docs/subscriptions-tab.md, "Use on"): null for work tied to none. An
     * older home sends none, and the computer then reads no limit.
     */
    project: z.string().min(1).max(128).nullable().optional(),
  }),
  model: modelRefSchema.optional(),
  thinking: z.object({
    level: z.enum(["low", "medium", "high", "xhigh", "max", "off"]),
    quick: z.boolean().optional(),
  }),
  instructions: z.string(),
  /** Only the opt-in travels; each computer reads its own user files. */
  personalResources: z.boolean().optional(),
  runbookSkills: z.array(runbookSkillFilesSchema).optional(),
  tools: z.array(z.string().min(1).max(64)).max(64),
  /**
   * The bridged app tools among `tools` reach the crewmate as task commands
   * in its shell there, and the model is served only the rest
   * (docs/axi-commands.md, "The switch"). The home sends it only to a
   * computer that lists `app-tool-commands` and keeps task browsers.
   */
  appCommands: z.boolean().optional(),
  /** The conversation to reopen, as the computer named it in an earlier state. */
  resume: z.string().min(1).max(4096).optional(),
  /** The provider's retries before a turn fails. */
  retries: z.number().int().nonnegative().max(16).optional(),
  /** Where it summarizes, the home's Settings choice (`summary-point.md`); absent keeps the app's rule. */
  compaction: placedCompactionSchema.optional(),
  /**
   * The task has its own browser on that computer (docs/task-browser.md,
   * "On another computer"): its crewmate's shell is given `infinitary-browser-axi`
   * and its `emit_card` the browser's door and handoff. The home sends it
   * only to a computer whose roster says it keeps task browsers.
   */
  browser: z.boolean().optional(),
  /**
   * The task's crewmate reaches the home's integrations through
   * `infinitary-integrations-axi` in its shell there, each list, show and
   * call asked of the home (`inf:work:integrations`,
   * `inf:work:use-integration`; docs/integrations.md, "On a computer that
   * runs work"). The home sends it only to a computer that keeps task
   * browsers, whose task channel the command rides.
   */
  integrations: z.boolean().optional(),
  /**
   * The task's crewmate reads files on the captain's other computers through
   * `infinitary-files-axi` in its shell there, each list and copy asked of
   * the home (`inf:work:files`, `inf:work:copy-file`; docs/files.md). The
   * home sends it only to a computer on the current work major that keeps
   * task browsers.
   */
  files: z.boolean().optional(),
  /** The home grants this computer's load command (docs/heavy-runs.md). */
  load: z.boolean().optional(),
  stops: z.boolean().optional(), // infinitary-stops-axi there (docs/leftover-programs.md)
  /**
   * Its crewmate may keep a job the captain asked for past the close
   * (`kept-jobs.md`; docs/leftover-programs.md, "A job the captain asked to
   * keep"). The home sends it only to a computer that lists the change:
   * true, or false for another user on the home's own computer, whose
   * crewmate is refused a keep because the job would run as that user.
   * Absent, a keep is refused too.
   */
  keeps: z.boolean().optional(),
  /**
   * The task's crewmate lists the captain's secrets through
   * `infinitary-secrets-axi` in its shell there, each list asked of the home
   * (`inf:work:secrets`; docs/secrets.md, "Current command seam"): metadata
   * only, with no use, receipt or value. The home sends it only to a
   * computer that keeps task browsers, whose task channel the command rides.
   */
  secrets: z.boolean().optional(),
  /** With `secrets`, uses decided on the home and run there (`secret-uses-elsewhere.md`). */
  secretUses: z.boolean().optional(),
  /** With `secretUses`, asks to keep a secret raised on the home (`secret-asks-elsewhere.md`). */
  secretAsks: z.boolean().optional(),
  /** With `secretUses`, brings from another tool run there and kept on the home (`secret-brings-elsewhere.md`). */
  secretBrings: z.boolean().optional(),
  /**
   * Only reattach to the conversation held there (`reattach-only-open.md`):
   * one held and running, or idle with the same contract, answers its
   * state; otherwise nothing opens and the answer says `needsOpen`, so the
   * home routes the new conversation before it asks for one.
   */
  reattach: z.boolean().optional(),
  /** An open that failed leaving no new conversation there answers `notOpened` (`open-not-opened.md`). */
  notOpened: z.boolean().optional(),
  /**
   * A new conversation, never the one held there (`fresh-open.md`): an idle
   * one held is let go of and a new one opens; a turn still running there
   * fails the open, which opens nothing, and the home asks again.
   */
  fresh: z.boolean().optional(),
});
export type PlacedSpec = z.infer<typeof placedSpecSchema>;

/**
 * Everything a held conversation tells its home, in order: what a session
 * tells its owner (`SessionEvent`, src/core/session/session.ts), plus where
 * each prompt's turn starts and ends. `turn_ended` carries the steers no turn
 * took in and the state after it, and `interrupted` when the computer quit
 * mid-turn.
 */
export const placedEventSchema = z.union([
  toolObservationSchema,
  fmEventSchema,
  z.discriminatedUnion("type", [
    z.object({
      type: z.literal("background_work_changed"),
      count: z.number().int().nonnegative().optional(),
      /**
       * A Pi conversation's longest-running shell job there, by its id and
       * command, while the count is above zero.
       */
      job: z.object({ id: z.string().min(1), command: z.string() }).optional(),
    }),
    z.object({ type: z.literal("turn_closed"), text: z.string().optional() }),
    /**
     * The conversation folded its context (major 15): sent
     * only to a home on the current work major. `turn` says whether the
     * turn goes on after it, as the home's own session says it
     * (`fold-turn.md`); a computer without that change sends none.
     */
    z.object({
      type: z.literal("context_compacted"),
      turn: z.enum(["goes-on", "unknown"]).optional(),
    }),
    z.object({ type: z.literal("request_started") }),
    inputReadEventSchema,
    z.object({ type: z.literal("continuation_started") }),
    z.object({
      type: z.literal("continuation_ended"),
      /** The helper ended this work on shutdown/recovery; the home supplies its computer's name. */
      interrupted: z.literal(true).optional(),
      error: z.string().optional(),
      cutOff: cutOffSchema.optional(),
    }),
    z.object({
      type: z.literal("model_served"),
      model: z.object({ provider: z.string(), id: z.string() }),
      fallback: z
        .object({
          from: z.object({ provider: z.string(), id: z.string() }),
          category: z.string().optional(),
        })
        .optional(),
    }),
    z.object({
      type: z.literal("turn_started"),
      turn: z.number().int().positive(),
      orderId: workOrderIdSchema,
    }),
    z.object({
      type: z.literal("turn_ended"),
      turn: z.number().int().positive(),
      outcome: z.enum(["done", "failed", "interrupted"]),
      /**
       * Beside `interrupted`: the computer's last run ended without its stop,
       * a crash, a kill or a power loss, while this turn ran
       * (`unexpected-end.md`). Absent from an older computer, which reads as a stop.
       */
      unexpected: z.literal(true).optional(),
      error: z.string().optional(),
      /** A failed turn its model never took, stopped by an update's save: its words go again. */
      unstarted: z.literal(true).optional(),
      /**
       * Beside `unstarted`: the account the conversation holds there leaves the
       * task's project out of its Use on, so its home lets it go (`account-use-on.md`).
       */
      leftOut: z.literal(true).optional(),
      undelivered: z.array(z.string()),
      promptUnread: z.literal(true).optional(),
      orderId: workOrderIdSchema.optional(),
      failure: turnFailedSchema.optional(),
      state: placedStateSchema.optional(),
    }),
  ]),
]);
export type PlacedEvent = z.infer<typeof placedEventSchema>;

/** One numbered event: counted per task from 1, with the computer's own time. */
export const placedEventRecordSchema = z.object({
  seq: z.number().int().positive(),
  at: z.number(),
  event: placedEventSchema,
});
export type PlacedEventRecord = z.infer<typeof placedEventRecordSchema>;

/** The answer to `inf:work:events`: what the home took in, and what it keeps for good. */
export const placedEventsAnswerSchema = z.object({
  /** The newest number the home has; the computer sends on from the next. */
  through: z.number().int().nonnegative(),
  /** The newest number the home will never ask for again; the computer may forget up to it. */
  kept: z.number().int().nonnegative(),
});
export type PlacedEventsAnswer = z.infer<typeof placedEventsAnswerSchema>;

const doneSchema = z.object({ ok: z.literal(true) });

/**
 * One answer of the home's integrations, as a crewmate's
 * `infinitary-integrations-axi` prints it (docs/integrations.md, "On a
 * computer that runs work"): structured rows, a call's words, or a
 * refusal's. It is what the home's integrations said, never a sign-in.
 */
const integrationAnswerSchema = z.object({
  data: z.record(z.string(), z.unknown()).optional(),
  text: z.string().optional(),
  refused: z.enum(["refused", "invalid"]).optional(),
});

/**
 * The work requests a computer that runs work asks its home, declared into
 * `invokeContract` (src/shared/channels/work.ts) with `reach: "work"`.
 */
export const workRequests = {
  // Each crewmate tool's own request, declared once in src/shared/workTools.ts.
  ...workRequestsOfTools(),
  "inf:work:card-refused": {
    effect: "change",
    request: asked({
      refusal: z.object({ title: z.string(), reason: cardRefusalReasonSchema, why: z.string() }),
    }),
    response: doneSchema,
  },
  "inf:work:speed-note": {
    effect: "change",
    request: asked({ model: modelRefSchema, selection: speedSelectionSchema }),
    response: doneSchema,
  },
  "inf:work:speed": {
    effect: "read",
    request: asked({ model: modelRefSchema }),
    response: crewSpeedSchema,
  },
  /**
   * The integrations command's list, with no name, and its show: the home
   * reads its own integrations for the crewmate, as for a crewmate of its
   * own (docs/integrations.md, "On a computer that runs work").
   */
  "inf:work:integrations": {
    effect: "read",
    request: asked({ input: z.object({ name: z.string().optional() }) }),
    response: integrationAnswerSchema,
  },
  /**
   * The integrations command's call: the home runs one action with its own
   * sign-in under the task's rules - a read runs, a change is kept as an ask
   * the captain's click sends - and answers with its words.
   */
  "inf:work:use-integration": {
    effect: "change",
    request: asked({
      input: z.object({
        name: z.string(),
        action: z.string(),
        input: z.unknown(),
        reason: z.string().optional(),
      }),
    }),
    response: integrationAnswerSchema,
  },
  /**
   * The integrations command's ask ahead there (`integrations-ask-ahead.md`;
   * docs/integrations.md, "Asking ahead"): the home checks each row under
   * the task's rules and keeps the rest on its approval card. Nothing runs.
   */
  "inf:work:ask-integrations-ahead": {
    effect: "change",
    request: asked({ input: z.object({ rows: z.unknown() }) }),
    response: integrationAnswerSchema,
  },
  /**
   * The files command's computers and one folder's listing on another of
   * them (docs/files.md): the home answers as for a crewmate of its own.
   */
  "inf:work:files": {
    effect: "read",
    request: asked({ input: filesReadInputSchema }),
    response: filesAnswerSchema,
  },
  /**
   * The files command's copy: the home reads one file on another computer
   * and delivers it into the task's hand-over folder here before it
   * answers. Asked again, it copies the same file again, which lands under
   * the same name.
   */
  "inf:work:copy-file": {
    effect: "change",
    repeats: "safe",
    request: asked({ input: z.object({ target: z.string().min(1).max(4200) }) }),
    response: filesAnswerSchema,
  },
  // The Secrets command's requests there (docs/secrets.md, "On a computer that runs work").
  ...secretWorkRequests,
  /** One card picture's verified copy, asked before the card that names it. */
  "inf:work:picture": {
    effect: "change",
    repeats: "safe",
    request: asked({
      id: z.string().regex(/^[A-Za-z0-9_-]{1,64}-[0-9a-f]{32}$/),
      extension: z.enum(["png", "jpg", "webp"]),
      data: z.string().min(1).max(PICTURE_DATA_MAX_CHARS),
    }),
    response: doneSchema,
  },
  /**
   * One piece of a card's demo recording, asked in order after its poster
   * and before the card that names it, or of a sound clip it plays, asked
   * before the card (docs/helper.md): the home keeps the file once its last
   * piece arrives.
   */
  "inf:work:media": {
    effect: "change",
    repeats: "safe",
    request: asked({
      id: z.string().regex(/^[A-Za-z0-9_-]{1,64}-[0-9a-f]{32,64}$/),
      extension: z.enum([
        ...CARD_MEDIA_KINDS,
        ...CARD_SOUND_KINDS,
        "png",
        "jpg",
        "webp",
        "txt",
        "json",
        "log",
      ]),
      offset: z.number().int().nonnegative(),
      size: z.number().int().positive().max(RECORDING_MAX_BYTES),
      data: z.string().min(1).max(RECORDING_PIECE_MAX_CHARS),
    }),
    response: doneSchema,
  },
  /**
   * One piece of a file a crewmate's report hands on (`handover-files.md`,
   * INF-992), asked in order before that report: the home keeps the file
   * once its last piece arrives whole, checked against its sha256. Its
   * content is never logged or printed on either side.
   */
  "inf:work:handover-file": {
    effect: "change",
    repeats: "safe",
    request: asked({
      file: z.string().regex(HANDOVER_FILE_NAME),
      size: z
        .number()
        .int()
        .positive()
        .max(1024 * 1024 * 1024),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      offset: z.number().int().nonnegative(),
      data: z
        .string()
        .min(1)
        .max(Math.ceil(PLACED_COPY_CHUNK_BYTES / 3) * 4),
    }),
    response: doneSchema,
  },
  /**
   * One project font's verified copy, asked before the card whose preview
   * names it (docs/helper.md), from `CARD_TYPEFACES_SINCE` on.
   */
  "inf:work:typeface": {
    effect: "change",
    repeats: "safe",
    request: asked({
      id: z.string().regex(/^[A-Za-z0-9_-]{1,64}-[0-9a-f]{32}$/),
      extension: z.enum(CARD_TYPEFACE_KINDS),
      data: z.string().min(1).max(PICTURE_DATA_MAX_CHARS),
    }),
    response: doneSchema,
  },
  /**
   * A background job the crewmate's shell started there ended; its `callId`
   * is `job:<id>`. With `interrupted`, from protocol 8.15, it never exited:
   * that computer's run ended first, and its next start says so once -
   * `quit` when the run's own stop killed it, `crash` when the run ended
   * without one, so the command may have run on. A background task its
   * Claude client ran there comes only so, by the id its model was given,
   * with its description as the command; from protocol 9.2
   * (`CLIENT_JOB_ENDS_SINCE`), `client` when the client ended with it while
   * that computer ran on. It repeats safely: the home keeps each job's end
   * once by its id, so an end asked again after a cut-off wakes nobody twice.
   */
  "inf:work:job-exit": {
    effect: "change",
    repeats: "safe",
    request: asked({
      exit: z.object({
        jobId: z.string().min(1).max(64),
        command: z.string(),
        exitCode: z.number().int().nullable(),
        durationMs: z.number().nonnegative(),
        tail: z.string(),
        interrupted: z.enum(["quit", "crash", "client"]).optional(),
      }),
    }),
    response: doneSchema,
  },
  /**
   * What the conversation did, numbered: one request at a time per task, in
   * order, from the number after the last answer's `through`.
   */
  "inf:work:events": {
    effect: "change",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        events: z.array(placedEventRecordSchema).min(1).max(PLACED_EVENTS_MAX_PER_REQUEST),
      }),
    ]),
    response: placedEventsAnswerSchema,
  },
  /**
   * A task's browser there, as the captain reads it, each time it changes
   * (docs/task-browser.md, "On another computer"): asked once, while the
   * home is in reach and never again, since the next one says it whole;
   * null once that computer keeps no fact of it.
   */
  "inf:work:browser": {
    effect: "change",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        fact: taskBrowserFactSchema.nullable(),
        /**
         * Its page is served there with no saved start (`page-start`), for
         * emit_card's one line; never part of the fact a view reads.
         */
        unstarted: z.literal(true).optional(),
      }),
    ]),
    response: doneSchema,
  },
  /** A live read only: credentials never enter the durable conversation ledger. */
  "inf:work:browser-sign-in": {
    effect: "read",
    request: z.tuple([z.object({ task: placedTaskIdSchema, site: z.string().min(1) })]),
    response: z.object({
      signIn: heldSignInSchema
        .extend({
          site: z.string(),
          id: z.string(),
          savedAt: z.number(),
          automatic: z.literal(true),
        })
        .optional(),
    }),
  },
  /**
   * The captain's private sites list, read live as a task's browser there
   * opens a page (docs/task-browser.md, "Private sites"; major 15):
   * the home lends it and that computer keeps no copy.
   */
  "inf:work:private-sites": {
    effect: "read",
    request: z.tuple([z.strictObject({ task: placedTaskIdSchema })]),
    response: z.object({ sites: z.array(privateSiteSchema) }),
  },
  /** One picture of a task's page while the captain watches it there; asked once, like the fact. */
  "inf:work:browser-frame": {
    effect: "change",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        frame: taskBrowserFrameSchema.omit({ taskId: true }),
      }),
    ]),
    response: doneSchema,
  },
  /**
   * What a task's browser there has the home do, each once under its
   * `callId`: one line on its timeline, its crewmate's wake once the
   * captain handed it back, or its saved sign-in copied back into the save
   * the home lent it or made from it as it stops.
   */
  "inf:work:browser-event": {
    effect: "change",
    request: asked({
      event: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("note"), text: z.string().min(1).max(2_000) }),
        z.object({
          kind: z.literal("returned"),
          site: z.string(),
          after: z.string().optional(),
          saved: z.literal(true).optional(),
          // The kept sign-in chosen when it is not the page's site (`saved-sign-in-kept-site.md`).
          kept: z.string().min(1).optional(),
          once: z.string().min(1).max(512),
        }),
        // Nothing answers at a task's page there (`page-unanswered.md`).
        z.object({
          kind: z.literal("unanswered"),
          site: z.string(),
          url: z.string(),
          once: z.string().min(1).max(512),
          // The saved start that ran there and how it failed (`page-start.md`).
          start: z
            .object({
              command: z.string(),
              exit: z.number().int().nullable().optional(),
              ranOut: z.literal(true).optional(),
              log: z.string(),
            })
            .optional(),
        }),
        // Room came free there while a task waited for it (`browser-slot-free.md`).
        z.object({ kind: z.literal("slot-free"), once: z.string().min(1).max(512) }),
        z.object({
          kind: z.literal("sign-in"),
          site: z.string().min(1),
          id: z.string().min(1).max(128),
          held: heldSignInSchema,
        }),
      ]),
    }),
    response: doneSchema,
  },
} as const satisfies Record<
  `inf:work:${string}`,
  {
    effect: "read" | "change";
    /** A change that may be asked again: a cut-off is safe, and the home marks none begun. */
    repeats?: "safe";
    request: z.ZodType;
    response: z.ZodType;
  }
>;

/** Whether a cut-off of this request is safe to ask again, from its own declaration. */
export function requestRepeatsSafely(channel: string): boolean {
  const declared = workRequests[channel as keyof typeof workRequests];
  return declared !== undefined && "repeats" in declared && declared.repeats === "safe";
}

/** One order's task and id: every order that acts carries both. */
/** A task's branch name, as git would take it; git itself refuses the rest when it makes the branch. */
const taskBranchSchema = z.string().min(1).max(255);

function ordered<T extends z.ZodRawShape>(shape: T) {
  return z.tuple([z.object({ orderId: workOrderIdSchema, task: placedTaskIdSchema, ...shape })]);
}

/** One conversation as the computer's roster lists it. */
export const placedRosterTaskSchema = z.object({
  task: placedTaskIdSchema,
  /** A conversation is open there now. */
  open: z.boolean(),
  /** The home closed it; it opens no more. */
  closed: z.boolean(),
  /** The turn running now, and the order that started it. */
  running: z.object({ turn: z.number().int().positive(), orderId: workOrderIdSchema }).optional(),
  /** The newest event number it has written. */
  seq: z.number().int().nonnegative(),
  state: placedStateSchema.optional(),
  /**
   * The computer's own account its conversation was last bound to there, also
   * while none is open; absent when it was bound to none, or from a computer
   * older than this (`claude-login-on-account-rows.md`).
   */
  accountId: z.string().min(1).max(256).optional(),
  /** Its working copy is there, not yet retired (`inf:working-copy:retire`). */
  workingCopy: z.boolean().optional(),
});
export type PlacedRosterTask = z.infer<typeof placedRosterTaskSchema>;

/** A file the home sent as a source file (`inf:session:source-file`), by its name there. */
const sourceFileSchema = z.object({
  name: z
    .string()
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/)
    .max(200),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

const sourceFileFields = {
  task: placedTaskIdSchema,
  name: z
    .string()
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/)
    .max(200),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  offset: z.number().int().nonnegative(),
  data: z.string().max(Math.ceil(PLACED_COPY_CHUNK_BYTES / 3) * 4),
  /** A file another task handed this one, kept in temporary storage. */
  into: z.enum(["handover"]).optional(),
};

/**
 * The orders a home asks a computer that runs work. The computer answers
 * them; the home sends them only to a computer whose welcome says it takes
 * work (`takesWork`, src/shared/contractFeatures.ts).
 */
export const workOrders = {
  [PLACEMENT_FACTS_ORDER]: {
    effect: "read",
    request: z.tuple([placementFactsRequestSchema]),
    response: placementFactsAnswerSchema,
  },
  /** Verified source-card files, media and git bundles kept outside the working copy. */
  "inf:session:source-file": {
    effect: "change",
    request: z.tuple([
      z.union([
        // Streaming evidence has no whole-file memory allocation or legacy size bound.
        z.object({
          ...sourceFileFields,
          size: z.number().int().nonnegative(),
          evidence: z.literal(true),
        }),
        z.object({
          ...sourceFileFields,
          size: z
            .number()
            .int()
            .nonnegative()
            .max(1024 * 1024 * 1024),
          evidence: z.never().optional(),
        }),
      ]),
    ]),
    response: z.object({ file: z.string(), complete: z.boolean() }),
  },
  /** Imports a verified source bundle into this task's repository, never its checked-out branch. */
  "inf:working-copy:source-ref": {
    effect: "change",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        name: z
          .string()
          .regex(/^[A-Za-z0-9_-]+\.bundle$/)
          .max(200),
        from: z.string().regex(SOURCE_REF_FROM),
        to: z.string().regex(/^refs\/(infinitary|fm3000)\/sources\/[A-Za-z0-9_-]+$/),
        sha: z.string().regex(/^[0-9a-f]{40,64}$/),
        size: z.number().int().positive(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    ]),
    response: z.object({ ref: z.string() }),
  },
  /** What the computer holds, the folder its tasks live under, and the one its working copies do. */
  "inf:session:roster": {
    effect: "read",
    request: z.tuple([]),
    response: z.object({
      tasksDir: z.string(),
      worktreesDir: z.string().optional(),
      tasks: z.array(placedRosterTaskSchema),
      /**
       * It keeps task browsers: a browser engine and a command process
       * (docs/task-browser.md, "On another computer"). Absent from one that
       * keeps none, or speaks a contract older than `TASK_BROWSERS_THERE_SINCE`.
       */
      browsers: z.boolean().optional(),
      /** The home's personal set kept here (`inf:session:personal`); absent before one arrives. */
      personal: personalVersionSchema.optional(),
    }),
  },
  ...updateSaveOrders,
  /**
   * The home's personal instructions and skills, whole, kept here in place
   * of the version kept before, only when its fingerprint matches what
   * arrived (docs/personal-resources.md, "One set, kept on each computer").
   * Sent when the home's set changed, never with a task. Paths are under
   * the home's own folder, each `data` its bytes in base64.
   */
  "inf:session:personal": {
    effect: "change",
    request: z.tuple([
      z.object({
        version: z.string().regex(/^[0-9a-f]{64}$/),
        since: z.number(),
        files: z.array(
          z.object({
            path: z.string().min(1).max(1024),
            data: z.string(),
            exec: z.boolean().optional(),
          }),
        ),
      }),
    ]),
    response: z.object({ personal: personalVersionSchema }),
  },
  /** Opens the task's conversation; one already open answers its state. */
  "inf:session:open": {
    effect: "change",
    request: ordered({ spec: placedSpecSchema }),
    /**
     * `state` always, but for a `reattach` open that found none to keep: `needsOpen` (`reattach-only-open.md`);
     * and for a `notOpened` open that failed leaving no new conversation there: `notOpened`, why (`open-not-opened.md`),
     * with `leftOut` when Use on left the task's project no account there (`account-use-on.md`).
     */
    response: z.object({
      state: placedStateSchema.optional(),
      needsOpen: z.literal(true).optional(),
      notOpened: z.string().optional(),
      leftOut: z.literal(true).optional(),
    }),
  },
  /** Starts a turn, with the home's summary rule now (`summary-point.md`); answers once it has started. */
  "inf:session:prompt": {
    effect: "change",
    request: ordered({
      text: z.string(),
      images: z.array(sessionImageSchema).max(SESSION_IMAGES_MAX).optional(),
      compaction: placedCompactionSchema.optional(),
    }),
    response: z.object({ turn: z.number().int().positive() }),
  },
  /** Words into the running turn; `delivered: false` when no turn runs, so nothing took them. */
  "inf:session:steer": {
    effect: "change",
    request: ordered({
      text: z.string(),
      images: z.array(sessionImageSchema).max(SESSION_IMAGES_MAX).optional(),
    }),
    response: z.object({ delivered: z.boolean() }),
  },
  "inf:session:abort": {
    effect: "change",
    request: ordered({
      failure: z.string().optional(),
      promptOrderId: workOrderIdSchema.optional(),
    }),
    response: doneSchema.extend({ promptUnread: z.boolean().optional() }),
  },
  /**
   * The quiet watchdog's ask (INF-2603, major 15): each of
   * the app's own reads the conversation began by event `through`, the
   * newest the home has taken, is answered "ask again" there, so its turn
   * goes on. Never a change, and never a call the crewmate started itself;
   * asked again, it answers only reads still open. Answered outside the
   * task's order of orders, so an order waiting on the turn never holds it.
   */
  "inf:session:answer-reads": {
    effect: "change",
    request: z.tuple([
      z.object({ task: placedTaskIdSchema, through: z.number().int().nonnegative() }),
    ]),
    response: z.object({
      answered: z
        .array(z.object({ tool: z.string(), waitedMs: z.number().int().nonnegative() }))
        .max(100),
    }),
  },
  /**
   * Lets go of the live client at an idle boundary; the next prompt
   * reattaches. `idle` lets go only while nothing of the conversation runs,
   * its client's own background work included, and `letGo` answers whether
   * no client runs for it now (`idle-let-go.md`).
   */
  "inf:session:detach": {
    effect: "change",
    request: ordered({ idle: z.literal(true).optional() }),
    response: z.object({ ok: z.literal(true), letGo: z.boolean().optional() }),
  },
  /** Ends the conversation for good; its stops run there first (`closeOrder`, docs/leftover-programs.md). */
  "inf:session:close": {
    effect: "change",
    request: ordered(closeOrder.request),
    response: closeOrder.response,
  },
  /**
   * Removes leftovers only, after the home checks age and live dependencies.
   * With `keep` (`kept-files-there.md`) it moves them into that computer's
   * kept-files folder instead, and `keptFiles` and `keptBytes` say what moved.
   */
  "inf:session:clean-files": {
    effect: "change",
    request: ordered({ keep: keptFilesKeepSchema.optional() }),
    response: z.object({
      removedFiles: z.array(z.string()),
      bytes: z.number().nonnegative(),
      keptFiles: z.array(z.string()).optional(),
      keptBytes: z.number().nonnegative().optional(),
    }),
  },
  /**
   * Removes only the task's provisioned temporary folder, after the
   * conversation is closed. Separate from the week-long leftover pass.
   * A pending answer is not final: the home asks again. With `keep`
   * (`kept-files-there.md`) the folder moves into that computer's
   * kept-files folder instead, answered as removed from the task's folder
   * with `kept`.
   */
  "inf:session:clean-temp": {
    effect: "change",
    request: ordered({ keep: keptFilesKeepSchema.optional() }),
    response: z.object({
      status: z.enum(["removed", "absent", "pending"]),
      bytes: z.number().nonnegative(),
      reason: z.string().min(1).max(300).optional(),
      kept: z.literal(true).optional(),
    }),
  },
  /**
   * Replaces the words from outside its conversation holds, once due, with
   * their kind's note (`outside-data-there.md`; docs/task-retention.md,
   * "Words from outside"): each kind's words read by its `until`, and the
   * results of the calls that fetched a kind's words before they were
   * fenced (`legacy`). `waiting` while it works; a conversation open there
   * is let go of and opened again from its files, and `state` is its own
   * after, unless `holdReopen` leaves the open to the home. `files` names what changed under its record's folder, by the
   * names `inf:session:copy` uses, for the home to copy whole.
   */
  "inf:session:delete-outside": {
    effect: "change",
    request: ordered({
      kinds: z
        .array(
          z.object({
            label: z.string().min(1).max(48),
            until: z.number(),
            note: z.string().min(1).max(200),
          }),
        )
        .min(1)
        .max(64),
      legacy: z
        .array(
          z.object({
            label: z.string().min(1).max(48),
            names: z.array(z.string().min(1).max(200)).max(1024),
          }),
        )
        .max(64),
      /** Files from outside due in the task's hand-over folder, by kept name, removed first. */
      files: z.array(z.string().regex(HANDOVER_FILE_NAME)).max(1024).optional(),
      /**
       * The conversation it lets go of is not opened again there; the
       * answer says `reopen`, and the home opens it (`reattach-only-open.md`).
       */
      holdReopen: z.boolean().optional(),
    }),
    response: z.object({
      status: z.enum(["changed", "unchanged", "waiting"]),
      files: z.array(z.string().min(1).max(1024)).max(1024),
      state: placedStateSchema.optional(),
      /** With `holdReopen`: the conversation was let go of, for the home to open again. */
      reopen: z.literal(true).optional(),
    }),
  },
  /**
   * Removes the task's folder there - its conversation's record, orders and
   * outbox - for a task the home no longer records there: only once the
   * conversation is closed for good and its working copy is gone. One
   * already removed answers the same.
   */
  "inf:session:remove": {
    effect: "change",
    request: ordered({}),
    response: doneSchema,
  },
  /**
   * The conversation's record, from where the home's copy of each file ends:
   * at most `PLACED_COPY_CHUNK_BYTES` per answer, `more` while there is more.
   */
  "inf:session:copy": {
    effect: "read",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        /** Refresh the app-owned record from a live client before reading (8.15 or later). */
        refresh: z.boolean().optional(),
        from: z
          .array(
            z.object({
              name: z.string().min(1).max(1024),
              offset: z.number().int().nonnegative(),
            }),
          )
          .max(SESSION_COPY_FROM_MAX),
      }),
    ]),
    response: z.object({
      files: z.array(
        z.object({
          name: z.string().min(1).max(1024),
          size: z.number().int().nonnegative(),
          offset: z.number().int().nonnegative(),
          /** The bytes from `offset`, base64. */
          data: z.string(),
        }),
      ),
      more: z.boolean(),
    }),
  },
  /**
   * Makes the task's working copy there: the project cloned there once,
   * then a working copy on the task's branch from where the project lives,
   * or one of a warm working copy that came back. One already there
   * answers where it is. With no project, it is one of the computer's own
   * local workspace, as a task with no project is here.
   */
  "inf:working-copy:prepare": {
    effect: "change",
    request: ordered({
      project: z
        .object({
          origin: z.string().min(1).max(4096),
          pushOrigin: z.string().min(1).max(4096).optional(),
        })
        .optional(),
      /** Use another task's local repository at this commit, without cloning or fetching. */
      base: workingCopyBaseSchema.optional(),
      /**
       * With no project: the commit of the home's default workspace the
       * working copy starts from, sent first (`inf:working-copy:seed`).
       */
      seed: commitSchema.optional(),
      /**
       * The task's branch as the home names it (docs/architecture.md, "A task's branch");
       * `fm/task-<task>` without one. The answer's `branch` is the one made.
       */
      branch: taskBranchSchema.optional(),
      /**
       * The branch new work starts from, when the project names one
       * (`working-branch-prepare.md`). An older computer never receives it.
       */
      workingBranch: z.string().min(1).max(250).optional(),
    }),
    response: z.union([
      z.object({ refused: z.literal("preparation-unknown") }),
      z.object({ refused: z.literal("preparation-failed"), message: z.string().max(2000) }),
      z.object({
        dir: z.string(),
        branch: z.string(),
        /** Acknowledges an exact base; the home refuses an older computer that ignores it. */
        headSha: commitSchema.optional(),
        cloned: z.boolean(),
        /** It cloned it with this computer's own sign-in where the project lives. */
        signedIn: z.boolean().optional(),
        /** How it got the working copy, absent when it was already there. */
        acquired: z
          .object({
            source: z.enum(["pool", "new"]),
            base: dispatchBaseSchema,
            ms: z.number().nonnegative(),
          })
          .optional(),
      }),
      /**
       * The host where the project lives refused the clone for want of this
       * computer's own sign-in (`forgeAuthRequired`): a typed refusal, so
       * the home holds the task for that sign-in and starts it by itself
       * once this computer reports one (docs/forge.md, "A computer's own
       * sign-in"). Nothing was made here for the task.
       */
      z.object({
        refused: z.literal("forge-sign-in"),
        host: z.string().min(1).max(253),
        /** The person's word for the host ("GitHub"). */
        name: z.string().min(1).max(64),
      }),
    ]),
  },
  /**
   * Sends the home's default workspace to a task with no project, so its
   * working copy there starts from the commit the home has and its work
   * merges back into it. The first ask names the commit alone: `have` when
   * this computer holds it, else `need` with the commits it holds that the
   * bundle may leave out. The bundle then crosses in pieces the way an
   * artifact does; `ready` once every byte is there and the commit is.
   */
  "inf:working-copy:seed": {
    effect: "change",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        sha: commitSchema,
        piece: z
          .object({
            size: z.number().int().positive(),
            sha256: z.string().regex(/^[0-9a-f]{64}$/),
            offset: z.number().int().nonnegative(),
            data: z.string(),
          })
          .optional(),
      }),
    ]),
    response: z.object({
      outcome: z.enum(["have", "need", "partial", "ready"]),
      /** With `need`: commits this computer already holds. */
      have: z.array(commitSchema).max(64).optional(),
    }),
  },
  /** Installs the working copy's dependencies there, as a new one's are here. */
  "inf:working-copy:install": {
    effect: "change",
    request: ordered({}),
    response: z.union([
      z.object({ outcome: z.literal("skipped") }),
      z.object({ outcome: z.enum(["offline", "online"]), ms: z.number().nonnegative() }),
      z.object({ outcome: z.literal("failed"), ms: z.number().nonnegative(), error: z.string() }),
    ]),
  },
  /** Reads a task's committed revision and complete changed-file list on this computer. */
  "inf:working-copy:revision": {
    effect: "read",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        headSha: commitSchema.optional(),
        /** The approved version a part started on (`built_on`), read from while the head builds on it. */
        builtOn: commitSchema.optional(),
        /** Recorded batch commits to consider as the starting point for the line count and the change reading. */
        batchBases: z.array(commitSchema).optional(),
        /**
         * The reading is compared with another: bring the default branch up
         * to date first when it may be stale. Absent, read as last fetched.
         */
        freshReading: z.boolean().optional(),
        /**
         * The project's working branch, which the review measures from in
         * place of the default branch (`working-branch-prepare.md`). An
         * older computer never receives it.
         */
        workingBranch: z.string().min(1).max(250).optional(),
      }),
    ]),
    response: z.object({
      headSha: commitSchema,
      /** The approved version the changed files were read from; absent when read from the default branch. */
      builtOn: commitSchema.optional(),
      /**
       * The branch read in place of the default branch the clone's `origin`
       * names, as a full ref: the project's working branch when the order
       * named one, or for a task that followed its project to a new address,
       * that address's default branch. Absent when read from `origin`'s
       * default branch, or from an older computer.
       */
      base: z.string().min(1).max(512).optional(),
      changedFiles: z.array(z.string()),
      /** Host-measured text lines at headSha; absent when unavailable or on an older computer. */
      changeLines: z
        .object({
          base: commitSchema,
          added: z.number().int().nonnegative(),
          deleted: z.number().int().nonnegative(),
          /** What the change does under `.infinitary/`; absent from an older computer. */
          projectFiles: z.array(projectFileChangeSchema).max(PROJECT_FILE_CHANGES_KEPT).optional(),
          /** What it does to each setting `settings.json` sets; absent from an older computer. */
          projectSettings: z
            .array(projectSettingChangeSchema)
            .max(PROJECT_FILE_SETTING_KEYS.length)
            .optional(),
        })
        .optional(),
      /**
       * The change reading at that commit (INF-148), measured from the
       * nearest of `batchBases` it builds on (INF-8988). Absent from a
       * computer on an older contract, whose versions the home reads where
       * they come home.
       */
      changeReading: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
      /**
       * The git tree id at that commit (INF-7520). Absent from a computer on
       * an older contract, which then carries no review or proof by files.
       */
      filesTree: z
        .string()
        .regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/)
        .optional(),
    }),
  },
  /** Whether the working copy holds edits or commits that never merged. */
  "inf:working-copy:status": {
    effect: "read",
    /**
     * `pushed`: the version where the project lives, which the answer's
     * `unpushed` is read against; absent asks nothing of it.
     */
    request: z.tuple([z.object({ task: placedTaskIdSchema, pushed: commitSchema.optional() })]),
    response: z.object({
      present: z.boolean(),
      dirty: z.boolean(),
      unlandedCommits: z.number().int().nonnegative(),
      /**
       * Where the project it was cloned from lives, as its clone there names
       * it; null for one of the computer's own local workspace. Absent from
       * a computer on an older contract, and when no working copy is there.
       */
      origin: z.string().max(4096).nullable().optional(),
      /** Its checkout; absent from a computer on an older contract, and when no copy is there. */
      checkedOut: checkedOutSchema.optional(),
      /**
       * The commits its checkout holds past `pushed`; absent when none are,
       * when `pushed` is not in the working copy or was not asked, and from
       * a computer on an older contract.
       */
      unpushed: unpushedSchema.optional(),
    }),
  },
  /**
   * Bundles one of the task's refs for the home, leaving out the commits it
   * says it has. `sha` is where the ref points, null when there is none;
   * with no `bundle` the home has that commit already.
   */
  "inf:working-copy:bundle": {
    effect: "change",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        ref: bundledRefSchema,
        have: z.array(commitSchema).max(64),
        /**
         * With ref `branch`, another branch of the working copy's repository
         * to bundle in place of the task's own (INF-2490): one the crewmate
         * checked out to deliver. Sent only to a computer that lists
         * `checked-out-branch`.
         */
        branch: z.string().min(1).max(255).optional(),
      }),
    ]),
    response: z.object({ sha: commitSchema.nullable(), bundle: bundleSchema.optional() }),
  },
  /** The bundle (or move pack) made last for that ref, from `offset`: at most `PLACED_COPY_CHUNK_BYTES`. */
  "inf:working-copy:read": {
    effect: "read",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        ref: readableRefSchema,
        offset: z.number().int().nonnegative(),
      }),
    ]),
    response: z.object({
      size: z.number().int().nonnegative(),
      offset: z.number().int().nonnegative(),
      /** The bytes from `offset`, base64. */
      data: z.string(),
    }),
  },
  /**
   * The task closed at home: what its working copy holds that never merged
   * is saved there as one commit on its kept ref, once, and answered the
   * same when asked again. Null when nothing is unmerged.
   */
  "inf:working-copy:keep": {
    effect: "change",
    request: ordered({}),
    response: z.object({ kept: keptWorkSchema.nullable() }),
  },
  /**
   * Deletes the task's working copy there, once its kept work is at home:
   * `kept` names the commit the home holds, and must be the one the keep
   * answered; with null, nothing may be unmerged.
   */
  "inf:working-copy:retire": {
    effect: "change",
    request: ordered({ kept: commitSchema.nullable() }),
    response: doneSchema,
  },
  /**
   * One piece of an artifact the home downloaded for the task's crewmate,
   * written at `offset` into the working copy's
   * `.infinitary-artifacts/run-<runId>/artifact-<artifactId>.zip` (a computer
   * before 8.4: `.firstmate-artifacts/`) once every
   * piece is there and its digest matches; never over a file already there.
   */
  "inf:working-copy:artifact": {
    effect: "change",
    request: z.tuple([
      z.object({
        task: placedTaskIdSchema,
        runId: z.number().int().positive(),
        artifactId: z.number().int().positive(),
        /** A selection of the artifact's files, named by its SHA-256's start. */
        part: z
          .string()
          .regex(/^[0-9a-f]{12}$/)
          .optional(),
        size: z.number().int().nonnegative(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        offset: z.number().int().nonnegative(),
        data: z.string(),
      }),
    ]),
    /** `exists` when a file was there already, which it never writes over. */
    response: z.object({ outcome: z.enum(["partial", "written", "exists"]) }),
  },
  /**
   * Packs the task's work to move it to another computer
   * (docs/helper.md, "Moving a started task"): its conversation must be idle
   * and is let go first, never closed, so the task can run here again if the
   * move does not finish. The pack - what is staged and not, untracked
   * files and the task's own folders - waits in `bundles/` for `read` with
   * `move`, and its branch's commits for `bundle` with `branch`.
   */
  "inf:working-copy:move-out": {
    effect: "change",
    request: ordered({
      /** Ignored files in the working copy that move too (`ComputerMove.keep`). */
      keep: z.array(z.string().min(1).max(4096)).max(256).optional(),
    }),
    response: z.object({ head: commitSchema, branch: z.string().min(1), pack: bundleSchema }),
  },
  /**
   * Makes the working copy of a task that moves here: asked
   * first with neither file, it answers the commits it holds that a bundle
   * may leave out (`need`); then, with the task's branch as a source file
   * (none when every commit is here) and its pack, it fetches the branch,
   * makes the working copy at `head` and unpacks the work, checked against
   * what left (`ready`). Asked again once ready, it answers the same.
   */
  "inf:working-copy:move-in": {
    effect: "change",
    request: ordered({
      /**
       * Where the project lives, to clone it from; or, for a project the
       * home keeps on itself or clones from a folder, its id, whose commits
       * come in the bundle alone, with the home's own branch and the commit
       * the task's branch left it at, which the repository there starts on.
       */
      project: z
        .union([
          z.object({
            origin: z.string().min(1).max(4096),
            pushOrigin: z.string().min(1).max(4096).optional(),
          }),
          z.object({
            local: z.string().min(1).max(64),
            base: z.object({ branch: z.string().min(1).max(255), sha: commitSchema }),
          }),
        ])
        .optional(),
      /** A task with no project: the home's workspace commit it sent first. */
      seed: commitSchema.optional(),
      head: commitSchema,
      bundle: sourceFileSchema.optional(),
      pack: sourceFileSchema.optional(),
      /** The task's branch as the home names it, as `inf:working-copy:prepare` takes it. */
      branch: taskBranchSchema.optional(),
    }),
    response: z.discriminatedUnion("outcome", [
      z.object({ outcome: z.literal("need"), have: z.array(commitSchema).max(64) }),
      z.object({ outcome: z.literal("ready"), dir: z.string(), branch: z.string() }),
    ]),
  },
} as const satisfies Record<
  `inf:session:${string}` | `inf:working-copy:${string}` | typeof PLACEMENT_FACTS_ORDER,
  { effect: "read" | "change"; request: z.ZodType; response: z.ZodType }
>;

export type WorkOrderChannel = keyof typeof workOrders;
export type WorkOrderRequest<C extends WorkOrderChannel> = z.infer<
  (typeof workOrders)[C]["request"]
>;
export type WorkOrderResponse<C extends WorkOrderChannel> = z.infer<
  (typeof workOrders)[C]["response"]
>;
export const WORK_ORDER_CHANNELS = Object.keys(workOrders) as WorkOrderChannel[];

export function isWorkOrderChannel(channel: string): channel is WorkOrderChannel {
  return Object.hasOwn(workOrders, channel);
}
