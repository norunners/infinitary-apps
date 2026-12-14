import type { AgentEmote } from "@shared/emotes";
import { PROGRESS_TOOL_NAMES } from "@shared/events";
import type { SessionEvent } from "../session/session";
import type { AskCapture } from "./askCapture";
import type { DecisionCapture, ServedInput } from "./decisionCapture";
import { EmoteMarkReader, withoutEmoteMarks, wordsSoFar } from "./emoteMarks";
import type { FirstmateAgentOptions } from "./firstmateAgentOptions";
import type { FirstmateContext } from "./firstmateContext";
import { servedTurn } from "./firstmateLane";
import type { FirstmateQuiet } from "./firstmateQuiet";
import { type FirstmateSeat, formatFlagshipError } from "./firstmateSeat";
import { type FirstmateTurn, turnFailureReason } from "./firstmateTurn";
import { firstmateTimeLimitCut } from "./seat";
import type { HeldRead } from "./turnSources";
import type { TurnTimeLimit } from "./turnWakes";
import { wakeTakenBy } from "./wakes";

/** The progress a shortening of the conversation reports itself by. */
const [FOLD_TOOL] = PROGRESS_TOOL_NAMES;

/** What the session's events reach of the agent, which owns the running turn. */
export type FirstmateSessionEventsHost = {
  options: FirstmateAgentOptions;
  turn: FirstmateTurn;
  seat: FirstmateSeat;
  context: FirstmateContext;
  asks: AskCapture;
  decisions: DecisionCapture;
  quiet: FirstmateQuiet;
  running(): boolean;
  contextRecoveryAttempted(): boolean;
  servedSources(): ReadonlyMap<number, HeldRead>;
  appSteer(input: ServedInput, first?: boolean): void;
  /** Play an emote the first mate's words marked (`./emoteMarks`), as an action of the turn. */
  emote(emote: AgentEmote): void;
};

/**
 * What the rolling session's events do to the first mate's running turn:
 * a read credits the messages it carried, a fold serves the context again,
 * a failure raises its card or pauses the seat, and each request's usage
 * is recorded. The agent owns the turn and lends what these need
 * (`FirstmateSessionEventsHost`).
 */
export class FirstmateSessionEvents {
  /** The time limit that cut the last turn, until the next turn is served its line. */
  limitCut: TurnTimeLimit | undefined;
  /**
   * The kind of message that started the running turn (`wakeKindOf`), until
   * its first model request records it on the usage ledger.
   */
  wokenBy: string | undefined;
  /** The running model request's words, for the emote marks in them. */
  private readonly marks = new EmoteMarkReader();
  /**
   * Where the running request's words start counting for the reply line:
   * past whatever it wrote before the turn read the captain's newest message.
   */
  private writingFrom = 0;
  /** The words so far last sent to the windows, so an unchanged read is not sent again. */
  private written = "";

  constructor(private readonly host: FirstmateSessionEventsHost) {}

