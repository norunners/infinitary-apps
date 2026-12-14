import { frameServedInput, type ServedSegmentInput } from "@shared/servedFrame";
import { withAppToolWords } from "../axi/appToolWords";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import { classifyInboxBatch, type KnowledgeOrigin } from "../knowledge/origin";
import type { ModelSession } from "../session/session";
import { FIRSTMATE_RECIPIENT, type InboxRow, WAKE_COALESCE_MS } from "../storage/inboxStore";
import type { AnswerDeliveryCheck } from "./answerDeliveryCheck";
import type { TurnOrigin } from "./askCapture";
import type { ServedInput } from "./decisionCapture";
import type { FirstmateAgentOptions } from "./firstmateAgentOptions";
import type { FirstmateContext } from "./firstmateContext";
import type { FirstmatePictures } from "./firstmatePictures";
import type { FirstmateSeat } from "./firstmateSeat";
import type { FirstmateTurn } from "./firstmateTurn";
import {
  FIRSTMATE_CAPTAIN_THINKING_LEVEL,
  FIRSTMATE_OPERATIONAL_THINKING_LEVEL,
  type FirstmateThinkingLevel,
} from "./seat";
import type { TakeBacks } from "./takeBack";
import { turnOriginOf } from "./turnOrigins";
import { aboutCardIdFromRef, drainWakes, leadingFirst } from "./wakes";

/** Whether a batch of inbox rows carries a message the captain typed, not only a choice. */
function captainTypedIn(rows: readonly InboxRow[]): boolean {
  return rows.some((row) => row.origin === "captain" && row.facts?.kind === "captain-turn");
}

/** The captain's words a batch of inbox rows carries, oldest first. */
export function captainWordsOf(rows: readonly InboxRow[]): string[] {
  return rows.flatMap((row) => {
    if (row.origin !== "captain") return [];
    if (row.facts?.kind === "captain-turn") return [row.facts.words];
    if (row.facts?.kind === "card-choice" && row.facts.to === "firstmate")
      return [row.facts.choice.label];
    return row.text ? [row.text] : [];
  });
}

/**
 * One served turn in the frame (R2): the context block, then each inbox
 * row as a wake - or, for a parked captain turn, as the captain's words -
 * then the live captain words when there are any. Each segment carries its
 * row's stamped origin and remembers the row it came from. A row with no
 * origin is served as a wake of origin `agent`, the least trusted. Here,
 * and only here on this lane, a row's envelope becomes prose: the one
 * drain (`drainWakes`), which a crewmate's lane serves through too.
 */
export function servedTurn(
  context: string,
  rows: InboxRow[],
  user?: ServedSegmentInput,
): ServedInput {
  const segments: ServedSegmentInput[] = [{ kind: "context", body: context }];
  const sources: ServedInput["rows"] = [undefined];
  for (const wake of drainWakes(leadingFirst(rows))) {
    const origin = wake.origin ?? "agent";
    const body = wake.body;
    segments.push(
      origin === "captain" ? { kind: "user", body, origin } : { kind: "wake", body, origin },
    );
    sources.push({ id: wake.id, ref: wake.ref });
  }
  if (user) {
    segments.push(user);
    sources.push(undefined);
  }
  return { framed: frameServedInput(segments), rows: sources };
}

/** What the lane borrows from the agent, which runs every turn it serves. */
export type FirstmateLaneHost = {
  options: FirstmateAgentOptions;
  now(): number;
  disposed(): boolean;
  running(): boolean;
  turn: FirstmateTurn;
  seat: FirstmateSeat;
  context: FirstmateContext;
  delivery: AnswerDeliveryCheck;
  takeBacks: TakeBacks;
  pictures: FirstmatePictures;
  announceLimitCut(): void;
  beginOriginTurn(origin: KnowledgeOrigin, canCreate: boolean): void;
  runTurn(
    session: ModelSession,
    input: ServedInput,
    thinkingLevel: FirstmateThinkingLevel,
    images?: Array<{ mimeType: string; data: string }>,
    inboxRows?: { id: number; attempts: number }[],
    asked?: readonly string[],
    typed?: boolean,
  ): Promise<void>;
  /** The coalescing re-poke drains through the agent's own `drainInbox`, as every other drain does. */
  drain(): Promise<void>;
};

/**
 * The first mate's inbox lane (docs/inbox.md): when its queued wakes drain,
 * which of them one turn takes, and how that batch is framed for the model.
 * It never runs a turn: the agent does, and lends it what it needs
 * (`FirstmateLaneHost`).
 */
export class FirstmateLane {
  private directionsBlocked = false;
  /**
   * The coalescing window's re-poke timer (WI-13): armed while the first
   * pending wake waits out `WAKE_COALESCE_MS` for its siblings, so a lone
   * operational wake still drains without waiting for the next tick. Unref'd
   * so it never keeps the process alive; the clock, not this timer, decides
   * drainability, so a replay coalesces from its own clock alone.
   */
  private coalesceTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly coalesceMs: number;
  /** The origins the served batch's wakes offer, by inbox row (INF-2326). */
  servedOrigins = new Map<number, TurnOrigin>();

