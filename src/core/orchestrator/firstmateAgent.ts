import type { FirstmateAgentOptions, FirstmateTurnOutcome } from "./firstmateAgentOptions";

export type { FirstmateAgentOptions, FirstmateTurnOutcome } from "./firstmateAgentOptions";

import { createHash, randomUUID } from "node:crypto";
import type { ActionName } from "@shared/actions";
import type { AttachmentRef } from "@shared/attachments";
import { AUTOMATIC_EMOTE_WORDS, type HostReplyEmote } from "@shared/emotes";
import { isFeedbackRequest } from "@shared/feedback";
import type { LastTurnReply } from "@shared/lastTurn";
import { ridingAndMore } from "@shared/pictureSets";
import { plainProblem } from "@shared/plainProblem";
import type { QuotaSnapshotView } from "@shared/quota";
import {
  frameServedInput,
  type ServedSegmentInput,
  type ServedWakeOrigin,
} from "@shared/servedFrame";
import type { TakeBackResult } from "@shared/takeBack";
import { AttachmentUnavailableError, keepImages, loadImages } from "../attachments";
import { withAppToolWords } from "../axi/appToolWords";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import type { CoreDispatch } from "../dispatcher";
import type { MessageFile } from "../overflow";
import { FIRSTMATE_CONTRACT_VERSION, firstmatePromptSha } from "../pi/piResources";
import type { ModelSession } from "../session/session";
import { type AskRecord, askReceipt, FEEDBACK_FROM_APP_VIA } from "../storage/askStore";
import { FIRSTMATE_RECIPIENT, INBOX_ATTEMPT_MAX } from "../storage/inboxStore";
import type { DeliveryNote } from "./answerDelivery";
import { AnswerDeliveryCheck, cardLookups } from "./answerDeliveryCheck";
import { AskCapture } from "./askCapture";
import { DecisionCapture, type ServedInput } from "./decisionCapture";
import {
  FEEDBACK_RUNBOOK_ID,
  type FirstmateStuck,
  feedbackTask,
  firstmateStuck,
} from "./feedbackFromApp";
import { FirstmateContext } from "./firstmateContext";
import { FirstmateLane, servedTurn } from "./firstmateLane";
import { premiumCanServe } from "./firstmateModelPick";
import { FirstmatePictures } from "./firstmatePictures";
import { FirstmateQuiet } from "./firstmateQuiet";
import { FirstmateSeat } from "./firstmateSeat";
import { FirstmateSessionEvents } from "./firstmateSessionEvents";
import { buildFirstmateTools, type FirstmateToolHost } from "./firstmateTools";
import {
  type AcceptedSteer,
  beginTurn,
  endedTurn,
  type FirstmateTurn,
  type TurnEnd,
  turnFailureReason,
} from "./firstmateTurn";

export type { FirstmateTurn } from "./firstmateTurn";

import { unstepped } from "../freeze/passSteps";
import { FIRSTMATE_FAILURE_CARD_ID } from "./hostCards";
import type { LocalOrchestratorSeat } from "./localOrchestrator";
import type { ProjectFilter } from "./projectFilter";
import { replyLine, replyWords, startedReply } from "./replyLine";
import {
  FIRSTMATE_CAPTAIN_THINKING_LEVEL,
  type FirstmateThinkingLevel,
  keptMessageWords,
} from "./seat";
import { digestEntry, digestFor, keepDigest } from "./seatDigest";
import { SourceFactsRead } from "./sourceFactsRead";
import type { TagSuggestionFacts } from "./tagSuggestionNote";
import { receiptOf, TakeBacks } from "./takeBack";
import {
  type ActionAuthority,
  leastAuthority,
  messageAuthority,
  messageBesideSourcesRefusal,
  NO_AUTHORITY,
  sourceAuthority,
  unnamedAuthority,
} from "./turnSources";
import { batchWakeKind, captainTurn, captainTurnRef, renderWake, type TypedWake } from "./wakes";

/** The inbox ref of a captain turn parked on the firstmate lane (`./wakes`). */
export { CAPTAIN_TURN_REF } from "./wakes";

/**
 * The Firstmate agent: one persistent embedded Pi session that takes every
 * user turn and decides answer vs ask vs steer vs spawn (the orchestrator
 * loop; docs/architecture.md section 2). Its output contract is cards-only:
 * emit_card is the single card channel. Final assistant text is unused for
 * the UI and is never a feed line or chat (captain refinement 4a).
 *
 * Context discipline (index-plus-query): every user turn carries a compact
 * [fm-op] context block - registered repos, the crew, the backlog's count,
 * open cards and messages, quota, own source - built as one JavaScript
 * object and encoded as TOON, complete once per model context and then only
 * what changed (INF-1712), while crew_status, tasks and open_work pull
 * detail on demand. The host state is
 * authoritative; the transcript is lossy by design (Pi compaction bounds the
 * rolling session, captain decision Q4).
 *
 * Capture (task-system P1, design section 6): every captain turn opens a
 * `captain_asks` row before it runs; the tools attach it to the task they
 * act on (attach first, D1), and `AskCapture.endTurn` files whatever is
 * still loose at turn end. Nothing the captain says falls outside the task
 * system.
 */

type TurnPayload =
  | string
  | {
      text?: string;
      /** Readable receipt when the model needs a more detailed card projection. */
      receipt?: string;
      /** Set only at the trusted new-input boundary, before decoration. */
      captainText?: string | undefined;
      messageFiles?: MessageFile[];
      images?: Array<{ mimeType: string; data: string; name?: string }>;
      visibleCardId?: string;
      /** The task the open record card points at (P4); a hint like the card. */
      taskId?: string;
      /**
       * A captain reply on the Firstmate's own card (cards-as-threads
       * phase 2): this card IS the topic, not a maybe-hint.
       */
      aboutCardId?: string;
      /** The number of the line that reply was saved as in the card's thread (INF-6115 piece 3). */
      aboutLine?: number;
      /**
       * A past card shown on the stage (FI3-579): a closed card the captain is
       * reading as history. Context like the visible card, never the topic.
       */
      pastCardId?: string;
      /** The message this one sends again: Ask again on the answer-delivery notice. */
      retryOf?: string;
      /** The newest message, which this one replaces and takes back (docs/task-capture.md). */
      replaces?: string;
      /** The message's project filter; null says none, absent keeps the last (docs/project-focus.md). */
      projectFilter?: ProjectFilter | null;
      /** Set only by the home's Suggest tags press (docs/task-tags.md, "Suggesting tags"). */
      tagSuggestion?: TagSuggestionFacts;
      /** Where the captain wrote from (docs/devices.md, "Where the captain is"); absent with one computer. */
      captainPlace?: CaptainInputPlace;
    };

export class FirstmateAgent {
  private running = false;
  /**
   * The app is quitting: a turn that settles now is the next boot's to
   * reconcile, and a drain that resumes now starts no turn.
   */
  private disposed = false;
  /** The captain's steers the session accepted since the last turn ended, oldest first. */
  private acceptedSteers: AcceptedSteer[] = [];
  /** The text each accepted steer went to the session as, which it hands back unread. */
  private readonly steerTexts = new WeakMap<AcceptedSteer, string>();
  private readonly now: () => number;
  /** The level a captain turn runs at: the home's own, or medium. */
  private get captainThinking(): FirstmateThinkingLevel {
    return this.options.captainThinking ?? FIRSTMATE_CAPTAIN_THINKING_LEVEL;
  }
  /** The watchdog over the orchestrator's own turn (`firstmateQuiet.ts`). */
  private readonly quiet: FirstmateQuiet;
  /** One fresh-conversation recovery until a turn succeeds; never an automatic reset loop. */
  private contextRecoveryAttempted = false;
  /** The app's own steers into a running turn (a fold's recovery, a take back): never a captain's words to redeliver. */
  private recoverySteers = new Set<string>();
  private appDispatch?: CoreDispatch;
  /** Which account and model answer, and how the seat pauses, moves and comes back. */
  private readonly seat: FirstmateSeat;
  /** What each turn's context block carries, and what this model context has read of it. */
  private readonly context: FirstmateContext;
  /** The app's own source facts, read behind a captain's turn (`./sourceFactsRead`). */
  private readonly sourceRead: SourceFactsRead;
  /** When the inbox lane drains, and which wakes one turn of it serves. */
  private readonly lane: FirstmateLane;
  /** What the rolling session's events do to the running turn. */
  private readonly events: FirstmateSessionEvents;
  private readonly turn: FirstmateTurn = {
    failed: false,
    contextOverflow: false,
    delivered: false,
    replyFacts: {},
    pendingReads: [],
    read: new Set<string>(),
    sourcesRead: [],
    tools: [],
    pausing: false,
  };