  onSessionEvent(event: SessionEvent): void {
    if (event.type === "context_compacted") {
      this.afterFold(event.turn);
      return;
    }
    if (event.type === "input_read") {
      this.host.context.delivery.read(event.textSha256);
      const index = this.host.turn.pendingReads.findIndex(
        (input) => input.sha === event.textSha256,
      );
      if (!this.host.running() || index < 0) return;
      const [input] = this.host.turn.pendingReads.splice(index, 1);
      if (!input) return;
      this.host.options.inbox.responsesDelivered(input.inboxIds);
      for (const id of input.inboxIds) {
        const source = this.host.servedSources().get(id);
        if (source) this.host.turn.sourcesRead.push(source);
      }
      for (const id of input.asks) this.host.turn.read.add(id);
      this.host.asks.select([...this.host.turn.read].at(-1));
      if (input.asks.includes(this.host.options.tasks.capture.latestAskId() ?? "")) {
        this.host.turn.replyFacts = {};
        this.writingFrom = this.marks.words.length;
      }
      return;
    }
    if (event.type === "request_started") {
      this.marks.restart();
      this.writingFrom = 0;
      this.written = "";
    }
    if (event.type === "assistant_delta") {
      for (const emote of this.marks.streamed(event.text)) this.host.emote(emote);
      this.showWriting();
    }
    // A session's owner-only events other than a turn's close say nothing
    // the agent reads yet, and are never broadcast.
    if (
      event.type === "background_work_changed" ||
      event.type === "request_started" ||
      event.type === "continuation_started" ||
      event.type === "continuation_ended" ||
      event.type === "model_served" ||
      event.type === "tool_observation"
    ) {
      return;
    }
    this.host.quiet.activity();
    this.host.decisions.noteSessionEvent(event);
    if (event.type === "turn_closed") {
      for (const emote of this.marks.closed(event.text ?? "")) this.host.emote(emote);
      // A backend that sends no request_started still starts each answer over.
      this.marks.restart();
      this.writingFrom = 0;
      this.written = "";
      // The words without their emote marks, which only the character plays.
      const text =
        event.text === undefined ? undefined : withoutEmoteMarks(event.text) || undefined;
      if (text) this.host.turn.closingText = text;
      // The reply line takes the words of the turn's last model request,
      // and only after the newest message was read (./replyLine).
      if (this.host.running()) this.host.turn.replyFacts.closing = text;
      return;
    }
    if (event.type === "tool_start") this.host.turn.tools.push(event.toolName);
    // A shortening's start and end, on Pi or Claude, is the character's cinch.
    if ((event.type === "tool_start" || event.type === "tool_end") && event.toolName === FOLD_TOOL)
      this.host.options.broadcastEvent({
        type: "firstmate_state",
        busy: this.host.running(),
        folding: event.type === "tool_start",
      });
    if (event.type !== "turn_failed") {
      this.host.options.broadcastEvent(event);
    }
    if (event.type === "turn_failed") {
      // A provider-failed turn resolves instead of throwing, so runTurn's
      // catch never sees it - this is that failure's only path to a card
      // (auth decision or retryable error). The flag also tells runTurn to
      // release the inbox batch it delivered.
      this.host.turn.failed = true;
      this.host.turn.contextOverflow = event.contextOverflow === true;
      this.limitCut = firstmateTimeLimitCut(event.error) ?? this.limitCut;
      if (event.cutOff && this.host.seat.boundAccountId) {
        this.host.options.noteCutOff?.(this.host.seat.boundAccountId, event.cutOff);
      }
      // A cut-off is a designed path: when it pauses the seat, the card the
      // ladder raises for its class speaks for it, in product words, never
      // the client's. One the account does not hold (a spent allowance with
      // no known reset) pauses nothing, so it is an ordinary failure: its
      // card, its feed line, and the honest retry - never invisible and
      // retried.
      const pausing = Boolean(
        event.cutOff && this.host.seat.pausesOnCutOff() && this.host.seat.pausesNow(),
      );
      const labeled = {
        ...event,
        error: formatFlagshipError(this.host.seat.session?.modelRef(), event.error),
        ...(pausing ? { paused: true } : {}),
      };
      this.host.options.broadcastEvent(labeled);
      this.host.turn.error = labeled.error;
      this.host.turn.failureKind ??= turnFailureReason(event.error, true);
      this.host.seat.noteRunaway(event.error);
      if (event.cutOff) this.host.turn.cutOff = event.cutOff;
      if (event.cutOff && this.host.seat.pausesOnCutOff()) {
        this.host.turn.pausing = pausing;
        if (this.host.turn.pausing) return;
      }
      if (!this.host.turn.contextOverflow || this.host.contextRecoveryAttempted()) {
        this.host.seat.raiseSessionFailureCard(event.error);
      }
    } else if (event.type === "turn_end" || event.type === "tool_end") {
      if (event.type === "turn_end" && !this.host.turn.failed) {
        this.host.seat.runawayStreak = 0;
        this.host.seat.runawayRefused = false;
      }
      // `observed` is a request no accounting reader had a record for, kept for Observe.
      const usage = event.usage ?? event.observed;
      if (usage) {
        const model = this.host.seat.session?.modelRef();
        const wokenBy = wakeTakenBy(usage.request, this.wokenBy);
        if (wokenBy !== undefined) this.wokenBy = undefined;
        this.host.options.recordUsage?.({
          ...(this.host.seat.boundAccountId ? { accountId: this.host.seat.boundAccountId } : {}),
          ...(model ? { model } : {}),
          usage,
          ...(wokenBy !== undefined ? { wokenBy } : {}),
          ...(event.usage ? {} : { observed: true as const }),
        });
      }
    }
  }

  /**
   * The words the running request has written so far go to the windows as
   * they arrive, beside the captain's newest message, once the turn read it
   * (docs/composer.md "The last turn"): the reply line draws them until the
   * turn's own line replaces them. Nothing waits on a read or a timer here,
   * so the first words reach the screen as soon as the model sends them.
   */
  private showWriting(): void {
    if (!this.host.running()) return;
    const askId = this.host.options.tasks.capture.latestAskId();
    if (!askId || !this.host.turn.read.has(askId)) return;
    const text = wordsSoFar(this.marks.words.slice(this.writingFrom));
    if (!text || text === this.written) return;
    this.written = text;
    this.host.options.broadcastEvent({ type: "firstmate_writing", askId, text });
  }

  /**
   * The backend folded the conversation into a summary (INF-1712): what the
   * model read of the saved facts may be gone, so the next input is
   * complete and tells it to re-read the open messages and cards. Inside a
   * running turn that input is steered in at once, so the turn does not go
   * on from the summary alone; an unread steer leaves it for the next input.
   */
  private afterFold(turn: "goes-on" | "unknown" | undefined): void {
    this.host.context.noteFold();
    const session = this.host.seat.session;
    if (!this.host.running() || !session) return;
    // A fold after the turn's last request, with its input read, is the
    // turn's end: a steer would start a request of its own, so the recovery
    // rides the next input. An unread input, a retried request or a fold
    // before the next response goes on.
    if (turn === undefined && this.host.turn.pendingReads.length === 0) return;
    // Ahead of any captain words still queued, so the next request reads it.
    this.host.appSteer(servedTurn(this.host.context.forTurn(), []), true);
  }
}
