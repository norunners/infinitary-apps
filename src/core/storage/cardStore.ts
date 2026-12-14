import { sentPicturesOf } from "@shared/attachments";
import { withPictureSizes } from "@shared/cardPictureSizes";
import {
  type Card,
  type CardAnswer,
  type CardMessage,
  type CardMessageWho,
  type CardObservation,
  type CardObservationActor,
  type CardObservationKind,
  type CardObservationPayload,
  type CardObservationSource,
  type ChoiceCarriedRecord,
  cardAnswersSchema,
  cardOfferPayloadSchema,
  cardSchema,
  cardWord,
  isMergeDecision,
  mergeEffectOf,
  oneMergeEffect,
  type PastCard,
  type PastEnding,
  savedAnswerer,
} from "@shared/cards";
import { type CardEnded, cardEndedSchema, SETTLED_BY_REPLY_ACTION_ID } from "@shared/endedCard";
import { inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { heldMerges } from "@shared/mergeHeld";
import { pastCardEndingWords } from "@shared/pastCard";
import { type KeptPutOff, keptPutOffSchema } from "@shared/putOff";
import type { TaskCardRow } from "@shared/tasks";
import { THROUGH_THE_COMMAND, type Through } from "@shared/through";
import { throughNow } from "../askedFromTheCommand";
import {
  ACTION_OBSERVATIONS,
  type CaptainCardInput,
  CardEvidenceStore,
  closingAction,
  type ObservationRow,
  OFFER_OBSERVATION,
  observationOf,
} from "./cardEvidenceStore";
import {
  attachmentOf,
  type CardRevision,
  filesOf,
  liveReadsOf,
  type RevisionRow,
  revisionOf,
  riskOf,
} from "./cardRowReaders";
import { CardThreadStore, type ThreadSummary } from "./cardThreadStore";
import type { AppDatabase } from "./db";
import { QuietUpdates } from "./quietUpdates";
import { prepared } from "./statements";

export { type CaptainCardInput, updateSightingId } from "./cardEvidenceStore";
export type { CardRevision } from "./cardRowReaders";
export type { ThreadSummary } from "./cardThreadStore";

/**
 * Persisted cards (decision D-9): unresolved cards survive a restart and
 * reappear in the stack; resolving keeps the chosen action on the row.
 * A task's cards die with the task (decision D-13).
 *
 * Two interaction P1 additions ride the same rows: a card revised in place
 * keeps its history in `card_revisions` (WI-12, migration 24), and the
 * captain's confirmed duplicate label lives on `cards` (WI-14, migration 25).
 *
 * One card shape since cards/tasks/agents P1 (migration 29): the `kind`
 * columns stay for the schema's sake and every new row writes `card`; what
 * a card is comes from its actions and its `author`, never from the column.
 */

/** What the `kind` columns say since P1: the column is kept, the value is not a kind. */
const ONE_CARD_KIND = "card";

type Row = {
  id: string;
  task_id: string | null;
  review_task_id: string | null;
  kind: string;
  author: Card["author"];
  priority: number;
  title: string;
  meta: string;
  model: string | null;
  model_effort: Card["modelEffort"] | null;
  place: string | null;
  body: string;
  actions_json: string;
  status: Card["status"];
  created_at: number;
  resolved_at: number | null;
  duplicate_of: string | null;
  duplicate_note: string | null;
  duplicate_at: number | null;
  pictures_json: string | null;
  awaiting: string | null;
  sent_back_at: number | null;
  width: string | null;
  lifecycle_id: string | null;
  offer_id: string | null;
  attachment_json: string | null;
  files_json: string | null;
  live_reads_json: string | null;
  risk_json: string | null;
  replies: number | null;
  holds_place: number | null;
  continues: number | null;
  answering: number | null;
  answered_by: string | null;
  minimized: number | null;
  required_actions_json: string | null;
  after_merge_json: string | null;
  ended_json: string | null;
  put_off_json?: string | null;
};

/** What `CardStore.newestHeadForTask` reads of a card: its id, state and how many actions it offers. */
export type CardHead = Pick<Card, "id" | "status" | "awaiting"> & {
  answering: boolean;
  continues: boolean;
  actions: number;
};

/** Every outcome of flagging a duplicate; refusals are values, never throws. */
export type DuplicateResult =
  | { status: "flagged"; card: DuplicateCardRef; original: DuplicateCardRef; at: number }
  | { status: "same-card"; cardId: string }
  | { status: "no-card"; cardId: string }
  | { status: "no-original"; cardId: string }
  | { status: "already-flagged"; card: DuplicateCardRef; duplicateOf: string; note: string };

export type DuplicateCardRef = { id: string; title: string; resolved: boolean };

/**
 * A resolved card and the action that resolved it (`close` is a dismissal),
 * with the captain's answers to the body's own questions when the click
 * carried any (`cards.answers_json`, migration 54).
 */
export type CardResolution = {
  card: Card;
  action: string;
  resolvedAt: number;
  answers?: CardAnswer[];
  /** What the captain sent with this closing press. */
  carried?: ChoiceCarriedRecord;
  /** Exact offer dispatched at the closing interaction, when capture exists. */
  offer?: CardObservationPayload<"offer">;
  /** The choice came from the captain's own command, `infinitary-axi`, not the window. */
  through?: Through;
  by?: "host"; // The app's Decision cards choice: `host:<id>` on the row, `action` its id.
};

/**
 * A resolution without the card's words: its effective actions are the
 * closing offer's when one was captured, named by `offerId` for a reader
 * that needs its shown words, else the card's own (`resolutionHeadsSince`).
 */
export type ResolutionHead = {
  cardId: string;
  taskId?: string;
  action: string;
  resolvedAt: number;
  actions: Card["actions"];
  offerId?: string;
};

type ResolvedRow = Row & {
  chosen_action: string;
  resolved_at: number;
  answers_json: string | null;
  resolved_through: string | null;
};

function fromRow(row: Row): Card | undefined {
  const attachment = attachmentOf(row);
  const files = filesOf(row);
  const risk = riskOf(row);
  const parsed = cardSchema.safeParse({
    id: row.id,
    ...(row.task_id ? { taskId: row.task_id } : {}),
    ...(row.review_task_id ? { reviewTaskId: row.review_task_id } : {}),
    author: row.author,
    priority: row.priority,
    title: row.title,
    meta: row.meta,
    ...(row.model ? { model: row.model } : {}),
    ...(row.model_effort ? { modelEffort: row.model_effort } : {}),
    ...(row.place ? { place: row.place } : {}),
    body: row.body,
    actions: oneMergeEffect(JSON.parse(row.actions_json)),
    status: row.status,
    createdAt: row.created_at,
    ...(row.pictures_json ? { pictures: JSON.parse(row.pictures_json) } : {}),
    ...(files ? { files } : {}),
    ...(row.awaiting ? { awaiting: row.awaiting } : {}),
    ...(row.sent_back_at !== null ? { sentBackAt: row.sent_back_at } : {}),
    ...(row.width ? { width: row.width } : {}),
    ...(attachment ? { attachment } : {}),
    ...liveReadsOf(row),
    ...(risk ? { risk } : {}),
    ...(row.required_actions_json
      ? { requiredActions: JSON.parse(row.required_actions_json) }
      : {}),
    ...(row.after_merge_json ? { afterMerge: JSON.parse(row.after_merge_json) } : {}),
    ...(row.replies === 0 ? { replies: false } : {}),
    ...(row.holds_place === 1 ? { holdsPlace: true } : {}),
    ...(row.continues === 1 ? { continues: true } : {}),
    ...(row.answering === 1 ? { answering: true } : {}),
    ...savedAnswerer(row.answered_by),
    ...(row.minimized === 1 ? { minimized: true } : {}),
    ...(row.lifecycle_id ? { lifecycleId: row.lifecycle_id } : {}),
    ...(row.offer_id ? { offerId: row.offer_id } : {}),
  });
  return parsed.success ? parsed.data : undefined;
}

function refOf(row: Row): DuplicateCardRef {
  return { id: row.id, title: row.title, resolved: row.resolved_at !== null };
}

export class CardStore {
  private readonly threads: CardThreadStore;
  private readonly evidence: CardEvidenceStore;
  /** Which released updates are quiet, and which updates a sighting reads through. */
  readonly quiet: QuietUpdates;
  constructor(private readonly db: AppDatabase) {
    this.threads = new CardThreadStore(db, {
      messageById: (id) => this.messageById(id),
    });
    this.evidence = new CardEvidenceStore(db, {
      get: (cardId) => this.get(cardId),
      captainCaption: (cardId, messageId) => this.captainCaption(cardId, messageId),
      quietThrough: (cardId, lifecycleId, updateId) =>
        this.quiet.through(cardId, lifecycleId, updateId),
      observationById: (id) => this.observationById(id),
      currentUpdate: (cardId, lifecycleId, offerId) =>
        this.currentUpdate(cardId, lifecycleId, offerId),
    });
    this.quiet = new QuietUpdates(
      db,
      (cardId, offerId) => this.offer(cardId, offerId)?.payload,
      (cardId, lifecycleId, updateId) => this.updateSeen(cardId, lifecycleId, updateId),
    );
  }

  /** Factual new-input notification inside the enclosing write, not a history scan. */
  onCaptainInteraction(listener: (observation: string) => void): () => void {
    return this.evidence.onCaptainInteraction(listener);
  }

  upsert(card: Card): void {
    this.db
      .prepare(
        `INSERT INTO cards (id, task_id, kind, author, priority, title, meta, model, model_effort, place, body, actions_json, status, created_at, pictures_json, awaiting, sent_back_at, width, lifecycle_id, offer_id, attachment_json, risk_json, replies, holds_place, required_actions_json, review_task_id, minimized, continues, answering, answered_by, after_merge_json, files_json, live_reads_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           kind = excluded.kind,
           author = excluded.author,
           priority = excluded.priority,
           title = excluded.title,
           meta = excluded.meta,
           model = excluded.model,
           model_effort = excluded.model_effort,
           place = excluded.place,
           body = excluded.body,
           actions_json = excluded.actions_json,
           status = excluded.status,
           created_at = excluded.created_at,
           pictures_json = excluded.pictures_json,
           awaiting = excluded.awaiting,
           sent_back_at = excluded.sent_back_at,
           width = excluded.width,
           lifecycle_id = COALESCE(excluded.lifecycle_id, cards.lifecycle_id),
           offer_id = COALESCE(excluded.offer_id, cards.offer_id),
           attachment_json = excluded.attachment_json,
           risk_json = excluded.risk_json,
           replies = excluded.replies,
           holds_place = excluded.holds_place,
           required_actions_json = excluded.required_actions_json,
           review_task_id = excluded.review_task_id,
           minimized = excluded.minimized,
           continues = excluded.continues,
           answering = excluded.answering,
           answered_by = excluded.answered_by,
           after_merge_json = excluded.after_merge_json,
           files_json = excluded.files_json,
           live_reads_json = excluded.live_reads_json`,
      )
      .run(
        card.id,
        card.taskId ?? null,
        ONE_CARD_KIND,
        card.author,
        card.priority,
        card.title,
        card.meta,
        card.model ?? null,
        card.modelEffort ?? null,
        card.place ?? null,
        card.body,
        JSON.stringify(card.actions),
        card.status,
        card.createdAt,
        card.pictures?.length ? JSON.stringify(card.pictures) : null,
        card.awaiting ?? null,
        card.sentBackAt ?? null,
        card.width ?? null,
        card.lifecycleId ?? null,
        card.offerId ?? null,
        card.attachment ? JSON.stringify(card.attachment) : null,
        card.risk ? JSON.stringify(card.risk) : null,
        card.replies === false ? 0 : null,
        card.holdsPlace ? 1 : null,
        card.requiredActions !== undefined ? JSON.stringify(card.requiredActions) : null,
        card.reviewTaskId ?? null,
        card.minimized ? 1 : null,
        card.continues ? 1 : null,
        card.answering ? 1 : null,
        card.answeredBy ?? null,
        card.afterMerge?.length ? JSON.stringify(card.afterMerge) : null,
        card.files?.length ? JSON.stringify(card.files) : null,
        card.reads?.length || card.sql?.length
          ? JSON.stringify({
              ...(card.reads?.length ? { reads: card.reads } : {}),
              ...(card.sql?.length ? { sql: card.sql } : {}),
            })
          : null,
      );
  }

  /**
   * An emitter revising its open card under the same id (WI-12): the
   * version it replaces is kept as a revision in the same transaction, so a
   * revision is one card with history rather than a second card. A write
   * that changes nothing an emitter authored records no revision.
   */
  revise(card: Card): void {
    this.db.transaction(() => {
      const previous = this.row(card.id);
      const actionsJson = JSON.stringify(card.actions);
      if (
        previous &&
        previous.resolved_at === null &&
        (previous.title !== card.title ||
          previous.body !== card.body ||
          previous.actions_json !== actionsJson)
      ) {
        const next = this.db
          .prepare(
            "SELECT COALESCE(MAX(revision), 0) + 1 AS next FROM card_revisions WHERE card_id = ?",
          )
          .get(card.id) as { next: number };
        this.db
          .prepare(
            `INSERT INTO card_revisions
               (card_id, revision, kind, title, body, actions_json, created_at, replaced_at, replaced_by, model, model_effort)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            previous.id,
            next.next,
            ONE_CARD_KIND,
            previous.title,
            previous.body,
            previous.actions_json,
            previous.created_at,
            Date.now(),
            card.id,
            previous.author === "firstmate" ? previous.model : null,
            previous.model_effort,
          );
      }
      this.upsert(card);
    })();
  }

  history(cardId: string): CardRevision[] {
    const rows = this.db
      .prepare("SELECT * FROM card_revisions WHERE card_id = ? ORDER BY revision")
      .all(cardId) as RevisionRow[];
    return rows.map(revisionOf);
  }

  /** Includes resolved cards: cleanup never turns existing history into a new profile. */
  hasHistory(): boolean {
    return this.db.prepare("SELECT 1 FROM cards LIMIT 1").get() !== undefined;
  }

  /** Unresolved cards, restored into the stack on boot. */
  listOpen(): Card[] {
    const rows = this.db
      .prepare("SELECT * FROM cards WHERE resolved_at IS NULL ORDER BY created_at")
      .all() as Row[];
    return rows.flatMap((row) => {
      const card = fromRow(row);
      return card ? [card] : [];
    });
  }

  /**
   * A withdrawn card the stack keeps drawing, ended, until the captain
   * closes it (INF-3071), with how it ended; `undefined` clears it.
   */
  markEnded(cardId: string, ended: CardEnded | undefined): void {
    this.db
      .prepare("UPDATE cards SET ended_json = ? WHERE id = ?")
      .run(ended ? JSON.stringify(ended) : null, cardId);
  }

  /**
   * The put-off a captain's click left on a closed card (INF-3846 piece 3),
   * kept until the card is raised again; `undefined` clears it.
   */
  keepPutOff(cardId: string, putOff: KeptPutOff | undefined): void {
    prepared(this.db, "UPDATE cards SET put_off_json = ? WHERE id = ?").run(
      putOff ? JSON.stringify(putOff) : null,
      cardId,
    );
  }

  putOffOf(cardId: string): KeptPutOff | undefined {
    const row = prepared(this.db, "SELECT put_off_json FROM cards WHERE id = ?").get(cardId) as
      | { put_off_json: string | null }
      | undefined;
    if (!row?.put_off_json) return undefined;
    try {
      const parsed = keptPutOffSchema.safeParse(JSON.parse(row.put_off_json));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  }

  /** Every closed card with a kept put-off, oldest first, as `PutOffs` reads them by task. */
  listPutOff(): { card: Card; putOff: KeptPutOff }[] {
    const rows = prepared(
      this.db,
      "SELECT * FROM cards WHERE put_off_json IS NOT NULL ORDER BY created_at",
    ).all() as Row[];
    return rows.flatMap((row) => {
      if (row.resolved_at === null) return [];
      const card = fromRow(row);
      let putOff: KeptPutOff | undefined;
      try {
        const parsed = keptPutOffSchema.safeParse(JSON.parse(row.put_off_json ?? "null"));
        putOff = parsed.success ? parsed.data : undefined;
      } catch {
        putOff = undefined;
      }
      return card && putOff ? [{ card, putOff }] : [];
    });
  }

  /** The resolved cards the stack still draws, ended, restored on boot. */
  listEnded(): { card: Card; ended: CardEnded }[] {
    const rows = this.db
      .prepare("SELECT * FROM cards WHERE ended_json IS NOT NULL ORDER BY created_at")
      .all() as Row[];
    return rows.flatMap((row) => {
      if (row.resolved_at === null) return [];
      const card = fromRow(row);
      let ended: CardEnded | undefined;
      try {
        const parsed = cardEndedSchema.safeParse(JSON.parse(row.ended_json ?? "null"));
        ended = parsed.success ? parsed.data : undefined;
      } catch {
        ended = undefined;
      }
      return card && ended ? [{ card, ended }] : [];
    });
  }

  /** The choice that closes a card; one the captain's command made is marked so (`throughNow`). */
  resolve(cardId: string, chosenAction: string, answers?: readonly CardAnswer[]): void {
    this.db
      .prepare(
        "UPDATE cards SET resolved_at = ?, chosen_action = ?, answers_json = ?, resolved_through = ? WHERE id = ?",
      )
      .run(
        Date.now(),
        chosenAction,
        answers?.length ? JSON.stringify(answers) : null,
        throughNow() ?? null,
        cardId,
      );
  }

  /**
   * Cards resolved at or after `since`, newest first, with the action that
   * resolved them: the first `limit` that `keep` accepts.
   */
  resolvedSince(
    since: number,
    limit: number,
    keep: (resolution: CardResolution) => boolean = () => true,
    taskId?: string,
  ): CardResolution[] {
    // Every task's read picks from the narrow heads, the selection the first
    // mate's context build reads (INF-3957); one task's read seeks its own
    // cards through `cards_task_id` instead (INF-3641). Either reads each
    // card whole only until `limit` are kept.
    const reads: (() => CardResolution | undefined)[] =
      taskId === undefined
        ? this.resolutionHeadsSince(since).map(
            ({ cardId }) =>
              () =>
                this.resolutionOf(cardId),
          )
        : (
            this.db
              .prepare(
                `SELECT * FROM cards
                 WHERE task_id = ? AND resolved_at IS NOT NULL AND resolved_at >= ?
                   AND chosen_action IS NOT NULL
                 ORDER BY resolved_at DESC, id`,
              )
              .all(taskId, since) as ResolvedRow[]
          ).map((row) => () => this.resolutionOfRow(row));
    const kept: CardResolution[] = [];
    for (const read of reads) {
      if (kept.length >= limit) break;
      const resolution = read();
      if (resolution && keep(resolution)) kept.push(resolution);
    }
    return kept;
  }

  /**
   * The cards resolved at or after `since`, newest first, each without its
   * words: what choosing among them reads. A reader that shows only some of
   * them reads those whole with `resolutionOf`, so the words of the rest -
   * every card the captain answered in a busy few hours - are never read
   * (the first mate's context build, INF-3957).
   */
  resolutionHeadsSince(since: number): ResolutionHead[] {
    const rows = this.db
      .prepare(
        `SELECT id, task_id, actions_json, chosen_action, resolved_at FROM cards
         WHERE resolved_at IS NOT NULL AND resolved_at >= ? AND chosen_action IS NOT NULL
         ORDER BY resolved_at DESC, id`,
      )
      .all(since) as {
      id: string;
      task_id: string | null;
      actions_json: string;
      chosen_action: string;
      resolved_at: number;
    }[];
    const actionsOf = prepared(this.db, ACTION_OBSERVATIONS);
    const offerActionsOf = prepared(
      this.db,
      `SELECT json_extract(payload_json, '$.actions') AS actions FROM card_observations
       WHERE id = ? AND card_id = ? AND kind = 'offer' AND json_valid(payload_json)`,
    );
    return rows.flatMap((row) => {
      let actions: Card["actions"];
      let offerId: string | null | undefined;
      try {
        offerId = closingAction(
          actionsOf.all(row.id) as ObservationRow[],
          row.chosen_action,
          row.resolved_at,
        )?.offerId;
        const offered = offerId
          ? (offerActionsOf.get(offerId, row.id) as { actions: string | null } | undefined)
          : undefined;
        const parsed = offered?.actions
          ? cardOfferPayloadSchema.shape.actions.safeParse(JSON.parse(offered.actions))
          : undefined;
        actions = parsed?.success ? parsed.data : oneMergeEffect(JSON.parse(row.actions_json));
      } catch {
        return [];
      }
      return [
        {
          cardId: row.id,
          ...(row.task_id ? { taskId: row.task_id } : {}),
          action: row.chosen_action,
          resolvedAt: row.resolved_at,
          actions,
          ...(offerId ? { offerId } : {}),
        },
      ];
    });
  }

  /** One resolution whole, words and closing offer included, as `resolvedSince` reads it. */
  resolutionOf(cardId: string): CardResolution | undefined {
    const row = prepared(
      this.db,
      "SELECT * FROM cards WHERE id = ? AND resolved_at IS NOT NULL AND chosen_action IS NOT NULL",
    ).get(cardId) as ResolvedRow | undefined;
    return row ? this.resolutionOfRow(row) : undefined;
  }

  private resolutionOfRow(row: ResolvedRow): CardResolution | undefined {
    const card = fromRow(row);
    if (!card) return undefined;
    const answers = row.answers_json
      ? cardAnswersSchema.safeParse(JSON.parse(row.answers_json))
      : undefined;
    const action = row.chosen_action.replace(/^host:/, "");
    const closing = closingAction(
      prepared(this.db, ACTION_OBSERVATIONS).all(card.id) as ObservationRow[],
      action,
      row.resolved_at,
    );
    const offerId = closing?.offerId;
    const carried = closing?.actor === "captain" ? closing.payload.carried : undefined;
    const offerRow = offerId
      ? (prepared(this.db, OFFER_OBSERVATION).get(offerId, card.id) as ObservationRow | undefined)
      : undefined;
    const offer = offerRow ? observationOf(offerRow) : undefined;
    return {
      card,
      action,
      resolvedAt: row.resolved_at,
      ...(action !== row.chosen_action ? { by: "host" as const } : {}),
      ...(carried ? { carried } : {}),
      ...(offer?.kind === "offer" ? { offer: offer.payload } : {}),
      ...(answers?.success && answers.data.length > 0 ? { answers: answers.data } : {}),
      ...(row.resolved_through === THROUGH_THE_COMMAND ? { through: THROUGH_THE_COMMAND } : {}),
    };
  }

  /**
   * Whether a completion card was ever emitted on a task - any card of its
   * crewmate's carrying a merge effect, or the story note the app's own
   * merge left of one, open or resolved (contract
   * v3.6, captain lock 3). It answers one question: does the crewmate still
   * owe the captain the one merge decision on its task, or has it already
   * written it? Read off the DECLARED effect, the way the host dispatches,
   * never off an action id or a label.
   */
  hasCompletionCard(taskId: string): boolean {
    const rows = this.db
      .prepare(
        "SELECT actions_json, risk_json, body FROM cards WHERE task_id = ? AND author = 'crewmate'",
      )
      .all(taskId) as { actions_json: string; risk_json: string | null; body: string }[];
    return rows.some((row) => {
      let actions: unknown;
      try {
        actions = JSON.parse(row.actions_json);
      } catch {
        return false;
      }
      // A merge card the app merges from keeps no buttons (INF-2744): its
      // risk with no actions still says the crewmate wrote it.
      if (row.risk_json && Array.isArray(actions) && actions.length === 0) return true;
      // A merge card whose Merge the app holds is one too (INF-4031).
      if (heldMerges(row.body)) return true;
      return (
        Array.isArray(actions) &&
        actions.some(
          (action) =>
            typeof action === "object" &&
            action !== null &&
            mergeEffectOf(action as Card["actions"][number]) !== undefined,
        )
      );
    });
  }

  /**
   * A task's newest card, open or already resolved (Task B): an answer
   * task's card IS its deliverable, so the builder that names it as `basis`
   * is handed that card's body in its brief, and the `tasks` query by key
   * hands it back on demand. Newest by creation, so a revision - which
   * replaces the row under the same id - reads as the version the captain
   * last saw.
   */
  newestForTask(taskId: string, author?: Card["author"]): Card | undefined {
    const row = author
      ? (prepared(
          this.db,
          "SELECT * FROM cards WHERE task_id = ? AND author = ? ORDER BY created_at DESC, id DESC LIMIT 1",
        ).get(taskId, author) as Row | undefined)
      : (prepared(
          this.db,
          "SELECT * FROM cards WHERE task_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
        ).get(taskId) as Row | undefined);
    return row ? fromRow(row) : undefined;
  }

  /**
   * The few columns of a task's newest card from `author` that say whether
   * it is a saved answer note (`CardService.answerNoteForTask`), read
   * without its body or a parse of the whole card: the presentation refresh
   * asks this of every started answer task each time it runs, and the whole
   * row's read and parse was a measured share of its time (INF-10903).
   */
  newestHeadForTask(taskId: string, author: Card["author"]): CardHead | undefined {
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown
      `SELECT id, status, answering, continues, awaiting, json_array_length(actions_json) AS actions
       FROM cards WHERE task_id = ? AND author = ? ORDER BY created_at DESC, id DESC LIMIT 1`,
    ).get(taskId, author) as
      | (Pick<Row, "id" | "status" | "answering" | "continues"> & {
          awaiting: Card["awaiting"] | null;
          actions: number;
        })
      | undefined;
    if (!row) return undefined;
    return {
      id: row.id,
      status: row.status,
      answering: row.answering === 1,
      continues: row.continues === 1,
      ...(row.awaiting ? { awaiting: row.awaiting } : {}),
      actions: row.actions,
    };
  }

  /**
   * The card a task answered with: what a builder grounded on it is handed
   * as its basis. Only its own crewmate's cards count, never a Firstmate or
   * host card filed under the task, and never a merge decision. A basis that
   * prototyped and then built shows the prototype, sometimes a note, and a
   * completion card; the builder needs the one the captain chose on. So the
   * newest card the captain chose one of its actions on, else the newest
   * card, and the merge decision only when it is all there is.
   */
  newestAnswerForTask(taskId: string): Card | undefined {
    const rows = this.db
      .prepare(
        "SELECT * FROM cards WHERE task_id = ? AND author = 'crewmate' ORDER BY created_at DESC, id DESC",
      )
      .all(taskId) as (Row & { chosen_action: string | null })[];
    const cards = rows.flatMap((row) => {
      const card = fromRow(row);
      return card ? [{ card, chosen: row.chosen_action }] : [];
    });
    const answers = cards.filter(({ card }) => !isMergeDecision(card.actions));
    return (
      answers.find(({ card, chosen }) => card.actions.some((action) => action.id === chosen)) ??
      answers[0] ??
      cards[0]
    )?.card;
  }

  /**
   * Every card a task showed, newest first, for the record's Cards row
   * (FI3-579 piece 1): the rows filed under the task plus any `extraIds` its
   * timeline names (a Firstmate decision's card carries no task of its own).
   * A closed card reads as the version last seen, with how it ended; a purged
   * card is simply absent. Pure read.
   */
  forTask(taskId: string, extraIds: readonly string[] = []): TaskCardRow[] {
    const ids = new Set(
      (
        this.db.prepare("SELECT id FROM cards WHERE task_id = ?").all(taskId) as { id: string }[]
      ).map((row) => row.id),
    );
    for (const id of extraIds) ids.add(id);
    const rows: { row: TaskCardRow; created: number }[] = [];
    for (const id of ids) {
      const raw = this.row(id);
      const card = raw ? fromRow(raw) : undefined;
      if (!raw || !card) continue;
      if (raw.resolved_at === null) {
        rows.push({
          created: card.createdAt,
          row: {
            id,
            kind: cardWord(card),
            title: card.title,
            state: "open",
            ...(card.minimized ? { minimized: true as const } : {}),
            at: card.createdAt,
          },
        });
        continue;
      }
      const past = this.past(id);
      if (!past) continue;
      rows.push({
        created: card.createdAt,
        row: {
          id,
          kind: cardWord(past),
          title: past.title,
          state: "closed",
          ending: inLanguage(SOURCE_LANGUAGE, () => pastCardEndingWords(past)),
          at: past.ending.at,
        },
      });
    }
    return rows
      .sort((a, b) => b.created - a.created || b.row.id.localeCompare(a.row.id))
      .map((x) => x.row);
  }

  /**
   * A task's cards the captain closed or chose on, as they stand on their
   * rows (INF-2461): what they already read about the work. A card closed
   * by its author, the first mate or the host is not theirs, unless
   * `settled` asks for those its author ended as settled by their reply
   * too (#454). Pure read.
   */
  closedByCaptain(taskId: string, settled = false): Card[] {
    const ids = (
      this.db
        .prepare("SELECT id FROM cards WHERE task_id = ? AND resolved_at IS NOT NULL")
        .all(taskId) as { id: string }[]
    ).map((row) => row.id);
    return ids.flatMap((id) => {
      const ending = this.past(id)?.ending;
      const reply = settled && ending?.actionId === SETTLED_BY_REPLY_ACTION_ID;
      if (ending?.by !== "captain" && !reply) return [];
      const card = this.get(id);
      return card ? [card] : [];
    });
  }

  get(cardId: string): Card | undefined {
    const row = this.row(cardId);
    return row ? fromRow(row) : undefined;
  }

  /**
   * A card returning to the stack under a stable id it once had (a host
   * singleton raised again, an emitter reusing an id): clear the resolution
   * so the card is open again and survives the next restart like any other.
   */
  reopen(cardId: string): void {
    this.db
      .prepare(
        "UPDATE cards SET resolved_at = NULL, chosen_action = NULL, ended_json = NULL, put_off_json = NULL, resolved_through = NULL WHERE id = ?",
      )
      .run(cardId);
  }

  /**
   * A closed card as the captain last saw it (FI3-579 piece 2): the version
   * the stage showed him - the newest `seen` offer on the card's lifecycle,
   * else the offer its closing interaction chose from, else the newest
   * offer, else the row itself - how it ended, the answers he submitted and
   * its thread. Absent for an unknown or still open card. Pure read.
   */
  past(cardId: string): PastCard | undefined {
    const row = this.row(cardId) as
      | (Row & { chosen_action: string | null; answers_json: string | null })
      | undefined;
    if (!row || row.resolved_at === null) return undefined;
    const card = fromRow(row);
    if (!card) return undefined;
    const observations = this.observations(cardId).filter(
      (entry) => !row.lifecycle_id || entry.lifecycleId === row.lifecycle_id,
    );
    const closing = observations.findLast(
      (entry) =>
        (entry.kind === "action" && entry.payload.closes && entry.payload.recognized) ||
        entry.kind === "exit",
    );
    const offers = observations.flatMap((entry) => (entry.kind === "offer" ? [entry] : []));
    const seenOfferId = observations.findLast((entry) => entry.kind === "seen")?.offerId;
    const offerId = seenOfferId ?? closing?.offerId ?? offers.at(-1)?.id;
    const offer = offers.find((entry) => entry.id === offerId)?.payload;

    let how: PastEnding = "unknown";
    let actionId: string | undefined;
    let label: string | undefined;
    let by: PastCard["ending"]["by"];
    let answers: CardAnswer[] = [];
    let carried: PastCard["carried"];
    const parsedAnswers = row.answers_json
      ? cardAnswersSchema.safeParse(JSON.parse(row.answers_json))
      : undefined;
    if (parsedAnswers?.success) answers = parsedAnswers.data;
    const actions = offer?.actions ?? card.actions;
    // The risk of the version shown: an offer taken before risk existed has
    // none, and neither did its card.
    const risk = offer ? offer.risk : card.risk;
    const requiredActions = offer ? offer.requiredActions : card.requiredActions;
    const afterMerge = offer ? offer.afterMerge : card.afterMerge;
    if (closing?.kind === "action") {
      how = "chose";
      actionId = closing.payload.actionId;
      label = closing.payload.label ?? actions.find((action) => action.id === actionId)?.label;
      by = closing.actor;
      if (closing.payload.answers?.length) answers = closing.payload.answers;
      const sent = closing.payload.carried;
      const pictures =
        closing.actor === "captain"
          ? sentPicturesOf({ kind: "choice", id: closing.seq }, sent?.pictures)
          : undefined;
      if (sent?.notes?.length || sent?.pictures?.length || sent?.sentFiles?.length)
        carried = {
          ...(sent.notes?.length ? { notes: sent.notes } : {}),
          ...(sent.pictures?.length ? { pictures: sent.pictures.map((ref) => ref.name) } : {}),
          ...(pictures ? { sent: pictures } : {}),
          ...(sent.sentFiles?.length ? { files: sent.sentFiles } : {}),
        };
    } else if (closing?.kind === "exit") {
      how = closing.payload.reason;
      by = closing.actor;
    } else if (row.chosen_action === "close") {
      how = "dismissed";
    } else if (row.chosen_action === "duplicate") {
      how = "duplicate";
    } else if (row.chosen_action && actions.some((action) => action.id === row.chosen_action)) {
      how = "chose";
      actionId = row.chosen_action;
      label = actions.find((action) => action.id === actionId)?.label;
    }
    const reviewTaskId = offer ? offer.reviewTaskId : card.reviewTaskId;
    const model =
      card.author === "firstmate" ? (offer ?? card).model : (offer?.model ?? card.model);
    return {
      id: card.id,
      ...(card.taskId ? { taskId: card.taskId } : {}),
      ...(reviewTaskId ? { reviewTaskId } : {}),
      author: offer?.author ?? card.author,
      title: offer?.title ?? card.title,
      meta: offer?.meta ?? card.meta,
      ...(model ? { model } : {}),
      ...((offer ?? card).modelEffort ? { modelEffort: (offer ?? card).modelEffort } : {}),
      body: withPictureSizes(offer?.body ?? card.body, offer ? offer.pictures : card.pictures),
      actions: actions.map(({ effect: _effect, ...action }) => action),
      ...((offer?.width ?? card.width) ? { width: offer?.width ?? card.width } : {}),
      ...(risk ? { risk } : {}),
      ...(requiredActions !== undefined ? { requiredActions } : {}),
      ...(afterMerge?.length ? { afterMerge } : {}),
      ...(card.files?.length ? { files: card.files } : {}),
      ending: {
        how,
        at: closing?.recordedAt ?? row.resolved_at,
        ...(actionId ? { actionId } : {}),
        ...(label ? { label } : {}),
        ...(by ? { by } : {}),
      },
      answers,
      ...(carried ? { carried } : {}),
      messages: this.messages(cardId),
    };
  }

  chosenAction(cardId: string): string | undefined {
    const row = this.db.prepare("SELECT chosen_action FROM cards WHERE id = ?").get(cardId) as
      | { chosen_action: string | null }
      | undefined;
    return row?.chosen_action ?? undefined;
  }

  /**
   * The captain's confirmed duplicate label (WI-14): write-once on the
   * duplicate's row, naming the card it repeats. The label is data for the
   * eval, never a user surface; closing the card is the caller's.
   */
  flagDuplicate(input: {
    cardId: string;
    duplicateOf: string;
    note: string;
    at?: number;
  }): DuplicateResult {
    if (input.cardId === input.duplicateOf) return { status: "same-card", cardId: input.cardId };
    const card = this.row(input.cardId);
    if (!card) return { status: "no-card", cardId: input.cardId };
    const original = this.row(input.duplicateOf);
    if (!original) return { status: "no-original", cardId: input.duplicateOf };
    if (card.duplicate_of !== null) {
      return {
        status: "already-flagged",
        card: refOf(card),
        duplicateOf: card.duplicate_of,
        note: card.duplicate_note ?? "",
      };
    }
    const at = input.at ?? Date.now();
    this.db
      .prepare(
        "UPDATE cards SET duplicate_of = ?, duplicate_note = ?, duplicate_at = ? WHERE id = ? AND duplicate_of IS NULL",
      )
      .run(input.duplicateOf, input.note, at, input.cardId);
    return { status: "flagged", card: refOf(card), original: refOf(original), at };
  }

  duplicateLabel(cardId: string): { duplicateOf: string; note: string; at: number } | undefined {
    const row = this.row(cardId);
    if (!row || row.duplicate_of === null) return undefined;
    return {
      duplicateOf: row.duplicate_of,
      note: row.duplicate_note ?? "",
      at: row.duplicate_at ?? 0,
    };
  }

  appendMessage(input: Parameters<CardThreadStore["appendMessage"]>[0]): CardMessage {
    return this.threads.appendMessage(input);
  }

  answerTo(cardId: string, messageId: number): CardMessage | undefined {
    return this.threads.answerTo(cardId, messageId);
  }

  newestCaptainMessage(cardId: string): CardMessage | undefined {
    return this.threads.newestCaptainMessage(cardId);
  }

  contribution(operationId: string): { cardId: string; result: unknown } | undefined {
    return this.threads.contribution(operationId);
  }

  recordContribution(input: Parameters<CardThreadStore["recordContribution"]>[0]): void {
    this.threads.recordContribution(input);
  }

  releaseRevisions(cardId: string, lifecycleId: string): boolean {
    return this.threads.releaseRevisions(cardId, lifecycleId);
  }

  messages(cardId: string): CardMessage[] {
    return this.threads.messages(cardId);
  }

  threadStats(
    cardIds: readonly string[],
  ): Map<string, { count: number; who: CardMessageWho; at: number }> {
    return this.threads.threadStats(cardIds);
  }

  threadStat(cardId: string): ThreadSummary | undefined {
    return this.threads.threadStat(cardId);
  }

  threadSummaries(since: number, limit = 8): ThreadSummary[] {
    return this.threads.threadSummaries(since, limit);
  }

  messagesForTask(taskId: string, upTo = Number.MAX_SAFE_INTEGER): CardMessage[] {
    return this.threads.messagesForTask(taskId, upTo);
  }

  messageById(id: number): CardMessage | undefined {
    return this.threads.messageById(id);
  }

  /**
   * Whether an open card currently waits for its author's answer. The
   * persisted hold belongs to this lifecycle; historical thread messages
   * survive resolution and reopening and cannot establish a new obligation.
   */
  awaitingAuthor(cardId: string): boolean {
    // Posture reads it for each crewmate card of every active task on each
    // presentation pass: compiling it each time cost more than running it.
    const row = prepared(
      this.db,
      "SELECT awaiting FROM cards WHERE id = ? AND resolved_at IS NULL",
    ).get(cardId) as { awaiting: string | null } | undefined;
    return row?.awaiting === "answer";
  }

  deleteForTask(taskId: string): void {
    this.db.transaction(() => {
      for (const table of [
        "card_messages",
        "card_revisions",
        "card_observations",
        "card_contributions",
      ]) {
        this.db
          .prepare(`DELETE FROM ${table} WHERE card_id IN (SELECT id FROM cards WHERE task_id = ?)`)
          .run(taskId);
      }
      this.db.prepare("DELETE FROM card_observations WHERE task_id = ?").run(taskId);
      this.db.prepare("DELETE FROM cards WHERE task_id = ?").run(taskId);
    })();
  }

  deleteEvidenceFor(cardIds: readonly string[]): void {
    this.evidence.deleteEvidenceFor(cardIds);
  }

  // ---- the card evidence (docs/card-evidence.md) --------------------------

  /**
   * Runs `write` as one transaction: a card or thread write and the
   * observation that describes it commit together or not at all. Nested
   * calls join the outer one.
   */
  transaction<T>(write: () => T): T {
    return this.db.transaction(write)();
  }

  observe<K extends CardObservationKind>(input: {
    id: string;
    kind: K;
    cardId: string;
    lifecycleId: string;
    taskId?: string | undefined;
    at: number;
    actor: CardObservationActor;
    source: CardObservationSource;
    offerId?: string | undefined;
    interactionId?: string | undefined;
    messageId?: number | undefined;
    build?: string | undefined;
    payload: CardObservationPayload<K>;
  }): boolean {
    return this.evidence.observe(input);
  }

  latestMessageId(cardId: string): number {
    return this.threads.latestMessageId(cardId);
  }

  originalMessagesBefore(
    cardId: string,
    cursor: number,
  ): Generator<{ id: number; who: CardMessageWho; text: string | undefined }> {
    return this.threads.originalMessagesBefore(cardId, cursor);
  }

  captainCaption(cardId: string, messageId: number): string | undefined {
    return this.threads.captainCaption(cardId, messageId);
  }

  captainInput(observationId: string): CaptainCardInput | undefined {
    return this.evidence.captainInput(observationId);
  }

  observations(cardId: string): CardObservation[] {
    return this.evidence.observations(cardId);
  }

  observationsForTask(taskId: string, upTo = Number.MAX_SAFE_INTEGER): CardObservation[] {
    return this.evidence.observationsForTask(taskId, upTo);
  }

  observationById(id: string): CardObservation | undefined {
    return this.evidence.observationById(id);
  }

  lastAvailabilityOf(
    cardId: string,
    lifecycleId: string,
    offerId: string,
  ): Extract<CardObservation, { kind: "availability" }>["payload"] | undefined {
    return this.evidence.lastAvailabilityOf(cardId, lifecycleId, offerId);
  }

  currentUpdate(cardId: string, lifecycleId: string, offerId: string): string | undefined {
    return this.evidence.currentUpdate(cardId, lifecycleId, offerId);
  }

  updateSeen(cardId: string, lifecycleId: string, updateId: string): boolean {
    return this.evidence.updateSeen(cardId, lifecycleId, updateId);
  }

  interimSinceCaptain(cardId: string): boolean {
    return this.evidence.interimSinceCaptain(cardId);
  }

  unreleasedAnswer(cardId: string, lifecycleId: string): boolean {
    return this.evidence.unreleasedAnswer(cardId, lifecycleId);
  }

  lastAvailableOffer(cardId: string, lifecycleId: string): string | undefined {
    return this.evidence.lastAvailableOffer(cardId, lifecycleId);
  }

  lastSeenOffer(cardId: string, lifecycleId: string, except?: string): string | undefined {
    return this.evidence.lastSeenOffer(cardId, lifecycleId, except);
  }

  seenCards(taskId: string): { cardId: string; at: number }[] {
    return this.evidence.seenCards(taskId);
  }

  offer(
    cardId: string,
    offerId: string,
  ): { at: number; payload: CardObservationPayload<"offer"> } | undefined {
    return this.evidence.offer(cardId, offerId);
  }

  markCaptureEpoch(at: number, build?: string): void {
    this.evidence.markCaptureEpoch(at, build);
  }

  private row(cardId: string): Row | undefined {
    return prepared(this.db, "SELECT * FROM cards WHERE id = ?").get(cardId) as Row | undefined;
  }
}
