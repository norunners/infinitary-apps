import { z } from "zod";
import { machineLoginOutcomeSchema } from "./accounts";
import { sentLineFields } from "./attachments";
import { CUT_OFF_CLASSES } from "./authFailure";
import { deviceAbilitySchema } from "./deviceAbilities";
import { deviceKindSchema, foundToolsSchema } from "./devices";
import { emoteWords, FIRSTMATE_EMOTES } from "./emotes";
import { saidSchema } from "./i18n/said";
import { lastTurnEligibilitySchema } from "./lastTurn";
import { slotSchema } from "./modelSlots";
import {
  remoteLoginCopySchema,
  remoteLoginDoingSchema,
  remoteLoginStageSchema,
} from "./remoteLogin";
import { repoDeliverySchema, repoSetupKindSchema } from "./repos";
import { rigorSchema } from "./rigor";
import { throughSchema } from "./through";
import { workPostureSchema } from "./workPosture";

/**
 * The normalized crewmate event union. Pi's raw events never cross IPC
 * (docs/architecture.md section 4): the main process narrows them to this
 * schema first, defensively (`unknown` in, narrow out).
 */

/**
 * Where a turn's `cost` came from (docs/usage.md): `listed-prices` is the
 * model's own per-category rates as the session priced the turn, `claude`
 * is Claude's estimate for the turn, `reported` is the cost the provider's
 * reply stated for the call. A cost the session could not price is absent,
 * never zero.
 */
export const usageCostSourceSchema = z.enum(["listed-prices", "claude", "reported"]);
export type UsageCostSource = z.infer<typeof usageCostSourceSchema>;

const usageCountsSchema = z.object({
  input: z.number().optional(),
  output: z.number().optional(),
  cacheRead: z.number().optional(),
  cacheWrite: z.number().optional(),
  /** Reported thinking tokens, already included in output; never add to totals. */
  reasoning: z.number().optional(),
  cost: z.number().optional(),
  /** The estimate by token category, where the session priced each one apart. */
  costParts: z
    .object({
      input: z.number().optional(),
      output: z.number().optional(),
      cacheRead: z.number().optional(),
      cacheWrite: z.number().optional(),
    })
    .optional(),
  costSource: usageCostSourceSchema.optional(),
});

/**
 * What one Pi model request was (docs/usage.md, "What a request was"): a
 * conversation `turn`, a `summary` of the conversation, or a `warm` that
 * only keeps the provider's prompt cache alive.
 */
export const USAGE_REQUEST_KINDS = ["turn", "summary", "warm"] as const;
export type UsageRequestKind = (typeof USAGE_REQUEST_KINDS)[number];

/** The token counts whose presence a request's provider reply settles. */
export const USAGE_MEASURED_COUNTS = ["input", "output", "cacheRead", "cacheWrite"] as const;
/**
 * The counts the provider's reply itself reported for this request, where
 * its counts were read; absent when nothing read them. The usage counts keep
 * the figures Settings reads, so a count left out of this list is one the
 * provider never measured, whatever zero the counts hold.
 */
const usageMeasuredSchema = z.array(z.enum(USAGE_MEASURED_COUNTS)).optional();

const usageRequestSchema = z.union([
  z
    .object({
      kind: z.literal("turn"),
      measured: usageMeasuredSchema,
      /** Milliseconds from the end of the conversation's previous request to this one's start. */
      pauseMs: z.number().optional(),
      /**
       * A turn that read its conversation again after a pause: the pause was
       * longer than the cache lifetime and the cache served under half its
       * prompt. Absent when the counts or the lifetime cannot tell.
       */
      reread: z.boolean().optional(),
      /**
       * Neither the model's catalog nor the app's own measurement gives a cache
       * lifetime, so the re-read was judged against
       * an assumed five minutes (`UNLISTED_CACHE_LIFETIME_MS`): a possible re-read.
       */
      assumedLifetime: z.literal(true).optional(),
      /** An attempt the provider failed and Pi retried; the wake stays with the retry. */
      dropped: z.literal(true).optional(),
    })
    // Observe reads a re-read's pause; a re-read without one is not a re-read.
    .refine((turn) => turn.reread === undefined || turn.pauseMs !== undefined, {
      message: "a re-read names its pause",
    })
    .refine((turn) => turn.assumedLifetime === undefined || turn.reread !== undefined, {
      message: "an assumed lifetime judges a re-read",
    }),
  z.object({ kind: z.enum(["summary", "warm"]), measured: usageMeasuredSchema }),
]);
export type UsageRequest = z.infer<typeof usageRequestSchema>;