  /** A change the first mate made through the catalog: a direction kept tucks, the rest tick. */
  appActionRecorded(id: string, action?: ActionName, value?: Record<string, unknown>): void {
    this.asks.attach(id, "app_change");
    this.noteDelivery({ outcome: "action", kind: "record", tool: "app_change", ref: id });
    this.replyEmote(action === "direction" && value?.op !== "retire" ? "tuck" : "tick");
  }

  /**
   * The notice's Ask again: the captain's message sent once more, as a fresh
   * captain turn that keeps the same hint and links back to it. It runs with
   * the captain's own authority like any turn of theirs.
   */
  private async askAgain(askId: string): Promise<void> {
    const ask = this.options.tasks.capture.getAsk(askId);
    if (!ask) return;
    try {
      // Read and verify every retained copy before accepting a fresh turn.
      // Never turn a picture-only retry into an empty message, or resend
      // just the words when one of the original pictures is unavailable.
      const refs = ask.attachments ?? [];
      const images = loadImages(refs).map((image, index) => ({
        ...image,
        name: refs[index]?.name,
      }));
      await this.converse({
        text: ask.text,
        receipt: ask.deliveryFacts.receipt,
        captainText: this.options.tasks.capture.captainAskText(askId),
        ...(images.length ? { images } : {}),
        ...(ask.messageFiles?.length ? { messageFiles: ask.messageFiles } : {}),
        ...(ask.hintTaskId ? { taskId: ask.hintTaskId } : {}),
        retryOf: askId,
      });
    } catch (caught) {
      const why =
        caught instanceof AttachmentUnavailableError
          ? `${caught.message} Send it again with the picture.`
          : "Please send it again.";
      this.options.broadcastEvent({
        type: "firstmate_note",
        text: `Your message could not be sent again. ${why}`,
      });
    }
  }

  /**
   * Save one action that took effect (or one refused card) for the messages
   * the turn has read, or for the messages the action named with `ask_id`
   * (INF-6115, INF-6769): a card shown for one message is shown for it alone.
   * `answers` are the messages a thread line ended; each counts once the turn
   * holds its words, read or accepted as a steer (INF-11151). A steer the
   * session hands back unread from a turn that ended well loses them at its
   * end; a failed turn parks its steers with their facts, as a named one's.
   */
  private noteDelivery(entry: DeliveryNote, under?: string, answers: readonly string[] = []): void {
    const credited = this.asks.credited(this.turn.read);
    const held = answers.filter((id) => this.holdsWords(id));
    const base = under === undefined ? credited : this.delivery.typedUnder(under, credited);
    this.delivery.note(entry, [...new Set([...base, ...held])]);
    // The same typed facts choose the reply line (./replyLine).
    if (!this.running || entry.outcome !== "action") return;
    this.turn.replyFacts.acted = true;
    // A line in a card's thread names that card, as showing it does.
    if ((entry.kind === "card" || entry.kind === "reply") && entry.ref) {
      const shown = this.options.supervisor.cards.snapshot().find((card) => card.id === entry.ref);
      if (shown?.title) this.turn.replyFacts.latest = shown.title;
    }
  }

  bindAppDispatch(dispatch: CoreDispatch): void {
    this.appDispatch = dispatch;
  }

  /** The capture guarantee: asks open per turn, attached by tools or the host. */
  private readonly asks: AskCapture;

  private expectRead(text: string, asks: string[], inboxIds: number[] = []): void {
    this.turn.pendingReads.push({
      sha: createHash("sha256").update(text).digest("hex"),
      asks,
      inboxIds,
    });
    this.context.delivery.expect(text);
  }

  /** The answer-delivery check: what took effect after each message the turn read. */
  private readonly delivery: AnswerDeliveryCheck;
  /** Taking back the captain's newest message (docs/task-capture.md, "Taking back a message"). */
  private readonly takeBacks: TakeBacks;
  /** Messages steered into the running turn that the session refused: a later turn reads them. */
  private unreadAsks = new Set<string>();
  /** Prospective provenance: one decision per served turn (R2). */
  private readonly decisions: DecisionCapture;

