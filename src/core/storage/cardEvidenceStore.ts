import { randomUUID } from "node:crypto";
import {
  CARD_CAPTURE_VERSION,
  type Card,
  type CardObservation,
  type CardObservationActor,
  type CardObservationKind,
  type CardObservationPayload,
  type CardObservationSource,
  cardObservationPayloadSchemas,
} from "@shared/cards";
import { cardWrittenText } from "@shared/cardWrittenText";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";

export const ACTION_OBSERVATIONS =
  "SELECT * FROM card_observations WHERE card_id = ? AND kind = 'action' ORDER BY seq";

export const OFFER_OBSERVATION =
  "SELECT * FROM card_observations WHERE id = ? AND card_id = ? AND kind = 'offer'";

/**
 * The action observation that closed a resolution, among a card's action
 * observations. CardService commits the row resolution first, then its
 * action observation; earlier observations belong to a previous
 * resolution, not this offer.
 */
export function closingAction(
  rows: readonly ObservationRow[],
  chosenAction: string,
  resolvedAt: number,
): Extract<CardObservation, { kind: "action" }> | undefined {
  return rows
    .flatMap((row) => observationOf(row) ?? [])
    .findLast(
      (entry): entry is Extract<CardObservation, { kind: "action" }> =>
        entry.kind === "action" &&
        entry.payload.closes &&
        entry.payload.actionId === chosenAction &&
        entry.recordedAt >= resolvedAt,
    );
}

export type ObservationRow = {
  seq: number;
  id: string;
  card_id: string;
  lifecycle_id: string;
  task_id: string | null;
  kind: CardObservationKind;
  schema_version: number;
  capture_version: number;
  recorded_at: number;
  actor: CardObservationActor;
  source: CardObservationSource;
  offer_id: string | null;
  interaction_id: string | null;
  message_id: number | null;
  build: string | null;
  payload_json: string;
};

export function observationOf(row: ObservationRow): CardObservation | undefined {
  const schema = cardObservationPayloadSchemas[row.kind];
  if (!schema) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(row.payload_json);
  } catch {
    return undefined;
  }
  const payload = schema.safeParse(raw);
  if (!payload.success) return undefined;
  return {
    seq: row.seq,
    id: row.id,
    kind: row.kind,
    cardId: row.card_id,
    lifecycleId: row.lifecycle_id,
    taskId: row.task_id,
    schemaVersion: row.schema_version,
    captureVersion: row.capture_version,
    recordedAt: row.recorded_at,
    actor: row.actor,
    source: row.source,
    offerId: row.offer_id,
    interactionId: row.interaction_id,
    messageId: row.message_id,
    build: row.build,
    payload: payload.data,
  } as CardObservation;
}

/** One sighting receipt per globally unique release observation, sought by its primary key. */
export function updateSightingId(updateId: string): string {
  return `seen-update:${updateId}`;
}

export type CaptainCardInput = {
  sourceId: string;
  kind: "card-message" | "card-choice";
  cardId: string;
  lifecycleId: string;
  taskId: string | null;
  at: number;
  text: string;
  /** Only a verified displayed offer, never a guessed mutable head. */
  offerId?: string;
  /** Inclusive thread cursor frozen before this input. */
  precedingMessageId: number;
  contextMissing: boolean;
};

export type CardEvidenceHost = {
  get: (cardId: string) => Card | undefined;
  captainCaption: (cardId: string, messageId: number) => string | undefined;
  quietThrough: (cardId: string, lifecycleId: string, updateId: string) => string[];
  observationById: (id: string) => CardObservation | undefined;
  currentUpdate: (cardId: string, lifecycleId: string, offerId: string) => string | undefined;
};

export class CardEvidenceStore {
  private readonly captainListeners = new Set<(observation: string) => void>();

  constructor(
    private readonly db: AppDatabase,
    private readonly host: CardEvidenceHost,
  ) {}

  /** Factual new-input notification inside the enclosing write, not a history scan. */
  onCaptainInteraction(listener: (observation: string) => void): () => void {
    this.captainListeners.add(listener);
    return () => this.captainListeners.delete(listener);
  }

