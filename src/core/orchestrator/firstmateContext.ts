import { cardAnswerLines } from "@shared/cardAnswerLines";
import { ANSWER_DONE_ACTION_ID } from "@shared/cardLeave";
import {
  type Card,
  cardMessageText,
  cardPresentation,
  cardWord,
  isPreviewBody,
} from "@shared/cards";
import { HOME } from "@shared/deviceNames";
import { forgePlace } from "@shared/forge";
import { inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { levelForFirstmate } from "@shared/levelWords";
import { offModelsOf } from "@shared/modelSlots";
import { pastCardEndingWords } from "@shared/pastCard";
import { catalogEntry } from "@shared/providers";
import { PREMIUM_SLOT, SLOTS, type Slot, servedModelKey, servedProviderOf } from "@shared/quota";
import { opensPullRequest, type RepoView } from "@shared/repos";
import { assignedToFirstmate } from "@shared/routingPolicy";
import { STAGE_GREETING_ANSWER, STAGE_GREETING_TITLE } from "@shared/stageGreeting";
import { cutText } from "@shared/textCut";
import { encode } from "@toon-format/toon";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import { FROM_THE_COMMAND } from "../integrations/commandWords";
import { contextSavedKnowledge, savedKnowledge } from "../knowledge/context";
import { renderDirections } from "../knowledge/directions";
import {
  type SequencesFallback,
  SequencesSource,
  type ServedSequences,
} from "../personal/sequencesSkill";
import {
  listSurfaces,
  panelsOffLine,
  refusedRunbookPanels,
  SURFACES_CONTEXT_LIMIT,
  servedFailingReads,
  surfaceOwner,
  surfaceState,
} from "../pi/personalizeTool";
import { captainLanguageFact } from "../prompts/captainLanguage";
import { timeZoneFact } from "../prompts/timeZone";
import type { SelfSourceFacts } from "../selfSource/resolve";
import type { CardResolution } from "../storage/cardStore";
import type { ScheduleRecord } from "../storage/scheduleStore";
import type { TaskRecord } from "../storage/taskRecords";
import { standingDependencyWaits } from "../tasks/dependencyWaits";
import { FIRSTMATE_TASK_CLOSE_WORDS, liveFirstmateTasks } from "../tasks/firstmateTasks";
import { type TaskCardClick, TaskService } from "../tasks/taskService";
import { waitedTaskWords } from "../tasks/taskWaits";
import { cardEmitter } from "./cardEmit";
import { firstmateSettleRefusal, firstmateSignOffRefusal } from "./cardSignOff";
import type { ThreadOwed } from "./cardThreads";
import {
  ContextDelivery,
  type ContextSection,
  DELIVERY_CHANGES,
  DELIVERY_COMPLETE,
} from "./contextDelivery";
import type { FirstmateAgentOptions } from "./firstmateAgent";
import { asksInTurn, IN_TURN } from "./openWork";
import type { ProjectFilter } from "./projectFilter";
import {
  answersWithAuthorWordsMarked,
  readerDataLine,
  servedTaskTitle,
  withReaderDataReminder,
} from "./readerData";
import { crewBrowserSite } from "./requiredActionCard";
import { ageText } from "./savedPlan";
import { scheduleText } from "./scheduler";

/** The open messages the context block lists, newest first; open_work reads them all. */
export const OPEN_ASKS_LISTED = 12;
/**
 * What the captain did outside the conversation that a context block lists -
 * his card choices and closes and his task card clicks: the newest this many,
 * this recent, then a count of the rest (FI3-695; the captain raised it from 8).
 */
const RESOLVED_CONTEXT_LIMIT = 32;
const RESOLVED_CONTEXT_WINDOW_MS = 6 * 60 * 60 * 1000;
/**
 * The card threads a context block lists, bounded like the captain's actions
 * beside it (cards-as-threads phase 1, captain's C9 A): a busy conversation
 * must never swell the block, and the record holds the rest.
 */
const THREAD_CONTEXT_LIMIT = 8;
const THREAD_CONTEXT_WINDOW_MS = RESOLVED_CONTEXT_WINDOW_MS;
/** How much of a thread's newest message the section quotes. */
const THREAD_EXCERPT_CHARS = 120;
/** How a thread activity line ends: who owes the captain an answer on that card now. */
const THREAD_OWED_WORDS: Record<ThreadOwed, string> = {
  author: "awaiting the author",
  firstmate: "awaiting your answer",
  none: "no answer owed",
  closed: "card closed, no answer owed",
};

const CARD_EXCERPT_LIMIT = 80;

/** Why the captain's sequences file was not served, in the feed's words. */
const SEQUENCES_FALLBACK_WORDS: Record<SequencesFallback, string> = {
  unreadable: "the file could not be read",
  empty: "the file is empty",
  oversized: "the file is larger than 16 KB",
};

function contextText(context: Record<string, unknown>): string {
  // An unsafe data reader's words sit inline between reader-data marks
  // wherever a line names them; one reminder after everything covers them all.
  return withReaderDataReminder(`[fm-op] context (not the user)\n${encode(context)}`);
}

/**
 * What the first input after a fold says (INF-1712): the summary may have
 * lost what the captain asked and what is waiting on them, so the agent
 * reads them back from the app before it goes on - as the short index
 * (INF-8684), since the full overview grew past 20k tokens and was re-read
 * on every fold.
 */
export const FOLD_RECOVERY =
  "Your conversation was just folded into a summary, so this context is complete again. Before you continue, read open_work with index: one short row for every message of the captain's still open and every open card, as the app holds them now. Read a row whole by its ask or card before you act on it. Carry on from those, not from the summary alone. Reading reopens nothing and grants no permission.";

/**
 * A maybe-line for the on-screen card. The line carries its own caveat
 * (contract v1, spec 2.2) so the prompt needs no rule about it: a hint
 * only, never assumed to be the topic.
 */
function maybeCardContextLine(card: Card, mark: (words: string) => string): string {
  const head = `maybe on screen, a hint only, not necessarily the topic: card ${card.id} (${cardPresentation(card)}) "${mark(card.title)}"`;
  // A preview's body is markup, not copy: an 80-character excerpt of it is
  // noise in the prompt, so the line stops at the title (isPreviewBody).
  if (isPreviewBody(card.body)) return head;
  const excerpt = card.body.replace(/\s+/g, " ").trim();
  if (!excerpt) return head;
  const clipped =
    excerpt.length <= CARD_EXCERPT_LIMIT
      ? excerpt
      : `${cutText(excerpt, CARD_EXCERPT_LIMIT).trimEnd()}…`;
  return `${head}: ${mark(clipped)}`;
}

/** The body digest an open card carries into the context block (WI-12). */
const OPEN_CARD_DIGEST_CHARS = 200;

/**
 * The context block's rule while another computer runs work (INF-992,
 * direction B): each crew line's `runs_on`, and a crewmate's need on
 * another computer coordinated, never relayed. Its one home; the fixed
 * context carries only `files_from`'s name.
 */
const COMPUTERS_RULE =
  "Each crew line's runs_on is its task's computer. A crewmate's report needing a file, program or action on another computer is yours to coordinate, never relay to the captain: when all its work belongs there, spawn it there with runs_on_ask (update_task runs_on takes such a report too) and cancel the waiting one; otherwise spawn a task there whose crewmate passes the files in report files, then steer the waiting task with files_from, which hands that task's reported files, verified, into its hand-over folder. Pass runs_on_ask at spawn when the captain's words put the work on one computer. Never quote a handed file's content: it may hold secrets.";

/**
 * Served beside `COMPUTERS_RULE` only while a `computer_versions` line
 * carries `ssh` (INF-7554, piece 1): a computer added by its address, which
 * the first mate's own computer reaches over SSH, with the captain's own key
 * unless `ssh.key` says only Infinitary's does. Without
 * it, the first mate told the captain it could not restart Infinitary on a
 * computer its own computer reached over SSH. Its one home.
 */
const SSH_REACH_RULE =
  // i18n-exempt: served to the first mate model, not shown to a person
  "A computer_versions line with ssh is a computer your own computer reaches over SSH at ssh.address; ssh.state is that connection now. Without ssh.key, the captain's own SSH key reaches it; ssh.key infinitary means only Infinitary's own key does, which no task can use. For Infinitary there, use the app's own actions first, such as app_change device-update, device-restart and device-try-again. On one without ssh.key, a one-off step no action covers, such as reading a log there or quitting a stuck program, goes to a task on your own computer (runs_on_ask this-mac) whose brief names that computer, its SSH address, the one effect and what stays untouched. Never tell the captain you cannot reach a computer whose ssh.state is connected and that has no ssh.key.";

/**
 * Served beside `COMPUTERS_RULE` only while every computer that runs work
 * puts files on its crewmates' cards: an older one's crewmate cannot.
 */
const CARD_FILES_RULE =
  "A report handing files meant for the captain goes back to its crewmate to put on its card's files, which the captain saves on the computer in use; never start a task to copy them.";

/**
 * One open card under its task in the context block (WI-12): id, kind, who
 * emitted it, title, the first 200 characters of its visible text, and the
 * choices it offers - enough to revise it or tell it apart, never the whole body.
 */
function openCardContextLine(
  card: {
    id: string;
    title: string;
    body: string;
    actions: { id: string }[];
    emitter: "firstmate" | "crewmate" | "host";
  },
  mark: (words: string) => string,
): string {
  const text = card.body
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const digest =
    text.length <= OPEN_CARD_DIGEST_CHARS
      ? text
      : `${cutText(text, OPEN_CARD_DIGEST_CHARS).trimEnd()}…`;
  const choices = card.actions.map((action) => action.id);
  const by =
    card.emitter === "host" ? "the app" : card.emitter === "firstmate" ? "you" : "its crewmate";
  return `open card ${card.id} (${cardWord(card)}, from ${by}) "${mark(card.title)}"${digest ? `: ${mark(digest)}` : ""}${
    choices.length > 0 ? ` [actions: ${choices.join(", ")}]` : ""
  }`;
}

/** The card a turn's message was typed under, and its line there when the message saved one. */
export type AboutCard = { cardId: string; line?: number };

/**
 * What each first mate input carries besides its words (INF-1712): the
 * context block, complete once per model context and then only what
 * changed, built as one JavaScript object and encoded as TOON. The saved
 * facts - projects, crew, backlog, open cards and messages, quota, own
 * source, how much knowledge is saved - and this input's own facts - what
 * the captain did, what the turn points at. `ContextDelivery` keeps
 * what this model context has read; a fold makes the next input complete.
 */
export class FirstmateContext {
  /** What this model context has read of the saved facts (INF-1712). */
  readonly delivery = new ContextDelivery();
  /** The project filter at the captain's latest message that said one (docs/project-focus.md). */
  captainFilter: ProjectFilter | undefined;
  /** When the last turn's context block was built: its resolutions are already told. */
  private resolutionsSeenThrough = 0;
  /** The same watermark for thread activity: a message already listed is not listed again. */
  private threadsSeenThrough = 0;
  /** Set by a fold until an input carrying the recovery instruction is read. */
  private foldRecovery: number | undefined;
  private folds = 0;
  /** Prepared source facts for fold recovery; ordinary turns pass their own fresh reading. */
  private source: SelfSourceFacts | undefined;

  constructor(
    private readonly options: FirstmateAgentOptions,
    private readonly now: () => number,
  ) {}

  /**
   * The backend folded the conversation into a summary: the next input is
   * complete and carries the recovery instruction until one is read.
   */
  noteFold(): void {
    this.delivery.reset();
    this.folds += 1;
    this.foldRecovery = this.folds;
  }

  /**
   * The context block an input actually carries (INF-1712): complete for a
   * model context that has not read one, else only the saved facts that
   * changed since it did. What it lists counts as read - the captain's
   * resolutions and thread lines behind the first mate, a fold's recovery
   * done - only once the backend witnesses the read (`ContextDelivery`).
   */
  forTurn(
    visibleCardId?: string,
    hintTaskId?: string,
    about?: AboutCard,
    pastCardId?: string,
    sourceFacts = this.source,
    captainPlace?: CaptainInputPlace,
  ): string {
    this.source = sourceFacts;
    const builtAt = Date.now();
    const parts = this.options.tasks.readProjection(() =>
      this.contextParts(
        visibleCardId,
        hintTaskId,
        about,
        pastCardId,
        this.captainFilter,
        sourceFacts,
        captainPlace,
      ),
    );
    const rendered = this.delivery.render(parts.saved);
    const recovery = this.foldRecovery;
    const body = contextText({
      delivery: rendered.complete ? DELIVERY_COMPLETE : DELIVERY_CHANGES,
      ...(recovery ? { recovery: FOLD_RECOVERY } : {}),
      ...rendered.payload,
      ...parts.turn,
    });
    this.delivery.offer(body, rendered.offer, () => {
      this.resolutionsSeenThrough = Math.max(this.resolutionsSeenThrough, builtAt);
      this.threadsSeenThrough = Math.max(this.threadsSeenThrough, builtAt);
      if (recovery && this.foldRecovery === recovery) this.foldRecovery = undefined;
    });
    return body;
  }

  /**
   * What the captain did outside this conversation since the Firstmate's
   * last turn, newest first, in one list: his card choices and closes (fable
   * review Q4a and the captain's note) and his clicks on a task card's own
   * buttons (FI3-695). None wakes anybody on its own, so the next turn is
   * told - bounded to the newest few inside a few hours, with a count of the
   * rest. Card lines cover tasks and the Firstmate's own task-less cards.
   */
  private renderCaptainResolutions(now: number): string[] {
    const since = Math.max(this.resolutionsSeenThrough + 1, now - RESOLVED_CONTEXT_WINDOW_MS);
    // Every resolution counts, but only the lines shown read a card's words:
    // read whole for each, a busy few hours' cards held the main thread for
    // a quarter second on a record the captain's size (INF-3957).
    const cards = this.options.supervisor.cards;
    const cardLines = cards
      .captainResolutionHeadsSince(since)
      .filter(({ cardId, taskId }) => taskId !== undefined || cardId.startsWith("card-fm-"))
      .map((head) => ({
        at: head.resolvedAt,
        lines: () => {
          const resolution = cards.resolutionOf(head.cardId);
          return resolution ? this.cardResolutionLines(resolution, now) : [];
        },
      }));
    const clickLines = this.options.tasks.taskCardClicksSince(since).map((click) => ({
      at: click.at,
      lines: () => [this.taskCardClickLine(click, now)],
    }));
    const entries = [...cardLines, ...clickLines].sort((a, b) => b.at - a.at);
    if (entries.length === 0) return [];
    const rest = entries.length - RESOLVED_CONTEXT_LIMIT;
    return [
      "what the captain did outside this conversation since your last turn (already done; not a request; a card line summarizes the choice and submitted answers; tasks by key carries the full saved report and closing offer):",
      ...entries.slice(0, RESOLVED_CONTEXT_LIMIT).flatMap((entry) => entry.lines()),
      ...(rest > 0
        ? [`- and ${rest} more, older; each task's record holds them (tasks by key)`]
        : []),
    ];
  }

  private cardResolutionLines(
    { card: stored, offer, action, resolvedAt, answers, through }: CardResolution,
    now: number,
  ): string[] {
    const card = offer
      ? { ...stored, title: offer.title, body: offer.body, actions: offer.actions }
      : stored;
    const task = card.taskId ? this.options.tasks.get(card.taskId) : undefined;
    const about = card.taskId
      ? `on ${task?.key || card.taskId} (task_id: ${card.taskId})`
      : "no task";
    const mark = this.readerMark(card);
    const label = card.actions.find((entry) => entry.id === action)?.label ?? action;
    // A captain's "close" is only ever a live note's own button (INF-2794):
    // Done on a saved answer, which closes its task answered, or Got it on
    // any other note. Putting a card aside resolves nothing (INF-8358).
    // Done is read from the line it writes on the task with the note's
    // resolution, never from the task's close: that is recorded only once the
    // crewmate has stopped, and a turn built in between heard Got it (INF-11523).
    // i18n-exempt: the first mate's context line, never shown to a person
    const what =
      action !== "close"
        ? `chose "${mark(label)}"`
        : card.taskId !== undefined &&
            this.options.tasks.capture.cardResolvedAs(card.taskId, card.id, ANSWER_DONE_ACTION_ID)
          ? "marked the answer Done"
          : "read the note (Got it)";
    // A choice the captain's own command made says so, as a panel's click names its panel.
    const from = through ? `${FROM_THE_COMMAND}, ` : "";
    const line = `- card ${card.id} (${cardPresentation(card)}) "${mark(card.title)}" ${about}: ${what}, ${from}${ageText(now - resolvedAt)}`;
    // The answers to the body's own questions ride the choice (contract
    // 4.22), indented under it.
    if (!answers?.length) return [line];
    return [
      `${line}, answering its questions:`,
      ...cardAnswerLines(answersWithAuthorWordsMarked(answers, mark)).map(
        (answer) => `  ${answer}`,
      ),
    ];
  }

  /**
   * How a card's own words go into a context line: an unsafe data reader's
   * card's between reader-data marks, the same on every turn, inline after
   * any cut (`contextText` adds the one reminder), and every other card's
   * as written.
   */
  private readerMark(card: Pick<Card, "id" | "author" | "taskId">): (words: string) => string {
    const cards = this.options.supervisor.cards;
    return (words) => cards.threads.servedCardLine(card, words);
  }

  /** A task's title inside a context line, a reader's follow-up's marked (`servedTaskTitle`). */
  private taskTitle(task: { id: string; title: string }): string {
    return servedTaskTitle(task, this.options.tasks.graph, "line");
  }

  private taskCardClickLine(
    { taskId, at, op, panel, through }: TaskCardClick,
    now: number,
  ): string {
    const task = this.options.tasks.get(taskId);
    // A move a panel made on his click names it, so "task card" never says where it did not happen;
    // a move his own command made names it the same way.
    const where = panel ? `from the ${panel} panel` : through ? FROM_THE_COMMAND : undefined;
    const age = where ? `${where}, ${ageText(now - at)}` : ageText(now - at);
    const what =
      op === "start-again"
        ? `the captain started it again as ${this.options.tasks.graph.replacementOf(taskId) ?? "a new task"} (Start again), ${age}; the old task stays dropped`
        : op === "start-task"
          ? `the captain started it ${where ? "" : "from its task card, "}${age}${task?.status === "active" ? "; a crewmate is on it" : ""}`
          : op === "continue-task"
            ? `the captain told its crewmate to carry on (Continue), ${age}`
            : op === "drop-task"
              ? `the captain dropped it before it started, ${age}`
              : op === "queue-task"
                ? `the captain queued it to start by itself when nothing holds it, ${age}`
                : op === "unqueue-task"
                  ? `the captain moved it back to the backlog; it starts only on request, ${age}`
                  : op === "close-done"
                    ? `the captain closed it as done from its record (Close as done), ${age}; its unmerged work is kept and an open pull request stays open`
                    : `the captain stopped it and dropped it; its unfinished work is kept, ${age}`;
    return `- task ${task?.key || taskId} (task_id: ${taskId}) "${task ? this.taskTitle(task) : ""}": ${what}`;
  }

  /**
   * What happened in the cards' threads since the Firstmate's last turn
   * (cards-as-threads phase 1, the captain's C9 A). A thread message wakes
   * nobody - the captain's words go to the card's author and the author
   * answers there - so this is the only way the Firstmate hears of it, and
   * it costs nothing until the next turn runs anyway.
   *
   * One line per card: who wrote last, the first ~120 characters, how many
   * messages the thread holds, and who owes an answer now - read from the
   * card's current lifecycle (`ThreadOwed`), never from who wrote last, so a
   * captain message a closed or reopened card kept owes nothing. Bounded the
   * way the resolutions beside it are; the task record holds the rest for
   * the `tasks` query when the Firstmate wants more.
   */
  private renderThreadActivity(now: number): string[] {
    const since = Math.max(this.threadsSeenThrough + 1, now - THREAD_CONTEXT_WINDOW_MS);
    const summaries = this.options.supervisor.cards.threadActivitySince(
      since,
      THREAD_CONTEXT_LIMIT,
    );
    if (summaries.length === 0) return [];
    const cards = this.options.supervisor.cards;
    return [
      "thread activity since your last turn (already on the record; not a request - the card's author answers it; each line ends with what its card waits on now, not who wrote last):",
      ...summaries.map(({ card, count, last, owed }) => {
        const task = card.taskId ? this.options.tasks.get(card.taskId) : undefined;
        const about = card.taskId
          ? `on ${task?.key || card.taskId} (task_id: ${card.taskId})`
          : "no task";
        const cut = cutText(
          cardMessageText(last).replace(/\s+/g, " ").trim(),
          THREAD_EXCERPT_CHARS,
        );
        // An unsafe data reader's line is marked after the cut, so no cut splits its marks.
        const excerpt = cards.threads.fromReader(card, last) ? readerDataLine(cut, last.at) : cut;
        return `- card ${card.id} "${this.readerMark(card)(card.title)}" ${about}: ${count} message${
          count === 1 ? "" : "s"
        }, last from ${last.who}${last.through ? ` ${FROM_THE_COMMAND}` : ""} ${ageText(now - last.at)} - "${excerpt}" (${THREAD_OWED_WORDS[owed]})`;
      }),
    ];
  }

  /**
   * Every available offering the user has placed in a bucket (premium is
   * opt-in only - the automatic ladder never reaches it), grouped
   * strongest-first. An offering placed in more than one bucket is listed
   * under each. Bucket order and names are the same four words the
   * work-shape tier table and defer_until's bucket:<x> speak, each with the
   * word the captain reads for it (`levelForFirstmate`).
   *
   * Offerings in no bucket (off) get no rows, only one line counting them per
   * provider and naming the read that lists them: a provider can offer
   * hundreds by name, and this context is served on every conversation.
   */
  private modelBucketLines(): string[] {
    const available = this.options.availableModels();
    const availableKeys = new Set(available.map((model) => `${model.provider}/${model.id}`));
    const byBucket = new Map<Slot, string[]>();
    for (const model of this.options.quotaModels()?.models ?? []) {
      const piProvider = servedProviderOf(model.provider);
      const key = servedModelKey(model);
      if (!availableKeys.has(key)) continue;
      const memberSlots = this.options.slotsOf?.({ provider: piProvider, id: model.id }) ?? [];
      if (memberSlots.length === 0) continue;
      const providerName = catalogEntry(piProvider)?.name ?? piProvider;
      for (const slot of memberSlots) {
        const rows = byBucket.get(slot) ?? [];
        rows.push(`  - ${key} "${model.label}" (${providerName})`);
        byBucket.set(slot, rows);
      }
    }
    const off = this.offModelsLine();
    if (byBucket.size === 0)
      return ["- none placed; settings > models assigns a bucket", ...(off ? [off] : [])];
    const lines: string[] = [];
    for (const bucket of SLOTS) {
      const rows = byBucket.get(bucket);
      if (!rows || rows.length === 0) continue;
      lines.push(
        `${levelForFirstmate(bucket)}${bucket === PREMIUM_SLOT ? " (crew: never picked automatically)" : ""}:`,
      );
      lines.push(...rows);
    }
    if (off) lines.push(off);
    return lines;
  }

  /**
   * The off offerings' count line. While nothing placed is available routing
   * stands on a fallback rung that does route them, so the line says which
   * (`ModelSlots.routable`).
   */
  private offModelsLine(): string | undefined {
    const view = this.options.offeredModels?.();
    if (!view) return undefined;
    const perProvider = new Map<string, number>();
    for (const row of offModelsOf(view))
      perProvider.set(row.providerLabel, (perProvider.get(row.providerLabel) ?? 0) + 1);
    if (perProvider.size === 0) return undefined;
    const counts = [...perProvider]
      .map(([provider, count]) => `${count} on ${provider}`)
      .join(", ");
    // i18n-exempt: the model list's line, served only to the first mate's model
    const read = "app_state read models.offered lists their keys and names";
    const rung = this.options.routingRung?.() ?? "placed";
    // i18n-exempt: the model list's line, served only to the first mate's model
    if (rung === "placed") return `off, run only when named: ${counts} - ${read}`;
    // i18n-exempt: the model list's line, served only to the first mate's model
    const fallback =
      rung === "starter"
        ? "the starter levels new sign-ins get"
        : `every ${rung === "listed" ? "listed" : "signed-in"} model at ${levelForFirstmate("medium")}`;
    // i18n-exempt: the model list's line, served only to the first mate's model
    return `nothing placed, so automatic routing uses ${fallback}; all offered also run when named: ${counts} - ${read}`;
  }

  /** The snapshot whose lifetime is the current model context, not an app setting. */
  private projectScopes() {
    return this.options.repos
      .list()
      .filter((repo) => repo.kind !== "personal")
      .map((repo) => ({
        repo_id: repo.id,
        name: repo.name,
        ...this.projectFact(repo),
        scope: repo.scope || "not set",
      }));
  }

  /**
   * The project filter's line (INF-6860, the captain's answers: scope new
   * work, answers and actions, naming what it left out; a phone message
   * at All projects covers every project, and one focused on a project says
   * its phone's filter, INF-2820 piece 2). Which words outrank the filter is the first
   * mate's judgment, so the order rides the line and the host parses none.
   */
  private projectFilterLine(filter: ProjectFilter | undefined): string | undefined {
    if (filter === "all")
      // i18n-exempt: the project filter line, served only to the first mate's model
      return "All projects - the project filter at the top of the captain's window shows every project, so nothing narrows new work, answers or actions";
    const project =
      filter && filter !== "phone" ? this.options.tasks.projects.get(filter.project) : undefined;
    const phone = filter === "phone" || (typeof filter === "object" && filter.phone === true);
    // A phone lets go of a project it no longer offers, so a project the board cannot name reads as All projects there.
    if (phone && (!project || project.archivedAt !== null))
      // i18n-exempt: the project filter line, served only to the first mate's model
      return "every project - the captain's latest message came from their phone, whose project filter is at All projects and shows every project, so nothing narrows new work, answers or actions";
    if (!project || project.archivedAt !== null) return undefined;
    // i18n-exempt: the project filter line, served only to the first mate's model
    const onPhone = "the project filter on the captain's phone, which they wrote from";
    // i18n-exempt: the project filter line, served only to the first mate's model
    const inWindow = "the project filter at the top of the captain's window";
    const where = phone ? onPhone : inWindow;
    // i18n-exempt: the project filter line, served only to the first mate's model
    return `${project.key} "${project.name}" - ${where}. What decides a message's project, strongest first: a project, repository or task their words name; the card they replied under; the shown record or card; this filter. Where nothing stronger names one, new work goes in ${project.key}, answers cover ${project.key}'s work and say how much waits elsewhere, and actions on many tasks act on ${project.key}'s alone and name what they left out. Say in a few words when the filter decided something they did not say. Never change the filter; only the captain does`;
  }

  /**
   * Where the captain's input came from (INF-9312 Part 1, docs/devices.md
   * "Where the captain is"): served on a captain turn only while another
   * computer or phone is paired. Which computer the words mean stays the
   * first mate's judgment.
   */
  private captainAtLine(place: CaptainInputPlace | undefined, now: number): string | undefined {
    if (!place) return undefined;
    if (place.kind === "computer") {
      // i18n-exempt: served only to the first mate's model
      return `${place.name} - the captain wrote or clicked from this computer's window. A window's own setting (window true in app_state) goes to ${place.name} via app_change computer unless their words name another computer`;
    }
    if (place.kind === "home") {
      const label = place.name ? `${place.name}, ${HOME.the}` : HOME.the;
      // i18n-exempt: served only to the first mate's model
      return `${label} - the captain wrote or clicked from the window here on this computer. Omit app_change computer for a window's own setting unless their words name another computer`;
    }
    // i18n-exempt: served only to the first mate's model
    const base = `${place.name}, a phone - window settings belong to a computer, not a phone`;
    if (!place.lastComputer) return base;
    const lastLabel =
      place.lastComputer.kind === "home"
        ? place.lastComputer.name
          ? `${place.lastComputer.name}, ${HOME.the}`
          : HOME.the
        : place.lastComputer.name;
    // i18n-exempt: served only to the first mate's model
    return `${base}. The computer whose window they last used was ${lastLabel}, ${ageText(Math.max(0, now - place.lastComputer.at))}`;
  }

  /**
   * The project a repository belongs to (INF-4220): its key, and its name
   * where it is not the repository's, as in a project of several.
   */
  private projectFact(repo: { id: string; name: string }): Record<string, string> {
    const project = this.options.tasks.projects.forRepo(repo.id);
    if (!project) return {};
    return {
      project: project.key,
      ...(project.name !== repo.name ? { project_name: project.name } : {}),
    };
  }

  /**
   * The complete context block, as a context that has read nothing would
   * get it. Small on purpose: crew_status and the read tools are the query
   * side. The marker stays plain model-facing
   * wording; every byte after it is one TOON-encoded JavaScript object.
   */
  buildContextBlock(
    visibleCardId?: string,
    hintTaskId?: string,
    about?: AboutCard,
    pastCardId?: string,
    filter?: ProjectFilter,
  ): string {
    const parts = this.options.tasks.readProjection(() =>
      this.contextParts(visibleCardId, hintTaskId, about, pastCardId, filter),
    );
    const { payload } = new ContextDelivery().render(parts.saved);
    return contextText({ delivery: DELIVERY_COMPLETE, ...payload, ...parts.turn });
  }

  /**
   * A context's two halves (INF-1712): the saved facts, which a model
   * context reads whole once and then only as they change
   * (`ContextDelivery`), and this input's own facts - what the captain did
   * and what the turn points at - which every input carries.
   */
  private contextParts(
    visibleCardId?: string,
    hintTaskId?: string,
    replied?: AboutCard,
    pastCardId?: string,
    filter?: ProjectFilter,
    sourceFacts?: SelfSourceFacts,
    captainPlace?: CaptainInputPlace,
  ): { saved: Record<string, ContextSection>; turn: Record<string, unknown> } {
    const repos = this.options.repos.list();
    const schedules = this.options.scheduler?.list() ?? [];
    const outcomes = this.options.supervisionLog?.(5) ?? [];
    const shown =
      visibleCardId !== undefined
        ? this.options.supervisor.cards.snapshot().find((card) => card.id === visibleCardId)
        : undefined;
    // An ended card still on the captain's screen keeps its thread with its
    // author (docs/card-authoring.md, "A card its author ended while the
    // captain had seen it"), so a reply under it is about it as under an open one.
    const aboutCard = replied
      ? (this.options.supervisor.cards.snapshot().find((card) => card.id === replied.cardId) ??
        this.options.supervisor.cards.ended.get(replied.cardId))
      : undefined;
    const requiredActionTask =
      aboutCard?.taskId && this.options.tasks.get(aboutCard.taskId)?.delivery?.captainAction
        ? aboutCard.taskId
        : undefined;
    // INF-1137 friction 2: guidance belongs to this conversation, not the
    // fixed instructions every unrelated turn pays for.
    const stepSite = requiredActionTask
      ? crewBrowserSite(this.options.tasks.get(requiredActionTask)?.delivery?.captainAction)
      : undefined;
    const requiredActionGuide = requiredActionTask
      ? `; required captain action task_id ${requiredActionTask}. Answer with emit_card using this same id, task_id and reply; the host preserves instructions and controls. For failure, read the output, arrange repair through the crew and keep repair status in this thread. On the captain’s ask, or when another task does this work, use update_task drop with a reason; name that task with replaced_by. Never confirm for the captain.${
          stepSite
            ? // i18n-exempt: the about line, served only to the first mate's model
              ` Its "${stepSite.label}" choice asks the crew to do this step on ${stepSite.site} in a task's browser: start a crewmate task with the step's words, which asks the captain there only for a sign-in, a code, a payment or a choice, then drop this step with replaced_by naming it.`
            : ""
        }`
      : "";
    // A host card naming the first mate as its answerer: every host card
    // but a crewmate's ask and one taking no reply (`withHostAnswerer`).
    const hostAlertGuide =
      aboutCard?.author === "host" && aboutCard.answeredBy === "firstmate"
        ? `; the app's own card${aboutCard.taskId ? `, task_id ${aboutCard.taskId}` : ""}, which you answer and cannot revise: any act it asks goes through your tools, and its buttons stay the captain's`
        : "";
    // Only a line naming the captain's message answers it; the closing
    // words are a line that leaves it open (the captain's "Only a line that
    // says it answers it; a handoff stays open"). The line is the one the
    // message was saved as, never the card's newest (INF-6115 piece 3).
    const asked = aboutCard ? replied?.line : undefined;
    // The sign-off is said only where the host would take it: a reply under
    // the first mate's own card that nothing only the captain's click ends
    // (INF-6317 part 1). Whether the words say "done" is
    // its judgment; the host never reads them.
    const signOffGuide =
      asked !== undefined &&
      !aboutCard?.ended &&
      firstmateSignOffRefusal({
        card: aboutCard,
        answersMessage: asked,
        waitingOn: asked,
      }) === undefined
        ? // i18n-exempt: the about line, served only to the first mate's model
          "; when their words, however put, say they need nothing more from this card and ask, correct or approve nothing, pass signs_off true with that reply instead of close_card"
        : "";
    // The settles mark is said only where the host would take it, as the
    // sign-off is (#454): whether the words decide the question is the
    // first mate's judgment.
    const settleGuide =
      asked !== undefined &&
      !aboutCard?.ended &&
      firstmateSettleRefusal({
        card: aboutCard,
        answersMessage: asked,
        waitingOn: asked,
        interim: false,
        reason: "settled",
        signsOff: false,
        consent: false,
      }) === undefined
        ? // i18n-exempt: the about line, served only to the first mate's model
          "; when their words decide what this decision asks, however put, pass settles with that reply, naming what they decided: its choices go and their message is its answer"
        : "";
    // i18n-exempt: the about line, served only to the first mate's model
    const endedGuide = aboutCard?.ended
      ? "; its author ended it, and it stays on the captain's screen marked ended"
      : "";
    const answerGuide =
      asked !== undefined
        ? ` as message ${asked}; answer it with an emit_card reply on this id naming answers_message ${asked}, since your closing words alone leave it open${signOffGuide}${settleGuide}`
        : "";
    const aboutCardLine = aboutCard
      ? `about: card ${aboutCard.id} (${cardPresentation(aboutCard)}) "${this.readerMark(aboutCard)(aboutCard.title)}" - the captain replied in its thread${answerGuide}${endedGuide}${requiredActionGuide}${hostAlertGuide}`
      : undefined;
    const maybeCard = aboutCardLine
      ? undefined
      : shown
        ? maybeCardContextLine(shown, this.readerMark(shown))
        : undefined;
    // The task the turn points at (the open card, or the record card): the
    // fallback prefers it, and the agent should pass its task_id (P1). A
    // Firstmate-card reply names the card instead - that card IS the topic.
    const hinted = hintTaskId ? this.options.tasks.get(hintTaskId) : undefined;
    const past = pastCardId ? this.options.supervisor.cards.past(pastCardId) : undefined;
    const pastLine = past
      ? `past card ${past.id} "${this.readerMark(past)(past.title)}" (${inLanguage(SOURCE_LANGUAGE, () => pastCardEndingWords(past))}) - the captain is reading it as history${
          hinted ? ` on ${hinted.key || hinted.id}` : ""
        }; it is closed and nothing on it can be clicked, so any change comes through your tools`
      : undefined;
    const about =
      aboutCardLine ??
      pastLine ??
      (hinted
        ? `about: ${hinted.key || hinted.id} "${this.taskTitle(hinted)}" (${indexStatus(hinted)}) - task_id ${hinted.id}; the open card points at it`
        : undefined);
    const filterLine = this.projectFilterLine(filter);
    const captainAt = this.captainAtLine(captainPlace, this.now());
    const directions = this.options.knowledge
      ? renderDirections(
          // The first mate reads every standing direction whoever's words
          // the turn carries: reading one grants nothing.
          this.options.knowledge.directions.standing({
            kind: "firstmate",
            origin: "agent",
            canCreate: false,
          }),
        )
      : undefined;
    const surfaces = this.renderSurfaces();
    const integrations = this.options.integrations?.rosterLine();
    const captainResolutions = this.renderCaptainResolutions(Date.now());
    const threadActivity = this.renderThreadActivity(Date.now());
    const firstRun = this.options.settings.getFirstRun();
    const introductionId = firstRun.welcomeCardId;
    const introduction = introductionId
      ? this.options.tasks.capture.taskForCard(introductionId)
      : undefined;
    const computerVersions = this.options.computerVersions?.();
    const openAsks = this.openAskRows();
    const whole = (value: unknown): ContextSection => ({ kind: "whole", value });
    const rows = (entries: { id: string; value: unknown }[]): ContextSection => ({
      kind: "rows",
      rows: entries,
    });

    // Plain JavaScript values; the whole payload goes to the TOON encoder at
    // once (`contextText`). No section concatenates its own syntax into the
    // envelope.
    const saved: Record<string, ContextSection> = {
      project_scopes: whole({
        note: "Project scopes: use these to choose where new work goes. Not repeated until a project or scope changes, or this context is lost.",
        projects: this.projectScopes(),
      }),
      repos: rows(
        repos.map((repo) => ({
          id: repo.id,
          value: {
            name: repo.name,
            repo_id: repo.id,
            ...this.projectFact(repo),
            path: repo.path,
            setup: repo.setupKind,
            workspace: repo.kind,
            // Where the project lives and, where its changes go there, the
            // app's sign-in (git integration PR 1.3).
            lives: this.livesFact(repo),
            // The computer keeping its folder, and where its tasks run (INF-567).
            ...this.placesFact(repo),
            ...(repo.kind === "personal"
              ? { delivery: "builds in place" }
              : {
                  delivery: repo.delivery,
                  autonomy: repo.autonomy,
                  ...(repo.rigor ? { rigor: repo.rigor } : {}),
                }),
          },
        })),
      ),
      crew: rows(this.rosterRows()),
      // Served only while another computer runs work, so one computer pays nothing (INF-992).
      computers: whole(
        this.options.supervisor.placement.computersListed()
          ? [
              COMPUTERS_RULE,
              ...(this.options.supervisor.placement.everyComputerTakesCardFiles()
                ? [CARD_FILES_RULE]
                : []),
              ...(computerVersions?.some((line) => line.ssh) ? [SSH_REACH_RULE] : []),
            ].join(" ")
          : undefined,
      ),
      computer_versions: whole(computerVersions),
      backlog: whole(this.renderBacklog()),
      // Every task assigned to the first mate stays listed until it closes
      // it (part 1 of INF-8221's plan, and the captain's "build it" on it):
      // whole in each new conversation and after each fold, then as it changes.
      firstmate_tasks: rows(this.firstmateTaskRows()),
      open_cards: rows(this.openCardRows()),
      // By ask id, so a wake sends only the messages that changed (INF-8684's
      // fix 2); the note goes once with the rows and again only as the count past
      // the listed few moves.
      open_asks_note: whole(openAsks.note),
      open_asks: rows(openAsks.rows),
      introduction: whole(
        introduction && introductionId
          ? {
              card_id: introductionId,
              title: introduction.title,
              body: introduction.outcome,
              already_created: true,
            }
          : firstRun.greetingState === "stage"
            ? {
                surface: "stage",
                title: STAGE_GREETING_TITLE,
                body: STAGE_GREETING_ANSWER,
                already_created: true,
              }
            : undefined,
      ),
      schedules: rows(
        schedules.map((record) => ({
          id: record.id,
          value: {
            id: record.id,
            timing: scheduleTextOf(record),
            prompt: cutText(record.prompt, 80),
          },
        })),
      ),
      recent_fleet_outcomes: whole(
        outcomes.length > 0
          ? outcomes.map((outcome) => ({
              verdict: outcome.verdict,
              task_id: outcome.taskId,
              summary: cutText(outcome.summary, 100),
            }))
          : undefined,
      ),
      directions: whole(directions),
      // How much is saved, never a saved word: the first mate searches when a
      // message needs it (docs/knowledge.md, "Knowledge as needed").
      saved_knowledge: whole(
        this.options.knowledge
          ? contextSavedKnowledge(savedKnowledge(this.options.knowledge))
          : undefined,
      ),
      surfaces: whole(surfaces),
      // One name per connected integration; its actions are read on request.
      integrations: whole(integrations),
      models_by_intelligence_bucket: whole(this.modelBucketLines()),
      quota: whole(this.options.quotaLine()),
      // The zone CARD_AUTHORING's time rule says times in (FI3-1006).
      captain_time_zone: whole(timeZoneFact(this.now())),
      // The language CARD_AUTHORING's language rule says cards and replies in (INF-3674).
      captain_language: whole(captainLanguageFact()),
      self_source: whole(this.options.selfSourceDir),
      self_source_facts: whole(sourceFacts ?? this.options.selfSourceFacts?.() ?? null),
    };
    const turn = {
      // When this input's facts were read: the times above count from it.
      as_of: new Date(this.now()).toISOString(),
      ...(captainResolutions.length > 0 ? { captain_resolutions: captainResolutions } : {}),
      ...(threadActivity.length > 0 ? { thread_activity: threadActivity } : {}),
      ...(maybeCard ? { visible_card_hint: maybeCard } : {}),
      ...(about ? { about } : {}),
      ...(filterLine ? { project_filter: filterLine } : {}),
      ...(captainAt ? { captain_at: captainAt } : {}),
    };
    return { saved, turn };
  }

  /**
   * Where a project lives, as the context's `lives` fact (git integration
   * PR 1.1, sign-in added by PR 1.3): the host's kind from its origin -
   * github, gitlab, bitbucket, git, or none for a project kept only on
   * this Mac - and, only where the project's changes go there, the app's
   * sign-in: `github (signed in as octo)`, `github (not signed in)`. A
   * project whose work goes straight in never needs a sign-in, so its fact
   * names none (the captain's constraint: a host is never required); a
   * plain host names its address, which is all there is to know about it.
   */
  /** A project's folder computer and where its tasks run, while another computer runs work. */
  private placesFact(repo: RepoView): { folder_on?: string; tasks_run_on?: string } {
    const places = this.options.supervisor.placement.projectPlaces(repo);
    return places ? { folder_on: places.folder, tasks_run_on: places.tasks } : {};
  }

  private livesFact(repo: RepoView): string {
    const host = repo.host;
    if (!host) return "none";
    if (repo.kind === "personal" || !opensPullRequest(repo.delivery)) return host.kind;
    const signIn = host.name ? this.options.forges?.signInOn(host.name) : undefined;
    if (signIn === undefined) {
      // A plain host has no name of its own but its address.
      const place = forgePlace({ kind: host.kind, host: host.name });
      return place && place === host.name ? `${host.kind} (${place})` : host.kind;
    }
    if (signIn === null) return `${host.kind} (not signed in)`;
    const who = signIn.login ? `signed in as ${signIn.login}` : "signed in";
    if (signIn.state === "needs_reauth") {
      return `${host.kind} (${signIn.name} no longer accepts the sign-in)`;
    }
    if (signIn.state === "unavailable") return `${host.kind} (${who}; not reachable just now)`;
    return `${host.kind} (${who})`;
  }

  /**
   * The captain's surfaces (talk-to-personalize Step 1): the theme and every
   * panel with its rail, position, place in its slot and visibility under
   * the layout, in the layout's own order (INF-2344) - bounded, one row per
   * surface, each carrying the id `personalize` takes. Absent in a build
   * with no personalize tool.
   */
  private renderSurfaces(): Record<string, unknown> | undefined {
    const personalize = this.options.personalize;
    if (!personalize) return undefined;
    const preferences = personalize.preferences.get();
    const personal = personalize.personal();
    const all = listSurfaces(preferences.layout, personal, personalize.gates());
    const mounts = personalize.mounts?.() ?? null;
    // The captain's own panels and the ones added, a runbook's included.
    const personalSurfaces = all.filter((surface) => surface.kind !== "app");
    const listed = new Set(personalSurfaces.slice(0, SURFACES_CONTEXT_LIMIT));
    const shown = all.filter((surface) => surface.kind === "app" || listed.has(surface));
    const omitted =
      personalSurfaces.length - Math.min(personalSurfaces.length, SURFACES_CONTEXT_LIMIT);
    const panelsOff = panelsOffLine(preferences.panels);
    const refused = refusedRunbookPanels(personal);
    return {
      description: "app_change panel and personalize remove act on these ids",
      theme: preferences.appearance.theme,
      panels: shown.map((surface) => {
        const failing = servedFailingReads(surface, personal);
        return {
          id: surface.id,
          title: surface.title,
          ...surfaceOwner(surface, personal),
          rail: surface.placement.x,
          position: surface.placement.y,
          // Its place in that slot, from the top: "2 of 3".
          ...(surface.place ? { order: surface.place, of: surface.of } : {}),
          // The window's own word on it (docs/personal-panels.md, "Placed on the rail").
          state: surfaceState(surface, mounts),
          ...(failing ? { reads_failing: failing } : {}),
        };
      }),
      ...(omitted > 0 ? { personal_panels_omitted: omitted } : {}),
      // A runbook's panel left off, beside the one that holds its id (docs/runbooks.md, "Panels").
      ...(refused.rows.length > 0 ? { refused_runbook_panels: refused.rows } : {}),
      ...(refused.more > 0 ? { refused_runbook_panels_omitted: refused.more } : {}),
      ...(panelsOff ? { panels_off: panelsOff } : {}),
    };
  }

  /**
   * The captain's sequences (docs/sequences.md), read at each idle boundary
   * and served after the prompt. Created on first use, because the personal
   * workspace is an option the constructor has not unpacked yet.
   */
  private sequences: SequencesSource | undefined;
  /** The fallback last announced, so a broken file is one feed line, not one per turn. */
  private sequencesFallback: SequencesFallback | undefined;

  servedSequences(): ServedSequences {
    if (this.options.runbooks) return this.options.runbooks.firstmate();
    this.sequences ??= new SequencesSource(this.options.personalize?.personalWorkspaceDir);
    const served = this.sequences.current();
    if (served.fallback !== this.sequencesFallback) {
      this.sequencesFallback = served.fallback;
      if (served.fallback) {
        this.options.broadcastEvent({
          type: "firstmate_note",
          text: `Your instructions on how to approach work could not be used (${SEQUENCES_FALLBACK_WORDS[served.fallback]}); following the built-in ones`,
        });
      }
    }
    return served;
  }

  /**
   * The captain's messages that have not ended on an answer they accepted
   * (INF-1610, docs/task-capture.md "How a message ends"), newest first and
   * bounded (`OPEN_ASKS_LISTED`): so "what is still open?" needs no
   * crewmate, one row per message by its id. A message the notice answered stays listed while its notice
   * is up. Answered ones are read through the tasks tool.
   */
  private openAskRows(): {
    note?: string;
    rows: { id: string; value: Record<string, unknown> }[];
  } {
    const ending = this.options.supervisor.askEnding;
    const shown = new Set(this.options.supervisor.cards.snapshot().map((card) => card.id));
    const rows: { at: number; row: Record<string, unknown> }[] = [];
    try {
      const threads = ending.openThreads();
      for (const ask of asksInTurn(this.options.tasks, threads)) {
        rows.push({
          at: ask.at,
          row: { ask_id: ask.id, sent: new Date(ask.at).toISOString(), state: IN_TURN },
        });
      }
      for (const thread of threads) {
        const state = ending.state(thread);
        const live = ending.listedWork(thread).filter((task) => !TaskService.isClosed(task));
        rows.push({
          at: thread.ask.at,
          row: {
            ask_id: thread.ask.id,
            sent: new Date(thread.ask.at).toISOString(),
            state:
              state.kind === "working"
                ? "working"
                : state.kind === "waiting"
                  ? `waiting on the captain: card ${state.cardId}`
                  : state.kind === "accepted"
                    ? "answer accepted"
                    : "no answer yet",
            ...(live.length > 0
              ? {
                  running: live
                    .slice(0, 4)
                    .map(
                      (task) =>
                        `${task.key || task.id}: ${this.taskTitle({ id: task.id, title: cutText(task.title, 80) })}`,
                    ),
                }
              : {}),
          },
        });
      }
      for (const ask of this.options.tasks.capture.listAsksByDelivery("unresolved")) {
        if (!ask.followed || !ask.noticeCardId || !shown.has(ask.noticeCardId)) continue;
        rows.push({
          at: ask.at,
          row: {
            ask_id: ask.id,
            sent: new Date(ask.at).toISOString(),
            state: `unanswered: the app's notice ${ask.noticeCardId} is up`,
          },
        });
      }
    } catch (caught) {
      console.warn("[firstmate] the open messages could not be read:", caught);
      return { rows: [] };
    }
    if (rows.length === 0) return { rows: [] };
    rows.sort((a, b) => b.at - a.at);
    // The three readings above are taken apart, and a delivered row id must
    // name one row, so the first reading of each message stands.
    const unique = new Map<string, Record<string, unknown>>();
    for (const { row } of rows)
      if (!unique.has(String(row.ask_id))) unique.set(String(row.ask_id), row);
    const listed = [...unique].slice(0, OPEN_ASKS_LISTED);
    const more = unique.size - listed.length;
    return {
      // i18n-exempt: the first mate's context note, served only to its model
      note: `open_asks lists the captain's messages not yet answered on a card they accepted, one per row by ask_id, at most the newest ${OPEN_ASKS_LISTED}, by when each was sent; their words are in your conversation. A row leaves when its message ends or newer ones push it past the listed few. Each ends on its own accepted answering card; two messages about one task can end on the same card. open_work reads every one, with its words.${more > 0 ? ` ${more} more, older, are not listed.` : ""}`,
      rows: listed.map(([id, value]) => ({ id, value })),
    };
  }

  /**
   * The roster (INF-1712): every started task that has not closed - running,
   * idle, paused, held or on a computer out of reach - read from the task
   * record, with the crew's facts where the supervisor has them. Unstarted
   * work is the backlog's count, read by lookup. Times are the times they
   * run from, so a row changes when its facts do, never with the clock.
   */
  private rosterRows(): { id: string; value: Record<string, unknown> }[] {
    const tasks = this.options.tasks;
    const crew = new Map(
      this.options.supervisor.facts
        .crewStatus(undefined, { startedOnly: true })
        .map((entry) => [entry.taskId, entry]),
    );
    const iso = (at: number) => new Date(at).toISOString();
    return tasks
      .listActive()
      .slice()
      .sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt)
      .map((record) => {
        const entry = crew.get(record.id);
        const times = entry?.times ?? {};
        const answer = this.options.supervisor.cards.answerNoteForTask(record.id);
        const graph = this.indexGraphNote(record).replace(/^ \[|\]$/g, "");
        return {
          id: record.id,
          value: {
            task_id: record.id,
            ...(record.key ? { key: record.key } : {}),
            ...(record.kind === "work" ? {} : { kind: record.kind }),
            status: entry?.status ?? indexStatus(record),
            title: this.taskTitle(record),
            ...(answer
              ? {
                  answer_waiting: {
                    since: iso(answer.createdAt),
                    completion: "Done in its record; time does not close it",
                  },
                }
              : {}),
            repo:
              entry?.repoName ??
              (record.repoId ? this.options.repos.get(record.repoId)?.name : undefined) ??
              "default workspace",
            // The computer it runs on, while another computer runs work (INF-992).
            ...(entry?.computer ? { runs_on: entry.computer } : {}),
            ...(entry?.away ? { away: entry.away } : {}),
            // The model it runs on, so a start on the model asked for needs no wake (INF-5123).
            ...(record.model ? { model: record.model } : {}),
            ...(graph ? { graph } : {}),
            ...(entry?.gate ? { gate: entry.gate } : {}),
            ...(entry?.hold ? { hold: entry.hold } : {}),
            ...(entry?.rigor ? { rigor: entry.rigor } : {}),
            ...(entry?.autonomy === undefined ? {} : { autonomy: entry.autonomy }),
            ...(entry?.review ? { review: entry.review } : {}),
            ...(entry?.thread ? { thread: entry.thread } : {}),
            ...(entry?.restart ? { restart: entry.restart } : {}),
            // Times to count from as_of, never guess (INF-1244).
            ...(times.stalledSince !== undefined
              ? {
                  stalled: `idle since ${iso(times.stalledSince)} · ${times.stalledWakes ?? 0} wake${times.stalledWakes === 1 ? "" : "s"}`,
                }
              : {}),
            ...(times.jobSince !== undefined
              ? { job: `running since ${iso(times.jobSince)}: ${times.job ?? ""}` }
              : {}),
            // What a quiet turn waits on, once the twenty-minute check named it (INF-2603).
            ...(times.calls?.length || times.steersUnread
              ? {
                  waiting: [
                    ...(times.calls ?? []).map(
                      (call) =>
                        `inside ${call.tool} since ${iso(call.since)}${call.step ? ` at ${call.step}` : ""}`,
                    ),
                    ...(times.steersUnread
                      ? [
                          `${times.steersUnread} steer${times.steersUnread === 1 ? "" : "s"} unread since ${iso(times.steersSince ?? 0)}`,
                        ]
                      : []),
                  ].join("; "),
                }
              : {}),
            ...(times.line
              ? {
                  // i18n-exempt: served to the first mate, which reads English
                  line_wait: `waiting since ${iso(times.line.since)} in ${times.line.computer}'s heavy-run line, ${times.line.ahead} ahead`,
                }
              : {}),
            ...(times.reportedAt !== undefined ? { reported_at: iso(times.reportedAt) } : {}),
            ...(times.checkBackUntil !== undefined
              ? { check_back: `${iso(times.checkBackUntil)}: ${times.checkBackFor ?? ""}` }
              : {}),
            ...(entry?.override ? { override: entry.override.passes } : {}),
            ...(entry?.allowed
              ? { allowed: entry.allowed.map((yes) => `${yes.card}: ${yes.covers}`) }
              : {}),
          },
        };
      });
  }

  /**
   * The live tasks assigned to the first mate (`WorkShape.doer`), oldest
   * first: whether each is in its hands, waits on other tasks or waits for a
   * start, and, for one a merge filed, the change it came from. Its since is
   * a time, not an age, so a row changes only when the task does.
   */
  private firstmateTaskRows(): { id: string; value: unknown }[] {
    const tasks = this.options.tasks;
    return liveFirstmateTasks(tasks).map((record) => {
      const step = record.delivery?.firstmateStep;
      const origin = step ? tasks.get(step.origin) : undefined;
      const waits = tasks.graph
        .blockers(record.id)
        .filter((blocker) => !TaskService.blockerCleared(blocker))
        .map((blocker) => blocker.key || blocker.id);
      return {
        id: record.id,
        value: {
          task: record.key || record.id,
          task_id: record.id,
          title: this.taskTitle(record),
          goal: record.goal ?? "",
          // i18n-exempt: served to the first mate, never shown to a person
          state: tasks.starts.handedToFirstmate(record.id)
            ? "yours now: it was handed to you"
            : waits.length > 0
              ? "waits for its blocked_by tasks; it is handed to you when they close"
              : record.startPolicy === "when-ready"
                ? "handed to you at the next sweep"
                : "unstarted: update_task start_now or the captain's Start hands it to you",
          ...(waits.length ? { blocked_by: waits } : {}),
          ...(step
            ? {
                after_merge_of: origin ? origin.key || origin.id : step.origin,
                ...(step.why ? { why: step.why } : {}),
              }
            : {}),
          since: new Date(record.createdAt).toISOString(),
          close: FIRSTMATE_TASK_CLOSE_WORDS,
        },
      };
    });
  }

  /**
   * The backlog (INF-1712): unstarted work, counted per project. The rows
   * are read with the tasks tool; a count is never a reason to start one.
   */
  private renderBacklog(): Record<string, unknown> | undefined {
    const tasks = this.options.tasks;
    const byProject = new Map<string, TaskRecord[]>();
    for (const record of tasks.listLive()) {
      if (record.status !== "open") continue;
      // A task assigned to the first mate is listed in its own section, never crew work.
      if (assignedToFirstmate(record)) continue;
      byProject.set(record.projectId, [...(byProject.get(record.projectId) ?? []), record]);
    }
    if (byProject.size === 0) return undefined;
    const projects = tasks.projects.list().flatMap((project) => {
      const open = byProject.get(project.id);
      if (!open?.length) return [];
      const count = (predicate: (record: TaskRecord) => boolean) => open.filter(predicate).length;
      const waiting = count((record) => indexRank(record) === 0);
      const onRequest = count((record) => record.startPolicy === "on-request");
      return [
        {
          project: project.key,
          name: project.name,
          unstarted: open.length,
          ...(waiting > 0 ? { waiting_on_you: waiting } : {}),
          ...(onRequest > 0 ? { on_request: onRequest } : {}),
        },
      ];
    });
    return {
      note: "Unstarted tasks per project, not listed here: read them with the tasks tool (project, status open; skip pages past limit). The about line and open cards still name one when they point at it.",
      projects,
    };
  }

  /**
   * Every open card on the stack (WI-12, INF-1712), whatever its task's
   * state and including cards with no task: the agent revises an
   * overlapping card, steers a crewmate that already carded it, and adds a
   * card only for something distinct. Full cards are read with open_work.
   */
  private openCardRows(): { id: string; value: Record<string, unknown> }[] {
    const supervisor = this.options.supervisor;
    return supervisor.cards.snapshot().map((card) => {
      const task = card.taskId ? this.options.tasks.get(card.taskId) : undefined;
      const emitter =
        card.author === "host"
          ? "host"
          : card.taskId
            ? cardEmitter(card.id, card.taskId)
            : card.author;
      const owed = supervisor.cards.owed(card.id);
      return {
        id: card.id,
        value: {
          card_id: card.id,
          ...(card.taskId ? { task: task?.key || card.taskId, task_id: card.taskId } : {}),
          // A preview's body is markup, not copy: its line stops at the title.
          line: openCardContextLine(
            {
              ...card,
              body: isPreviewBody(card.body) ? "" : card.body,
              emitter,
            },
            this.readerMark(card),
          ),
          ...(owed === "firstmate" || owed === "author"
            ? { waits_on: THREAD_OWED_WORDS[owed] }
            : {}),
        },
      };
    });
  }

  /**
   * The graph in a few words on an index row (P2): the parent, where a
   * follow-up was found, and what the row waits on - blockers by key, an
   * on-request policy - so the agent can answer "why has this not started"
   * (or "why can this not merge") without a query.
   */
  private indexGraphNote(record: TaskRecord, nested = false): string {
    const tasks = this.options.tasks;
    const parts: string[] = [];
    // A nested row sits under its parent already; saying so again is noise.
    const parent = record.parentId && !nested ? tasks.get(record.parentId) : undefined;
    if (parent) parts.push(`under ${parent.key || parent.id}`);
    // A parent no crewmate holds is a container: say so, and how the work
    // under it stands, since nothing else on its row would.
    const children = record.status === "open" ? tasks.graph.children(record.id) : [];
    const container = children.length > 0;
    if (container) {
      const count = (status: TaskRecord["status"]) =>
        children.filter((child) => child.status === status).length;
      parts.push(
        `no crewmate; children: ${count("active")} running, ${count("open")} open, ${count("done")} done`,
      );
    }
    // A follow-up is no longer a child of the task it was found on, so its
    // discovered-from edge is the only thing that places it.
    const origins = tasks.graph.discoveredOrigins(record.id);
    if (origins.length > 0) {
      parts.push(`found on ${origins.map((origin) => origin.key || origin.id).join(", ")}`);
    }
    if (record.status === "active") {
      // The waits that hold its merge until that work closes, as the close
      // gate reads them: a wait the captain's words passed holds nothing.
      const holding = tasks.graph.holdingClose(record.id, record);
      if (holding.length > 0) {
        parts.push(
          `cannot merge until ${holding.map((blocker) => blocker.key || blocker.id).join(", ")} ${holding.length === 1 ? "closes" : "close"}`,
        );
      }
      // A baseline wait holds no close, but the task waits on that work
      // all the same; it resumes when that work closes (FI3-250).
      const waits = standingDependencyWaits(tasks, record.delivery)
        .map((wait) => wait.task)
        .filter((task) => TaskService.blockerHoldsClose(task))
        .filter((task) => !holding.some((blocker) => blocker.id === task.id));
      if (waits.length > 0) {
        parts.push(`waits on ${waits.map((task) => task.key || task.id).join(", ")}`);
      }
    }
    if (record.status === "open" && record.kind === "work") {
      const waiting = tasks.graph.waitingOn(record.id);
      if (waiting.length > 0) {
        parts.push(
          `blocked by ${inLanguage(SOURCE_LANGUAGE, () => waiting.map(waitedTaskWords).join(", "))}`,
        );
      } else if (!record.gate && record.startPolicy === "on-request" && !container) {
        parts.push("on request");
      }
    }
    return parts.length > 0 ? ` [${parts.join("; ")}]` : "";
  }
}

function scheduleTextOf(record: ScheduleRecord): string {
  return record.state === "paused" || record.state === "draft"
    ? `${scheduleText(record.spec)} (${record.state})`
    : scheduleText(record.spec);
}

/** The status word an index row shows: the record's, or its activity while active. */
function indexStatus(record: TaskRecord): string {
  if (record.status === "active") return record.activity ?? "active";
  if (record.status === "open") {
    if (record.kind === "decision") return "waiting on you";
    if (record.gate?.kind === "captain") return "waiting on you";
    return "open";
  }
  return record.closedReason ?? record.status;
}

/** Index order: needs-you first, then live before closed, then priority, then recency. */
function indexRank(record: TaskRecord): number {
  const needsYou =
    record.status === "open" && (record.kind === "decision" || record.gate?.kind === "captain");
  if (needsYou) return 0;
  if (record.status === "active") return 1;
  if (record.status === "open") return 2;
  return 3;
}