/**
 * How long the prompt cache a conversation's newest write keeps lives, as
 * the provider's reply split what it wrote (Claude's `usage.cache_creation`):
 * `1h` when the newest request that wrote wrote only the one-hour lifetime,
 * `5m` when it wrote any five-minute share. The Claude client asks for the
 * hour only on a subscription within its plan's usage (docs/claude-client.md,
 * "The prompt cache's lifetime").
 */
export const CACHE_LIFETIMES = ["1h", "5m"] as const;
export type CacheLifetime = (typeof CACHE_LIFETIMES)[number];

export const usageSchema = usageCountsSchema.extend({
  /** Set by the Pi session for each of its requests; Claude's usage leaves it out. */
  request: usageRequestSchema.optional(),
  /**
   * The lifetime of the conversation's newest cache write as of this
   * reading's newest main request (`CACHE_LIFETIMES`), where the session
   * read the split; absent when nothing said it. Claude's usage sets it.
   */
  cacheLifetime: z.enum(CACHE_LIFETIMES).optional(),
  /**
   * Each model that served the turn, with its own share, when the session
   * names them (Claude does: a turn can call several). The counts above are
   * their sum.
   */
  models: z.array(usageCountsSchema.extend({ model: z.string().min(1) })).optional(),
  /**
   * Each model request's own counts, when one event carries several (a
   * summary Pi made in two calls). The counts above stay Pi's combined
   * result, one record as Settings counts it; Observe counts each request.
   */
  requests: z.array(usageCountsSchema.extend({ measured: usageMeasuredSchema })).optional(),
  /**
   * The counts the provider measured for a record with no request kind: a
   * failed request it measured nothing for keeps its record, measuring none.
   */
  measured: usageMeasuredSchema,
});
export type FmUsage = z.infer<typeof usageSchema>;
/**
 * Requests no accounting reader ever had a record for (one that went through
 * with no usage at all, or a summary's calls when Pi gave no combined result),
 * with what the request was. Observe counts them; they ride beside `usage`,
 * never in it, so a home that does not know them records nothing.
 */
const observedSchema = usageSchema.optional();
export type FmModelUsage = NonNullable<FmUsage["models"]>[number];

export const cutOffSchema = z.object({
  class: z.enum(CUT_OFF_CLASSES),
  resetsAt: z.number().optional(),
  /** The model a refusal for usage credits held, where the plan's allowance did not (`docs/quota.md`, "A hold on one model"). */
  model: z.string().min(1).optional(),
});

/**
 * The progress a transport shows as a tool the model never called: context
 * compaction and a provider retry. They ride tool_start / tool_end so the
 * shell can show progress, and are never one of the model's tool calls.
 */
export const PROGRESS_TOOL_NAMES = ["compact_context", "retry"] as const;

export function isProgressTool(toolName: string): boolean {
  return (PROGRESS_TOOL_NAMES as readonly string[]).includes(toolName);
}

/**
 * What a failed turn says when its backend gave no words of its own. One
 * wording, so a replayed failure reads exactly as a live one.
 */
export const UNSTATED_TURN_ERROR = "The provider returned an error.";