  constructor(private readonly options: FirstmateAgentOptions) {
    const now = options.now;
    this.now = now ? () => now() : () => Date.now();
    this.context = new FirstmateContext(options, this.now);
    this.sourceRead = new SourceFactsRead(options.selfSourceFactsAsync, options.selfSourceStamp);
    this.seat = new FirstmateSeat(options, {
      running: () => this.running,
      tools: (answerWhole, writingModel) =>
        buildFirstmateTools(this.toolHost(), answerWhole, writingModel),
      sequences: () => this.context.servedSequences(),
      contextChanged: () => this.context.delivery.reset(),
      onSessionEvent: (event) => this.events.onSessionEvent(event),
      drain: () => this.drainInbox(),
    });
    this.decisions = new DecisionCapture(options.tasks);
    this.quiet = new FirstmateQuiet(options.supervisor.cards.hostCards, options.broadcastEvent);
    this.asks = new AskCapture(
      options.tasks,
      (taskId, tool) => {
        this.decisions.noteTask(taskId);
        // Most tools attribute after writing. Crew control attributes BEFORE
        // attempting the action, so those callbacks confirm completion below.
        if (!["steer_crewmate", "interrupt_crewmate", "settle_task"].includes(tool)) {
          this.turn.delivered = true;
        }
      },
      () => this.turn.sourcesRead.flatMap((read) => (read.turnOrigin ? [read.turnOrigin] : [])),
    );
    this.delivery = new AnswerDeliveryCheck({
      tasks: options.tasks,
      inbox: options.inbox,
      now: () => this.now(),
      raiseNotice: (card) => options.supervisor.cards.hostCards.raiseHostCard(card),
      withdrawNotice: (id, why) => options.supervisor.cards.hostCards.withdrawHostCard(id, why),
      ...cardLookups(options.supervisor.cards),
      ending: options.supervisor.askEnding,
      observe: options.answerDelivery === "observe",
    });
    // The one-time step after the update to one thread per message keeps
    // each message open then whole, before anything judges it (INF-6115).
    options.supervisor.askEnding.carryThreads();
    // A quit mid-turn left asks open; they land now, marked failed. One whose
    // words still wait on the lane stays open for the turn that reads them.
    const stranded = options.tasks.capture.listOpenAsks().map((ask) => ask.id);
    this.asks.reconcileStranded(this.delivery.waitingOnLane());
    this.delivery.reconcile(stranded);
    this.takeBacks = new TakeBacks({
      ...options,
      asks: this.asks,
      now: () => this.now(),
      holds: (id) => this.holdsWords(id) || (this.running && this.turn.liveCaptain?.askId === id),
      steer: (input) => this.appSteer(input),
      forget: (id) => this.unreadAsks.delete(id),
      answerEnded: (id) => this.delivery.takenBack(id),
      drain: () => void this.drainInbox(),
    });
    this.lane = new FirstmateLane({
      options,
      now: this.now,
      disposed: () => this.disposed,
      running: () => this.running,
      turn: this.turn,
      seat: this.seat,
      context: this.context,
      delivery: this.delivery,
      takeBacks: this.takeBacks,
      pictures: this.pictures,
      announceLimitCut: () => this.announceLimitCut(),
      sourceFacts: () => this.sourceRead.fresh(),
      runTurn: (...turn) => this.runTurn(...turn),
      drain: () => this.drainInbox(),
    });
    this.events = new FirstmateSessionEvents({
      options,
      turn: this.turn,
      seat: this.seat,
      context: this.context,
      asks: this.asks,
      decisions: this.decisions,
      quiet: this.quiet,
      running: () => this.running,
      contextRecoveryAttempted: () => this.contextRecoveryAttempted,
      servedSources: () => this.lane.servedSources,
      appSteer: (input, first) => this.appSteer(input, first),
      emote: (emote) => {
        this.turn.delivered = true;
        this.noteDelivery({ outcome: "action", kind: "reaction", tool: "emote" });
        this.options.broadcastEvent({ type: "firstmate_emote", emote });
      },
    });
    this.takeBacks.ended(stranded);
    options.supervisor.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => this.notifyOp(wake, origin, ref),
      // Mid-turn, the turn's own end reads every message (`endTurn`).
      asksMoved: () => {
        if (!this.running) this.delivery.sweep();
      },
      cardPlaced: () => this.delivery.withdrawNotices(),
      firstmateCannotAnswer: () => this.cannotAnswerNow(),
      notifyCaptainChoice: (wake, ref) => this.notifyCaptainChoice(wake, ref),
      premiumCanServe: () => premiumCanServe(this.options),
      askAgain: (askId) => this.askAgain(askId),
      retryConverse: () => {
        this.seat.runawayRefused = false;
        this.seat.runawayStreak = 0;
        this.seat.reopenForRetry();
        // The failed turn's words wait on the lane: Retry makes them due now.
        this.options.inbox.endOutage(FIRSTMATE_RECIPIENT);
        void this.drainInbox();
      },
      converseAboutCard: (
        cardId,
        text,
        images,
        messageFiles,
        receipt,
        line,
        projectFilter,
        kept,
        captainPlace,
      ) => {
        void this.converse(
          {
            text,
            receipt,
            images,
            ...(messageFiles?.length ? { messageFiles } : {}),
            visibleCardId: cardId,
            aboutCardId: cardId,
            ...(line !== undefined ? { aboutLine: line } : {}),
            projectFilter,
            ...(captainPlace ? { captainPlace } : {}),
          },
          kept,
        );
      },
      moveFlagship: (target) => {
        void this.seat.moveFlagship(target);
      },
      declineMoveBack: () => this.seat.declineMoveBack(),
      tryAgain: (arg) => this.seat.tryAgain(arg),
      keepGoingOnCredits: (accountId) => this.seat.keepGoingOnCredits(accountId),
      redeemSavedReset: (accountKey) => this.options.redeemSavedReset?.(accountKey) ?? "sign-in",
      turnOnSavedResets: (accountKey) => this.options.turnOnSavedResets?.(accountKey) ?? "sign-in",
      checkQuiet: (now) => this.checkQuiet(now),
      pokeInbox: () => this.pokeInbox(),
    });
  }

  private witnessAcceptance(): void {
    try {
      this.options.onCaptainTurnAccepted?.();
    } catch (error) {
      // The ask is already durable. An introductory stamp cannot reject it;
      // the saved ask also excludes any uncreated introduction on recovery.
      console.warn("[firstmate] acceptance witness could not be recorded:", error);
    }
  }

  /**
   * Whether the first mate cannot answer, from the typed facts the app holds
   * (`firstmateStuck`), while the Feedback runbook that drafts a report is on.
   */
  private feedbackStuck(): FirstmateStuck | undefined {
    if (!this.options.runbooks?.isOn(FEEDBACK_RUNBOOK_ID)) return undefined;
    try {
      return firstmateStuck({
        failureCardUp: this.options.supervisor.cards.get(FIRSTMATE_FAILURE_CARD_ID) !== undefined,
        newest: this.options.tasks.capture.latestFirstmateAsk(),
      });
    } catch (caught) {
      console.warn("[firstmate] could not read whether the first mate can answer:", caught);
      return undefined;
    }
  }

  /**
   * A /feedback message while the first mate cannot answer: the app starts
   * the feedback task itself (`feedbackFromApp.ts`), attaches the message to
   * it, and never serves it to the first mate. False when the task could not
   * start, so the message goes to the first mate as any other.
   */
  private async feedbackFromApp(
    ask: AskRecord,
    stuck: FirstmateStuck,
    typed: {
      aboutCardId: string | undefined;
      taskId: string | undefined;
      captainPlace: CaptainInputPlace | undefined;
      attachments: AttachmentRef[] | undefined;
      messageFiles: MessageFile[];
    },
  ): Promise<boolean> {
    const { cards } = this.options.supervisor;
    const { tasks } = this.options;
    const card = typed.aboutCardId
      ? (cards.get(typed.aboutCardId) ?? cards.stored(typed.aboutCardId))
      : undefined;
    const task = typed.taskId ? tasks.get(typed.taskId) : undefined;
    const { title, intent, shape } = feedbackTask(askReceipt(ask), stuck, {
      ...(card ? { card: { id: card.id, title: card.title } } : {}),
      ...(task ? { task: { key: task.key || task.id, title: task.title } } : {}),
      ...(typed.captainPlace ? { place: typed.captainPlace } : {}),
    });
    let taskId: string;
    try {
      ({ taskId } = await this.options.supervisor.intake.commission({
        title,
        intent,
        shape,
        messageFiles: typed.messageFiles,
        ...(typed.attachments?.length ? { attachments: typed.attachments } : {}),
      }));
    } catch (caught) {
      console.warn("[firstmate] the app could not start a feedback task:", caught);
      return false;
    }
    try {
      tasks.capture.attachAsk(ask.id, taskId, FEEDBACK_FROM_APP_VIA, true);
      this.delivery.coveredByApp(ask.id, {
        outcome: "action",
        kind: "work",
        tool: FEEDBACK_FROM_APP_VIA,
        ref: taskId,
      });
      tasks.capture.closeAsk(ask.id, "closed");
      const record = tasks.get(taskId);
      this.keepReplyLine([ask.id], {
        text: startedReply(record?.title ?? title),
        eligibility: "completed",
      });
    } catch (caught) {
      // The task started: its record and card carry the work whatever this bookkeeping missed.
      console.warn("[firstmate] the app's feedback task could not record its message:", caught);
    }
    return true;
  }

  takeBack(askId: string): TakeBackResult {
    return this.takeBacks.takeBack(askId);
  }

  /**
   * One user turn. Resolves once the turn is accepted, not completed.
   * `kept` is the copies of the turn's pictures a reply under a card already
   * made (`CardActions.replyToCard`), never anything a view sent.
   */
  async converse(turn: TurnPayload, kept?: AttachmentRef[]): Promise<void> {
    const text = typeof turn === "string" ? turn : (turn.text ?? "");
    const images = typeof turn === "string" || !turn.images?.length ? undefined : turn.images;
    const visibleCardId =
      typeof turn === "string" ? undefined : turn.visibleCardId?.trim() || undefined;
    const aboutCardId =
      typeof turn === "string" ? undefined : turn.aboutCardId?.trim() || undefined;
    const pastCardId = typeof turn === "string" ? undefined : turn.pastCardId?.trim() || undefined;
    // The reply keeps the card and line it was typed under (INF-6115 piece 3).
    const aboutLine = typeof turn === "string" ? undefined : turn.aboutLine;
    const typedUnder =
      aboutCardId && aboutLine !== undefined ? { cardId: aboutCardId, line: aboutLine } : undefined;
    // The filter rides every input until the captain's next message says otherwise.
    if (typeof turn !== "string" && turn.projectFilter !== undefined)
      this.context.captainFilter = turn.projectFilter ?? undefined;
    const trimmed = text.trim();
    if (!trimmed && !images) return;
    // An accepted turn owns copies of its pictures before anything records
    // or acknowledges it, so a parked or retried turn still has its bytes.
    const attachments =
      images && kept?.length === images.length
        ? kept
        : images
          ? keepImages(randomUUID(), images)
          : undefined;
    const tagSuggestion = typeof turn === "string" ? undefined : turn.tagSuggestion;
    const captainPlace = typeof turn === "string" ? undefined : turn.captainPlace;
    // The ask row exists before anything runs (capture, P1): the open card
    // or the record card is the hint the fallback prefers.
    const hintTaskId = this.resolveHint(turn, visibleCardId, pastCardId);
    const correctionOf = this.takeBacks.replaces(turn);
    // Read before this message opens, so the newest message is the one before it.
    const stuck =
      correctionOf === undefined && isFeedbackRequest(trimmed) ? this.feedbackStuck() : undefined;
    const ask = this.asks.open({
      text: trimmed,
      ...(typeof turn !== "string" && turn.receipt !== undefined ? { receipt: turn.receipt } : {}),
      captainText: typeof turn === "string" ? undefined : turn.captainText,
      images: images?.map((image) => ({ mimeType: image.mimeType })),
      attachments,
      messageFiles: typeof turn === "string" ? [] : (turn.messageFiles ?? []),
      hintTaskId,
      ...(typeof turn !== "string" && turn.retryOf ? { retryOf: turn.retryOf } : {}),
      ...(typedUnder ? { typedUnder } : {}),
      ...(correctionOf ? { correctionOf } : {}),
    });
    // The feed line is the receipt: fire before session work so submit
    // is visible even when Firstmate is already mid-turn (steer path).
    this.options.broadcastEvent(receiptOf(ask));
    // Opening made this message current; a turn already running has not read
    // it, so its tools must keep crediting the message that turn read, on the
    // app's /feedback path too.
    this.asks.select([...this.turn.read].at(-1));
    if (
      stuck &&
      (await this.feedbackFromApp(ask, stuck, {
        aboutCardId,
        taskId: typeof turn === "string" ? undefined : turn.taskId,
        captainPlace,
        attachments,
        messageFiles: typeof turn === "string" ? [] : (turn.messageFiles ?? []),
      }))
    ) {
      this.witnessAcceptance();
      return;
    }
    this.takeBacks.handing(ask.id);
    if (correctionOf) this.takeBacks.replaced(correctionOf, trimmed);
    const accepted: AcceptedSteer = {
      words: trimmed,
      attachments,
      aboutCardId,
      askId: ask.id,
      ...(tagSuggestion ? { tagSuggestion } : {}),
      ...(captainPlace ? { place: captainPlace } : {}),
    };
    this.witnessAcceptance();
    const unavailable = this.options.knowledge?.availability();
    if (unavailable?.state === "unavailable") {
      const problem = `Your first mate has paused new work because standing directions could not be read. ${unavailable.reason}`;
      this.park(accepted);
      this.replyToLastMessage([ask.id], plainProblem(problem));
      this.settleTurn({ trigger: "captain", failed: true, reason: "error" });
      this.delivery.endTurn({ asks: [ask.id], held: true, unread: [] });
      return;
    }
    // The first source read can outlive an idle model change or an inbox
    // drain. Acquire the attachment only after it finishes, as drainInbox
    // does, so neither a steer nor admission retains a conversation replaced
    // meanwhile; later turns take the newest read at once.
    const sourceFacts = this.options.selfSourceFactsAsync
      ? await this.sourceRead.forCaptain()
      : undefined;
    if (this.disposed || this.takeBacks.dropped(ask.id)) return;
    const session = await this.seat.ensureSession();
    if (this.takeBacks.dropped(ask.id)) return;
    if (!session && this.seat.pausedAtAttach) {
      // Paused at the attach: the words wait on the inbox like admission's.
      this.park(accepted);
      this.keptReceipt(ask.id);
      return;
    }
    if (!session) {
      // No session could be built: the card is up, and Retry serves the
      // same durable message once a session can start.
      this.park(accepted);
      this.replyToLastMessage([ask.id], plainProblem(this.seat.sessionFailure));
      this.settleTurn({ trigger: "captain", failed: true, reason: "no_session" });
      this.delivery.endTurn({ asks: [ask.id], held: true, unread: [] });
      return;
    }
    // Built for the session that reads it: admission may replace the
    // session and renewed instructions may start it over, and either makes
    // the next context complete.
    const contextNow = () =>
      this.context.forTurn(
        visibleCardId,
        hintTaskId,
        typedUnder,
        pastCardId,
        sourceFacts,
        captainPlace,
      );
    // Only the first pictures ride to the model; the words say how many more came.
    const riding = images ? ridingAndMore(images).riding : undefined;
    const userBody = renderWake(
      captainTurn(trimmed, false, attachments, undefined, ask.through, tagSuggestion),
    );
    const userSegment: ServedSegmentInput = { kind: "user", body: userBody, origin: "captain" };
    const captainOnly = (context: string): ServedInput => ({
      framed: frameServedInput([{ kind: "context", body: context }, userSegment]),
    });
    if (this.delivery.servedAlone) {
      // The running turn is an answer-delivery retry, which may only show an
      // answer: a new message would meet its refusals if it rode in as a
      // steer, so it waits on the lane for a turn of its own, and the retry
      // does not judge a message it never read. So does a turn reading an
      // answer an earlier message waits on: a card for the new message must
      // not count as the earlier one's answer.
      this.park(accepted);
      this.unreadAsks.add(ask.id);
      return;
    }
    if (session.isStreaming() || this.running) {
      // The user interrupting is the captain speaking: record first, then
      // steer. The row is the durable copy - a rejected or lost steer is
      // redelivered from the inbox instead of silently vanishing. The
      // captain is now waiting, so the rest of the turn runs at the captain
      // level even when it began as a low operational drain (WI-13).
      if (images && this.pictures.holds(session, () => this.park(accepted))) return;
      session.setThinkingLevel(this.captainThinking);
      await this.steerRecorded(session, captainOnly(contextNow()), accepted, riding);
      return;
    }
    // The pre-turn admission check: the flagship binding is re-decided only
    // here, at the idle boundary - never mid-turn.
    const admitted = await this.seat.admitTurn(session);
    if (this.takeBacks.dropped(ask.id)) return;
    if (!admitted) {
      this.park(accepted);
      this.keptReceipt(ask.id);
      return;
    }
    if (this.delivery.servedAlone) {
      this.park(accepted);
      this.unreadAsks.add(ask.id);
      return;
    }
    if (admitted.isStreaming() || this.running) {
      if (images && this.pictures.holds(admitted, () => this.park(accepted))) return;
      admitted.setThinkingLevel(this.captainThinking);
      await this.steerRecorded(admitted, captainOnly(contextNow()), accepted, riding);
      return;
    }
    if (images && this.pictures.holds(admitted, () => this.park(accepted))) {
      // The operational rows waiting with it are served without it.
      void this.drainInbox();
      return;
    }
    this.seat.serveInstructionsAt(admitted);
    this.announceLimitCut();
    // WI-13 (captain ruling D5): judgment where the captain is watching.
    admitted.setThinkingLevel(this.captainThinking);
    // The wake diet: a captain turn is never delayed and carries the pending
    // operational wakes with it (before the user segment so they read as
    // context, not the question), so a coalesced op drain does not fire
    // seconds later for facts this turn already holds. The rows ride the
    // ack-after-handling contract like any drained batch.
    this.lane.clearCoalesceTimer();
    // The one retry, and an answer a captain's message waits on, are served
    // alone (drainInbox), never carried on a captain turn.
    const served = this.pictures.serve(
      this.options.inbox
        .pending(FIRSTMATE_RECIPIENT, this.now(), { limit: 20 })
        .filter(
          (row) =>
            row.facts?.kind !== "answer-missing" && this.delivery.waitingOn(row).length === 0,
        ),
      admitted,
    );
    const pending = served.rows;
    const turnImages = [...(riding ?? []), ...(served.images ?? [])];
    const context = contextNow();
    const input =
      pending.length > 0 ? servedTurn(context, pending, userSegment) : captainOnly(context);
    this.options.inbox.markDelivered(pending.map((row) => row.id));
    this.lane.serveSources(pending);
    this.delivery.adopt(pending);
    this.turn.aboutCardId = aboutCardId;
    // The live words ride no row: a cut-off turn parks them (runTurn).
    this.turn.liveCaptain = accepted;
    void this.runTurn(
      admitted,
      input,
      this.captainThinking,
      turnImages.length > 0 ? turnImages : undefined,
      pending.length > 0
        ? pending.map((row) => ({ id: row.id, attempts: row.attempts }))
        : undefined,
    );
  }

  /**
   * The turn about to be served opens with why the last one stopped, when
   * the seat's own time limit cut it: the row is queued here, not at the
   * cut, so it rides that turn instead of draining as a turn of its own.
   */
  private announceLimitCut(): void {
    const limit = this.events.limitCut;
    if (!limit) return;
    this.events.limitCut = undefined;
    // Always a new row: a second cut soon after the first is a fact of its own.
    this.options.inbox.enqueue(
      FIRSTMATE_RECIPIENT,
      { facts: { kind: "turn-resumed", stopped: "time-limit", limit } },
      undefined,
      "agent",
    );
  }

  /** The pictures a turn serves, and the messages with pictures it holds. */
  private readonly pictures = new FirstmatePictures({
    readsPictures: (ref) => this.options.readsPictures?.(ref),
    unavailable: (caught) => {
      const why =
        caught instanceof AttachmentUnavailableError
          ? caught.message
          : "a picture could not be read.";
      this.options.broadcastEvent({
        type: "firstmate_note",
        text: `A message of yours is waiting: ${why} Send it again with the picture.`,
      });
    },
    raiseCard: (model) => this.seat.raisePicturesCard(model),
    withdrawCard: () => this.seat.withdrawPicturesCard("served"),
  });

  /**
   * The task a turn points at without saying so: an explicit record-card
   * task id, else the on-screen card's task, else the decision row an
   * on-screen Firstmate decision card carries. A hint only - the fallback
   * prefers it, the tools decide.
   */
  private resolveHint(
    turn: TurnPayload,
    visibleCardId: string | undefined,
    pastCardId?: string,
  ): string | undefined {
    const tasks = this.options.tasks;
    if (typeof turn !== "string") {
      const explicit = turn.taskId?.trim();
      if (explicit && tasks.get(explicit)) return explicit;
    }
    const past = pastCardId ? this.options.supervisor.cards.past(pastCardId) : undefined;
    if (past?.taskId && tasks.get(past.taskId)) return past.taskId;
    if (!visibleCardId) return undefined;
    const card = this.options.supervisor.cards.snapshot().find((c) => c.id === visibleCardId);
    if (!card) return undefined;
    if (card.taskId && tasks.get(card.taskId)) return card.taskId;
    return tasks.capture.openDecisionFor(card.id)?.id;
  }

  /**
   * The captain's words parked on the lane as theirs - the words only, with
   * the pictures their message keeps; the drain frames them under a fresh
   * context block. Answers the row's id.
   */
  private park({
    words,
    attachments,
    aboutCardId,
    askId,
    tagSuggestion,
    place,
  }: AcceptedSteer): number {
    const through = askId ? this.options.tasks.capture.getAsk(askId)?.through : undefined;
    return this.options.inbox.enqueue(
      FIRSTMATE_RECIPIENT,
      captainTurn(words, false, attachments, askId, through, tagSuggestion, place),
      captainTurnRef(aboutCardId),
      "captain",
    );
  }

  /**
   * Record-first steering (the durable-inbox contract): the row is written
   * before the steer, acknowledged when the session accepts it, and left
   * pending - to be drained as an ordinary turn - when the steer fails.
   * Images ride the live steer only; the durable copy says so, so a
   * redelivered turn never silently loses attachments.
   */
  private async steerRecorded(
    session: ModelSession,
    input: ServedInput,
    steer: AcceptedSteer,
    images: Array<{ mimeType: string; data: string }> | undefined,
  ): Promise<void> {
    const { askId } = steer;
    const id = this.park(steer);
    this.expectRead(input.framed.text, askId ? [askId] : []);
    if (askId) this.takeBacks.handing(askId, true);
    try {
      await session.steer(input.framed.text, images);
      this.options.inbox.ack([id]);
      this.decisions.noteSteer(input);
      this.acceptedSteers.push(steer);
      this.steerTexts.set(steer, input.framed.text);
    } catch {
      // The row stays pending; the next drain delivers it as a turn, and that
      // turn reads the message, so this one does not judge it.
      if (!askId) return;
      this.unreadAsks.add(askId);
      this.takeBacks.handing(askId);
    }
  }

  /**
   * A captain's words steered into this turn that the turn never read go
   * back on the durable inbox as a parked captain turn, which the drain at
   * the turn's end serves as a turn of their own. The window is the turn's
   * own tail: the run has made its last check of the queue, or has ended
   * while this turn is still closing, and a steer then would otherwise wait
   * unseen - its row already acknowledged - for whatever turn came next.
   * Runs with `running` already false and nothing awaited since, so no new
   * steer can land between the look and the park. Returns the steers the
   * turn did read.
   */
  private redeliverUndeliveredSteers(session: ModelSession): AcceptedSteer[] {
    const accepted = this.acceptedSteers;
    this.acceptedSteers = [];
    // A fold's recovery steer is the app's own: an unread one leaves the
    // recovery set for the next input instead.
    const undelivered = session
      .takeUndeliveredSteers()
      .filter((text) => !this.recoverySteers.has(text));
    this.recoverySteers.clear();
    if (undelivered.length === 0) return accepted;
    // Each text handed back is the steer it was sent as, oldest first: a
    // session may refuse one steer and take a later one. A text matching
    // none falls back to the newest steer left, as a queue delivering
    // oldest first leaves its newest.
    const left = [...accepted];
    const unread = new Set<AcceptedSteer>();
    for (const text of undelivered) {
      const at = left.findIndex((steer) => this.steerTexts.get(steer) === text);
      const [steer] = left.splice(at >= 0 ? at : left.length - 1, 1);
      if (steer) unread.add(steer);
    }
    for (const steer of accepted) {
      if (!unread.has(steer)) continue;
      this.park(steer);
      if (steer.askId) this.unreadAsks.add(steer.askId);
    }
    return accepted.filter((steer) => !unread.has(steer));
  }

  /**
   * Queue a typed operational wake on the durable inbox. The row is acknowledged only when the
   * turn that consumed it ends without error, so a quit or a failed turn
   * re-presents the message instead of losing it. An op repeating the
   * lane's last one is not a new event (WI-3). The caller names the wake's
   * origin; that stamp, not the `[fm-op]` wording, is what the turn is
   * classified by. Answers the queued row's id, or null when nothing new
   * was queued.
   */
  notifyOp(wake: TypedWake, origin: ServedWakeOrigin, ref?: string): number | null {
    const id = this.options.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
    if (id === null) return null;
    void this.drainInbox();
    return id;
  }

  /**
   * Why a Start sent now would not be read: the seat is paused, or its lane
   * is waiting out a provider outage (docs/inbox.md). A busy turn is neither.
   */
  private cannotAnswerNow(): string | undefined {
    if (this.seat.paused) return "your first mate is paused";
    if (this.options.inbox.outage(FIRSTMATE_RECIPIENT).failures > 0)
      return "your first mate is waiting out a provider outage";
    return undefined;
  }

  private notifyCaptainChoice(wake: TypedWake, ref?: string): void {
    this.options.inbox.enqueue(FIRSTMATE_RECIPIENT, wake, ref, "captain");
    void this.drainInbox();
  }

  startDeliveryAtBoot(): void {
    this.pokeInbox();
    // Warm the source facts so the captain's first message does not wait for the walk.
    void this.sourceRead.fresh();
  }

  /** A delivery-attempt poke (boot, the supervisor's shared tick). */
  pokeInbox(): void {
    this.seat.checkSeat();
    void this.drainInbox();
  }

  /** The purge control resets the rolling session (captain decision Q4). */
  async reset(): Promise<void> {
    this.lane.clearCoalesceTimer();
    await this.seat.forget();
    this.options.inbox.deleteFor(FIRSTMATE_RECIPIENT);
    this.delivery.lanePurged();
  }

  /** The quit: settles once an attach in flight has stopped (`FirstmateSeat.dispose`). */
  dispose(): Promise<void> {
    this.disposed = true;
    this.lane.clearCoalesceTimer();
    return this.seat.dispose();
  }

  /**
   * The rolling session is in a turn or opening: its files are not to be
   * written by anyone else now (`SavedOutsideData`).
   */
  conversationBusy(): boolean {
    return (
      this.running || this.seat.creating !== undefined || Boolean(this.seat.session?.isStreaming())
    );
  }

  /** A live session holds the rolling session's files. */
  conversationHeld(): boolean {
    return this.running || this.seat.creating !== undefined || this.seat.session !== undefined;
  }

  /**
   * Let go of the rolling session between turns, so a pass can write its
   * files again whole; the next turn re-opens them. False while busy.
   */
  async releaseConversation(): Promise<boolean> {
    if (this.conversationBusy()) return false;
    const session = this.seat.session;
    this.seat.detach();
    await session?.closed().catch(() => {});
    return true;
  }

  /** Peek for Observe: the orchestrator is mid-turn. */
  isBusy(): boolean {
    return this.running || Boolean(this.seat.session?.isStreaming());
  }

  /**
   * The receipt for a captain message the paused seat keeps (FI3-592): the
   * reply line beside the message says it at once, and one feed line per
   * message keeps it, so the captain sees where his words went even after
   * he closed the pause card, which asks only once. It names what stopped
   * the seat and the way back; "answering again" follows when it serves.
   * A message kept for any other reason (a sign-in rewriting the store, an
   * answer-delivery retry) says nothing here.
   */
  private keptReceipt(askId: string): void {
    const paused = this.seat.paused;
    const flagship = this.options.flagship;
    if (!paused || !flagship) return;
    const pause = flagship.pause(paused.accountId);
    if (!pause) return;
    const providerId =
      flagship.providerOf(paused.accountId) ?? this.options.settings.getFirstmateModel()?.provider;
    const providerName = providerId ? flagship.providerNameOf(providerId) : "its provider";
    const text = keptMessageWords(
      flagship.pauseSentence(paused.accountId, pause),
      pause.class,
      providerName,
      flagship.accessOf(paused.accountId) !== undefined,
    );
    this.keepReplyLine([askId], { text, eligibility: "queued" });
    this.options.broadcastEvent({ type: "firstmate_note", text });
  }

  /** A quota refresh may un-pause the orchestrator: read the way back, then drain. */
  onQuotaRefreshed(): void {
    this.seat.checkSeat();
    void this.drainInbox();
  }

  /**
   * A cut-off was recorded or cleared on an account (`AccountVault
   * .onCutOffChange`): the seat reads its way back now, as the crew lanes
   * do, rather than at the next tick - a changed login or client, or a
   * refusal a crewmate met on the seat's own account.
   */
  onCutOffChanged(): void {
    this.seat.checkSeat();
    void this.drainInbox();
  }

  /**
   * The dev-only local seat changed under Settings: it binds at an idle
   * boundary (`FirstmateSeat.setLocalOrchestrator`).
   */
  setLocalOrchestrator(seat: LocalOrchestratorSeat | undefined): Promise<void> {
    return this.seat.setLocalOrchestrator(seat);
  }

  /** Peek for Observe: the model this rolling session is on. */
  modelRef(): { provider: string; id: string } | null {
    return this.seat.modelRef();
  }

  /** The attached session's file, whichever seat serves it; null before one attaches. */
  sessionFile(): string | null {
    return this.seat.sessionFile();
  }

  /** Rebind the rolling session to another account at an idle boundary (`FirstmateSeat.rebind`). */
  rebind(accountId: string, note?: string): Promise<ModelSession | undefined> {
    return this.seat.rebind(accountId, note);
  }

  /** The account the current attachment is bound to (settings surface). */
  boundAccount(): string | undefined {
    return this.seat.boundAccountId;
  }

  /** An explicit flagship pin change in Settings (`FirstmateSeat.applyAccountSetting`). */
  applyAccountSetting(): Promise<void> {
    return this.seat.applyAccountSetting();
  }

  applyModelSetting(model: { provider: string; id: string } | null): Promise<void> {
    return this.seat.applyModelSetting(model);
  }

  /** The captain's Recheck allowance (`FirstmateSeat.recheckAllowance`). */
  recheckAllowance(options: { fromCard?: boolean } = {}): Promise<QuotaSnapshotView | undefined> {
    return this.seat.recheckAllowance(options);
  }

  /** A sign-in or sign-out is about to rewrite an account's store (`FirstmateSeat.holdSeatFor`). */
  holdSeatFor(accountId: string): Promise<() => void> {
    return this.seat.holdSeatFor(accountId);
  }

  /** A custom connection is removed without changing the saved seat choice. */
  disconnectAccount(accountId: string): Promise<void> {
    return this.seat.disconnectAccount(accountId);
  }

  /** Local preflight's chosen model, or its normal initial Auto choice; never opens a session. */
  preflightModel(): { provider: string; id: string } | undefined {
    return this.seat.preflightModel();
  }

  /** Read, or accepted as a steer; delivery still waits on the read (docs/task-capture.md). */
  private holdsWords(askId: string): boolean {
    const steered = this.acceptedSteers.some((steer) => steer.askId === askId);
    return this.running && (this.turn.read.has(askId) || steered);
  }

  /**
   * The captain's messages the running turn holds, oldest first: those they
   * sent into it - live words, a parked captain turn, a steer - read or
   * accepted as a steer. A message another wake carries back for judging is
   * read but not held: its words are not served.
   */
  private heldMessages(): string[] {
    if (!this.running) return [];
    const steered = this.acceptedSteers.flatMap((steer) => (steer.askId ? [steer.askId] : []));
    const sent = new Set([...this.delivery.spokenAsks(), ...steered]);
    return [...new Set([...[...this.turn.read].filter((id) => sent.has(id)), ...steered])];
  }

  /** The words of the captain's messages, by their saved message. */
  private wordsOf(askIds: readonly string[]): string[] {
    return askIds.flatMap((id) => {
      const text = this.options.tasks.capture.getAsk(id)?.text.trim();
      return text ? [text] : [];
    });
  }

  /**
   * Every word of the captain's the turn read - messages, clicks' labels and
   * other acts of theirs - for the digest a seat move carries.
   */
  private heldWords(): string[] {
    const acts = this.turn.sourcesRead.flatMap(({ source }) =>
      source.kind === "click"
        ? [source.label]
        : source.kind === "act" && source.words
          ? [source.words]
          : [],
    );
    return [...this.wordsOf(this.heldMessages()), ...acts];
  }

  /**
   * The refusal for an action that left its source to the turn while the
   * turn holds a message of the captain's beside another source; nothing
   * when it holds only the captain's messages, or none of them.
   */
  private besideSources(): string | undefined {
    const messages = this.heldMessages();
    const reads = this.turn.sourcesRead;
    return messages.length > 0 && reads.length > 0
      ? messageBesideSourcesRefusal(messages, reads)
      : undefined;
  }

  /**
   * The running action's authority: its named source's, never the turn's
   * (INF-11307, "Per action"). Messages this turn holds, named with ask_id,
   * give the captain's full authority with their words; a named run, click or
   * report its own. An action that names neither, or names only messages the
   * turn does not hold, takes the turn's latest message when the turn holds
   * only the captain's messages, and otherwise what the other sources agree
   * on (`unnamedAuthority`). Where the host would have to pick, an action is
   * refused with the names it may give, unless it answers none of the
   * captain's messages (`ask_id ""`), which takes the least the sources give;
   * outside an action, as a tool that names no source reads it, the pick is
   * no authority.
   */
  private authority(lenient = false): ActionAuthority {
    const named = this.asks.actionSource();
    const reads = this.turn.sourcesRead;
    const messages = this.heldMessages();
    // A message only this turn holds gives the captain's authority: an
    // earlier one names what the work answers, never who asked it now, so an
    // action naming only earlier ones resolves as one naming no message.
    const held = named?.messages.filter((id) => messages.includes(id)) ?? [];
    if (held.length > 0) return messageAuthority(this.wordsOf(held));
    if (named?.origin) {
      const read = reads.find((entry) => entry.turnOrigin === named.origin);
      return read ? sourceAuthority(read.source) : NO_AUTHORITY;
    }
    const others = reads;
    const omitted = !named || named.omitted || named.messages.length > 0;
    if (omitted && messages.length > 0) {
      if (others.length > 0) {
        if (lenient || !named) return NO_AUTHORITY;
        throw new Error(messageBesideSourcesRefusal(messages, others));
      }
      const current = this.asks.current()?.id;
      const latest = current && messages.includes(current) ? current : messages.at(-1);
      return messageAuthority(this.wordsOf(latest ? [latest] : []));
    }
    const unnamed = unnamedAuthority(others);
    if (!("refused" in unnamed)) return unnamed;
    if (!omitted) return leastAuthority(others);
    if (lenient || !named) return NO_AUTHORITY;
    throw new Error(unnamed.refused);
  }

  /** Accepted mid-turn steers carrying a captain message that the session has not yet marked read. */
  private unreadSteers(): string[] {
    if (!this.running) return [];
    const ids: string[] = [];
    for (const steer of this.acceptedSteers) {
      if (steer.askId && !this.turn.read.has(steer.askId) && !ids.includes(steer.askId)) {
        ids.push(steer.askId);
      }
    }
    return ids;
  }

  private toolHost(): FirstmateToolHost {
    return {
      options: this.options,
      turn: this.turn,
      asks: this.asks,
      decisions: this.decisions,
      delivery: this.delivery,
      appDispatch: () => this.appDispatch,
      noteDelivery: (entry, under, answers) => this.noteDelivery(entry, under, answers),
      holdsWords: (askId) => this.holdsWords(askId),
      unreadSteers: () => this.unreadSteers(),
      besideSources: () => this.besideSources(),
      authority: () => this.authority(),
      replyEmote: (emote) => this.replyEmote(emote),
      sessionFile: () => this.sessionFile(),
    };
  }

  /**
   * The host's own reply emotes (captain's board verdict, 2026-09-22,
   * trigger C): a steer delivered nods, a note kept tucks, a personalize
   * applied ticks - on a captain turn only, because a reply answers the
   * captain, and an operational or scheduled wake answers nobody. The
   * character holds it until the turn ends (renderer character/machine.ts),
   * and so does the line above it with the app's own words (FI3-1077),
   * marked automatic so the Firstmate's own words for the same reply win.
   */
  private replyEmote(emote: HostReplyEmote): void {
    if (this.authority(true).origin !== "captain-turn") return;
    this.turn.replyFacts.app = AUTOMATIC_EMOTE_WORDS[emote];
    this.options.broadcastEvent({
      type: "firstmate_emote",
      emote,
      text: AUTOMATIC_EMOTE_WORDS[emote],
      automatic: true,
    });
  }

  /**
   * The complete context block, as a context that has read nothing would
   * get it (`FirstmateContext.buildContextBlock`).
   */
  buildContextBlock(
    visibleCardId?: string,
    hintTaskId?: string,
    aboutCardId?: string,
    pastCardId?: string,
    filter?: ProjectFilter,
  ): string {
    return this.context.buildContextBlock(
      visibleCardId,
      hintTaskId,
      aboutCardId ? { cardId: aboutCardId } : undefined,
      pastCardId,
      filter,
    );
  }

  /** The first mate's turn: its text and its tools' answers always name the app's tools as tools. */
  private runTurn(
    session: ModelSession,
    input: ServedInput,
    thinkingLevel: FirstmateThinkingLevel,
    images?: Array<{ mimeType: string; data: string }>,
    inboxRows?: { id: number; attempts: number }[],
  ): Promise<void> {
    return withAppToolWords("tools", () =>
      this.turnInWords(session, input, thinkingLevel, images, inboxRows),
    );
  }

  private async turnInWords(
    session: ModelSession,
    input: ServedInput,
    thinkingLevel: FirstmateThinkingLevel,
    images: Array<{ mimeType: string; data: string }> | undefined,
    inboxRows: { id: number; attempts: number }[] | undefined,
  ): Promise<void> {
    this.running = true;
    beginTurn(this.turn);
    // The captain's live words ride no row (`liveCaptain`); a parked copy is typed the same.
    this.events.wokenBy = this.turn.liveCaptain
      ? "captain-turn"
      : batchWakeKind(this.options.inbox, inboxRows?.map((row) => row.id) ?? []);
    // A parent whose last part this turn closes waits for the turn's end (INF-4509).
    this.options.supervisor.intake.firstmateTurnBegan();
    this.quiet.began();
    if (!inboxRows) this.lane.servedSources.clear();
    if (this.turn.liveCaptain?.askId) this.delivery.spoke(this.turn.liveCaptain.askId);
    this.expectRead(
      input.framed.text,
      [
        ...this.delivery.adoptedAsks(),
        ...(this.turn.liveCaptain?.askId ? [this.turn.liveCaptain.askId] : []),
      ],
      inboxRows?.map((row) => row.id) ?? [],
    );
    const localTurn = this.seat.boundLocal;
    // Tools attach only to messages the backend has actually read.
    this.asks.beginTurn();
    this.asks.select(undefined);
    // The policy-step boundary (R2): the decision opens as the input is
    // served and closes once its asks, inbox rows and effects are settled.
    this.decisions.begin({
      tag: "fm",
      producer: {
        actor: "firstmate",
        role: "firstmate",
        model: session.modelRef() ?? null,
        accountId: this.seat.boundAccountId ?? null,
        thinkingLevel,
      },
      contract: {
        version: FIRSTMATE_CONTRACT_VERSION,
        promptSha: this.seat.promptSha ?? firstmatePromptSha(),
        toolsSha: this.seat.toolsSha,
      },
      input,
    });
    this.options.broadcastEvent({ type: "firstmate_state", busy: true });
    let threw = false;
    try {
      await this.asks.outsideActions(() => session.prompt(input.framed.text, images));
      if (
        localTurn &&
        !this.turn.failed &&
        this.options.tasks.capture.listOpenAsks().some((ask) => this.turn.read.has(ask.id)) &&
        !this.turn.delivered &&
        !(this.turn.aboutCardId && String(this.turn.closingText ?? "").trim())
      ) {
        throw new Error(
          "The local model finished without showing an answer or taking an action. Try again or choose a different model.",
        );
      }
    } catch (caught) {
      // The thrown channel: Pi's pre-request auth preflight lands here, so
      // route through the same auth-vs-generic dispatch as session failures.
      threw = true;
      const message = caught instanceof Error ? caught.message : String(caught);
      this.turn.error = message;
      this.turn.failureKind ??= turnFailureReason(message, false);
      this.seat.noteRunaway(message);
      this.seat.raiseSessionFailureCard(message);
    } finally {
      // A quit cut this turn: nothing it read is answered, acknowledged or
      // judged now. Its lane rows stay in flight and its messages open, so the
      // next boot reconciles it as it does a crash (docs/task-capture.md).
      (this.options.step ?? unstepped)("firstmate-turn-end", () => {
        if (this.disposed) this.running = false;
        else
          this.closeTurn(
            session,
            endedTurn(this.turn, threw, this.contextRecoveryAttempted),
            inboxRows,
          );
        this.options.supervisor.intake.firstmateTurnEnded(!this.disposed);
      });
    }
  }

  /**
   * The end of a turn that settled while the app runs: its lane rows are
   * acknowledged or released, its messages filed and judged, and the lane
   * drained again.
   */
  private closeTurn(
    session: ModelSession,
    end: TurnEnd,
    inboxRows: { id: number; attempts: number }[] | undefined,
  ): void {
    let asks: { id: string; taskId: string | null; via: string | null }[] = [];
    // The messages this turn read, as they stood before its close filed them.
    let readAsks: string[] = [];
    // Ack after handling: the batch is deleted only when the turn ended
    // clean. A turn that failed at the provider (provider failures resolve
    // rather than throw, so the turn_failed flag counts) takes the honest
    // retry (docs/inbox.md): no attempt spent, backing off - and never
    // before a spent allowance's reset. One that threw spends its attempt
    // and is due again one grace later.
    // Set by the turn's own events, which the reset above cannot see.
    const failed = end.failure !== undefined;
    const cutOff = end.failure?.cutOff;
    const pausing = end.failure?.pausing ?? false;
    if (inboxRows && inboxRows.length > 0) {
      const ids = inboxRows.map((row) => row.id);
      if (end.kind === "failed") {
        this.options.inbox.releaseAfterProviderFailure(
          ids,
          cutOff?.resetsAt !== undefined ? { notBefore: cutOff.resetsAt } : {},
        );
      } else if (end.kind === "broke") {
        this.options.inbox.release(ids);
        if (inboxRows.some((row) => row.attempts + 1 === INBOX_ATTEMPT_MAX)) {
          // The firstmate lane never escalates to a card - operational
          // messages have nowhere else to go - but the repeated failure
          // is said once in the feed instead of staying invisible.
          this.options.broadcastEvent({
            type: "firstmate_note",
            text: `Operational updates could not be handled after ${INBOX_ATTEMPT_MAX} attempts; they retry when your first mate recovers.`,
          });
        }
      } else {
        this.options.inbox.ack(ids);
      }
      // A Start this turn read and did not start begins as it is.
      const began = this.options.supervisor.hostOps.firstmateTurnEnded(ids, end.kind);
      this.options.inbox.ack(began);
    }
    // The provider answered: whatever was backing off on this lane is due now.
    if (!failed) this.options.inbox.endOutage(FIRSTMATE_RECIPIENT);
    // The captain's live words ride no row until here.
    const live = this.turn.liveCaptain;
    this.turn.liveCaptain = undefined;
    if (failed) {
      // Retry drains the original words, never re-sends them. A thrown
      // turn's unread tail still uses redeliverUndeliveredSteers below.
      const words = [
        ...(live ? [live] : []),
        ...this.acceptedSteers.filter(
          (entry) =>
            end.kind !== "broke" || pausing || (entry.askId && this.turn.read.has(entry.askId)),
        ),
      ];
      this.acceptedSteers =
        end.kind === "broke" && !pausing
          ? this.acceptedSteers.filter((entry) => !entry.askId || !this.turn.read.has(entry.askId))
          : [];
      const ids = words.map((entry) => this.park(entry));
      if (!pausing) {
        this.options.inbox.markDelivered(ids);
        this.options.inbox.releaseAfterProviderFailure(
          ids,
          cutOff?.resetsAt !== undefined ? { notBefore: cutOff.resetsAt } : {},
        );
      }
    } else {
      this.options.supervisor.cards.hostCards.withdrawHostCard(
        FIRSTMATE_FAILURE_CARD_ID,
        "recovered",
      );
    }
    this.takeBacks.beforeFloor();
    // The capture floor (P1): whatever no tool attached lands now - on
    // the hinted task, else as its own question task. A failed turn files
    // too, apart from a message whose words now wait on the lane for a
    // retry: the turn that serves them again attaches and closes it.
    // Never lets a bookkeeping fault take the turn down with it.
    try {
      const turnAsks = this.options.tasks.capture.listOpenAsks().map((ask) => ask.id);
      readAsks = turnAsks.filter((id) => this.turn.read.has(id));
      const waiting = this.delivery.waitingOnLane();
      this.asks.endTurn({
        asks: readAsks.filter((id) => !waiting.includes(id)),
        failed,
        closingText: this.turn.closingText,
        error: end.failure?.error,
      });
      asks = readAsks.map((id) => {
        const ask = this.options.tasks.capture.getAsk(id);
        return { id, taskId: ask?.taskId ?? null, via: ask?.attachedVia ?? null };
      });
    } catch (caught) {
      console.warn("[firstmate] ask capture failed at turn end:", caught);
    }
    const decision = this.decisions.finish({
      served: session.servedState(),
      outcome: failed ? "failed" : "clean",
      error: end.failure?.error,
      inbox: inboxRows && inboxRows.length > 0 ? (failed ? "released" : "acked") : "none",
      asks,
    });
    // A scheduled prompt this turn handled is handled in its rule's history,
    // with the work it touched and its closing words (docs/automation.md).
    if (decision) {
      try {
        this.options.scheduler?.noteDecision(decision, this.turn.closingText);
      } catch (caught) {
        console.warn("[firstmate] automation history failed at turn end:", caught);
      }
    }
    // A turn that read the captain's words answered the captain, whatever
    // else its batch carried.
    const trigger = this.heldWords().length > 0 ? "captain" : "operation";
    this.recordDigest(failed);
    const recoverContext = end.failure?.recoverContext ?? false;
    if (!failed) this.contextRecoveryAttempted = false;
    if (recoverContext) {
      this.contextRecoveryAttempted = true;
      // Keep the old transcript and the failed decision; only forget this backend's
      // resume pointer. The normal durable lane owns redelivery, including steers.
      const backend = session.resume()?.backend;
      if (backend === "claude") this.options.settings.setFirstmateClaudeSession(null);
      else if (backend === "antigravity") {
        this.options.settings.setFirstmateAntigravitySession(null);
      } else this.options.settings.setFirstmateSessionFile(null);
      const recent = digestFor(this.options.settings.getFirstmateSeatDigest(), "");
      this.options.inbox.enqueue(
        FIRSTMATE_RECIPIENT,
        `[fm-op] The previous conversation reached the model's context limit. A fresh conversation starts with this bounded recent-turn digest. Check the task records before repeating any action.\n${JSON.stringify(recent)}`,
        "context-recovery",
        "agent",
      );
      // The changed conversation, like Retry, makes the kept words due now.
      this.options.inbox.endOutage(FIRSTMATE_RECIPIENT);
      this.options.broadcastEvent({
        type: "firstmate_note",
        text: "Your first mate reached the conversation limit and is continuing with recent context in a new conversation.",
      });
    }
    this.settleTurn(
      end.failure
        ? {
            trigger,
            failed: true,
            reason: end.failure.reason,
          }
        : { trigger, failed: false },
    );
    this.running = false;
    const tookIn = this.redeliverUndeliveredSteers(session);
    if (recoverContext) this.seat.detach();
    this.quiet.clear();
    // The closing words are the line under every card reply this turn read -
    // its own about card, and one the captain sent while it ran - unless it
    // already wrote there. They name no captain message, so they answer
    // none: a handoff stays open (the captain's choice), and an answer is an
    // emit_card reply naming the message.
    const threadAnswer = (this.turn.closingText ?? "").trim();
    const repliedUnder = new Set(
      [this.turn.aboutCardId, ...tookIn.map((steer) => steer.aboutCardId)].filter(
        (cardId): cardId is string => cardId !== undefined,
      ),
    );
    // The reply line goes out before the busy signal falls, so the
    // working line turns straight into it; an answer in a card's replies
    // is an answer on that card, and its words are the line too.
    if (!failed && threadAnswer && repliedUnder.size > 0) this.turn.replyFacts.acted = true;
    // A lost sign-in on Claude access set up for Claude Code is renewed
    // where Claude Code's is, never by a sign-in here.
    const access =
      failed && cutOff?.class === "signed_out" && this.seat.boundAccountId
        ? this.options.flagship?.accessOf(this.seat.boundAccountId)
        : undefined;
    this.replyToLastMessage(
      [...this.turn.read],
      failed
        ? plainProblem(
            end.failure?.error,
            cutOff ? { cutOff, ...(access ? { access } : {}) } : undefined,
          )
        : undefined,
    );
    this.options.broadcastEvent({ type: "firstmate_state", busy: false });
    if (!failed && threadAnswer) {
      for (const cardId of repliedUnder) {
        try {
          if (this.options.supervisor.cards.recordFirstmateThreadAnswer(cardId, threadAnswer)) {
            this.delivery.creditReply(cardId, [...this.turn.read]);
          }
        } catch (caught) {
          console.warn("[firstmate] card-thread answer failed at turn end:", caught);
        }
      }
    }
    this.turn.aboutCardId = undefined;
    // The turn's end is the Firstmate's close-out: a card of its own it
    // answered since the captain's reply reaches the stage now.
    this.options.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    // Answer delivery: the normal capture above is done, so each message
    // this turn read is judged by what took effect after it.
    const unread = [...this.unreadAsks];
    this.unreadAsks.clear();
    this.delivery.endTurn({ asks: readAsks, held: failed || pausing, unread });
    this.takeBacks.ended(readAsks);
    this.turn.pendingReads = [];
    this.turn.read.clear();
    this.sourceRead.turnEnded();
    // A cut-off pauses the seat now, not when the next row falls due.
    if (pausing) void this.admitAfterCutOff();
    else void this.drainInbox();
  }

  /**
   * The reply line beside the captain's newest message (docs/composer.md
   * "The last turn"), when the turn that just ended read it: the problem's
   * plain words for a turn that failed, else the line its closing words
   * and facts choose (./replyLine). It is kept beside the message for the next launch and
   * sent to the window. A turn that did not read the newest message, or
   * that closed with no words where nothing took effect, leaves the line as
   * it is.
   */
  private replyToLastMessage(read: readonly string[], problem: string | undefined): void {
    const text = problem ?? replyLine(this.turn.replyFacts);
    const words = problem ? undefined : replyWords(this.turn.replyFacts);
    if (text)
      this.keepReplyLine(
        read,
        problem
          ? { text, problem: true }
          : { text, eligibility: "completed", ...(words ? { words } : {}) },
      );
  }

  private keepReplyLine(read: readonly string[], reply: LastTurnReply): void {
    try {
      for (const askId of this.takeBacks.replyTargets(read)) {
        this.options.tasks.capture.setAskReply(askId, reply);
        this.options.broadcastEvent({ type: "firstmate_reply", ...reply, askId });
      }
    } catch (caught) {
      console.warn("[firstmate] the reply line could not be kept:", caught);
    }
  }

  /**
   * One turn on the digest a seat move carries across (Q4 b,
   * `seatDigest.ts`): who it answered, the captain's words, the tools it
   * called and its closing words - capped, and never a turn's transcript.
   */
  private recordDigest(failed: boolean): void {
    const seat = this.seat.boundSeat;
    if (!seat) return;
    const asked = this.heldWords();
    keepDigest(
      this.options.settings,
      digestEntry({
        seat: seat.identity,
        at: this.now(),
        trigger: asked.length > 0 ? "captain" : "operation",
        asked,
        tools: this.turn.tools,
        ...(this.turn.closingText ? { said: this.turn.closingText } : {}),
        failed,
      }),
    );
  }

  private async admitAfterCutOff(): Promise<void> {
    const session = await this.seat.ensureSession();
    if (!session || this.running || session.isStreaming()) return;
    const admitted = await this.seat.admitTurn(session);
    if (admitted) void this.drainInbox();
  }

  /**
   * One watchdog pass over the orchestrator's own turn, on the supervisor's
   * shared tick: the 10-minute feed line and 20-minute card a crewmate gets.
   */
  checkQuiet(now: number): void {
    this.quiet.check(now, this.isBusy());
  }

  /** Every drain of the lane, its own coalescing re-poke included, passes here (`FirstmateLane.drainInbox`). */
  private drainInbox(): Promise<void> {
    return this.lane.drainInbox();
  }
  /** The app's own steer. Not queued, a fold's recovery stays set and a take back's gate holds alone. */
  private appSteer(input: ServedInput, first = false): void {
    const session = this.seat.session;
    if (!session) return;
    this.recoverySteers.add(input.framed.text);
    this.expectRead(input.framed.text, []);
    const text = input.framed.text;
    const steer = first && session.steerFirst ? session.steerFirst(text) : session.steer(text);
    steer.then(
      () => this.decisions.noteSteer(input),
      () => {},
    );
  }

  /** Tell the turn's listener how it went; a listener fault never reaches the turn. */
  private settleTurn(outcome: FirstmateTurnOutcome): void {
    try {
      this.options.onTurnSettled?.(outcome);
    } catch (caught) {
      console.warn("[firstmate] turn listener failed:", caught);
    }
  }
}
