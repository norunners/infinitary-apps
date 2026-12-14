import {
  type AttachmentRef,
  attachmentRefSchema,
  sentFilesOf,
  sentPicturesOf,
} from "@shared/attachments";
import { type CardNote, cardNotesSchema } from "@shared/cardNotes";
import {
  type CardContributor,
  type CardMessage,
  type CardMessageWho,
  type CardRevisionLinks,
  cardContributorSchema,
  cardRevisionSchema,
} from "@shared/cards";
import { isFeedbackRequest } from "@shared/feedback";
import { z } from "zod";
import { throughNow } from "../askedFromTheCommand";
import type { MessageFile } from "../overflow";
import { MESSAGE_COLUMNS, type MessageRow, messageOf, withWords } from "./cardThreadRows";
import type { AppDatabase } from "./db";

/** One card's thread, counted, with its newest message (the context section). */
export type ThreadSummary = { cardId: string; count: number; last: CardMessage };

export type CardThreadHost = {
  messageById: (id: number) => CardMessage | undefined;
};

export class CardThreadStore {
  constructor(
    private readonly db: AppDatabase,
    private readonly host: CardThreadHost,
  ) {}

  /**
   * One message onto a card's thread (cards-as-threads phase 1, migration
   * 38): the captain's reply, the author's prose answer, or the host's own
   * line when the author revised the head instead of answering. Appending
   * never touches the card row - a reply resolves nothing.
   */
  appendMessage(input: {
    cardId: string;
    who: CardMessageWho;
    text: string;
    /** Original captain caption before attachment/settings decoration; unknown on older rows. */
    captainText?: string;
    /** The kept copies of the pictures a captain's line sent (`keepImages`). */
    attachments?: AttachmentRef[];
    /** The text files a captain's line sent, kept as its message keeps them (`MessageFile`). */
    files?: MessageFile[];
    at?: number;
    revision?: CardRevisionLinks;
    notes?: CardNote[];
    /** Who wrote it, when that is not the card's own author (major 15). */
    contributor?: CardContributor;
    /** The captain message this line answers and ends. */
    answersMessage?: number;
    /** A dated note on a closed card. */
    clarification?: true;
    /** The correlated response this line carries (`InboxStore.submitResponse`). */
    responseId?: string;
  }): CardMessage {
    const at = input.at ?? Date.now();
    const original = input.who === "captain" && input.captainText !== undefined;
    const kept =
      input.who === "captain" && input.attachments?.length ? input.attachments : undefined;
    const files = input.who === "captain" && input.files?.length ? input.files : undefined;
    // The captain's line his own command sent says so (INF-3898 piece 2).
    const through = input.who === "captain" ? throughNow() : undefined;
    const result = this.db
      .prepare(
        `INSERT INTO card_messages
          (card_id, who, text, at, revision_json, contributor_json, answers_message, clarification, response_id, notes_json, through${original ? ", captain_text" : ""}${kept ? ", attachments_json" : ""}${files ? ", files_json" : ""})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${original ? ", ?" : ""}${kept ? ", ?" : ""}${files ? ", ?" : ""})`,
      )
      .run(
        input.cardId,
        input.who,
        input.text,
        at,
        input.revision ? JSON.stringify(cardRevisionSchema.parse(input.revision)) : null,
        input.contributor ? JSON.stringify(cardContributorSchema.parse(input.contributor)) : null,
        input.answersMessage ?? null,
        input.clarification ? 1 : null,
        input.responseId ?? null,
        input.notes?.length ? JSON.stringify(cardNotesSchema.parse(input.notes)) : null,
        through ?? null,
        ...(original ? [input.captainText] : []),
        ...(kept ? [JSON.stringify(z.array(attachmentRefSchema).parse(kept))] : []),
        ...(files ? [JSON.stringify(sentFilesOf(files))] : []),
      );
    const id = Number(result.lastInsertRowid);
    const message: CardMessage = {
      id,
      cardId: input.cardId,
      who: input.who,
      text: input.text,
      at,
      ...(input.revision ? { revision: input.revision } : {}),
      ...(input.notes?.length ? { notes: input.notes } : {}),
      ...(input.contributor ? { contributor: input.contributor } : {}),
      ...(input.answersMessage !== undefined ? { answersMessage: input.answersMessage } : {}),
      ...(input.clarification ? { clarification: true as const } : {}),
      ...(through ? { through } : {}),
      ...(kept ? { sent: sentPicturesOf({ kind: "card-message", id }, kept) } : {}),
    };
    return withWords(message, original ? input.captainText : undefined, files);
  }