export const taskStatusSchema = z.enum(["completed", "cancelled", "failed"]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

/**
 * A run of feed lines that are one line (`feedRunOf`): the run's first event
 * writes its line, and each later event of the same run rewrites that line in
 * place - its words and time - while it is still Activity's newest; once any
 * other line enters Activity, the run's next event writes a new line.
 * `withdrawn` takes the line away.
 */
export const feedRunSchema = z.object({ id: z.string(), withdrawn: z.boolean().optional() });

export const turnFailedSchema = z.object({
  type: z.literal("turn_failed"),
  taskId: z.string(),
  error: z.string(),
  /**
   * The typed cut-off behind the failure, when the backend reported one
   * in its own fields (docs/quota.md "Typed cut-offs"). Absent on an
   * ordinary failure, and on every failure from a backend that reports
   * prose only.
   */
  cutOff: cutOffSchema.optional(),
  /** The backend exhausted its own context-length recovery. */
  contextOverflow: z.literal(true).optional(),
  /**
   * The model refused the conversation (the API's `stop_reason`
   * `refusal`), with the provider's category when it named one. Absent
   * from a backend that reports prose only, and on an older side.
   */
  refused: z.object({ category: z.string().optional() }).optional(),
  /**
   * A Claude Code policy left the client in neither permission bypass nor
   * auto mode, so a crewmate's commands and edits would each wait for a yes
   * nobody can give: the turn stopped before its work (docs/claude-client.md, "A
   * policy that turns bypass off"). Absent on an older side.
   */
  bypassWithheld: z.literal(true).optional(),
  /**
   * The computer that ran the turn stopped or crashed before it ended, as
   * the home's own quit cuts one: no provider failed it, so its messages go
   * again with their attempt given back (`InboxStore.releaseCut`). Set by
   * the home on a conversation held on another computer (`cut-turn.md`).
   */
  cut: z.literal(true).optional(),
  /**
   * Beside `cut`: the computer stopped without its stop, a crash, a kill or
   * a power loss, rather than a stop, quit or update (`unexpected-end.md`).
   * Two in a row while one lane's turn runs hold that lane
   * (`InboxStore.releaseCut`).
   */
  unexpected: z.literal(true).optional(),
  /**
   * The Firstmate's seat paused on this cut-off: its pause line and card
   * speak for the failure. Absent when the cut-off paused nothing (a
   * spent allowance with no known reset), which is an ordinary failure.
   */
  paused: z.boolean().optional(),
  crewmate: z.string().optional(),
  title: z.string().optional(),
});

export const fmEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("task_started"),
    taskId: z.string(),
    title: z.string(),
    machineId: z.string(),
    crewmate: z.string(),
  }),
  z.object({ type: z.literal("assistant_delta"), taskId: z.string(), text: z.string() }),
  z.object({ type: z.literal("thinking_delta"), taskId: z.string(), text: z.string() }),
  z.object({
    type: z.literal("tool_start"),
    taskId: z.string(),
    callId: z.string(),
    toolName: z.string(),
  }),
  z.object({
    type: z.literal("tool_end"),
    taskId: z.string(),
    callId: z.string(),
    toolName: z.string(),
    isError: z.boolean(),
    /** Usage reported by model-powered tool work, separate from a conversational turn. */
    usage: usageSchema.optional(),
    observed: observedSchema,
  }),
  z.object({
    type: z.literal("turn_end"),
    taskId: z.string(),
    usage: usageSchema.optional(),
    observed: observedSchema,
  }),
  /**
   * A turn that ended in a provider error (Pi resolves these instead of
   * throwing, so without this event the failure would be invisible). The
   * supervisor enriches crewmate ones with the crewmate name and task title.
   */
  turnFailedSchema,
  z.object({
    type: z.literal("task_finished"),
    taskId: z.string(),
    status: taskStatusSchema,
    error: z.string().optional(),
    title: z.string().optional(),
  }),
  z.object({
    type: z.literal("task_report"),
    taskId: z.string(),
    title: z.string(),
    crewmate: z.string(),
    /** First sentence of the report, capped, for the feed line. */
    summary: z.string().optional(),
  }),
  /** A finished task's branch was merged locally (Q5, forge-agnostic). */
  z.object({
    type: z.literal("task_landed"),
    taskId: z.string(),
    title: z.string(),
    mode: z.enum(["fast-forward", "merge"]),
  }),
  z.object({ type: z.literal("auth_reconnect_required"), providerId: z.string() }),
  /** The fleet changed (agent-operated); display surfaces refresh on these. */
  z.object({
    type: z.literal("repo_setup"),
    actor: z.enum(["captain", "firstmate"]).optional(),
    repoId: z.string(),
    name: z.string(),
    path: z.string(),
    kind: repoSetupKindSchema,
    /** The project it joined, by name, when that project holds another repository (INF-4220). */
    project: z.string().optional(),
  }),
  z.object({
    type: z.literal("repo_configured"),
    /** Exact name, folder or approved address change, when one changed. */
    description: z.string().optional(),
    /**
     * The line as a fact, worded where it is shown, when the app itself
     * started or ended the project's no-checks record; `description` is its
     * English (docs/i18n.md, "Saved facts").
     */
    said: saidSchema.optional(),
    actor: z.enum(["captain", "firstmate"]).optional(),
    /** The panel the captain changed it in, by its title (docs/ui-plugins.md, "Changing settings"). */
    panel: z.string().optional(),
    repoId: z.string(),
    name: z.string(),
    delivery: repoDeliverySchema,
    autonomy: z.boolean(),
    /** The standing rigor the repository now declares; null = derived (phase 3). */
    rigor: rigorSchema.nullable(),
  }),
  z.object({
    type: z.literal("repo_unregistered"),
    actor: z.enum(["captain", "firstmate"]).optional(),
    repoId: z.string(),
    name: z.string(),
  }),
  /**
   * A project's batch changed (docs/forge.md, "Batches of your own"): the
   * changes in line, the open batch or its hold; or the default branch moved
   * past a settings change waiting for Apply (docs/project-files.md,
   * "Settings"), so the commit Apply takes moved. Settings reads the project
   * again; no feed line.
   */
  z.object({
    type: z.literal("repo_batch"),
    repoId: z.string(),
  }),
  /**
   * A project's open batch's checks reading or waiting-line practice snapshot
   * read differently, or went with the batch (docs/forge.md, "The Batches panel"):
   * the Batches panel reads it again; no feed line. Both readings are kept in
   * memory, never on the record.
   */
  z.object({
    type: z.literal("batch_checks"),
    repoId: z.string(),
  }),
  /**
   * Which runbooks are on may have changed: a switch, a copy, an added or
   * removed runbook, or a built-in turned back on for an offer in use
   * (docs/runbooks.md, "Panels"). A window reads the runbooks again for the
   * panels a built-in runbook shows; no feed line.
   */
  z.object({
    type: z.literal("runbooks_changed"),
  }),
  /**
   * A project's Runs on changed (docs/helper.md, "Runs on"): where its next
   * task starts, a computer that runs work by its id or null for this Mac.
   * `text` is the whole feed line, in the design skill's words.
   */
  z.object({
    type: z.literal("repo_runs_on"),
    actor: z.enum(["captain", "firstmate"]).optional(),
    /** The panel the captain changed it in, by its title (docs/ui-plugins.md, "Changing settings"). */
    panel: z.string().optional(),
    repoId: z.string(),
    name: z.string(),
    runsOn: z.string().nullable(),
    text: z.string(),
    /** The line as a fact, worded where it is shown; `text` is its English (docs/i18n.md, "Saved facts"). */
    said: saidSchema.optional(),
  }),
  /**
   * A device used its link and is on the home's list (docs/devices.md).
   * `name` is the device's own words, drawn as text; nothing of the link
   * rides it. A computer that runs work adds the macOS user it runs as,
   * whether it is another user on this Mac, and what it said it has there.
   * `again`: a device already on the list used the link to find this Mac
   * where it is now, and stays as it was (docs/devices.md, "Finding the
   * home again").
   */
  z.object({
    type: z.literal("device_joined"),
    deviceId: z.string(),
    name: z.string(),
    kind: deviceKindSchema,
    user: z.string().optional(),
    onThisMac: z.boolean().optional(),
    found: foundToolsSchema.optional(),
    again: z.boolean().optional(),
    /** Where it reached this computer, when the socket says. */
    reachedOn: z.enum(["local", "private"]).optional(),
    /**
     * The one switch a computer with both parts joined with alone, when its
     * link's add form turned the other off (docs/devices.md, "Choosing what
     * it can do").
     */
    can: deviceAbilitySchema.optional(),
  }),
  /**
   * A step of adding a Mac by its address, updating Firstmate there, or
   * removing what Firstmate set up there, over Remote Login (docs/devices.md,
   * "Adding a computer by its address"). `text` is the whole feed line, in the
   * design skill's words; a refusal is two of them, each `warn`. `stage`
   * and `deviceId` are typed facts Settings -> Devices follows; nothing of a
   * link rides it.
   */
  z.object({
    type: z.literal("device_setup"),
    address: z.string(),
    doing: remoteLoginDoingSchema,
    stage: remoteLoginStageSchema,
    /** The other Mac's own name, once the home heard it. */
    name: z.string().optional(),
    deviceId: z.string().optional(),
    text: z.string(),
    tone: z.enum(["info", "warn"]),
    /** How far the copy of Firstmate has gone there, while it is set up or found again. */
    copy: remoteLoginCopySchema.optional(),
    /**
     * The run of lines this one belongs to (`feedRunSchema`): each later
     * count of the copy sent so far rewrites the line before it.
     */
    run: feedRunSchema.optional(),
  }),
  /**
   * A change in this Mac's own SSH connection to a computer it added by its
   * address, said once (docs/devices.md, "Through the home's SSH"): it
   * stopped trying until Try again, came back after that, the work there
   * could not start, or this Mac gave up removing what it set up on one it
   * removed. Nothing secret rides it.
   */
  z.object({
    type: z.literal("device_connection"),
    deviceId: z.string(),
    name: z.string(),
    state: z.enum(["stopped", "connected", "not-started", "gave-up"]),
    text: z.string(),
    tone: z.enum(["info", "warn"]),
  }),
  /**
   * One step of updating Firstmate on a computer that runs work over the
   * connection (docs/devices.md, "Updating over the connection"): what the
   * feed says, and each refusal's two `warn` lines. Nothing secret rides it.
   */
  z.object({
    type: z.literal("device_update"),
    deviceId: z.string(),
    name: z.string(),
    stage: z.enum(["updating", "done", "refused"]),
    text: z.string(),
    tone: z.enum(["info", "warn"]),
    /** The line as a saved fact, worded in each reader's language (docs/i18n.md, "Saved facts"); `text` is its English. */
    said: saidSchema.optional(),
    /**
     * How far Firstmate has gone there (docs/devices.md, "Downloading over
     * the connection"): its download's count, this computer's send's, or
     * starting it again.
     */
    copy: remoteLoginCopySchema.optional(),
    /** The run of lines this one belongs to (`feedRunSchema`): each later count rewrites the line before it. */
    run: feedRunSchema.optional(),
  }),
  /**
   * A device's person chose Leave on it, and it is off the home's list
   * (docs/devices.md, "Leave"). `name` is the device's own words.
   */
  z.object({
    type: z.literal("device_left"),
    deviceId: z.string(),
    name: z.string(),
    kind: deviceKindSchema,
  }),
  /**
   * The captain turned one of a computer's switches (docs/devices.md, "What a
   * computer can do"): Can control your first mate or Can take work.
   * `changedOn` names the computer whose window turned it, when that is not
   * the first mate's own.
   */
  z.object({
    type: z.literal("device_ability"),
    deviceId: z.string(),
    name: z.string(),
    ability: deviceAbilitySchema,
    on: z.boolean(),
    changedOn: z.string().optional(),
  }),
  /**
   * A paired computer out of reach when Infinitary was reset came back and
   * heard it was removed, or stayed out of reach for the 30 days the reset
   * waits (docs/reset.md, "Computers out of reach"). `name` is how the old
   * first mate's list named it.
   */
  z.object({
    type: z.literal("device_reset_removal"),
    deviceId: z.string(),
    name: z.string(),
    outcome: z.enum(["removed", "stayed"]),
  }),
  /**
   * A computer that runs work signed in to one of its own subscriptions
   * (docs/helper.md, "Its own sign-ins"). `who` is how the home names it -
   * its own name, or the macOS user it runs as here - and `provider` the
   * subscription's name; nothing the captain typed rides it.
   */
  z.object({
    type: z.literal("device_signed_in"),
    deviceId: z.string(),
    who: z.string(),
    provider: z.string(),
  }),
  /**
   * The captain signed a computer that runs work out of one of its own
   * subscriptions (Disconnect). For Claude, `login` is what became of that
   * computer's own Claude login: signed out when Firstmate made it there
   * from a pasted code, kept when it did not; absent when the computer did
   * not say.
   */
  z.object({
    type: z.literal("device_signed_out"),
    deviceId: z.string(),
    who: z.string(),
    provider: z.string(),
    login: machineLoginOutcomeSchema.optional(),
  }),
  /**
   * A short FYI line from the Firstmate agent for the activity feed. One
   * that names its task is a row on that task's record, which the feed
   * reads back (docs/task-record.md, "What Activity holds"), so it never
   * reaches a client as itself.
   */
  z.object({
    type: z.literal("firstmate_note"),
    text: z.string(),
    taskId: z.string().optional(),
    /** A task-less host notice may carry a physical warning; older views still receive its text. */
    tone: z.enum(["info", "warn"]).optional(),
    /** The note as a fact, worded where it is shown; `text` is its English (docs/i18n.md, "Saved facts"). */
    said: saidSchema.optional(),
  }),
  /**
   * A character reaction, drained by the character renderer: one the
   * Firstmate wrote as an emote mark in its words, or a reply emote the host
   * fired for a captain turn's steer (nod), note (tuck) or personalize
   * (tick). A mark carries no words; `text` is only on a reply the host
   * fired, the app's own words (`AUTOMATIC_EMOTE_WORDS`) already clean by
   * the shared rule (`emoteWords`), marked `automatic`. The
   * window shows them only as the turn's reply line, which the core chooses
   * and sends as `firstmate_reply`.
   */
  z.object({
    type: z.literal("firstmate_emote"),
    emote: z.enum(FIRSTMATE_EMOTES),
    text: z
      .string()
      .refine((text) => {
        const words = emoteWords(text);
        return words.kind === "words" && words.text === text;
      }, "emote words must be clean and at most EMOTE_WORDS_MAX characters")
      .optional(),
    automatic: z.literal(true).optional(),
  }),
  /**
   * A durable note was written (create/revise/retire/restore). The text is
   * the feed body after "noted - "; the word memory never reaches the UI.
   */
  z.object({ type: z.literal("memory_noted"), text: z.string() }),
  /**
   * The Firstmate applied a preference on the captain's word (talk-to-
   * personalize Step 1: theme, a panel's rail or visibility, a surface
   * removed). One feed line, never a card; the
   * text is the whole line. Catalog actions stamp their actor; older events
   * without one retain the Firstmate personalization wording.
   */
  z.object({
    type: z.literal("personalized"),
    text: z.string(),
    actor: z.enum(["captain", "firstmate"]).optional(),
    /** The panel the captain changed it in, by its title (docs/ui-plugins.md, "Changing settings"). */
    panel: z.string().optional(),
    /**
     * The whole line as a fact, its lead included (`doneSaid` on the
     * action), worded where it is shown (docs/i18n.md, "Saved facts");
     * `text` stays the action's English words without the lead.
     */
    said: saidSchema.optional(),
    /**
     * The captain's settled run this line belongs to (docs/orchestrator-contract.md,
     * "Settled runs"): a later step of the same run rewrites the run's line
     * in place while it is still Activity's newest, and `withdrawn` takes
     * the line away because the run came back where it started.
     */
    run: feedRunSchema.optional(),
  }),
  /**
   * A closed card was brought forward as a read-only past card (FI3-579
   * piece 4, `inf:cards:show-past`). The shell opens its held entry; nothing
   * is stored and no card is raised.
   */
  z.object({ type: z.literal("past_card_shown"), cardId: z.string() }),
  /**
   * A card still on the stack was brought to its front (What's new,
   * `inf:release-notes:show`). The shell shows it; nothing is stored.
   */
  z.object({ type: z.literal("open_card_shown"), cardId: z.string() }),
  /**
   * The first mate opened a task's record in the captain's window
   * (`show-task`, `inf:tasks:show`). The shell opens it; nothing is stored.
   * A window from before ignores a type it does not know.
   */
  z.object({ type: z.literal("task_record_shown"), taskId: z.string() }),
  /**
   * The first mate opened Settings in the captain's window on a section and
   * what it shows (`show-settings`, `inf:settings:show`), as a panel's
   * `point.openSettings` does. Nothing is stored.
   */
  z.object({
    type: z.literal("settings_shown"),
    section: z.string(),
    item: z.string().optional(),
  }),
  /**
   * A task's own browser changed for the captain (docs/task-browser.md, "The
   * view"): it opened, moved, acted or stopped. Per-task invalidation for
   * `tasks.detail`, which carries its fact; nothing is stored or shown.
   */
  z.object({ type: z.literal("task_browser"), taskId: z.string() }),
  /**
   * A write changed knowledge (docs/knowledge.md, "The browser"), or the
   * purge cleared it. Invalidation for the browser's reads; nothing is
   * stored or shown, and only an alpha or development build sends it.
   */
  z.object({ type: z.literal("knowledge_changed") }),
  /** The captain submitted a home-input turn (text and/or images). */
  z.object({
    type: z.literal("user_turn"),
    text: z.string(),
    /** Sent from the captain's own command, `infinitary-axi`, not the window. */
    through: throughSchema.optional(),
    /** The message's id, which a take back names (src/shared/lastTurn.ts). Absent from an older core. */
    askId: z.string().optional(),
    /** When the core accepted the message, in ms since the epoch. Absent from an older core. */
    sentAt: z.number().optional(),
    /**
     * The text files it sent and the captain's own words, as the last turn
     * reads them back (`LastTurn`'s `files` and `words`); `text` names the
     * files for a view that draws no row. Absent from an older core.
     */
    ...sentLineFields,
  }),
  /**
   * The Firstmate's reply line to the captain's last message, sent as the
   * turn that read it ends and before its busy signal falls (src/shared/
   * lastTurn.ts, docs/composer.md "The last turn"); the same line is kept
   * beside the message for the next launch.
   */
  z.object({
    type: z.literal("firstmate_reply"),
    text: z.string(),
    problem: z.boolean().optional(),
    /** Typed completion: absent is unknown, and the line stays. */
    eligibility: lastTurnEligibilitySchema.optional(),
    /** The closing words as written, when they differ from `text` (src/shared/lastTurn.ts). */
    words: z.string().optional(),
    /** Taken back before any turn read it (src/shared/lastTurn.ts). */
    withdrawn: z.literal(true).optional(),
    /**
     * The message the line stands beside: the newest, or one the captain
     * took back, whose undo the turn did or no turn read (docs/task-capture.md,
     * "Taking back a message"). Absent from an older core, and the line is the newest's.
     */
    askId: z.string().optional(),
  }),
  /**
   * The Firstmate's words so far in the running model request of the turn
   * that read the captain's newest message, emote marks taken out, each
   * time more arrive (docs/composer.md "The last turn"). `text` is the
   * whole of them, so a view that missed one draws the next whole. The
   * reply line (`firstmate_reply`) replaces them when the turn ends; a view
   * draws them only beside the message `askId` names, and never keeps them.
   */
  z.object({
    type: z.literal("firstmate_writing"),
    askId: z.string(),
    text: z.string(),
  }),
  /**
   * A task record changed (task-system P3): per-task invalidation for
   * `tasks.detail`. `seq` is the board sequence the change committed
   * under, the same one the next board push carries (`inf:tasks` first and
   * after rows vanish, `inf:tasks:delta` otherwise). Emitted after
   * the commit, never from memory.
   */
  z.object({
    type: z.literal("task_changed"),
    taskId: z.string(),
    key: z.string(),
    kind: z.enum(["work", "question", "decision", "operation"]),
    status: z.enum(["open", "active", "done", "dropped"]),
    /**
     * The status the record carried before this change, as the emitter
     * last saw it; null for a row it had not seen. A status transition is
     * `from !== status` - the one thing a reaction (the character's emote,
     * P5) may key on, so a later write on a closed row never re-fires it.
     */
    from: z.enum(["open", "active", "done", "dropped"]).nullable(),
    activity: z.enum(["starting", "running", "idle", "interrupted"]).nullable(),
    workPosture: workPostureSchema.optional(),
    /**
     * A work task's served slot as the board reads it (`TaskView.tier`),
     * so the crew orbit can paint the crewmate's solid; null when it never
     * routed. Absent on a non-work row.
     */
    tier: slotSchema.nullable().optional(),
    /** Builder id only for a host-commissioned review; null on other work. */
    reviewOf: z.string().nullable().optional(),
    /** Actual task placement, not the project's current Runs on. */
    executionDeviceId: z.string().nullable().optional(),
    /**
     * A work task's project, so the crew stage grouped by project seats a
     * starting crewmate before the board, pushed later, names it. Absent from
     * an older core, and on a non-work row.
     */
    projectId: z.string().optional(),
    closedReason: z
      .enum([
        "landed",
        "merged",
        "released",
        "answered",
        "settled",
        "finished",
        "cancelled",
        "discarded",
        "failed",
        "superseded",
      ])
      .nullable(),
    seq: z.number(),
  }),
  /**
   * A timeline event landed on a task (task-system P3): the feed's source.
   * `text` is the feed-ready line the core authored from the event and its
   * record (src/core/tasks/taskFeed.ts), `feed` whether it belongs in the
   * global feed (a crewmate's own progress notes do not).
   */
  z.object({
    type: z.literal("task_event"),
    taskId: z.string(),
    key: z.string(),
    kind: z.string(),
    text: z.string(),
    at: z.number(),
    feed: z.boolean(),
    /**
     * Something sent reached the crewmate: words entered its turn, its turn
     * was stopped, its task closed under it or was edited (INF-759). The
     * center draws one spark out to it then. An announcement of its own,
     * never on a recorded event: `kind` is `reached`, `text` is empty and
     * `feed` false. Absent on every timeline event.
     */
    reached: z.literal(true).optional(),
    /** A feed line's fact, worded where it is shown; `text` is its English (docs/i18n.md, "Saved facts"). */
    said: saidSchema.optional(),
  }),
  /**
   * The Firstmate agent's own busy state (drives the thinking phase), and
   * whether it is shortening its conversation now (the character's cinch);
   * absent means not.
   */
  z.object({
    type: z.literal("firstmate_state"),
    busy: z.boolean(),
    folding: z.boolean().optional(),
  }),
  /** Live crew strip counts: runtimes plus queued work. */
  z.object({
    type: z.literal("crew_counts"),
    working: z.number(),
    idle: z.number(),
    queued: z.number(),
  }),
]);
export type FmEvent = z.infer<typeof fmEventSchema>;