  constructor(private readonly host: FirstmateLaneHost) {
    this.coalesceMs = host.options.coalesceMs ?? WAKE_COALESCE_MS;
  }

  /**
   * Deliver queued [fm-op] messages when the session is idle. Streaming
   * turns are never interrupted; agent-end triggers the next drain, and the
   * supervisor's shared tick pokes so retries happen even in a quiet app.
   * Rows are marked in-flight at hand-off and acknowledged only when the
   * consuming turn ends without error (runTurn), so a failed turn or a quit
   * re-presents the batch instead of losing it.
   *
   * The wake diet (WI-13): the first pending wake waits `WAKE_COALESCE_MS`
   * for its siblings, then everything pending drains as ONE turn - so a burst
   * of crew reports or escalations is one interruption, not one each. The
   * window is anchored to the oldest pending row's `createdAt` and read from
   * the clock, so a stranded row from a past session (long aged) drains at
   * once and a replay's frozen clock coalesces identically. The first mate's
   * text always names the app's tools as tools, whatever call chain drains it.
   */
  drainInbox(): Promise<void> {
    return withAppToolWords("tools", () => this.drainInWords());
  }

  private async drainInWords(): Promise<void> {
    if (this.host.disposed() || this.host.running()) return;
    const now = this.host.now();
    const rows = this.host.options.inbox.pending(FIRSTMATE_RECIPIENT, now, { limit: 20 });
    const oldest = rows[0];
    if (!oldest) return;
    const waited = now - oldest.createdAt;
    // A captain's words never wait out the window, nor does the one retry
    // for a message nothing took effect after, an answer a message of his
    // waits on, how his setup click or the add his click began came out,
    // an Update panel or Look for space to free press, or a Start held for
    // this turn. A queued task's directions can still batch.
    const waiting = rows.some(
      (row) =>
        row.origin === "captain" ||
        row.facts?.kind === "answer-missing" ||
        this.host.delivery.waitingOn(row).length > 0 ||
        row.facts?.kind === "project-setup" ||
        row.facts?.kind === "device-add" ||
        row.facts?.kind === "panel-update-asked" ||
        row.facts?.kind === "move-space-asked" ||
        (row.facts?.kind === "captain-start" && row.facts.move === "start") ||
        (row.facts?.kind === "firstmate-task-handed" && row.facts.by === "captain"),
    );
    if (waited < this.coalesceMs && !waiting) {
      this.scheduleCoalesceDrain(this.coalesceMs - waited);
      return;
    }
    this.clearCoalesceTimer();
    const sourceFacts = this.host.options.selfSourceFactsAsync
      ? await this.host.options.selfSourceFactsAsync()
      : undefined;
    if (this.host.disposed() || this.host.running()) return;
    // A quit that lands while the drain waits ends it before it reads the
    // lane again: the rows stay undelivered for the next boot.
    const session = await this.host.seat.ensureSession();
    if (this.host.disposed() || !session || session.isStreaming() || this.host.running()) return;
    // Paused (no account can serve): rows stay queued for a later drain.
    const admitted = await this.host.seat.admitTurn(session);
    if (this.host.disposed() || !admitted || admitted.isStreaming() || this.host.running()) return;
    this.host.seat.serveInstructionsAt(admitted);
    this.host.announceLimitCut();
    // Admission, the instructions served or a cut turn may have queued a
    // wake of their own: the batch is read after it.
    const served = this.host.pictures.serve(
      this.host.options.inbox.pending(FIRSTMATE_RECIPIENT, this.host.now(), { limit: 20 }),
      admitted,
    );
    const pending = served.rows;
    // A card click has its own turn: no operational report can borrow its
    // authority. Ordinary parked captain words retain their prior co-batching.
    const choice = pending.find(
      (row) => row.origin === "captain" && row.facts?.kind === "card-choice",
    );
    // The answer-delivery retry is served alone: a typed wake of its own,
    // never batched with anything and never carried on a captain's turn.
    const retry = choice ? undefined : pending.find((row) => row.facts?.kind === "answer-missing");
    // So is an answer a captain's message waits on: the turn that reads it
    // reads that message alone, so nothing else in it counts toward it
    // (docs/task-capture.md "Waiting for an answer"). Parked captain words
    // go first, with such answers left out, as a live captain turn does.
    const words = pending.some((row) => row.origin === "captain");
    const answer =
      choice || retry || words
        ? undefined
        : pending.find((row) => this.host.delivery.waitingOn(row).length > 0);
    const batch = choice
      ? [choice]
      : retry
        ? [retry]
        : answer
          ? [answer]
          : pending.filter((row) => this.host.delivery.waitingOn(row).length === 0);
    if (batch.length === 0) return;
    // A choice's turn carries only that choice's own pictures (`choice-attachments.md`).
    const batchImages = choice ? this.host.pictures.serve([choice]).images : served.images;
    const classified = classifyInboxBatch(batch);
    this.host.beginOriginTurn(classified.origin, classified.canCreate);
    // A report passing on captain's words the host read lets a hands card go up
    // (INF-8837); only `captain-choice` limits more than `captain`.
    const relayed = batch.some((row) => row.facts?.kind === "report" && row.facts.captainWords);
    this.host.turn.appWake =
      classified.kind === "captain" || relayed
        ? choice
          ? "captain-choice"
          : "captain"
        : classified.kind === "scheduled" &&
            batch.every(
              (row) =>
                row.origin === "scheduled" &&
                row.facts?.kind === "scheduled" &&
                row.facts.captainRequested === true,
            )
          ? "scheduled"
          : "other";
    // WI-13: a parked captain turn keeps its judgment budget; operational
    // wakes run at the low default.
    const thinkingLevel =
      classified.origin === "captain-turn" || retry
        ? (this.host.options.captainThinking ?? FIRSTMATE_CAPTAIN_THINKING_LEVEL)
        : FIRSTMATE_OPERATIONAL_THINKING_LEVEL;
    admitted.setThinkingLevel(thinkingLevel);
    const aboutCardId = batch
      .map((row) =>
        row.facts?.kind === "answer-missing"
          ? row.facts.aboutCard?.id
          : aboutCardIdFromRef(row.ref),
      )
      .find(Boolean);
    // The line under that card the batch's message was typed as, from its
    // saved message (INF-6115 piece 3).
    const typedUnder = batch
      .map((row) =>
        row.facts?.kind === "answer-missing" || row.facts?.kind === "captain-turn"
          ? row.facts.askId
            ? this.host.options.tasks.capture.getAsk(row.facts.askId)?.typedUnder
            : undefined
          : undefined,
      )
      .find((typed) => typed !== undefined && typed.cardId === aboutCardId);
    const unavailable = this.host.options.knowledge?.availability();
    if (unavailable?.state === "unavailable") {
      if (!this.directionsBlocked) {
        this.host.options.broadcastEvent({
          type: "firstmate_note",
          text: "Your first mate has paused new work because standing directions could not be read. Your saved work is unchanged.",
        });
        this.directionsBlocked = true;
      }
      return;
    }
    this.directionsBlocked = false;
    const captainPlace = [...batch]
      .reverse()
      .map((row) =>
        row.facts?.kind === "captain-turn"
          ? row.facts.place
          : row.facts?.kind === "card-choice" && row.facts.to === "firstmate"
            ? row.facts.place
            : undefined,
      )
      .find((place): place is CaptainInputPlace => place !== undefined);
    const input = servedTurn(
      this.host.context.forTurn(
        undefined,
        undefined,
        typedUnder ?? (aboutCardId ? { cardId: aboutCardId } : undefined),
        undefined,
        sourceFacts,
        captainPlace,
      ),
      batch,
    );
    this.host.options.inbox.markDelivered(batch.map((row) => row.id));
    this.servedOrigins = new Map(
      batch.flatMap((row) => {
        const origin = turnOriginOf(
          row,
          (id) => this.host.options.tasks.get(id)?.key || undefined,
          (id) =>
            this.host.options.tasks.get(id)
              ? this.host.options.tasks.capture.automationLead(id)
              : undefined,
        );
        return origin ? [[row.id, origin] as const] : [];
      }),
    );
    this.host.delivery.adopt(batch);
    this.host.takeBacks.serving(batch);
    this.host.turn.aboutCardId = aboutCardId;
    void this.host.runTurn(
      admitted,
      input,
      thinkingLevel,
      batchImages,
      batch.map((row) => ({ id: row.id, attempts: row.attempts })),
      captainWordsOf(batch),
      captainTypedIn(batch),
    );
  }

  /**
   * Arm the coalescing window's re-poke (WI-13). One timer only - the window
   * stays anchored to the first pending wake, so a later wake does not push
   * the drain out. Unref'd so a quiet app can still exit; the clock decides
   * drainability, so this is only the nudge that a lone wake needs when no
   * later wake or tick would otherwise re-drain within the window.
   */
  private scheduleCoalesceDrain(ms: number): void {
    if (this.coalesceTimer) return;
    this.coalesceTimer = setTimeout(() => {
      this.coalesceTimer = undefined;
      void this.host.drain();
    }, ms);
    this.coalesceTimer.unref?.();
  }

  clearCoalesceTimer(): void {
    if (!this.coalesceTimer) return;
    clearTimeout(this.coalesceTimer);
    this.coalesceTimer = undefined;
  }
}