  /** The first line that answered a captain message, sought by its index. */
  answerTo(cardId: string, messageId: number): CardMessage | undefined {
    const row = this.db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS} FROM card_messages m
         WHERE m.card_id = ? AND m.answers_message = ? ORDER BY m.id LIMIT 1`,
      )
      .get(cardId, messageId) as MessageRow | undefined;
    return row ? messageOf(row) : undefined;
  }

  /**
   * The card's newest captain line that asks its author something, the
   * question its answer hold is about. A /feedback line is the first mate's
   * feedback request and owes the author nothing (docs/feedback.md), so it
   * is passed over, read from the words the captain typed.
   */
  newestCaptainMessage(cardId: string): CardMessage | undefined {
    const rows = this.db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS}, COALESCE(m.captain_text, m.text) AS typed FROM card_messages m
         WHERE m.card_id = ? AND m.who = 'captain' ORDER BY m.id DESC`,
      )
      .iterate(cardId) as IterableIterator<MessageRow & { typed: string }>;
    for (const row of rows) {
      if (isFeedbackRequest(row.typed)) continue;
      return messageOf(row);
    }
    return undefined;
  }

  /** A contribution's saved result by its operation identity (major 15). */
  contribution(operationId: string): { cardId: string; result: unknown } | undefined {
    const row = this.db
      .prepare("SELECT card_id, result_json FROM card_contributions WHERE operation_id = ?")
      .get(operationId) as { card_id: string; result_json: string } | undefined;
    if (!row) return undefined;
    try {
      return { cardId: row.card_id, result: JSON.parse(row.result_json) };
    } catch {
      return { cardId: row.card_id, result: undefined };
    }
  }

  recordContribution(input: {
    operationId: string;
    cardId: string;
    actor: "crewmate" | "firstmate";
    taskId?: string;
    reason?: string;
    at: number;
    result: unknown;
  }): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO card_contributions
          (operation_id, card_id, actor, task_id, reason, at, result_json) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.operationId,
        input.cardId,
        input.actor,
        input.taskId ?? null,
        input.reason ?? null,
        input.at,
        JSON.stringify(input.result),
      );
  }

  /** Publish every write from the turn, not merely its newest offer. */
  releaseRevisions(cardId: string, lifecycleId: string): boolean {
    return (
      this.db
        .prepare(`UPDATE card_messages SET revision_json = json_set(revision_json, '$.released', json('true'))
      WHERE card_id = ? AND json_valid(revision_json) AND json_extract(revision_json, '$.lifecycleId') = ?
      AND json_extract(revision_json, '$.released') = 0`)
        .run(cardId, lifecycleId).changes > 0
    );
  }

  /**
   * A card's thread, oldest first. A captain's reply carries the settings
   * it was sent with beside his words (`CardMessage.answers`).
   */
  messages(cardId: string): CardMessage[] {
    const rows = this.db
      .prepare(`SELECT ${MESSAGE_COLUMNS} FROM card_messages m WHERE m.card_id = ? ORDER BY m.id`)
      .all(cardId) as MessageRow[];
    return rows.map(messageOf);
  }

  /** Current counts and last authors for the requested cards, without hydrating message bodies. */
  threadStats(
    cardIds: readonly string[],
  ): Map<string, { count: number; who: CardMessageWho; at: number }> {
    if (cardIds.length === 0) return new Map();
    const rows = this.db
      .prepare(
        `SELECT latest.card_id AS cardId, latest.who, latest.at,
        (SELECT COUNT(*) FROM card_messages WHERE card_id = asked.value) AS count
       FROM json_each(?) AS asked CROSS JOIN card_messages AS latest
       WHERE latest.id = (
         SELECT id FROM card_messages WHERE card_id = asked.value ORDER BY id DESC LIMIT 1
       )`,
      )
      .all(JSON.stringify(cardIds)) as {
      cardId: string;
      count: number;
      who: CardMessageWho;
      at: number;
    }[];
    return new Map(rows.map(({ cardId, ...stat }) => [cardId, stat]));
  }

  threadStat(cardId: string): ThreadSummary | undefined {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count, MAX(id) AS last_id FROM card_messages WHERE card_id = ?")
      .get(cardId) as { count: number; last_id: number | null };
    if (!row || row.count === 0 || row.last_id === null) return undefined;
    const last = this.host.messageById(row.last_id);
    return last ? { cardId, count: row.count, last } : undefined;
  }

  /**
   * How many messages every card with a thread holds, and its newest - the
   * one query the Firstmate's context section is rendered from, so it never
   * walks the table card by card. Newest thread first, capped by `limit`,
   * because the section that reads it is bounded anyway. Only threads with
   * a message since `since` are counted, sought by time, so the read does
   * not walk every thread in the record.
   */
  threadSummaries(since: number, limit = 8): ThreadSummary[] {
    const rows = this.db
      .prepare(
        `SELECT card_id, COUNT(*) AS count, MAX(id) AS last_id FROM card_messages
         WHERE card_id IN (SELECT card_id FROM card_messages WHERE at >= ?)
         GROUP BY card_id ORDER BY MAX(at) DESC LIMIT ?`,
      )
      .all(since, limit) as { card_id: string; count: number; last_id: number }[];
    return rows.flatMap((row) => {
      const last = this.host.messageById(row.last_id);
      return last ? [{ cardId: row.card_id, count: row.count, last }] : [];
    });
  }

  /**
   * The thread lines under every card about a task, oldest first, up to
   * `upTo` when a reader pages from a fixed cut (`TaskTimeline`).
   */
  messagesForTask(taskId: string, upTo = Number.MAX_SAFE_INTEGER): CardMessage[] {
    const rows = this.db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS} FROM card_messages m
         WHERE m.card_id IN (SELECT id FROM cards WHERE task_id = ?) AND m.id <= ? ORDER BY m.id`,
      )
      .all(taskId, upTo) as MessageRow[];
    return rows.map(messageOf);
  }

  /** One thread line by its id; undefined once its card is gone. */
  messageById(id: number): CardMessage | undefined {
    const row = this.db
      .prepare(`SELECT ${MESSAGE_COLUMNS} FROM card_messages m WHERE m.id = ?`)
      .get(id) as MessageRow | undefined;
    return row ? messageOf(row) : undefined;
  }

  /** One indexed cursor, captured before a choice can acquire later replies. */
  latestMessageId(cardId: string): number {
    const row = this.db
      .prepare("SELECT id FROM card_messages WHERE card_id = ? ORDER BY id DESC LIMIT 1")
      .get(cardId) as { id: number } | undefined;
    return row?.id ?? 0;
  }

  /**
   * Seek earlier source-owner messages newest first, stopping when the caller
   * has its bounded context. Captain text is never reconstructed from an
   * attachment-decorated message; undefined means the original is unknown.
   * The frozen inclusive cursor excludes the reply and every later message.
   */
  *originalMessagesBefore(
    cardId: string,
    cursor: number,
  ): Generator<{ id: number; who: CardMessageWho; text: string | undefined }> {
    const rows = this.db
      .prepare(
        `SELECT id, who, text, captain_text FROM card_messages
         WHERE card_id = ? AND id <= ? ORDER BY id DESC`,
      )
      .iterate(cardId, cursor) as Iterable<{
      id: number;
      who: CardMessageWho;
      text: string;
      captain_text: string | null;
    }>;
    for (const row of rows) {
      yield {
        id: row.id,
        who: row.who,
        text: row.who === "captain" ? (row.captain_text ?? undefined) : row.text,
      };
    }
  }

  /**
   * What the captain typed in one thread line, before the files, settings and picture line its
   * row adds; undefined for a row saved before the caption was.
   */
  captainCaption(cardId: string, messageId: number): string | undefined {
    const row = this.db
      .prepare(
        // i18n-exempt: SQL, never shown
        "SELECT captain_text FROM card_messages WHERE card_id = ? AND id = ? AND who = 'captain'",
      )
      .get(cardId, messageId) as { captain_text: string | null } | undefined;
    return row?.captain_text ?? undefined;
  }
}