/**
 * A streamed piece of a reply or of its thinking, or a tool's start or end
 * that reports no usage: what is happening in a turn now, which a view reads
 * again whole on its next event and never needs replayed. The connection
 * keeps these out of its numbering and sends them only to views that use
 * them (docs/connection.md, "Live pushes"). A
 * tool's end with usage, or with requests Observe alone records
 * (`observed`), stays numbered, since the usage reads follow it.
 */
export function isStreamedEvent(
  event: Pick<FmEvent, "type"> & { usage?: unknown; observed?: unknown },
): boolean {
  switch (event.type) {
    case "assistant_delta":
    case "thinking_delta":
    case "tool_start":
    case "firstmate_writing":
      return true;
    case "tool_end":
      return event.usage === undefined && event.observed === undefined;
    default:
      return false;
  }
}

export const crewCountsSchema = z.object({
  working: z.number(),
  idle: z.number(),
  queued: z.number(),
});
export type CrewCounts = z.infer<typeof crewCountsSchema>;

/**
 * The events that point the captain's window at a place (`show-task`,
 * `show-settings`): each moves the window once, as it arrives. One a
 * welcome sends again after a drop is an old ask and moves nobody, as an
 * old page to open is never opened.
 */
const POINTING_EVENTS: ReadonlySet<string> = new Set(["task_record_shown", "settings_shown"]);

/** Whether a push a welcome sent again after a drop is an old pointing event, which no window applies. */
export function replayedPointing(channel: string, payload: unknown, replayed: boolean): boolean {
  if (!replayed || channel !== "inf:event") return false;
  const type = (payload as { type?: unknown } | null)?.type;
  return typeof type === "string" && POINTING_EVENTS.has(type);
}