  /**
   * The evidence of cards with no task of their own (a Firstmate decision
   * filed as its own row, a host card's operation row): the purge removes
   * it with the rows that stood for those cards. The card rows stay, as
   * they always have.
   */
  deleteEvidenceFor(cardIds: readonly string[]): void {
    if (cardIds.length === 0) return;
    this.db.transaction(() => {
      const remove = this.db.prepare("DELETE FROM card_observations WHERE card_id = ?");
      for (const cardId of cardIds) remove.run(cardId);
    })();
  }

  /**
   * Append one observation. Its payload is validated against its kind's
   * schema here, so nothing unreadable is ever written. Returns false when
   * the same interaction on the same card is already recorded - a
   * retransmitted click is one observation, never two.
   */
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
    const payload = cardObservationPayloadSchemas[input.kind].parse(input.payload);
    const result = this.db
      .prepare(
        `INSERT INTO card_observations
           (id, card_id, lifecycle_id, task_id, kind, schema_version, capture_version,
            recorded_at, actor, source, offer_id, interaction_id, message_id, build, payload_json)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING`,
      )
      .run(
        input.id,
        input.cardId,
        input.lifecycleId,
        input.taskId ?? null,
        input.kind,
        CARD_CAPTURE_VERSION,
        input.at,
        input.actor,
        input.source,
        input.offerId ?? null,
        input.interactionId ?? null,
        input.messageId ?? null,
        input.build ?? null,
        JSON.stringify(payload),
      );
    const inserted = result.changes > 0;
    if (
      inserted &&
      input.actor === "captain" &&
      (input.kind === "message_ref" || input.kind === "action")
    ) {
      for (const listener of this.captainListeners) {
        try {
          listener(input.id);
        } catch {
          // Ancillary classification must never reject the captain's original input.
          console.warn("[cards] captain-input observer failed");
        }
      }
    }
    return inserted;
  }

  /** Read only the original captain input named by a newly recorded interaction. */
  captainInput(observationId: string): CaptainCardInput | undefined {
    const observation = this.host.observationById(observationId);
    if (observation?.actor !== "captain" || observation.source === "frame") return undefined;
    let caption = "";
    let precedingMessageId: number;
    if (observation.kind === "message_ref") {
      const typed = this.host.captainCaption(observation.cardId, observation.payload.messageId);
      // No reconstruction from old decorated text, which may contain attachment contents.
      if (typed === undefined) return undefined;
      caption = typed;
      precedingMessageId = observation.payload.messageId - 1;
    } else if (observation.kind === "action") {
      if (!observation.payload.recognized) return undefined;
      precedingMessageId = observation.payload.precedingMessageId ?? 0;
    } else return undefined;
    const text = cardWrittenText(
      caption,
      observation.payload.answers,
      observation.payload.questions,
    );
    if (!text.trim()) return undefined;
    const verified = observation.payload.display?.fidelity === "matched";
    return {
      sourceId: observation.id,
      kind: observation.kind === "message_ref" ? "card-message" : "card-choice",
      cardId: observation.cardId,
      lifecycleId: observation.lifecycleId,
      taskId: observation.taskId,
      at: observation.recordedAt,
      text,
      ...(verified && observation.offerId ? { offerId: observation.offerId } : {}),
      precedingMessageId,
      contextMissing:
        !verified ||
        Boolean(observation.payload.questionsGap) ||
        (observation.kind === "action" && observation.payload.precedingMessageId === undefined),
    };
  }

  observations(cardId: string): CardObservation[] {
    const rows = this.db
      .prepare("SELECT * FROM card_observations WHERE card_id = ? ORDER BY seq")
      .all(cardId) as ObservationRow[];
    return rows.flatMap((row) => {
      const observation = observationOf(row);
      return observation ? [observation] : [];
    });
  }

  /**
   * Every observation about a task's cards, every lifecycle, oldest first,
   * up to `upTo` when a reader pages from a fixed cut (`TaskTimeline`).
   */
  observationsForTask(taskId: string, upTo = Number.MAX_SAFE_INTEGER): CardObservation[] {
    const rows = this.db
      .prepare("SELECT * FROM card_observations WHERE task_id = ? AND seq <= ? ORDER BY seq")
      .all(taskId, upTo) as ObservationRow[];
    return rows.flatMap((row) => {
      const observation = observationOf(row);
      return observation ? [observation] : [];
    });
  }

  /** One observation by its id; undefined when it is gone or its payload no longer reads. */
  observationById(id: string): CardObservation | undefined {
    // Each card in a snapshot reads its seen facts here (INF-4464).
    const row = prepared(this.db, "SELECT * FROM card_observations WHERE id = ?").get(id) as
      | ObservationRow
      | undefined;
    return row ? observationOf(row) : undefined;
  }

  lastAvailabilityOf(
    cardId: string,
    lifecycleId: string,
    offerId: string,
  ): Extract<CardObservation, { kind: "availability" }>["payload"] | undefined {
    const row = this.db
      .prepare(
        `SELECT payload_json FROM card_observations
         WHERE card_id = ? AND lifecycle_id = ? AND kind = 'availability' AND offer_id = ?
         ORDER BY seq DESC LIMIT 1`,
      )
      .get(cardId, lifecycleId, offerId) as { payload_json: string } | undefined;
    if (!row) return undefined;
    const payload = cardObservationPayloadSchemas.availability.safeParse(
      JSON.parse(row.payload_json),
    );
    return payload.success ? payload.data : undefined;
  }

  /** The exact released update of this offer; status pushes and redraws create none. */
  currentUpdate(cardId: string, lifecycleId: string, offerId: string): string | undefined {
    const row = prepared(
      this.db,
      `SELECT id FROM card_observations
      WHERE card_id = ? AND lifecycle_id = ? AND offer_id = ? AND kind = 'availability'
        AND json_extract(payload_json, '$.state') = 'available'
      ORDER BY seq DESC LIMIT 1`,
    ).get(cardId, lifecycleId, offerId) as { id: string } | undefined;
    return row?.id;
  }

  /** Only an exact-update observation proves this released answer was read. */
  updateSeen(cardId: string, lifecycleId: string, updateId: string): boolean {
    const seen = this.host.observationById(updateSightingId(updateId));
    return (
      seen?.kind === "seen" &&
      seen.cardId === cardId &&
      seen.lifecycleId === lifecycleId &&
      seen.payload.updateId === updateId
    );
  }

  /**
   * Whether the card's author posted an interim line since the captain's
   * newest message (`ReplyInput.interim`): the reply still waits, and the
   * author said it is at work on it.
   */
  interimSinceCaptain(cardId: string): boolean {
    return (
      this.db
        // i18n-exempt: SQL, never shown to a person
        .prepare(`SELECT 1 FROM card_observations o
      WHERE o.card_id = ? AND o.kind = 'message_ref'
        AND json_extract(o.payload_json, '$.interim') = 1
        AND o.message_id > COALESCE((SELECT MAX(m.id) FROM card_messages m
          WHERE m.card_id = ? AND m.who = 'captain'), 0)
      LIMIT 1`)
        .get(cardId, cardId) !== undefined
    );
  }

  /** A final author answer since the last release, including an unchanged-offer answer. */
  unreleasedAnswer(cardId: string, lifecycleId: string): boolean {
    return (
      this.db
        .prepare(`SELECT 1 FROM card_observations
      WHERE card_id = ? AND lifecycle_id = ? AND kind = 'message_ref'
        AND json_extract(payload_json, '$.who') IN ('firstmate', 'crewmate')
        AND json_extract(payload_json, '$.interim') IS NOT 1
        AND seq > COALESCE((SELECT MAX(seq) FROM card_observations
          WHERE card_id = ? AND lifecycle_id = ? AND kind = 'availability'
            AND json_extract(payload_json, '$.state') = 'available'), 0)
      LIMIT 1`)
        .get(cardId, lifecycleId, cardId, lifecycleId) !== undefined
    );
  }

  lastAvailableOffer(cardId: string, lifecycleId: string): string | undefined {
    const row = this.db
      .prepare(
        `SELECT offer_id FROM card_observations
         WHERE card_id = ? AND lifecycle_id = ? AND kind = 'availability'
           AND json_extract(payload_json, '$.state') = 'available'
         ORDER BY seq DESC LIMIT 1`,
      )
      .get(cardId, lifecycleId) as { offer_id: string | null } | undefined;
    return row?.offer_id ?? undefined;
  }

  /**
   * The offer the captain last saw on a lifecycle (`seen`), passing over
   * `except` - the version on the stage, which is compared with the one
   * seen before it.
   */
  lastSeenOffer(cardId: string, lifecycleId: string, except?: string): string | undefined {
    const row = prepared(
      this.db,
      `SELECT offer_id FROM card_observations
         WHERE card_id = ? AND lifecycle_id = ? AND kind = 'seen' AND offer_id IS NOT ?
         ORDER BY seq DESC LIMIT 1`,
    ).get(cardId, lifecycleId, except ?? null) as { offer_id: string | null } | undefined;
    return row?.offer_id ?? undefined;
  }

  /**
   * The cards of a task whose current version the captain saw, each with
   * when they last saw it (INF-2845): what "an answer you saw" reads once a
   * message's work has ended. Only a sighting of the card's current offer
   * counts, and of its current update once one was released, or of an update
   * in its quiet run (`QuietUpdates.through`), since an older sighting cannot
   * prove the latest answer was read (docs/card-evidence.md);
   * a lifecycle its own author withdrew never counts.
   */
  seenCards(taskId: string): { cardId: string; at: number }[] {
    const rows = this.db
      .prepare(
        `SELECT card_id, lifecycle_id, offer_id, kind, recorded_at,
                json_extract(payload_json, '$.reason') AS reason,
                json_extract(payload_json, '$.updateId') AS update_id
           FROM card_observations
          WHERE task_id = ? AND kind IN ('seen', 'exit')`,
      )
      .all(taskId) as {
      card_id: string;
      lifecycle_id: string;
      offer_id: string | null;
      kind: "seen" | "exit";
      recorded_at: number;
      reason: string | null;
      update_id: string | null;
    }[];
    const withdrawn = new Set<string>();
    for (const row of rows) {
      if (row.kind === "exit" && row.reason === "author-withdrawal") {
        withdrawn.add(`${row.card_id}\u0000${row.lifecycle_id}`);
      }
    }
    const current = new Map<
      string,
      { lifecycleId?: string; offerId?: string; through?: Set<string> }
    >();
    const seen = new Map<string, number>();
    for (const row of rows) {
      if (row.kind !== "seen" || withdrawn.has(`${row.card_id}\u0000${row.lifecycle_id}`)) continue;
      let version = current.get(row.card_id);
      if (!version) {
        const card = this.host.get(row.card_id);
        version = {
          ...(card?.lifecycleId ? { lifecycleId: card.lifecycleId } : {}),
          ...(card?.offerId ? { offerId: card.offerId } : {}),
        };
        if (version.lifecycleId && version.offerId) {
          const update = this.host.currentUpdate(row.card_id, version.lifecycleId, version.offerId);
          if (update)
            version.through = new Set(
              this.host.quietThrough(row.card_id, version.lifecycleId, update),
            );
        }
        current.set(row.card_id, version);
      }
      if (row.lifecycle_id !== version.lifecycleId) continue;
      if (
        version.through
          ? !version.through.has(row.update_id ?? "")
          : row.offer_id !== version.offerId
      )
        continue;
      seen.set(row.card_id, Math.max(seen.get(row.card_id) ?? 0, row.recorded_at));
    }
    return [...seen].map(([cardId, at]) => ({ cardId, at }));
  }

  offer(
    cardId: string,
    offerId: string,
  ): { at: number; payload: CardObservationPayload<"offer"> } | undefined {
    const row = this.db
      .prepare(
        `SELECT recorded_at, payload_json FROM card_observations
         WHERE card_id = ? AND kind = 'offer' AND id = ?`,
      )
      .get(cardId, offerId) as { recorded_at: number; payload_json: string } | undefined;
    if (!row) return undefined;
    let raw: unknown;
    try {
      raw = JSON.parse(row.payload_json);
    } catch {
      return undefined;
    }
    const payload = cardObservationPayloadSchemas.offer.safeParse(raw);
    return payload.success ? { at: row.recorded_at, payload: payload.data } : undefined;
  }

  /**
   * Record that this capture version is running, once: the first boot on
   * it stamps when and on which build, so a reader can tell an interval the
   * capture covered from one it did not.
   */
  markCaptureEpoch(at: number, build?: string): void {
    // One namespace per installation: the first epoch's, kept by every later one.
    const first = this.db
      .prepare("SELECT namespace FROM card_capture_epochs ORDER BY capture_version LIMIT 1")
      .get() as { namespace: string } | undefined;
    this.db
      .prepare(
        "INSERT OR IGNORE INTO card_capture_epochs (capture_version, activated_at, build, namespace) VALUES (?, ?, ?, ?)",
      )
      .run(CARD_CAPTURE_VERSION, at, build ?? null, first?.namespace ?? randomUUID());
  }
}
